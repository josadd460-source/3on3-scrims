(function () {
  'use strict';

  // ---------------- api helper ----------------
  async function api(path, opts = {}) {
    const res = await fetch(path, Object.assign({
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
    }, opts));
    let body = {};
    try { body = await res.json(); } catch (e) { /* no body */ }
    if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
    return body;
  }

  function showToast(message, isError) {
    const el = document.getElementById('toast') || (() => {
      const t = document.createElement('div');
      t.id = 'toast';
      t.className = 'toast';
      document.body.appendChild(t);
      return t;
    })();
    el.textContent = message;
    el.className = 'toast show' + (isError ? ' error' : '');
    clearTimeout(el._hideTimer);
    el._hideTimer = setTimeout(() => { el.className = 'toast'; }, 3200);
  }

  // ---------------- state ----------------
  let currentUser = null;
  let currentRoomId = null;
  let currentRoomCode = null;
  let pollTimer = null;

  const posLabel = { SH: 'Shooter', SL: 'Slasher', BG: 'Big' };

  // ---------------- auth ----------------
  const authOverlay = document.getElementById('authOverlay');
  const authForm = document.getElementById('authForm');
  const authSlot = document.getElementById('authSlot');
  const platformField = document.getElementById('platformField');
  let authMode = 'signup';

  function renderAuthSlot() {
    if (currentUser) {
      const initials = currentUser.gamertag.slice(0, 2).toUpperCase();
      authSlot.innerHTML = `
        <div class="user-chip" id="userChip">
          <div class="avatar">${escapeHtml(initials)}</div>
          <span>${escapeHtml(currentUser.gamertag)}</span>
          <span class="plat-tag">${escapeHtml(currentUser.platform)}</span>
        </div>`;
      document.getElementById('userChip').addEventListener('click', async () => {
        if (confirm('Log out?')) {
          await api('/api/logout', { method: 'POST' });
          currentUser = null;
          renderAuthSlot();
          document.getElementById('createRoomBtn').style.display = 'none';
          showToast('Logged out.');
        }
      });
      document.getElementById('createRoomBtn').style.display = '';
    } else {
      authSlot.innerHTML = `<button class="auth-btn" id="signUpBtn">Sign Up</button>`;
      document.getElementById('signUpBtn').addEventListener('click', () => openAuthModal('signup'));
      document.getElementById('createRoomBtn').style.display = 'none';
    }
  }

  function openAuthModal(mode) {
    authMode = mode;
    document.querySelectorAll('.auth-tabs button').forEach(b => b.classList.toggle('active', b.dataset.mode === mode));
    document.getElementById('authHeading').textContent = mode === 'signup' ? 'Create your account' : 'Welcome back';
    document.getElementById('authSubmit').textContent = mode === 'signup' ? 'Sign Up' : 'Log In';
    platformField.style.display = mode === 'signup' ? '' : 'none';
    document.getElementById('errGamertag').style.display = 'none';
    document.getElementById('errPassword').style.display = 'none';
    authOverlay.classList.add('open');
  }
  function closeAuthModal() { authOverlay.classList.remove('open'); authForm.reset(); }

  document.getElementById('authClose').addEventListener('click', closeAuthModal);
  authOverlay.addEventListener('click', e => { if (e.target === authOverlay) closeAuthModal(); });
  document.querySelectorAll('.auth-tabs button').forEach(btn => btn.addEventListener('click', () => openAuthModal(btn.dataset.mode)));

  authForm.addEventListener('submit', async e => {
    e.preventDefault();
    const gamertag = document.getElementById('fieldGamertag').value.trim();
    const password = document.getElementById('fieldPassword').value;
    const platform = document.getElementById('fieldPlatform').value;

    let ok = true;
    const errG = document.getElementById('errGamertag');
    const errP = document.getElementById('errPassword');
    if (gamertag.length < 2) { errG.textContent = 'Enter at least 2 characters.'; errG.style.display = 'block'; ok = false; } else errG.style.display = 'none';
    if (password.length < 4) { errP.textContent = 'At least 4 characters.'; errP.style.display = 'block'; ok = false; } else errP.style.display = 'none';
    if (!ok) return;

    try {
      const path = authMode === 'signup' ? '/api/signup' : '/api/login';
      const payload = authMode === 'signup' ? { gamertag, password, platform } : { gamertag, password };
      const { user } = await api(path, { method: 'POST', body: JSON.stringify(payload) });
      currentUser = user;
      renderAuthSlot();
      closeAuthModal();
      showToast(authMode === 'signup' ? `Welcome, ${user.gamertag}!` : `Welcome back, ${user.gamertag}!`);
      if (currentRoomId) refreshRoom();
    } catch (err) {
      const target = err.message.toLowerCase().includes('password') || err.message.toLowerCase().includes('wrong') ? errP : errG;
      target.textContent = err.message;
      target.style.display = 'block';
    }
  });

  async function refreshMe() {
    const { user } = await api('/api/me');
    currentUser = user;
    renderAuthSlot();
  }

  // ---------------- view switching ----------------
  function showView(view) {
    document.getElementById('view-browse').style.display = view === 'browse' ? '' : 'none';
    document.getElementById('view-room').style.display = view === 'room' ? '' : 'none';
    document.querySelectorAll('nav.tabs button').forEach(b => b.classList.toggle('active', b.dataset.view === view));
    if (view === 'browse') stopPolling();
  }

  document.querySelector('[data-view="browse"]').addEventListener('click', () => { showView('browse'); loadRooms(); });
  document.getElementById('roomTabBtn').addEventListener('click', () => showView('room'));
  document.getElementById('brandHome').addEventListener('click', () => { showView('browse'); loadRooms(); });

  // ---------------- browse ----------------
  const roomGrid = document.getElementById('roomGrid');

  function debounce(fn, ms) { let t; return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); }; }

  async function loadRooms() {
    const params = new URLSearchParams();
    const search = document.getElementById('searchInput').value.trim();
    const platform = document.getElementById('platformFilter').value;
    const type = document.getElementById('typeFilter').value;
    const streamerOnly = document.getElementById('streamerOnlyFilter').checked;
    if (search) params.set('search', search);
    if (platform) params.set('platform', platform);
    if (type) params.set('type', type);
    if (streamerOnly) params.set('streamerOnly', '1');

    try {
      const { rooms } = await api('/api/rooms?' + params.toString());
      renderRoomGrid(rooms);
    } catch (err) {
      roomGrid.innerHTML = `<div class="empty-note">Couldn't load rooms: ${escapeHtml(err.message)}</div>`;
    }
  }

  function renderRoomGrid(rooms) {
    if (rooms.length === 0) {
      roomGrid.innerHTML = `<div class="empty-note">No public scrims match those filters yet. Be the first — create a room!</div>`;
      return;
    }
    roomGrid.innerHTML = rooms.map(r => `
      <div class="room-card ${r.isLive && r.twitchUrl ? 'streamer' : ''}" data-id="${r.id}">
        <div class="top-row">
          <div>
            <h3>${escapeHtml(r.name)}</h3>
            <div class="host-line">hosted by <b style="color:var(--text);">${escapeHtml(r.hostName)}</b></div>
          </div>
          ${r.isLive && r.twitchUrl ? '<span class="live-badge"><span class="live-dot"></span>LIVE</span>' : ''}
        </div>
        <div class="tag-row">
          <span class="chip ${r.type}">${escapeHtml(r.typeLabel)}</span>
          <span class="chip plat">${r.crossplay ? 'Crossplay' : escapeHtml(r.platform)}</span>
        </div>
        <div class="meta-row">
          <span>${r.queueCount} squad${r.queueCount === 1 ? '' : 's'} waiting${r.hasCourtSquad ? ' · court in use' : ' · court open'}</span>
          ${r.twitchUrl ? `<a class="twitch-link" href="${escapeAttr(r.twitchUrl)}" target="_blank" rel="noopener" onclick="event.stopPropagation()">↗ Twitch</a>` : ''}
        </div>
        <div class="join-btn">View Room</div>
      </div>
    `).join('');
    roomGrid.querySelectorAll('.room-card').forEach(card => {
      card.addEventListener('click', () => openRoom(card.dataset.id, null));
    });
  }

  document.getElementById('searchInput').addEventListener('input', debounce(loadRooms, 300));
  document.getElementById('platformFilter').addEventListener('change', loadRooms);
  document.getElementById('typeFilter').addEventListener('change', loadRooms);
  document.getElementById('streamerOnlyFilter').addEventListener('change', loadRooms);

  document.getElementById('joinByCodeBtn').addEventListener('click', async () => {
    const code = document.getElementById('privateCodeInput').value.trim();
    if (!code) return showToast('Enter an invite code first.', true);
    try {
      const { room } = await api('/api/rooms/by-code/' + encodeURIComponent(code));
      openRoom(room.id, code);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // ---------------- create room ----------------
  const createOverlay = document.getElementById('createOverlay');
  document.getElementById('createRoomBtn').addEventListener('click', () => {
    if (!currentUser) return openAuthModal('signup');
    createOverlay.classList.add('open');
  });
  document.getElementById('createClose').addEventListener('click', () => createOverlay.classList.remove('open'));
  createOverlay.addEventListener('click', e => { if (e.target === createOverlay) createOverlay.classList.remove('open'); });

  document.getElementById('createForm').addEventListener('submit', async e => {
    e.preventDefault();
    const name = document.getElementById('cName').value.trim();
    const errName = document.getElementById('errCName');
    if (name.length < 3) { errName.textContent = 'Give it a real name (3+ chars).'; errName.style.display = 'block'; return; }
    errName.style.display = 'none';

    const payload = {
      name,
      type: document.getElementById('cType').value,
      platform: document.getElementById('cPlatform').value,
      crossplay: document.getElementById('cCrossplay').checked,
      twitchUrl: document.getElementById('cTwitch').value.trim() || null,
      visibility: document.getElementById('cVisibility').value,
    };
    try {
      const { room } = await api('/api/rooms', { method: 'POST', body: JSON.stringify(payload) });
      createOverlay.classList.remove('open');
      document.getElementById('createForm').reset();
      showToast(room.visibility === 'private' ? `Room created! Invite code: ${room.inviteCode}` : 'Room created!');
      openRoom(room.id, room.inviteCode);
    } catch (err) {
      errName.textContent = err.message;
      errName.style.display = 'block';
    }
  });

  // ---------------- room view ----------------
  function stopPolling() { if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } }

  async function openRoom(id, code) {
    currentRoomId = id;
    currentRoomCode = code || null;
    document.getElementById('roomTabBtn').style.display = '';
    showView('room');
    await refreshRoom();
    stopPolling();
    pollTimer = setInterval(refreshRoom, 2500);
  }

  async function refreshRoom() {
    if (!currentRoomId) return;
    try {
      const qs = currentRoomCode ? '?code=' + encodeURIComponent(currentRoomCode) : '';
      const { room } = await api('/api/rooms/' + currentRoomId + qs);
      renderRoom(room);
    } catch (err) {
      stopPolling();
      showToast(err.message, true);
      showView('browse');
      loadRooms();
    }
  }

  function extractTwitchChannel(url) {
    if (!url) return null;
    const m = url.match(/twitch\.tv\/([a-zA-Z0-9_]+)/i);
    return m ? m[1] : null;
  }

  function renderRoom(room) {
    document.body.classList.toggle('is-host', !!room.isHost);
    document.getElementById('roomName').textContent = room.name;
    document.getElementById('roomSub').innerHTML = `Hosted by <b style="color:var(--text);">${escapeHtml(room.hostName)}</b> · ${escapeHtml(room.typeLabel)} · ${room.crossplay ? 'Crossplay on' : escapeHtml(room.platform) + ' only'}`;

    document.getElementById('roomTags').innerHTML = `
      <span class="chip ${room.type}">${escapeHtml(room.typeLabel)}</span>
      ${room.crossplay ? '<span class="chip xplay">Crossplay</span>' : `<span class="chip plat">${escapeHtml(room.platform)}</span>`}
      ${room.visibility === 'private' ? '<span class="chip plat">Private</span>' : ''}
    `;

    const streamBox = document.getElementById('streamBox');
    const channel = extractTwitchChannel(room.twitchUrl);
    if (channel) {
      const parent = location.hostname || 'localhost';
      streamBox.innerHTML = `
        <div class="stream-box" style="padding:0;">
          <iframe src="https://player.twitch.tv/?channel=${encodeURIComponent(channel)}&parent=${encodeURIComponent(parent)}&muted=true" allowfullscreen></iframe>
        </div>
        <div style="margin-top:8px; text-align:right;">
          <a class="twitch-link" href="${escapeAttr(room.twitchUrl)}" target="_blank" rel="noopener">↗ Watch on Twitch (twitch.tv/${escapeHtml(channel)})</a>
        </div>`;
    } else {
      streamBox.innerHTML = `
        <div class="stream-box">
          <div class="play">►</div>
          <div class="stream-label">No Twitch link set for this room</div>
        </div>`;
    }

    const liveRow = document.getElementById('liveToggleRow');
    if (room.isHost && room.twitchUrl) {
      liveRow.style.display = 'flex';
      const sw = document.getElementById('liveSwitch');
      sw.classList.toggle('on', !!room.isLive);
    } else {
      liveRow.style.display = 'none';
    }

    // court
    const row = document.getElementById('courtRow');
    const left = room.court.squad ? `
      <div class="team-slot">
        <div class="crown">👑 On the court</div>
        <div class="squad-name">${escapeHtml(room.court.squad.name)}</div>
        ${room.court.squad.players.map(playerRowHtml).join('')}
      </div>` : `<div class="team-slot empty">Court is open</div>`;
    row.innerHTML = `${left}<div class="vs-emblem">VS</div><div class="team-slot empty">Host adds next challenger</div>`;

    document.getElementById('courtControls').style.display = room.isHost ? 'flex' : 'none';
    document.getElementById('kickBtn').disabled = !room.court.squad;
    document.getElementById('reportBtn').disabled = !room.court.squad || room.court.resultReported;
    document.getElementById('resultFlag').style.display = room.court.resultReported ? 'inline' : 'none';

    // info
    document.getElementById('roomInfoList').innerHTML = `
      <div class="row"><span>Type</span><b>${escapeHtml(room.typeLabel)}</b></div>
      <div class="row"><span>Platform</span><b>${room.crossplay ? 'Crossplay (PC / PS / Xbox)' : escapeHtml(room.platform)}</b></div>
      <div class="row"><span>Visibility</span><b>${room.visibility === 'private' ? 'Private' : 'Public'}</b></div>
      <div class="row"><span>Squads waiting</span><b>${room.queue.length}</b></div>
      ${room.twitchUrl ? `<div class="row"><span>Twitch</span><a class="twitch-link" href="${escapeAttr(room.twitchUrl)}" target="_blank" rel="noopener">↗ open</a></div>` : ''}
      ${room.isHost && room.inviteCode ? `<div class="row"><span>Invite code</span><b class="invite-code">${escapeHtml(room.inviteCode)}</b></div>` : ''}
    `;

    // queue
    const queueList = document.getElementById('queueList');
    if (room.queue.length === 0) {
      queueList.innerHTML = `<div class="empty-note" style="padding:14px 0;">No squads waiting right now.</div>`;
    } else {
      queueList.innerHTML = room.queue.map((s, i) => `
        <div class="queue-row">
          <div class="queue-pos">${i + 1}</div>
          <div class="queue-info">
            <div class="squad-name">${escapeHtml(s.name)}</div>
            <div class="players">${s.players.map(p => `<span class="pos-badge ${p.pos}" style="width:16px;height:16px;font-size:8px;">${p.pos}</span> ${escapeHtml(p.name)}`).join(' ')}</div>
          </div>
          <div class="queue-meta">waiting ${timeAgo(s.joinedAt)}</div>
          <button class="btn btn-add host-only" ${room.court.squad ? 'disabled' : ''} data-squad-id="${s.id}">Add to court</button>
        </div>
      `).join('');
      queueList.querySelectorAll('.btn-add').forEach(btn => {
        btn.addEventListener('click', async () => {
          try {
            await api('/api/rooms/' + room.id + '/court/add', { method: 'POST', body: JSON.stringify({ squadId: btn.dataset.squadId }) });
            refreshRoom();
          } catch (err) { showToast(err.message, true); }
        });
      });
    }

    // chat
    renderChat(room.chat);
  }

  function playerRowHtml(p) {
    return `<div class="player-row"><span class="pos-badge ${p.pos}">${p.pos}</span>${escapeHtml(p.name)}</div>`;
  }

  function timeAgo(ts) {
    const s = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (s < 60) return 'just now';
    const m = Math.floor(s / 60);
    return `${m}m`;
  }

  let lastChatCount = -1;
  function renderChat(messages) {
    if (messages.length === lastChatCount) return; // avoid janky re-scroll if nothing new
    lastChatCount = messages.length;
    const wrap = document.getElementById('chatMessages');
    wrap.innerHTML = messages.map(m => {
      if (m.system) return `<div class="msg system">${escapeHtml(m.text)}</div>`;
      const hostClass = currentUser && m.userId === currentUser.id ? '' : '';
      return `<div class="msg"><span class="who">${escapeHtml(m.name)}</span>${escapeHtml(m.text)}</div>`;
    }).join('');
    wrap.scrollTop = wrap.scrollHeight;
  }

  document.getElementById('chatSend').addEventListener('click', sendChat);
  document.getElementById('chatInput').addEventListener('keydown', e => { if (e.key === 'Enter') sendChat(); });
  async function sendChat() {
    if (!currentUser) return openAuthModal('signup');
    const input = document.getElementById('chatInput');
    const val = input.value.trim();
    if (!val) return;
    input.value = '';
    try {
      await api('/api/rooms/' + currentRoomId + '/chat', { method: 'POST', body: JSON.stringify({ text: val }) });
      refreshRoom();
    } catch (err) { showToast(err.message, true); }
  }

  document.getElementById('kickBtn').addEventListener('click', async () => {
    try { await api('/api/rooms/' + currentRoomId + '/court/kick', { method: 'POST' }); refreshRoom(); }
    catch (err) { showToast(err.message, true); }
  });
  document.getElementById('reportBtn').addEventListener('click', async () => {
    try { await api('/api/rooms/' + currentRoomId + '/court/report', { method: 'POST' }); refreshRoom(); }
    catch (err) { showToast(err.message, true); }
  });
  document.getElementById('liveSwitch').addEventListener('click', async () => {
    const goingLive = !document.getElementById('liveSwitch').classList.contains('on');
    try { await api('/api/rooms/' + currentRoomId + '/live', { method: 'POST', body: JSON.stringify({ isLive: goingLive }) }); refreshRoom(); }
    catch (err) { showToast(err.message, true); }
  });

  // ---------------- join queue modal ----------------
  const queueOverlay = document.getElementById('queueOverlay');
  document.getElementById('joinQueueBtn').addEventListener('click', () => {
    if (!currentUser) return openAuthModal('signup');
    document.getElementById('qP1Name').value = currentUser.gamertag;
    queueOverlay.classList.add('open');
  });
  document.getElementById('queueClose').addEventListener('click', () => queueOverlay.classList.remove('open'));
  queueOverlay.addEventListener('click', e => { if (e.target === queueOverlay) queueOverlay.classList.remove('open'); });

  document.getElementById('queueForm').addEventListener('submit', async e => {
    e.preventDefault();
    const squadName = document.getElementById('qSquadName').value.trim();
    const errSquad = document.getElementById('errSquadName');
    if (squadName.length < 2) { errSquad.textContent = 'Give your squad a name.'; errSquad.style.display = 'block'; return; }
    errSquad.style.display = 'none';

    const players = [1, 2, 3].map(i => ({
      name: document.getElementById('qP' + i + 'Name').value.trim(),
      pos: document.getElementById('qP' + i + 'Pos').value,
    })).filter(p => p.name);

    try {
      await api('/api/rooms/' + currentRoomId + '/queue', { method: 'POST', body: JSON.stringify({ squadName, players }) });
      queueOverlay.classList.remove('open');
      document.getElementById('queueForm').reset();
      showToast('You\'re in line!');
      refreshRoom();
    } catch (err) {
      errSquad.textContent = err.message;
      errSquad.style.display = 'block';
    }
  });

  // ---------------- utils ----------------
  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function escapeAttr(str) { return escapeHtml(str); }

  // ---------------- init ----------------
  refreshMe().then(loadRooms);
})();
