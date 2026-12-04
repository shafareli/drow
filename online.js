// Drow: play with friends (web).
// Rooms are stored in the same Firebase project and format as the Android app, so web and Android
// players can join the same room. Needs firebase-config.js to contain your Firebase web settings.
(() => {
"use strict";

const FIREBASE_VERSION = "13.4.0";
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";   // no 0/O, 1/I/L
const MAX_PLAYERS = 8;
const NAME_KEY = "drow.playerName";
const ADJ = ["Swift", "Clever", "Brave", "Quiet", "Lucky", "Bright", "Bold", "Calm", "Witty", "Nimble", "Sunny", "Mighty", "Curious", "Jolly", "Cosmic", "Silver", "Golden", "Rapid", "Gentle", "Fuzzy"];
const ANIMALS = ["Otter", "Fox", "Panda", "Falcon", "Badger", "Koala", "Lynx", "Puffin", "Hedgehog", "Owl", "Tiger", "Dolphin", "Raven", "Gecko", "Bison", "Heron", "Lemur", "Moose", "Seal", "Wren"];
const BADGE_EMOJI = { seedling: "🌱", star: "⭐", books: "📚", fire: "🔥", owl: "🦉", rocket: "🚀", lightning: "⚡", trophy: "🏆", crown: "👑", gem: "💎", dragon: "🐉" };

const $ = id => document.getElementById(id);
const esc = t => String(t).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pick = arr => arr[Math.floor(Math.random() * arr.length)];
const randomName = () => pick(ADJ) + pick(ANIMALS) + (100 + Math.floor(Math.random() * 900));
const randomCode = () => Array.from({ length: 6 }, () => CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)]).join("");
const normalizeCode = t => String(t).toUpperCase().split("").filter(c => CODE_ALPHABET.includes(c)).join("").slice(0, 6);
const formatTime = ms => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

const S = {
  status: "idle",          // idle | connecting | ready | error | unconfigured
  error: "",
  backend: null,
  uid: null,
  name: (() => { try { return localStorage.getItem(NAME_KEY) || ""; } catch (e) { return ""; } })(),
  difficulty: "medium",
  joinCode: "",
  busy: false,
  code: null, room: null, unsub: null, seen: false,
  gameKey: null, startedAt: 0, newRoundDifficulty: "medium",
};
if (!S.name) S.name = randomName();

function toast(text) {
  const t = $("toast");
  t.textContent = text; t.classList.remove("hidden");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.add("hidden"), 3500);
}

// ------------------------------------------------------------------ backends

async function firebaseBackend(config) {
  const base = `https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/`;
  const { initializeApp } = await import(base + "firebase-app.js");
  const A = await import(base + "firebase-auth.js");
  const F = await import(base + "firebase-firestore.js");
  const app = initializeApp(config);
  const auth = A.getAuth(app), db = F.getFirestore(app);
  const existing = await new Promise(resolve => { const stop = A.onAuthStateChanged(auth, u => { stop(); resolve(u); }); });
  const user = existing || (await A.signInAnonymously(auth)).user;
  const uid = user.uid;
  const roomRef = code => F.doc(db, "rooms", code);
  const userRef = F.doc(db, "users", uid);
  return {
    uid,
    async ensureProfile(name) {
      const snap = await F.getDoc(userRef);
      if (snap.exists()) return snap.data();
      const profile = { name, coins: 0, badge: "seedling", ownedBadges: ["seedling"], perfectLevels: [], registered: false, createdAt: F.serverTimestamp() };
      await F.setDoc(userRef, profile);
      return profile;
    },
    setName: name => F.updateDoc(userRef, { name }),
    createRoom: (code, data) => F.runTransaction(db, async tx => {
      const snap = await tx.get(roomRef(code));
      if (snap.exists()) return false;
      tx.set(roomRef(code), { ...data, createdAt: F.serverTimestamp() });
      return true;
    }),
    joinRoom: (code, player) => F.runTransaction(db, async tx => {
      const snap = await tx.get(roomRef(code));
      if (!snap.exists()) throw new Error(`No room with code ${code}.`);
      const d = snap.data(), players = d.players || {};
      if (players[uid]) return;
      if (d.state !== "LOBBY") throw new Error("That game has already started.");
      if (Object.keys(players).length >= MAX_PLAYERS) throw new Error(`That room is full (${MAX_PLAYERS} players).`);
      tx.update(roomRef(code), { [`players.${uid}`]: player });
    }),
    watchRoom: (code, cb) => F.onSnapshot(roomRef(code), snap => cb(snap.exists() ? snap.data() : null), () => cb(undefined)),
    update: (code, fields) => F.updateDoc(roomRef(code), fields),
    startFields: () => ({ state: "PLAYING", startedAt: F.serverTimestamp() }),
    removeMe: code => F.updateDoc(roomRef(code), { [`players.${uid}`]: F.deleteField() }),
    deleteRoom: code => F.deleteDoc(roomRef(code)),
  };
}

