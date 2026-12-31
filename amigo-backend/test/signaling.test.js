const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const cookieParser = require('cookie-parser');
const jwt = require('jsonwebtoken');
const { Server } = require('socket.io');

process.env.JWT_SECRET = 'test-secret';
const db = require('../api/models');
const { io: connect } = require('socket.io-client');

const users = { 1: 'Alice Host', 2: 'Bob', 3: 'Mallory', 4: 'Dan' };
const meetings = {
  'locked': { id: 1, roomId: 'locked', title: 'Locked', hostId: 1, passcode: '123456', status: 'ongoing' },
  'other':  { id: 2, roomId: 'other',  title: 'Other',  hostId: 3, passcode: '',       status: 'ongoing' },
  'ended':  { id: 3, roomId: 'ended',  title: 'Ended',  hostId: 1, passcode: '',       status: 'ended' },
};
db.users.findOne = async ({ where }) =>
  users[where.id] ? { id: where.id, fullName: users[where.id] } : null;
db.meetings.findOne = async ({ where }) => {
  const m = meetings[where.roomId];
  return m ? { ...m, toJSON: () => ({ ...m }) } : null;
};

let server, url;
const sockets = [];
const cookie = (id) => `jwt=${jwt.sign({ id }, process.env.JWT_SECRET)}`;

test.before(async () => {
  const app = express();
  app.use(express.json(), cookieParser());
  app.use('/api/meetings', require('../api/routes/meetingRoutes'));
  server = http.createServer(app);
  require('../sockets/signaling')(new Server(server));
  await new Promise(r => server.listen(0, r));
  url = `http://localhost:${server.address().port}`;
});
test.after(() => { sockets.forEach(s => s.disconnect()); server.close(); server.closeAllConnections(); });

const open = (userId) => new Promise((resolve, reject) => {
  const s = connect(url, {
    transports: ['websocket'], forceNew: true, reconnection: false,
    extraHeaders: userId ? { cookie: cookie(userId) } : {},
  });
  sockets.push(s);
  s.on('connect', () => resolve(s));
  s.on('connect_error', reject);
});
const join = (s, roomId, passcode, clientId) =>
  s.timeout(2000).emitWithAck('join-room', { roomId, passcode, clientId });
const next = (s, event) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error(`no ${event}`)), 2000);
  s.once(event, (...args) => { clearTimeout(t); resolve(args); });
});
const silent = async (s, event, action) => {
  let hit = false;
  s.once(event, () => { hit = true; });
  action();
  await new Promise(r => setTimeout(r, 200));
  assert.equal(hit, false, `unexpected ${event}`);
};
const api = (userId, method, path, body) => fetch(url + path, {
  method, headers: { cookie: cookie(userId), 'Content-Type': 'application/json' },
  body: body && JSON.stringify(body),
});

test('socket without a login cookie is refused', async () => {
  await assert.rejects(open(null), /unauthorized/);
});

test('socket join enforces passcode, existence and ended status', async () => {
  const bob = await open(2);
  assert.match((await join(bob, 'locked')).message, /requires a passcode/);
  assert.match((await join(bob, 'locked', 'nope')).message, /Incorrect/);
  assert.match((await join(bob, 'missing')).message, /not found/);
  assert.match((await join(bob, 'ended')).message, /ended/);
  assert.equal((await join(bob, 'locked', '123456')).ok, true);
  bob.disconnect();
});

test('chat uses the account name and never reaches other rooms', async () => {
  const [alice, bob, mallory] = await Promise.all([open(1), open(2), open(3)]);
  assert.equal((await join(alice, 'locked')).ok, true); // host needs no passcode
  await join(bob, 'locked', '123456');
  await join(mallory, 'other');

  const got = next(alice, 'chat-message');
  bob.emit('chat-message', 'hi', 'Alice Host', 'other');
  assert.deepEqual(await got, ['hi', 'Bob', bob.id]);

  await silent(alice, 'chat-message', () => mallory.emit('chat-message', 'x', 'Host', 'locked'));
  await silent(alice, 'offer', () => mallory.emit('offer', {}, alice.id));

  const offer = next(alice, 'offer');
  bob.emit('offer', { sdp: 1 }, alice.id, 'Fake Name');
  assert.deepEqual(await offer, [{ sdp: 1 }, bob.id, 'Bob']);
  [alice, bob, mallory].forEach(s => s.disconnect());
});

test('the same tab rejoining replaces its old socket', async () => {
  const [alice, bobOld] = await Promise.all([open(1), open(2)]);
  await join(alice, 'locked');
  await join(bobOld, 'locked', '123456', 'tab-1');
  const oldId = bobOld.id;
  const bobNew = await open(2);
  const gone = next(alice, 'user-disconnected');
  const seen = next(bobNew, 'room-participants');
  await join(bobNew, 'locked', '123456', 'tab-1');
  assert.deepEqual(await gone, [oldId]);
  assert.deepEqual((await seen)[0], [{ socketId: alice.id, userName: 'Alice Host' }]);
  [alice, bobNew].forEach(s => s.disconnect());
});

test('REST hides the passcode from everyone but the host', async () => {
  const guest = await (await api(2, 'GET', '/api/meetings/locked')).json();
  assert.equal('passcode' in guest, false);
  assert.equal(guest.hasPasscode, true);
  const host = await (await api(1, 'GET', '/api/meetings/locked')).json();
  assert.equal(host.passcode, '123456');
});

test('REST join checks the passcode and limits guessing', async () => {
  const post = (id, passcode) => api(id, 'POST', '/api/meetings/locked/join', { passcode });
  const ok = await post(2, '123456');
  assert.deepEqual(await ok.json(), { id: 1, roomId: 'locked', title: 'Locked', isHost: false });
  for (let i = 0; i < 10; i++) assert.equal((await post(4, 'bad')).status, 403);
  assert.equal((await post(4, '123456')).status, 429);
  assert.equal((await post(2, '123456')).status, 200); // other users unaffected
});
