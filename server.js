// Run It Back — 3on3 FreeStyle scrims finder.
// A real (small) full-stack app built with zero npm dependencies, using only
// Node's built-in http/fs/crypto modules. See README.md for why, and for
// deploy notes.
//
// NOTE: everything lives in one flat folder (no lib/ or public/ subfolders)
// on purpose — that matches uploading via GitHub's web "drag files in"
// uploader, which flattens folder structure. Static file serving below uses
// an explicit whitelist so server.js/store.js/auth.js/data.json (which can
// contain hashed passwords) are never served to the browser even though
// they sit in the same folder as index.html/style.css/app.js.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const store = require('./store');
const { parseCookies } = require('./auth');

store.load();

const PORT = process.env.PORT || 3000;

// Only these paths are servable as static files — nothing else in this
// folder (server.js, store.js, auth.js, data.json, package.json, README.md)
// is ever reachable over HTTP.
const STATIC_FILES = {
  '/': { file: 'index.html', type: 'text/html; charset=utf-8' },
  '/index.html': { file: 'index.html', type: 'text/html; charset=utf-8' },
  '/style.css': { file: 'style.css', type: 'text/css; charset=utf-8' },
  '/app.js': { file: 'app.js', type: 'text/javascript; charset=utf-8' },
};

function send(res, status, body, headers = {}) {
  res.writeHead(status, headers);
  res.end(body);
}

