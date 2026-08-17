// In-memory data store, snapshotted to a JSON file on every write so data
// survives a restart (but not a fresh deploy on a host with an ephemeral
// filesystem — see README). No database dependency required.
const fs = require('fs');
const path = require('path');
const { hashPassword, verifyPassword, newId, newInviteCode } = require('./auth');

const DATA_FILE = path.join(__dirname, '..', 'data.json');

let state = {
  users: {},      // id -> { id, gamertag, gamertagLower, platform, passwordHash, createdAt }
  sessions: {},    // token -> userId
  rooms: {},       // id -> room object
};

function load() {
  try {
    if (fs.existsSync(DATA_FILE)) {
      const raw = fs.readFileSync(DATA_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      state = Object.assign({ users: {}, sessions: {}, rooms: {} }, parsed);
      console.log(`[store] loaded ${Object.keys(state.users).length} users, ${Object.keys(state.rooms).length} rooms from disk`);
    }
  } catch (e) {
    console.warn('[store] could not load data.json, starting fresh:', e.message);
  }
}

let saveTimer = null;
function persist() {
  // Debounce writes slightly so a burst of requests doesn't hammer disk.
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      fs.writeFileSync(DATA_FILE, JSON.stringify(state, null, 2));
    } catch (e) {
      console.warn('[store] failed to persist:', e.message);
    }
  }, 50);
}

// ---------------- users / auth ----------------

function createUser({ gamertag, password, platform }) {
  const gamertagLower = gamertag.toLowerCase();
  const exists = Object.values(state.users).some(u => u.gamertagLower === gamertagLower);
  if (exists) {
    const err = new Error('That gamertag is already taken.');
    err.status = 409;
    throw err;
  }
  const user = {
    id: newId(),
    gamertag,
    gamertagLower,
    platform: platform || 'PC',
    passwordHash: hashPassword(password),
    createdAt: Date.now(),
  };
  state.users[user.id] = user;
  persist();
  return user;
}

function findUserByGamertag(gamertag) {
  const lower = (gamertag || '').toLowerCase();
  return Object.values(state.users).find(u => u.gamertagLower === lower) || null;
}

function verifyLogin(gamertag, password) {
  const user = findUserByGamertag(gamertag);
  if (!user) return null;
  if (!verifyPassword(password, user.passwordHash)) return null;
  return user;
}

function createSession(userId) {
  const { newToken } = require('./auth');
  const token = newToken();
  state.sessions[token] = userId;
  persist();
  return token;
}

function destroySession(token) {
  delete state.sessions[token];
  persist();
}

function getUserByToken(token) {
  if (!token) return null;
  const userId = state.sessions[token];
  if (!userId) return null;
  return state.users[userId] || null;
}

function publicUser(user) {
  if (!user) return null;
  return { id: user.id, gamertag: user.gamertag, platform: user.platform };
}

// ---------------- rooms ----------------

const TYPE_LABELS = { casual: 'Casual', ranked: 'Ranked Practice', challenge: 'Streamer Challenge' };

function createRoom({ name, type, platform, crossplay, visibility, twitchUrl }, host) {
  if (!name || !name.trim()) { const e = new Error('Room name is required.'); e.status = 400; throw e; }
  if (!TYPE_LABELS[type]) type = 'casual';
  if (!['public', 'private'].includes(visibility)) visibility = 'public';

  const room = {
    id: newId(),
    name: name.trim().slice(0, 60),
    type,
    typeLabel: TYPE_LABELS[type],
    platform: platform || 'PC',
    crossplay: !!crossplay,
    visibility,
    inviteCode: visibility === 'private' ? newInviteCode() : null,
    twitchUrl: twitchUrl ? twitchUrl.trim().slice(0, 200) : null,
    isLive: false,
    hostId: host.id,
    hostName: host.gamertag,
    createdAt: Date.now(),
    closed: false,
    court: { squad: null, resultReported: false },
    queue: [],
    chat: [],
  };
  state.rooms[room.id] = room;
  addSystemMessage(room, `Room created by ${host.gamertag}.`);
  persist();
  return room;
}

function listPublicRooms({ type, platform, streamerOnly, search } = {}) {
  return Object.values(state.rooms)
    .filter(r => r.visibility === 'public' && !r.closed)
    .filter(r => !type || r.type === type)
    .filter(r => !platform || r.platform === platform || r.crossplay)
    .filter(r => !streamerOnly || !!r.twitchUrl)
    .filter(r => !search || r.name.toLowerCase().includes(search.toLowerCase()) || r.hostName.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => {
      // live streamer rooms first, then most recently created
      const liveA = a.isLive && a.twitchUrl ? 1 : 0;
      const liveB = b.isLive && b.twitchUrl ? 1 : 0;
      if (liveA !== liveB) return liveB - liveA;
      return b.createdAt - a.createdAt;
    })
    .map(roomSummary);
}

