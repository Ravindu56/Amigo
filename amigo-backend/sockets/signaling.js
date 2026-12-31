const jwt = require('jsonwebtoken');
const cookieParser = require('cookie-parser');
const db = require('../api/models');
const { checkMeetingAccess } = require('../utils/meetingAccess');

const MAX_CHAT_LENGTH = 2000;

/**
 * WebRTC signaling and chat.
 *
 * Identity comes from the JWT cookie and the room from the server-side join
 * record. Names and room IDs sent by the client are never trusted.
 */
const attachSignaling = (io) => {
  // rooms: { roomId: { socketId: { socketId, userId, userName, clientId } } }
  const rooms = {};

  io.engine.use(cookieParser());

  io.use(async (socket, next) => {
    let decoded;
    try {
      decoded = jwt.verify(socket.request.cookies?.jwt, process.env.JWT_SECRET);
    } catch {
      return next(new Error('unauthorized'));
    }
    try {
      const user = await db.users.findOne({
        where: { id: decoded.id },
        attributes: { exclude: ['password'] },
      });
      if (!user) return next(new Error('unauthorized'));
      socket.data.user = user;
      next();
    } catch (err) {
      console.error('Socket auth failed:', err.message);
      next(new Error('server-error'));
    }
  });

  const leaveRoom = (socket) => {
    const { roomId } = socket.data;
    if (!roomId) return;
    socket.data.roomId = null;
    socket.leave(roomId);
    if (!rooms[roomId]?.[socket.id]) return;
    delete rooms[roomId][socket.id];
    io.to(roomId).emit('user-disconnected', socket.id);
    if (Object.keys(rooms[roomId]).length === 0) delete rooms[roomId];
  };

  io.on('connection', (socket) => {
    const { user } = socket.data;

    socket.on('join-room', async (payload, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      const { roomId, passcode, clientId } = payload || {};
      try {
        const access = await checkMeetingAccess(user, roomId, passcode);
        if (!access.ok) return reply({ ok: false, message: access.message });
        if (!socket.connected) return; // dropped while access was being checked

        leaveRoom(socket);

        // The same browser tab reconnecting: drop its old socket now instead of
        // leaving a frozen duplicate until the ping timeout notices.
        if (typeof clientId === 'string' && clientId) {
          Object.values(rooms[roomId] || {})
            .filter(p => p.userId === user.id && p.clientId === clientId)
            .forEach(p => io.sockets.sockets.get(p.socketId)?.disconnect(true));
        }

        const others = Object.values(rooms[roomId] || {})
          .map(({ socketId, userName }) => ({ socketId, userName }));

        rooms[roomId] = rooms[roomId] || {};
        rooms[roomId][socket.id] = {
          socketId: socket.id, userId: user.id, userName: user.fullName, clientId,
        };
        socket.data.roomId = roomId;
        socket.join(roomId);

        reply({ ok: true });
        socket.emit('room-participants', others);
        socket.to(roomId).emit('user-connected', socket.id, user.fullName);
      } catch (err) {
        console.error('join-room failed:', err.message);
        reply({ ok: false, retry: true, message: 'Could not join the meeting. Please try again.' });
      }
    });

    // Relay only between two sockets that are in the same room
    const relay = (event, ...extra) => (data, targetSocketId) => {
      const { roomId } = socket.data;
      if (!roomId || !Object.hasOwn(rooms[roomId] || {}, targetSocketId)) return;
      io.to(targetSocketId).emit(event, data, socket.id, ...extra);
    };
    socket.on('offer', relay('offer', user.fullName));
    socket.on('answer', relay('answer'));
    socket.on('ice-candidate', relay('ice-candidate'));

    socket.on('chat-message', (message) => {
      const { roomId } = socket.data;
      if (!roomId || typeof message !== 'string' || !message.trim()) return;
      io.in(roomId).emit('chat-message', message.slice(0, MAX_CHAT_LENGTH), user.fullName, socket.id);
    });

    socket.on('disconnect', () => leaveRoom(socket));
  });
};

module.exports = attachSignaling;