async function connect() {
  if (S.status === "ready" || S.status === "connecting") return;
  const fake = window.DROW_FAKE_BACKEND, config = window.DROW_FIREBASE_CONFIG;
  if (!fake && !(config && config.apiKey && config.projectId)) { S.status = "unconfigured"; renderCard(); return; }
  S.status = "connecting"; renderCard();
  try {
    S.backend = fake ? await fake() : await firebaseBackend(config);
    S.uid = S.backend.uid;
    const profile = await S.backend.ensureProfile(S.name);
    if (profile && profile.name) S.name = profile.name;
    S.badge = (profile && profile.badge) || "seedling";
    S.status = "ready";
  } catch (e) {
    console.error(e);
    S.status = "error";
    S.error = "Couldn't connect. Check your internet connection and try again.";
  }
  renderCard();
}

// ------------------------------------------------------------------ friends card (home screen)

function renderCard() {
  const body = $("friends-body");
  if (!body) return;
  if (S.status === "unconfigured") {
    body.innerHTML = `<p class="note">Multiplayer isn't switched on for this site yet. The site owner needs to add their Firebase settings to <b>firebase-config.js</b>.</p>`;
    return;
  }
  if (S.status === "idle" || S.status === "error") {
    body.innerHTML = `${S.status === "error" ? `<p class="note err">${esc(S.error)}</p>` : ""}
      <button class="btn primary" data-online="connect">${S.joinCode ? `Join room ${esc(S.joinCode)}` : "Create or join a room"}</button>`;
    return;
  }
  if (S.status === "connecting") { body.innerHTML = `<p class="note">Connecting…</p>`; return; }
  const d = S.difficulty;
  body.innerHTML = `
    <label class="field">Your name
      <input id="mp-name" maxlength="20" value="${esc(S.name)}" autocomplete="off" spellcheck="false"></label>
    <div class="mp-section">
      <b>Create a room</b>
      <div class="row3">${["easy", "medium", "hard"].map(k => `<button class="diff${d === k ? " picked" : ""}" data-online-diff="${k}">${DIFFICULTY[k][2]}<small>${DIFFICULTY[k][0]}–${DIFFICULTY[k][1]} steps</small></button>`).join("")}</div>
      <button class="btn primary" data-online="create" ${S.busy ? "disabled" : ""}>Create room</button>
    </div>
    <div class="mp-section">
      <b>Join a room</b>
      <div class="join-row">
        <input id="mp-code" class="code-in" maxlength="6" placeholder="CODE" value="${esc(S.joinCode)}" autocomplete="off" autocapitalize="characters" spellcheck="false">
        <button class="btn primary" data-online="join" ${S.busy ? "disabled" : ""}>Join</button>
      </div>
    </div>`;
}

async function saveName() {
  const input = $("mp-name");
  if (!input) return true;
  const name = input.value.trim().replace(/\s+/g, " ");
  if (name.length < 3) { toast("Names need at least 3 characters."); return false; }
  if (name !== S.name) {
    S.name = name;
    try { localStorage.setItem(NAME_KEY, name); } catch (e) {}
    try { await S.backend.setName(name); } catch (e) {}
  }
  return true;
}

