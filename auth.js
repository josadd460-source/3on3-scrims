// Password hashing + session helpers. Uses only Node's built-in crypto module
// (no bcrypt dependency) so this runs with zero npm installs.
const crypto = require('crypto');

const KEYLEN = 64;

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, KEYLEN).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, hash] = stored.split(':');
  const candidate = crypto.scryptSync(password, salt, KEYLEN);
  const stored_ = Buffer.from(hash, 'hex');
  if (candidate.length !== stored_.length) return false;
  return crypto.timingSafeEqual(candidate, stored_);
}

function newToken() {
  return crypto.randomBytes(24).toString('hex');
}

function newId() {
  return crypto.randomUUID();
}

function newInviteCode() {
  return crypto.randomBytes(4).toString('hex').toUpperCase();
}

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  header.split(';').forEach(part => {
    const idx = part.indexOf('=');
    if (idx === -1) return;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  });
  return out;
}

module.exports = { hashPassword, verifyPassword, newToken, newId, newInviteCode, parseCookies };
