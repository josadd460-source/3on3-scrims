# Run It Back — 3on3 FreeStyle Scrims

A real, working scrims-finder site for 3on3 FreeStyle: Rebound. Accounts,
public/private rooms, a host-controlled court + "next in line" queue, live
chat, and Twitch links/embeds for streamer rooms — all backed by a real
server, not mocked data.

## Everything is flat, on purpose

All the code sits directly in this one folder — no `lib/` or `public/`
subfolders. That's deliberate: GitHub's web "drag files in" uploader
flattens folder structure, so a flat layout is what actually survives
being uploaded that way. `server.js` only ever serves `index.html`,
`style.css`, and `app.js` to the browser (via an explicit whitelist) —
`server.js`, `store.js`, `auth.js`, `package.json`, and `data.json` stay
server-side even though they're sitting in the same folder.

## Why zero npm dependencies

Built and tested entirely with Node's built-in modules (`http`, `crypto`,
`fs`) — no Express, no database driver, no install step to go wrong. That's
also what let this actually get run and tested end-to-end (signup, rooms,
queue, host controls, chat, private invite codes, and a real headless
browser click-through) before being handed to you.

## What's real

- **Accounts** — gamertag + password (hashed with scrypt, not plaintext) +
  platform. Sessions are httpOnly cookies.
- **Rooms** — create public (listed on Browse Scrims) or private
  (invite-code only) rooms. Casual / Ranked Practice / Streamer Challenge
  tags, platform + crossplay toggle, optional Twitch link.
- **Streamer rooms** — paste a `twitch.tv/yourname` link and the room page
  embeds the real live Twitch player (Twitch's public embed, no API key
  needed) plus a "Watch on Twitch" link. Host can flag the room live/offline.
- **Queue & court** — squads (1-3 players, each tagged Shooter/Slasher/Big)
  join the line. Only the host can Add any squad to the court or Kick
  whoever's on it, in whatever order — no auto-rotation.
- **Chat** — persisted per room, with system messages for queue/court
  events alongside real messages from signed-in users.
- **Private rooms** — get a 6-character invite code at creation; anyone
  with the code (or a direct link) can view and join without the room
  being publicly listed.

## What's simplified (by design, for this pass)

- **No in-game matchmaking API** — 3on3 FreeStyle doesn't expose one, so
  joining a match still means: get matched here, then meet up in-game.
- **No solo auto-teaming yet** — a "squad" is submitted as a full unit
  right now. Auto-grouping solo queuers into balanced 3-stacks is a
  natural next feature.
- **Live updates are polling, not websockets** — the room page re-fetches
  every 2.5s. Feels live enough for this, upgradeable to Socket.io later.
- **Storage is a JSON file, not a database** — see the Render section below.

## Run it locally

```
npm start
```

Then open http://localhost:3000. Sign up as a "host," create a room, then
open the same URL in a private/incognito window and sign up as a second
user to see the queue and chat update from both sides.

## Deploy to Render

1. Push this folder's contents to a GitHub repo (root of the repo, not a
   subfolder — matches how you already have it).
2. In Render: **New +** → **Web Service** → connect the repo.
3. Build command: `npm install`
4. Start command: `npm start`
5. Deploy.

### Important: persistence on Render

Data is stored in `data.json` on disk. Render's Web Service filesystem is
ephemeral by default — it resets on every deploy/restart. Fine for
demoing; not fine once real accounts matter. Fix later with a **Render
Disk** (persistent volume) or by migrating `store.js` to a real database
(Render Postgres).

## Files

```
server.js     HTTP server + all API routes (only file you run: `node server.js`)
auth.js       password hashing + session/cookie helpers
store.js       data model + all room/queue/chat logic + persistence
index.html    page markup
style.css     theme (streetball palette, scoreboard styling)
app.js         all frontend logic — fetch calls, polling, rendering
data.json     auto-created at runtime — your data lives here (gitignored)
```

## Reasonable next steps

- Auto-team solo queuers into balanced squads.
- Websocket-based live updates instead of polling.
- No-show/reliability tracking for accounts.
- Real database once this needs to survive redeploys reliably.