const newPlayer = () => ({ name: S.name, badge: S.badge || "seedling", finished: false, solved: false, steps: 0, hints: 0, timeMs: 0 });

async function createRoom() {
  if (S.busy || !(await saveName())) return;
  S.busy = true; renderCard();
  try {
    const [mn, mx] = DIFFICULTY[S.difficulty];
    const g = generatePuzzle(Math.floor(Math.random() * 2147483647), mn, mx);
    let code = null;
    for (let i = 0; i < 5 && !code; i++) {
      const c = randomCode();
      const ok = await S.backend.createRoom(c, { hostUid: S.uid, start: g.start, target: g.target, par: g.par, state: "LOBBY", players: { [S.uid]: newPlayer() }, bonusPaid: [] });
      if (ok) code = c;
    }
    if (!code) throw new Error("Couldn't create a room. Try again.");
    enterRoom(code);
  } catch (e) { toast(e.message || "Couldn't create a room."); }
  S.busy = false; renderCard();
}

async function joinRoom() {
  if (S.busy || !(await saveName())) return;
  const code = normalizeCode(($("mp-code") || {}).value || S.joinCode);
  if (code.length !== 6) { toast("Room codes have 6 characters."); return; }
  S.busy = true; renderCard();
  try {
    await S.backend.joinRoom(code, newPlayer());
    enterRoom(code);
  } catch (e) {
    toast(e && e.message && !/permission|internal/i.test(e.message) ? e.message : "Couldn't join that room.");
  }
  S.busy = false; renderCard();
}

// ------------------------------------------------------------------ inside a room

function enterRoom(code) {
  if (S.unsub) S.unsub();
  S.code = code; S.room = null; S.seen = false; S.gameKey = null;
  S.joinCode = "";
  if (location.hash.startsWith("#join-")) history.replaceState(null, "", location.pathname);
  showScreen("room-screen");
  renderRoom();
  S.unsub = S.backend.watchRoom(code, onRoom);
}

function exitRoomLocally(message) {
  if (S.unsub) S.unsub();
  S.unsub = null; S.code = null; S.room = null; S.gameKey = null;
  if (message) toast(message);
  showLevels();
}

const players = room => Object.entries(room.players || {}).map(([uid, p]) => ({ uid, ...p }));

function ranked(list) {
  return [...list].sort((a, b) =>
    (!a.finished - !b.finished) || (!a.solved - !b.solved) ||
    ((a.solved ? a.steps : 1e9) - (b.solved ? b.steps : 1e9)) || (a.hints - b.hints) ||
    ((a.solved ? a.timeMs : 1e15) - (b.solved ? b.timeMs : 1e15)) || String(a.name).localeCompare(String(b.name)));
}
function winnerOf(list) {
  if (!list.length || list.some(p => !p.finished)) return null;
  return ranked(list).find(p => p.solved) || null;
}

function roomLevel(room) {
  return { id: -2, pack: "room", code: S.code, start: room.start, target: room.target, par: room.par,
    solution: shortestPath(room.start, room.target) || [room.start, room.target] };
}

function onRoom(data) {
  if (data === undefined) { toast("Lost connection to the room. Reconnecting…"); return; }
  if (data === null) { if (S.seen) exitRoomLocally("The host closed the room."); return; }
  S.seen = true; S.room = data;
  const me = (data.players || {})[S.uid];
  if (!me) { exitRoomLocally("You left the room."); return; }
  const inRoomGame = game && game.level.pack === "room" && !$("game-screen").classList.contains("hidden");

  if (data.state === "PLAYING") {
    const key = `${data.start}>${data.target}`;
    if (!me.finished && S.gameKey !== key) {
      S.gameKey = key; S.startedAt = Date.now();
      openLevel(roomLevel(data));
      return;
    }
    if (!me.finished && inRoomGame) return;      // keep playing; results show when you finish
  } else if (data.state === "LOBBY") {
    S.gameKey = null;
  }
  if (!inRoomGame || me.finished || data.state === "LOBBY") showScreen("room-screen");
  renderRoom();
}

