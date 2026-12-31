const db = require('../api/models');

const MAX_FAILURES = 10;
const WINDOW_MS = 15 * 60 * 1000;

// Failed passcode attempts, keyed by user and room. In memory: resets on restart.
const failures = new Map();

const activeFailures = (key) => {
  const entry = failures.get(key);
  if (entry && entry.resetAt <= Date.now()) {
    failures.delete(key);
    return null;
  }
  return entry;
};

const recordFailure = (key) => {
  const entry = activeFailures(key) || { count: 0, resetAt: Date.now() + WINDOW_MS };
  entry.count += 1;
  failures.set(key, entry);
  if (failures.size > 10000) [...failures.keys()].forEach(activeFailures);
};

const deny = (status, message) => ({ ok: false, status, message });

/**
 * Decide whether a user may enter a meeting. Used by both the REST join
 * endpoint and the socket join, so the rules cannot differ between them.
 */
const checkMeetingAccess = async (user, roomId, passcode) => {
  if (typeof roomId !== 'string' || !roomId) return deny(400, 'Room ID is required');

  const meeting = await db.meetings.findOne({ where: { roomId } });
  if (!meeting) return deny(404, 'Meeting not found');
  if (meeting.status === 'ended') return deny(410, 'This meeting has already ended.');

  const isHost = meeting.hostId === user.id;
  const required = (meeting.passcode || '').trim();
  if (isHost || !required) return { ok: true, meeting, isHost };

  const key = `${user.id}:${roomId}`;
  if (activeFailures(key)?.count >= MAX_FAILURES) {
    return deny(429, 'Too many incorrect passcodes. Try again in 15 minutes.');
  }

  const given = typeof passcode === 'string' ? passcode.trim() : '';
  if (!given) return deny(403, 'This meeting requires a passcode.');
  if (given !== required) {
    recordFailure(key);
    return deny(403, 'Incorrect passcode. Please try again.');
  }

  failures.delete(key);
  return { ok: true, meeting, isHost };
};

module.exports = { checkMeetingAccess, MAX_FAILURES };