function roomSummary(r) {
  return {
    id: r.id, name: r.name, type: r.type, typeLabel: r.typeLabel,
    platform: r.platform, crossplay: r.crossplay, visibility: r.visibility,
    twitchUrl: r.twitchUrl, isLive: r.isLive, hostName: r.hostName,
    queueCount: r.queue.length, hasCourtSquad: !!r.court.squad,
    createdAt: r.createdAt,
  };
}

function getRoom(id) {
  return state.rooms[id] || null;
}

function findRoomByCode(code) {
  const upper = (code || '').toUpperCase();
  if (!upper) return null;
  return Object.values(state.rooms).find(r => !r.closed && r.inviteCode === upper) || null;
}

function roomDetail(r, requesterId) {
  const isHost = requesterId && requesterId === r.hostId;
  return {
    id: r.id, name: r.name, type: r.type, typeLabel: r.typeLabel,
    platform: r.platform, crossplay: r.crossplay, visibility: r.visibility,
    inviteCode: isHost ? r.inviteCode : undefined,
    twitchUrl: r.twitchUrl, isLive: r.isLive,
    hostId: r.hostId, hostName: r.hostName,
    isHost, createdAt: r.createdAt, closed: r.closed,
    court: r.court,
    queue: r.queue,
    chat: r.chat.slice(-100),
  };
}

function canView(r, requesterId, code) {
  if (r.visibility === 'public') return true;
  if (requesterId && requesterId === r.hostId) return true;
  if (code && r.inviteCode && code.toUpperCase() === r.inviteCode) return true;
  return false;
}

function addSystemMessage(room, text) {
  room.chat.push({ id: newId(), userId: null, name: 'Room', text, ts: Date.now(), system: true });
}

function addChatMessage(room, user, text) {
  const clean = (text || '').trim().slice(0, 300);
  if (!clean) { const e = new Error('Message cannot be empty.'); e.status = 400; throw e; }
  const msg = { id: newId(), userId: user.id, name: user.gamertag, text: clean, ts: Date.now(), system: false };
  room.chat.push(msg);
  persist();
  return msg;
}

function joinQueue(room, user, { squadName, players }) {
  if (!squadName || !squadName.trim()) { const e = new Error('Squad name is required.'); e.status = 400; throw e; }
  let list = Array.isArray(players) ? players.filter(p => p && p.name && p.name.trim()) : [];
  if (list.length === 0) list = [{ name: user.gamertag, pos: 'SH' }];
  list = list.slice(0, 3).map(p => ({
    name: String(p.name).trim().slice(0, 24),
    pos: ['SH', 'SL', 'BG'].includes(p.pos) ? p.pos : 'SH',
  }));
  const squad = {
    id: newId(), name: squadName.trim().slice(0, 40), players: list,
    submittedBy: user.id, joinedAt: Date.now(),
  };
  room.queue.push(squad);
  addSystemMessage(room, `${squad.name} joined the line.`);
  persist();
  return squad;
}

function addToCourt(room, squadId) {
  if (room.court.squad) { const e = new Error('Kick the current squad before adding a new one.'); e.status = 400; throw e; }
  const idx = room.queue.findIndex(s => s.id === squadId);
  if (idx === -1) { const e = new Error('Squad not found in queue.'); e.status = 404; throw e; }
  const [squad] = room.queue.splice(idx, 1);
  room.court.squad = squad;
  room.court.resultReported = false;
  addSystemMessage(room, `${squad.name} has taken the court!`);
  persist();
  return room.court;
}

function kickCourt(room) {
  if (!room.court.squad) { const e = new Error('Nobody is on the court.'); e.status = 400; throw e; }
  addSystemMessage(room, `${room.court.squad.name} was kicked from the court by the host.`);
  room.court.squad = null;
  room.court.resultReported = false;
  persist();
  return room.court;
}

function reportResult(room) {
  if (!room.court.squad) { const e = new Error('Nobody is on the court.'); e.status = 400; throw e; }
  room.court.resultReported = true;
  addSystemMessage(room, `Result reported for ${room.court.squad.name}'s match — host will kick when ready.`);
  persist();
  return room.court;
}

function setLive(room, isLive) {
  room.isLive = !!isLive;
  addSystemMessage(room, room.isLive ? `${room.hostName} is now live!` : `${room.hostName} went offline.`);
  persist();
  return room;
}

module.exports = {
  load, persist,
  createUser, findUserByGamertag, verifyLogin, createSession, destroySession, getUserByToken, publicUser,
  createRoom, listPublicRooms, roomSummary, getRoom, findRoomByCode, roomDetail, canView,
  addChatMessage, joinQueue, addToCourt, kickCourt, reportResult, setLive,
};
