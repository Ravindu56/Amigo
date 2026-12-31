// PostgreSQL compares text case-sensitively, so store and look up one form
const normalizeEmail = (email) =>
  typeof email === 'string' ? email.trim().toLowerCase() : '';

module.exports = normalizeEmail;