function playerRow(p, room, detail, position) {
  return `<div class="player">
    ${position ? `<span class="pos">${position}</span>` : ""}
    <span class="avatar">${BADGE_EMOJI[p.badge] || "🌱"}</span>
    <span class="pname">${esc(p.name)}${p.uid === room.hostUid ? `<small>Host</small>` : ""}</span>
    <span class="pdetail">${esc(detail)}</span>
  </div>`;
}

function renderRoom() {
  const body = $("room-body");
  $("room-title").textContent = S.code ? `Room ${S.code}` : "Room";
  const room = S.room;
  if (!room) { body.innerHTML = `<p class="note">Connecting to room…</p>`; return; }
  const list = players(room), isHost = room.hostUid === S.uid;
  const leave = `<button class="btn outline" data-online="leave">${isHost ? "Close room" : "Leave room"}</button>`;

  if (room.state === "LOBBY") {
    body.innerHTML = `
      <div class="card center-card">
        <p>Invite friends with this code</p>
        <div class="code-big">${esc(S.code)}</div>
        <div class="row2">
          <button class="btn primary" data-online="share">Share invite</button>
          <button class="btn outline" data-online="copy">Copy code</button>
        </div>
        <p class="note">Friends can join on the web or in the Drow Android app.</p>
      </div>
      <div class="card"><h3>This round</h3><div class="pair big-pair"><span class="s">${esc(room.start)}</span> <span class="arrow">→</span> <span class="t">${esc(room.target)}</span></div><p>Par ${room.par}</p></div>
      <div class="card"><h3>Players (${list.length}/${MAX_PLAYERS})</h3>
        ${list.sort((a, b) => String(a.name).localeCompare(String(b.name))).map(p => playerRow(p, room, p.uid === S.uid ? "You" : "")).join("")}</div>
      ${isHost
        ? `<button class="btn primary" data-online="start">${list.length < 2 ? "Start (waiting for friends…)" : "Start game"}</button>`
        : `<p class="note center">Waiting for the host to start…</p>`}
      ${leave}`;
    return;
  }

  const order = ranked(list), win = winnerOf(list), allDone = list.every(p => p.finished);
  const me = room.players[S.uid];
  const headline = !allDone ? "Waiting for others to finish…" : !win ? "Nobody solved it this time!" : win.uid === S.uid ? "🏆 You won!" : `🏆 ${esc(win.name)} wins!`;
  const sol = shortestPath(room.start, room.target) || [];
  body.innerHTML = `
    <h2 class="center">${headline}</h2>
    <p class="center">${esc(room.start)} → ${esc(room.target)} · par ${room.par}</p>
    <div class="card">${order.map((p, i) => playerRow(p, room,
      !p.finished ? "Playing…" : !p.solved ? "Gave up" : `${p.steps} steps · ${formatTime(p.timeMs)}${p.hints ? ` · ${p.hints} hint${p.hints > 1 ? "s" : ""}` : ""}`,
      p.finished && p.solved ? i + 1 : null)).join("")}</div>
    ${me && me.finished && game && game.level.pack === "room" && game.solved ? `<div class="ladder-card"><b>Your ladder</b><div>${esc(game.ladder.join(" → "))}</div></div>` : ""}
    <div class="ladder-card"><b>Shortest ladder (${room.par} steps)</b><div>${esc(sol.join(" → "))}</div></div>
    ${isHost ? `<div class="card"><h3>Play again</h3>
        ${allDone ? "" : `<p>Someone still playing or disconnected? You can start a new round anyway.</p>`}
        <div class="row3">${["easy", "medium", "hard"].map(k => `<button class="diff${S.newRoundDifficulty === k ? " picked" : ""}" data-online-newdiff="${k}">${DIFFICULTY[k][2]}</button>`).join("")}</div>
        <button class="btn primary" data-online="again">New round</button></div>`
      : allDone ? `<p class="note center">Waiting for the host to start a new round…</p>` : ""}
    ${leave}`;
}

async function startGame() {
  try { await S.backend.update(S.code, S.backend.startFields()); } catch (e) { toast("Couldn't start. Try again."); }
}