function sendJson(res, status, data, extraHeaders = {}) {
  send(res, status, JSON.stringify(data), Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, extraHeaders));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    let size = 0;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > 1e6) { reject(Object.assign(new Error('Payload too large'), { status: 413 })); req.destroy(); return; }
      data += chunk;
    });
    req.on('end', () => {
      if (!data) return resolve({});
      try { resolve(JSON.parse(data)); }
      catch (e) { reject(Object.assign(new Error('Invalid JSON body'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}

function getSessionUser(req) {
  const cookies = parseCookies(req.headers.cookie);
  return store.getUserByToken(cookies.sid);
}

function requireAuth(req, res) {
  const user = getSessionUser(req);
  if (!user) { sendJson(res, 401, { error: 'You need to be signed in.' }); return null; }
  return user;
}

// ---------------- simple router ----------------
const routes = [];
function route(method, pattern, handler) {
  const paramNames = [];
  const regex = new RegExp('^' + pattern.replace(/:[^/]+/g, m => { paramNames.push(m.slice(1)); return '([^/]+)'; }) + '$');
  routes.push({ method, regex, paramNames, handler });
}

function matchRoute(method, pathname) {
  for (const r of routes) {
    if (r.method !== method) continue;
    const m = r.regex.exec(pathname);
    if (!m) continue;
    const params = {};
    r.paramNames.forEach((name, i) => { params[name] = decodeURIComponent(m[i + 1]); });
    return { handler: r.handler, params };
  }
  return null;
}

// ---------------- auth routes ----------------

route('POST', '/api/signup', async (req, res) => {
  const body = await readJsonBody(req);
  const gamertag = (body.gamertag || '').trim();
  const password = body.password || '';
  const platform = body.platform || 'PC';
  if (gamertag.length < 2) return sendJson(res, 400, { error: 'Gamertag must be at least 2 characters.' });
  if (password.length < 4) return sendJson(res, 400, { error: 'Password must be at least 4 characters.' });
  try {
    const user = store.createUser({ gamertag, password, platform });
    const token = store.createSession(user.id);
    sendJson(res, 201, { user: store.publicUser(user) }, {
      'Set-Cookie': `sid=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${60 * 60 * 24 * 30}`,
    });
  } catch (e) {
    sendJson(res, e.status || 500, { error: e.message });
  }
});

route('POST', '/api/login', async (req, res) => {
  const body = await readJsonBody(req);
  const user = store.verifyLogin(body.gamertag || '', body.password || '');
  if (!user) return sendJson(res, 401, { error: 'Wrong gamertag or password.' });
  const token = store.createSession(user.id);
  sendJson(res, 200, { user: store.publicUser(user) }, {
    'Set-Cookie': `sid=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${60 * 60 * 24 * 30}`,
  });
});

route('POST', '/api/logout', async (req, res) => {
  const cookies = parseCookies(req.headers.cookie);
  if (cookies.sid) store.destroySession(cookies.sid);
  sendJson(res, 200, { ok: true }, { 'Set-Cookie': 'sid=; HttpOnly; Path=/; Max-Age=0' });
});

route('GET', '/api/me', async (req, res) => {
  const user = getSessionUser(req);
  sendJson(res, 200, { user: store.publicUser(user) });
});

// ---------------- room routes ----------------

route('GET', '/api/rooms', async (req, res, params, query) => {
  const rooms = store.listPublicRooms({
    type: query.get('type') || undefined,
    platform: query.get('platform') || undefined,
    streamerOnly: query.get('streamerOnly') === '1',
    search: query.get('search') || undefined,
  });
  sendJson(res, 200, { rooms });
});

route('POST', '/api/rooms', async (req, res) => {
  const user = requireAuth(req, res);
  if (!user) return;
  const body = await readJsonBody(req);
  try {
    const room = store.createRoom(body, user);
    sendJson(res, 201, { room: store.roomDetail(room, user.id) });
  } catch (e) {
    sendJson(res, e.status || 500, { error: e.message });
  }
});

route('GET', '/api/rooms/by-code/:code', async (req, res, params) => {
  const room = store.findRoomByCode(params.code);
  if (!room) return sendJson(res, 404, { error: 'No room found with that invite code.' });
  const user = getSessionUser(req);
  sendJson(res, 200, { room: store.roomDetail(room, user && user.id) });
});

route('GET', '/api/rooms/:id', async (req, res, params, query) => {
  const room = store.getRoom(params.id);
  if (!room || room.closed) return sendJson(res, 404, { error: 'Room not found.' });
  const user = getSessionUser(req);
  const code = query.get('code');
  if (!store.canView(room, user && user.id, code)) {
    return sendJson(res, 403, { error: 'This is a private room. You need the invite code.' });
  }
  sendJson(res, 200, { room: store.roomDetail(room, user && user.id) });
});

function hostAction(handler) {
  return async (req, res, params) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const room = store.getRoom(params.id);
    if (!room || room.closed) return sendJson(res, 404, { error: 'Room not found.' });
    if (room.hostId !== user.id) return sendJson(res, 403, { error: 'Only the host can do that.' });
    try {
      await handler(req, res, room, user);
    } catch (e) {
      sendJson(res, e.status || 500, { error: e.message });
    }
  };
}

route('POST', '/api/rooms/:id/queue', async (req, res, params) => {
  const user = requireAuth(req, res);
  if (!user) return;
  const room = store.getRoom(params.id);
  if (!room || room.closed) return sendJson(res, 404, { error: 'Room not found.' });
  const body = await readJsonBody(req);
  try {
    const squad = store.joinQueue(room, user, body);
    sendJson(res, 201, { squad, room: store.roomDetail(room, user.id) });
  } catch (e) {
    sendJson(res, e.status || 500, { error: e.message });
  }
});

route('POST', '/api/rooms/:id/court/add', hostAction(async (req, res, room, user) => {
  const body = await readJsonBody(req);
  store.addToCourt(room, body.squadId);
  sendJson(res, 200, { room: store.roomDetail(room, user.id) });
}));

route('POST', '/api/rooms/:id/court/kick', hostAction(async (req, res, room, user) => {
  store.kickCourt(room);
  sendJson(res, 200, { room: store.roomDetail(room, user.id) });
}));

route('POST', '/api/rooms/:id/court/report', hostAction(async (req, res, room, user) => {
  store.reportResult(room);
  sendJson(res, 200, { room: store.roomDetail(room, user.id) });
}));

route('POST', '/api/rooms/:id/live', hostAction(async (req, res, room, user) => {
  const body = await readJsonBody(req);
  store.setLive(room, body.isLive);
  sendJson(res, 200, { room: store.roomDetail(room, user.id) });
}));

route('POST', '/api/rooms/:id/chat', async (req, res, params) => {
  const user = requireAuth(req, res);
  if (!user) return;
  const room = store.getRoom(params.id);
  if (!room || room.closed) return sendJson(res, 404, { error: 'Room not found.' });
  const body = await readJsonBody(req);
  try {
    store.addChatMessage(room, user, body.text);
    sendJson(res, 200, { room: store.roomDetail(room, user.id) });
  } catch (e) {
    sendJson(res, e.status || 500, { error: e.message });
  }
});

// ---------------- static files (whitelist only, see note at top) ----------------

function serveStatic(req, res, pathname) {
  const entry = STATIC_FILES[pathname];
  if (!entry) return send(res, 404, 'Not found');
  fs.readFile(path.join(__dirname, entry.file), (err, data) => {
    if (err) return send(res, 404, 'Not found');
    send(res, 200, data, { 'Content-Type': entry.type });
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const match = matchRoute(req.method, url.pathname);
    if (match) {
      await match.handler(req, res, match.params, url.searchParams);
      return;
    }
    if (req.method === 'GET') return serveStatic(req, res, url.pathname);
    sendJson(res, 404, { error: 'Not found' });
  } catch (e) {
    console.error(e);
    if (!res.headersSent) sendJson(res, e.status || 500, { error: e.message || 'Server error' });
  }
});

server.listen(PORT, () => {
  console.log(`Run It Back running on port ${PORT}`);
});