async function newRound() {
  const [mn, mx] = DIFFICULTY[S.newRoundDifficulty];
  const g = generatePuzzle(Math.floor(Math.random() * 2147483647), mn, mx);
  const reset = {};
  for (const p of players(S.room)) reset[p.uid] = { name: p.name, badge: p.badge || "seedling", finished: false, solved: false, steps: 0, hints: 0, timeMs: 0 };
  try {
    await S.backend.update(S.code, { start: g.start, target: g.target, par: g.par, state: "LOBBY", players: reset, bonusPaid: [] });
  } catch (e) { toast("Couldn't start a new round."); }
}

async function sendResult(solved) {
  if (!S.code || !game) return;
  const p = `players.${S.uid}`;
  try {
    await S.backend.update(S.code, {
      [`${p}.finished`]: true, [`${p}.solved`]: solved, [`${p}.steps`]: game.ladder.length - 1,
      [`${p}.hints`]: game.hints, [`${p}.timeMs`]: Date.now() - S.startedAt,
    });
  } catch (e) { toast("Couldn't send your result. Check your connection."); }
  showScreen("room-screen");
  renderRoom();
}

async function leaveRoom() {
  const code = S.code, room = S.room;
  exitRoomLocally();
  if (!code) return;
  try {
    if (room && room.hostUid === S.uid) await S.backend.deleteRoom(code);
    else await S.backend.removeMe(code);
  } catch (e) {}
}

async function shareInvite() {
  const link = `${location.origin}${location.pathname}#join-${S.code}`;
  const text = `Join my Drow game, the ultimate word cycle! Room code: ${S.code}\n${link}`;
  try {
    if (navigator.share) { await navigator.share({ text }); return; }
    await navigator.clipboard.writeText(text);
    toast("Invite copied. Paste it to your friends.");
  } catch (e) { toast(`Room code: ${S.code}`); }
}

async function copyCode() {
  try { await navigator.clipboard.writeText(S.code); toast("Code copied."); }
  catch (e) { toast(`Room code: ${S.code}`); }
}

// ------------------------------------------------------------------ wiring

document.addEventListener("click", e => {
  const t = e.target.closest("button");
  if (!t) return;
  const a = t.dataset.online;
  if (t.dataset.onlineDiff) { S.difficulty = t.dataset.onlineDiff; S.name = ($("mp-name") || {}).value || S.name; renderCard(); }
  else if (t.dataset.onlineNewdiff) { S.newRoundDifficulty = t.dataset.onlineNewdiff; renderRoom(); }
  else if (a === "connect") connect().then(() => { if (S.joinCode && S.status === "ready") renderCard(); });
  else if (a === "create") createRoom();
  else if (a === "join") joinRoom();
  else if (a === "start") startGame();
  else if (a === "again") newRound();
  else if (a === "leave") leaveRoom();
  else if (a === "share") shareInvite();
  else if (a === "copy") copyCode();
});
document.addEventListener("input", e => {
  if (e.target.id === "mp-code") {
    const v = normalizeCode(e.target.value);
    if (v !== e.target.value) e.target.value = v;
    S.joinCode = v;
  }
});
document.addEventListener("keydown", e => {
  if (e.key === "Enter" && e.target.id === "mp-code") joinRoom();
});

// Hooks used by the main game script.
window.DrowRoom = {
  onSolved: () => sendResult(true),
  giveUp: () => sendResult(false),
  show: () => { showScreen("room-screen"); renderRoom(); },
  leave: leaveRoom,
};

// A link like .../drow/#join-ABC123 fills in the code.
const m = location.hash.match(/^#join-([A-Za-z0-9]{6})$/);
if (m) {
  S.joinCode = normalizeCode(m[1]);
  setTimeout(() => { const c = $("friends-card"); if (c) c.scrollIntoView({ behavior: "smooth", block: "center" }); }, 300);
}
renderCard();
if (!window.DROW_FAKE_BACKEND && !(window.DROW_FIREBASE_CONFIG && window.DROW_FIREBASE_CONFIG.apiKey)) { S.status = "unconfigured"; renderCard(); }
})();
