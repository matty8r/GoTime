(() => {
'use strict';
const Go = window.GoRules;
const $ = (s, r = document) => r.querySelector(s);
const NAMES = { 1: 'Black', 2: 'White' };

/* ───────────────────────── storage / identity ───────────────────────── */
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : v; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} },
};
function uid() {
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
  return 'x' + Math.random().toString(36).slice(2) + Date.now().toString(36);
}
let clientId = store.get('gt.id');
if (!clientId) { clientId = uid(); store.set('gt.id', clientId); }
let myName = store.get('gt.name', '');
let soundOn = store.get('gt.sound', '1') === '1';

/* ───────────────────────── sound + haptics ───────────────────────── */
let actx;
function audio() {
  if (!actx) { try { actx = new (window.AudioContext || window.webkitAudioContext)(); } catch {} }
  if (actx && actx.state === 'suspended') actx.resume();
  return actx;
}
function clack(strength = 1, pitch = 1, delay = 0) {
  if (!soundOn) return; const a = audio(); if (!a) return;
  const t = a.currentTime + delay;
  const len = Math.floor(a.sampleRate * 0.05), buf = a.createBuffer(1, len, a.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
  const src = a.createBufferSource(); src.buffer = buf;
  const bp = a.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 2300 * pitch; bp.Q.value = 0.8;
  const g = a.createGain(); g.gain.value = 0.6 * strength;
  src.connect(bp); bp.connect(g); g.connect(a.destination); src.start(t);
  const o = a.createOscillator(); o.type = 'sine';
  o.frequency.setValueAtTime(230 * pitch, t); o.frequency.exponentialRampToValueAtTime(90 * pitch, t + 0.07);
  const og = a.createGain(); og.gain.setValueAtTime(0.5 * strength, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.13);
  o.connect(og); og.connect(a.destination); o.start(t); o.stop(t + 0.14);
}
function buzz() {
  if (!soundOn) return; const a = audio(); if (!a) return; const t = a.currentTime;
  const o = a.createOscillator(); o.type = 'square'; o.frequency.setValueAtTime(130, t); o.frequency.linearRampToValueAtTime(90, t + 0.16);
  const g = a.createGain(); g.gain.setValueAtTime(0.12, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
  o.connect(g); g.connect(a.destination); o.start(t); o.stop(t + 0.2);
}
function blip() {
  if (!soundOn) return; const a = audio(); if (!a) return; const t = a.currentTime;
  const o = a.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(760, t); o.frequency.exponentialRampToValueAtTime(1180, t + 0.08);
  const g = a.createGain(); g.gain.setValueAtTime(0.12, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
  o.connect(g); g.connect(a.destination); o.start(t); o.stop(t + 0.18);
}
function haptic(ms = 8) {
  try { $('#haptic').click(); } catch {}            // iOS 17.4+ Safari: <input switch> ticks
  try { if (navigator.vibrate) navigator.vibrate(ms); } catch {}
}
addEventListener('pointerdown', () => { if (soundOn) audio(); }, { passive: true });

/* ───────────────────────── networking ───────────────────────── */
let ws, retry = 0, intent = null, S = null, gameLike = null, pending = false, pingTimer = 0;

// URLs are relative to the page, so the app works at "/" (local) and "/go/" (branchesthreads.com).
function wsUrl(room) {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const dir = location.pathname.replace(/[^/]*$/, '');
  return `${proto}://${location.host}${dir}ws?r=${room}`;
}
function connect() {
  if (!intent || !intent.room) return;
  closeSocket();
  const mine = new WebSocket(wsUrl(intent.room));
  ws = mine;
  mine.onopen = () => {
    retry = 0; $('#conn').hidden = true; sendJoin();
    if (document.visibilityState !== 'visible') send({ t: 'away' });
    clearInterval(pingTimer); pingTimer = setInterval(() => send({ t: 'ping' }), 25000);
  };
  mine.onmessage = (e) => { let m; try { m = JSON.parse(e.data); } catch { return; } onMsg(m); };
  mine.onclose = () => {
    if (ws !== mine) return;            // deliberately replaced or closed
    clearInterval(pingTimer);
    if (intent) { $('#conn').hidden = false; setTimeout(() => { if (ws === mine && intent) connect(); }, Math.min(3000, 400 * ++retry)); }
  };
  mine.onerror = () => { try { mine.close(); } catch {} };
}
function closeSocket() {
  clearInterval(pingTimer);
  const old = ws; ws = null; $('#conn').hidden = true;
  if (old) { try { old.close(); } catch {} }
}
function send(o) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); }
function sendJoin() {
  if (!intent) return;
  send({ t: 'join', id: clientId, name: myName, room: intent.room });
}
function enterRoom(room) { intent = { room }; connect(); }
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && intent && (!ws || ws.readyState > 1)) connect();
});

function onMsg(m) {
  switch (m.t) {
    case 'state': onState(m); break;
    case 'chatlog': msgs.innerHTML = ''; unread = 0; resetStrip(); m.msgs.forEach((x) => addChat(x, true)); updateBadge(); break;
    case 'chat': addChat(m.msg); break;
    case 'illegal': onIllegal(m); break;
    case 'coach': onCoach(m); break;
    case 'error':
      if (m.fatal) {
        if (intent && intent.room) forgetGame(intent.room);
        intent = null; S = null; closeSocket();
        showScreen('lobby'); lobbyErr(m.message);
      } else toast(m.message);
      break;
  }
}

/* ───────────────────────── screens / lobby ───────────────────────── */
const lobby = $('#lobby'), gameEl = $('#game');
function showScreen(which) {
  lobby.hidden = which !== 'lobby'; gameEl.hidden = which !== 'game';
  if (which === 'game') layout(); else refreshGames();
}
function lobbyErr(t) { const e = $('#lobbyErr'); e.textContent = t || ''; e.hidden = !t; }

let pickedSize = Number(store.get('gt.size', '19'));
let mode = store.get('gt.mode', 'friend'); if (!['friend', 'computer', 'local'].includes(mode)) mode = 'friend';
let face = store.get('gt.face', '0') === '1'; // two people on one phone, sitting across from each other
const botPick = { level: store.get('gt.bl', 'basic'), color: Number(store.get('gt.bc', '1')) };
const effSize = () => (mode === 'computer' && pickedSize === 19 ? 13 : pickedSize); // computers play 9×9 and 13×13
function paintNew() {
  document.querySelectorAll('#modeSeg button').forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
  document.querySelectorAll('#sizeSeg button').forEach((b) => {
    b.hidden = mode === 'computer' && b.dataset.size === '19';
    b.classList.toggle('on', Number(b.dataset.size) === effSize());
  });
  document.querySelectorAll('#botLevel button').forEach((b) => b.classList.toggle('on', b.dataset.level === botPick.level));
  document.querySelectorAll('#botColor button').forEach((b) => b.classList.toggle('on', Number(b.dataset.color) === botPick.color));
  $('#botOpts').hidden = mode !== 'computer'; $('#localOpts').hidden = mode !== 'local';
  document.querySelectorAll('#faceSeg button').forEach((b) => b.classList.toggle('on', (b.dataset.face === '1') === face));
  $('#sizeSeg').classList.toggle('two', mode === 'computer');
  $('#createBtn').textContent = mode !== 'friend' ? 'Start playing' : 'Create game & invite';
}
paintNew();
$('#modeSeg').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; mode = b.dataset.mode; store.set('gt.mode', mode); paintNew(); haptic(); });
$('#sizeSeg').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  pickedSize = Number(b.dataset.size); store.set('gt.size', pickedSize); paintNew(); haptic();
});
$('#botOpts').addEventListener('click', (e) => {
  const b = e.target.closest('.seg button'); if (!b) return;
  if (b.dataset.level) { botPick.level = b.dataset.level; store.set('gt.bl', botPick.level); }
  if (b.dataset.color) { botPick.color = Number(b.dataset.color); store.set('gt.bc', botPick.color); }
  paintNew(); haptic();
});
$('#faceSeg').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { setFace(b.dataset.face === '1'); paintNew(); haptic(); } });
function setFace(on) { face = on; store.set('gt.face', on ? '1' : '0'); }
const name2El = $('#name2'); name2El.value = store.get('gt.name2', '');
name2El.addEventListener('keydown', (e) => { if (e.key === 'Enter') name2El.blur(); });
const secondPlayer = () => { const n = name2El.value.trim().slice(0, 16); store.set('gt.name2', n); return { local: { name: n || 'Player 2' } }; };
const nameEl = $('#name'), codeEl = $('#code');
nameEl.value = myName;
function needName() {
  myName = nameEl.value.trim().slice(0, 16);
  if (!myName) { lobbyErr('Pick a name so your friends know who’s talking smack.'); nameEl.focus(); return false; }
  store.set('gt.name', myName); lobbyErr(''); return true;
}
$('#createBtn').addEventListener('click', async () => {
  if (!needName()) return;
  const btn = $('#createBtn'); btn.disabled = true;
  try {
    const r = await fetch('api/new', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(mode === 'local' ? { size: pickedSize, ...secondPlayer() } : mode === 'computer' ? { size: effSize(), vs: { level: botPick.level, color: botPick.color } } : { size: pickedSize }) });
    if (!r.ok) throw new Error('bad status');
    enterRoom((await r.json()).room);
  } catch { lobbyErr('Couldn’t reach the game server. Check your connection and try again.'); }
  finally { btn.disabled = false; }
});
function doJoin() {
  if (!needName()) return;
  const c = codeEl.value.trim().toUpperCase();
  if (c.length !== 4) { lobbyErr('Game codes are 4 letters.'); codeEl.focus(); return; }
  enterRoom(c);
}
$('#joinBtn').addEventListener('click', doJoin);
codeEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') doJoin(); });
nameEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') nameEl.blur(); });
codeEl.addEventListener('input', () => { codeEl.value = codeEl.value.toUpperCase().replace(/[^A-Z]/g, ''); });

/* ───────────────────────── your games ───────────────────────── */
// This phone remembers the games it has joined; the server supplies current status.
let games = [];
try { games = JSON.parse(store.get('gt.games', '[]')) || []; } catch {}
const saveGames = () => store.set('gt.games', JSON.stringify(games.slice(0, 30)));
function upsertGame(sum) {
  const i = games.findIndex((g) => g.room === sum.room);
  if (i >= 0) games[i] = { ...games[i], ...sum }; else games.unshift(sum);
  saveGames();
}
function forgetGame(room) { games = games.filter((g) => g.room !== room); saveGames(); renderGames(); }
function rememberGame(s) {
  const you = s.local ? s.local.host : s.you, opp = you ? s.players[Go.opp(you)] : null;
  upsertGame({
    local: !!s.local, players: { 1: s.players[1] && s.players[1].name, 2: s.players[2] && s.players[2].name },
    room: s.room, size: s.size, phase: s.phase, you, turn: s.turn, moveNumber: s.moveNumber,
    opponent: opp ? opp.name : null, winner: s.result ? s.result.winner : 0, touched: Date.now(),
  });
}
function ago(ts) {
  const m = Math.max(0, Math.round((Date.now() - ts) / 60000));
  if (m < 1) return 'just now'; if (m < 60) return m + 'm ago';
  const h = Math.round(m / 60); if (h < 24) return h + 'h ago';
  return Math.round(h / 24) + 'd ago';
}
function gameStatus(g) {
  if (g.local && g.players) return g.phase === 'done' ? [`${g.players[g.winner]} won`, ''] : g.phase === 'scoring' ? ['Scoring', 'go'] : [`${g.players[g.turn]}’s turn`, 'go'];
  if (g.phase === 'waiting') return ['Waiting', ''];
  if (!g.you) return [g.phase === 'done' ? 'Finished' : 'Watching', ''];
  if (g.phase === 'done') return g.winner === g.you ? ['You won', 'win'] : ['You lost', 'lose'];
  if (g.phase === 'scoring') return ['Scoring', 'go'];
  return g.turn === g.you ? ['Your move', 'go'] : ['Their move', ''];
}
const rank = (g) => (g.phase === 'done' ? 2 : gameStatus(g)[1] === 'go' ? 0 : 1);
function renderGames() {
  const list = $('#gameList'); list.textContent = '';
  const sorted = [...games].sort((a, b) => rank(a) - rank(b) || (b.touched || 0) - (a.touched || 0));
  $('#games').hidden = sorted.length === 0;
  for (const g of sorted) {
    const [label, kind] = gameStatus(g);
    const li = document.createElement('li'); li.className = 'g' + (kind === 'go' ? ' mine' : '');
    const chip = document.createElement('i'); chip.className = 'chip c' + (g.you || 0);
    const info = document.createElement('button'); info.className = 'gi'; info.type = 'button';
    const t = document.createElement('span'); t.className = 'gt';
    t.textContent = g.opponent ? 'vs ' + g.opponent : g.you ? 'Waiting for a friend' : (g.players && (g.players[1] || g.players[2])) || 'Game ' + g.room;
    const sub = document.createElement('span'); sub.className = 'gs';
    sub.textContent = `${g.size}×${g.size} · ${g.moveNumber === 1 ? "1 move" : (g.moveNumber || 0) + " moves"}${g.local ? ' · same phone' : ''} · ${ago(g.touched || Date.now())}`;
    info.append(t, sub);
    info.addEventListener('click', () => { haptic(6); if (!myName) { lobbyErr('Enter your name first.'); nameEl.focus(); return; } enterRoom(g.room); });
    const pill = document.createElement('span'); pill.className = 'pill ' + kind; pill.textContent = label;
    const rm = document.createElement('button'); rm.className = 'rm'; rm.type = 'button'; rm.setAttribute('aria-label', 'Remove from list'); rm.textContent = '✕';
    rm.addEventListener('click', async () => { if (await askConfirm({ title: 'Remove this game?', body: 'It leaves your list. You can rejoin later with code ' + g.room + '.', ok: 'Remove', danger: true })) forgetGame(g.room); });
    li.append(chip, info, pill, rm); list.appendChild(li);
  }
}
let refreshing = false;
async function refreshGames(skipRender) {
  if (!skipRender) renderGames();
  if (!games.length || refreshing) return;
  refreshing = true;
  try {
    const r = await fetch('api/games', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: clientId, rooms: games.map((g) => g.room) }) });
    if (!r.ok) return;
    const { games: fresh, missing } = await r.json();
    for (const f of fresh) upsertGame(f);
    games = games.filter((g) => !(missing || []).includes(g.room));
    saveGames();
  } catch {} finally { refreshing = false; }
  if (!lobby.hidden) renderGames();
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && !lobby.hidden) refreshGames(); });

/* ───────────────────────── game state ───────────────────────── */
let sel = null;            // {x,y} ghost stone awaiting confirmation
let selErr = null;         // rules verdict for sel
let lifting = false;       // finger currently down
let anims = [];            // place / capture / pulse animations
let resultDismissed = false;
let toastTimer = 0;

function game() {
  if (!gameLike || gameLike._for !== S) {
    gameLike = { size: S.size, komi: S.komi, board: S.board, turn: S.turn, captures: S.captures,
      seen: new Set(S.seen), ko: S.ko, passes: S.passes, moveNumber: S.moveNumber, _for: S };
  }
  return gameLike;
}
// The coach (the server's; see docs/PROTOCOL.md). Levels are points given up on the final score.
const COACH = { off: 'Off', any: 'Any mistake', slight: 'Slightly bad moves', bad: 'Bad moves', verybad: 'Very bad moves' };
let coachPref = store.get('gt.coach', 'bad'); if (!COACH[coachPref]) coachPref = 'bad';
let advice = null;         // the coach's message about the move I just tried
let trying = null;         // {x,y} the move I've sent, shown until the server answers
let showing = null;        // [x,y] the coach's better move, while it's on the board
const coachSent = new Set();
const coached = () => !!me() && (S.players[me()].coach || 'off') !== 'off';
const pts = (n) => { const r = n >= 10 ? Math.round(n) : Math.round(n * 2) / 2; return `${r} point${r === 1 ? '' : 's'}`; };
const spot = ([x, y]) => (x < 0 ? 'passing' : Go.coord(S.size, x, y));
const me = () => (S && S.you) || 0; // on a shared phone, whoever's turn it is
const shared = () => !!(S && S.local);
const host = () => (shared() ? S.local.host : me() || 1); // whose side of the table the phone is on
let turnAt = 0;                      // when the turn last changed: on a shared phone, a tap right after it was meant for the turn before
const tooSoon = () => shared() && performance.now() - turnAt < 600;
const myTurn = () => S && S.phase === 'play' && me() && S.turn === me();


/* ───────────────────────── game review ───────────────────────── */
// Once a game is over the server sends every move; we replay them locally so you can scrub through.
let rvIdx = null;        // null = the live (final) position
let replayCache = null;
function replay() {
  if (!S || S.phase !== 'done' || !Array.isArray(S.moves) || !S.moves.length) return null;
  const key = S.room + ':' + S.moves.length + ':' + S.size;
  if (replayCache && replayCache.key === key) return replayCache.states;
  let st = Go.newGame(S.size, S.komi), ok = true; const states = [st];
  for (const [x, y, c] of S.moves) {
    if (st.turn !== c) { ok = false; break; }
    const r = x < 0 ? { ok: true, state: Go.pass(st) } : Go.play(st, x, y);
    if (!r.ok) { ok = false; break; }
    st = r.state; states.push(st);
  }
  if (ok && states[states.length - 1].board.join() !== S.board.join()) ok = false; // older game without a full record
  replayCache = { key, states: ok ? states : null };
  return replayCache.states;
}
// What the board is showing: the live position, or an earlier one while reviewing.
function viewState() {
  const st = rvIdx !== null && replay();
  if (!st || rvIdx >= st.length - 1) return { board: S.board, lastMove: S.lastMove, captures: S.captures, ko: S.ko, dead: S.dead, rv: false };
  const g = st[rvIdx];
  return { board: g.board, lastMove: g.lastMove, captures: g.captures, ko: -1, dead: [], rv: true };
}
const noteAt = (i) => (S.notes || []).find((k) => k.n === i);
function setReview(i) {
  const st = replay(); if (!st) return;
  i = Math.max(0, Math.min(st.length - 1, i));
  rvIdx = i >= st.length - 1 ? null : i;
  anims = []; ui(); requestDraw(); haptic(4);
}
function paintReview() {
  const st = S && S.phase === 'done' && resultDismissed ? replay() : null;
  $('#review').hidden = !st;
  if (!st) { rvIdx = null; return; }
  const last = st.length - 1, i = rvIdx === null ? last : rvIdx, sl = $('#rvSlider');
  sl.max = last; sl.value = i;
  const lm = st[i].lastMove;
  const what = i === 0 ? 'Empty board' : lm.pass ? `${nameOf(lm.color)} passed` : `${nameOf(lm.color)} played ${Go.coord(S.size, lm.x, lm.y)}`;
  $('#reviewLabel').innerHTML = `Move ${i} of ${last} <small>· ${what.replace(/</g, '&lt;')}</small>`;
  const n = noteAt(i), el = $('#rvNote'), bad = n && n.loss >= 1.5;
  $('#rvNote').hidden = !(S.notes || []).length;
  el.textContent = !n ? '\u00a0' : bad ? `Gave up about ${pts(n.loss)}. Better: ${spot(n.best)}` : 'Good move'; el.className = bad ? 'bad' : 'ok';
  const worse = (from) => { const w = (S.notes || []).find((k) => k.n > from && k.loss >= 6); return w ? w.n : 0; };
  $('#rvMiss').hidden = !worse(0); $('#rvMiss').onclick = () => setReview(worse(i === last ? 0 : i) || worse(0));
  $('#rvStart').disabled = $('#rvBack').disabled = i === 0;
  $('#rvFwd').disabled = $('#rvEnd').disabled = i === last;
}
$('#rvSlider').addEventListener('input', (e) => setReview(Number(e.target.value)));
$('#rvStart').addEventListener('click', () => setReview(0));
$('#rvBack').addEventListener('click', () => setReview((rvIdx === null ? replay().length - 1 : rvIdx) - 1));
$('#rvFwd').addEventListener('click', () => setReview((rvIdx === null ? replay().length - 1 : rvIdx) + 1));
$('#rvEnd').addEventListener('click', () => setReview(Infinity));

function onState(s) {
  const old = S;
  const fresh = !old || old.room !== s.room;
  S = s; gameLike = null;
  if (!old || s.turn !== old.turn || s.phase !== old.phase) turnAt = performance.now();
  if (!old || fresh || s.moveNumber !== old.moveNumber || s.phase !== old.phase || s.game !== old.game || !s.you) { pending = false; trying = advice = showing = null; }
  // Bring my usual coach setting to a game I've just sat down at.
  if (s.you && (s.phase === 'play' || s.phase === 'waiting') && s.moveNumber <= 1 && s.game === 1 && s.players[s.you].coach === 'off' && coachPref !== 'off' && !coachSent.has(s.room)) {
    coachSent.add(s.room); send({ t: 'coach', level: coachPref, both: !!s.local });
  }
  if (!old || old.room !== s.room || s.phase !== 'done') rvIdx = null;
  intent = { room: s.room };
  rememberGame(s);

  if (fresh) {
    history.replaceState(null, '', '?r=' + s.room);
    anims = []; resultDismissed = false; unread = 0;
    showScreen('game'); layout();
  } else {
    if (s.moveNumber < old.moveNumber || (old.phase === 'done' && s.phase === 'play')) {
      anims = []; resultDismissed = false;
    }
    if (s.moveNumber > old.moveNumber && s.lastMove) onMove(s.lastMove, old);
    if (s.phase !== old.phase || s.moveNumber !== old.moveNumber) { sel = null; selErr = null; }
    if (s.phase === 'scoring' && old.phase !== 'scoring') toast('Both passed — tap any dead stones, then accept the score.', 'info', 4500);
  }
  if (S.phase !== 'play') { sel = null; selErr = null; }
  ui(); requestDraw();
}

function onMove(lm, old) {
  const now = performance.now();
  if (lm.pass) { toast(`${nameOf(lm.color)} passed.`, 'info'); blip(); return; }
  const i = lm.y * S.size + lm.x;
  anims.push({ k: 'place', i, color: lm.color, t0: now, dur: 240 });
  clack(1);
  haptic(10);
  (lm.captured || []).forEach((c, n) => {
    anims.push({ k: 'cap', i: c, color: Go.opp(lm.color), t0: now + 60, dur: 420 });
    clack(0.55, 0.8 + (n % 3) * 0.12, 0.07 + Math.min(n, 5) * 0.045);
  });
  if ((lm.captured || []).length) setTimeout(() => haptic(18), 70);
}

function nameOf(color) { const p = S && S.players[color]; return p ? p.name : NAMES[color]; }

/* ───────────────────────── the coach ───────────────────────── */
function onCoach(m) {
  if (!S || m.moveNumber !== S.moveNumber) return;
  pending = false; trying = null; advice = m; blip(); haptic(20); ui(); requestDraw();
}
function paintCoach() {
  const c = $('#coachCard'); c.hidden = !advice; if (!advice) return;
  const mv = advice.move, name = mv[0] < 0 ? 'Passing' : spot(mv), r = advice.reply;
  $('#coachTitle').textContent = { any: 'There’s a better move', slight: 'That’s slightly bad', bad: 'That’s a bad move', verybad: 'That’s a very bad move' }[advice.grade];
  $('#coachBody').textContent = `${name} gives up about ${pts(advice.loss)}.${r && r[0] >= 0 ? ` ${NAMES[Go.opp(me())]}’s best answer is ${spot(r)}.` : ''}`;
}
$('#coachBack').addEventListener('click', () => { advice = null; haptic(6); ui(); requestDraw(); });
$('#coachPlay').addEventListener('click', () => { const [x, y] = advice.move; submit(x < 0 ? null : { x, y }, true); haptic(10); });
$('#coachShow').addEventListener('click', () => {
  const b = advice.best; advice = null;
  if (b[0] < 0) toast('The coach would pass here.', 'info');
  else { showing = b; setSel({ x: b[0], y: b[1] }); }
  ui(); requestDraw();
});
function paintCoachPick() {
  document.querySelectorAll('.coach-pick button').forEach((b) => { const on = b.dataset.coach === coachPref; b.classList.toggle('on', on); b.setAttribute('aria-checked', on); });
  $('.coach-lobby summary').textContent = coachPref === 'off' ? 'Coach: off' : `Coach warns about: ${COACH[coachPref].toLowerCase()}`;
}
document.querySelectorAll('.coach-pick').forEach((el) => {
  el.innerHTML = Object.entries({ off: 'Never warns you', any: 'Loses 1½ points or more', slight: '3 or more', bad: '6 or more', verybad: '12 or more' })
    .map(([k, d]) => `<button type="button" role="radio" data-coach="${k}">${COACH[k]}<small>${d}</small></button>`).join('');
  el.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    coachPref = b.dataset.coach; store.set('gt.coach', coachPref); paintCoachPick(); haptic(6);
    if (S && me()) { coachSent.add(S.room); send({ t: 'coach', level: coachPref }); }
  });
});
paintCoachPick();
const openCoach = () => { if (S && me()) coachPref = S.players[me()].coach || 'off'; paintCoachPick(); const w = $('#coachWho'); w.hidden = !shared(); w.textContent = shared() ? `This sets the coach for ${nameOf(me())}. You can each have your own.` : ''; $('#coachSet').hidden = false; };
$('#coachChip').addEventListener('click', openCoach);
/** Send a move (null to pass). With the coach on, the answer may be its warning instead. */
let submits = 0;
function submit(p, confirm) {
  if (pending) return;
  const n = ++submits;
  pending = true; trying = p; advice = showing = null; sel = null; selErr = null;
  send({ ...(p ? { t: 'move', x: p.x, y: p.y } : { t: 'pass' }), confirm: confirm || undefined, n: S.moveNumber });
  ui(); requestDraw();
  setTimeout(() => { if (n === submits && pending) { pending = false; trying = null; send({ t: 'sync' }); ui(); requestDraw(); } }, 8000); // safety net if a reply is lost
}

function onIllegal(m) {
  pending = false; trying = null;
  buzz(); haptic(30);
  toast(m.message, 'err', 4200, m.y);
  shake();
  if (m.x != null) anims.push({ k: 'pulse', i: m.y * S.size + m.x, t0: performance.now(), dur: 650 });
  ui(); requestDraw();
}
function shake() {
  const b = $('#boardBox'); b.classList.remove('shake'); void b.offsetWidth; b.classList.add('shake');
  setTimeout(() => b.classList.remove('shake'), 450);
}
// `row` (optional) is the board row being talked about; the toast goes on the far half so it never hides it.
function toast(text, kind, ms = 3200, row) {
  const t = $('#toast');
  const low = row != null && S && row < S.size / 2;
  t.textContent = text; t.className = (kind === 'info' ? 'info ' : '') + (low ? 'bot ' : '') + 'show';
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}
function hideToast() { clearTimeout(toastTimer); $('#toast').classList.remove('show'); }

/* ───────────────────────── board rendering ───────────────────────── */
const canvas = $('#board'), ctx = canvas.getContext('2d');
let side = 0, dpr = 1, cell = 0, pad = 0, R = 0, SP = 0, bgCache = null, sprites = null, lastSize = 0;

function layout() {
  if (!S || gameEl.hidden) return;
  const wrap = $('#boardWrap'), w = wrap.clientWidth, h = wrap.clientHeight;
  const s = Math.floor(Math.min(w, h));
  if (s < 80) return;
  side = s; dpr = Math.min(window.devicePixelRatio || 1, 3);
  const n = S.size;
  cell = side / (n - 1 + 1.7); pad = cell * 0.85; R = cell * 0.485; SP = R * 0.55;
  canvas.style.width = canvas.style.height = side + 'px';
  canvas.width = canvas.height = Math.round(side * dpr);
  $('#boardBox').style.width = $('#boardBox').style.height = side + 'px';
  bgCache = null; sprites = null; lastSize = n;
  requestDraw();
}
new ResizeObserver(layout).observe($('#boardWrap'));
addEventListener('resize', layout);
addEventListener('orientationchange', () => setTimeout(layout, 200));

function rng(seed) { return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

function makeBoardBg() {
  const c = document.createElement('canvas'); c.width = c.height = Math.round(side * dpr);
  const g = c.getContext('2d'); g.scale(dpr, dpr);
  const base = g.createLinearGradient(0, 0, side, side);
  base.addColorStop(0, '#e6bb75'); base.addColorStop(0.45, '#dcaa5f'); base.addColorStop(1, '#cf9a4d');
  g.fillStyle = base; g.fillRect(0, 0, side, side);
  const r = rng(11);
  // broad tonal planks of colour
  for (let k = 0; k < 9; k++) {
    const y = r() * side, hgt = side * (0.08 + r() * 0.18);
    const lg = g.createLinearGradient(0, y, 0, y + hgt);
    const dark = r() < 0.5;
    lg.addColorStop(0, 'rgba(0,0,0,0)'); lg.addColorStop(0.5, dark ? 'rgba(110,60,10,.07)' : 'rgba(255,225,160,.10)'); lg.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = lg; g.fillRect(0, y, side, hgt);
  }
  // fine wavy grain
  for (let k = 0; k < 190; k++) {
    const y0 = r() * side, amp = 1.5 + r() * 6, f = 0.004 + r() * 0.012, ph = r() * 6.28;
    g.beginPath();
    for (let x = -8; x <= side + 8; x += 7) {
      const y = y0 + Math.sin(x * f + ph) * amp + Math.sin(x * f * 3.3 + ph * 1.7) * amp * 0.28;
      x <= -8 ? g.moveTo(x, y) : g.lineTo(x, y);
    }
    g.strokeStyle = `rgba(${95 + (r() * 40 | 0)},${55 + (r() * 30 | 0)},${12 + (r() * 22 | 0)},${0.03 + r() * 0.08})`;
    g.lineWidth = 0.5 + r() * 2.1; g.stroke();
  }
  // a few knots / pores
  for (let k = 0; k < 30; k++) {
    const x = r() * side, y = r() * side;
    g.fillStyle = `rgba(90,50,10,${0.04 + r() * 0.06})`; g.beginPath(); g.ellipse(x, y, 1 + r() * 7, 0.5 + r() * 1.2, 0, 0, 6.3); g.fill();
  }
  // vignette + inner bevel
  const vg = g.createRadialGradient(side / 2, side / 2, side * 0.35, side / 2, side / 2, side * 0.78);
  vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(70,35,0,.30)');
  g.fillStyle = vg; g.fillRect(0, 0, side, side);
  g.strokeStyle = 'rgba(255,240,200,.35)'; g.lineWidth = 1.5; g.strokeRect(0.75, 0.75, side - 1.5, side - 1.5);
  return c;
}

function pt(x, y) { return [pad + x * cell, pad + y * cell]; }

function drawGrid(g) {
  const n = S.size, a = pad, b = pad + (n - 1) * cell;
  g.save();
  g.strokeStyle = 'rgba(45,26,8,.74)'; g.lineWidth = Math.max(0.7, cell * 0.034);
  g.beginPath();
  for (let i = 0; i < n; i++) {
    const p = pad + i * cell;
    g.moveTo(a, p); g.lineTo(b, p); g.moveTo(p, a); g.lineTo(p, b);
  }
  g.stroke();
  g.lineWidth = Math.max(1.4, cell * 0.08); g.strokeRect(a, a, b - a, b - a);
  // star points
  const st = n === 9 ? [2, 4, 6] : n === 13 ? [3, 6, 9] : [3, 9, 15];
  g.fillStyle = 'rgba(40,22,6,.9)';
  for (const sx of st) for (const sy of st) {
    if (n === 9 && !((sx === 4 && sy === 4) || (sx !== 4 && sy !== 4))) continue;
    if (n === 13 && !((sx === 6 && sy === 6) || (sx !== 6 && sy !== 6))) continue;
    const [px, py] = pt(sx, sy); g.beginPath(); g.arc(px, py, cell * 0.12, 0, 6.3); g.fill();
  }
  // coordinates
  g.fillStyle = 'rgba(70,40,10,.62)'; g.font = `600 ${Math.max(8, cell * 0.36)}px ui-rounded, -apple-system, system-ui`;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  for (let i = 0; i < n; i++) {
    const p = pad + i * cell;
    g.fillText(Go.colLetters[i], p, pad * 0.42); g.fillText(Go.colLetters[i], p, side - pad * 0.42);
    g.fillText(String(n - i), pad * 0.42, p); g.fillText(String(n - i), side - pad * 0.42, p);
  }
  g.restore();
}

function makeSprite(color) {
  const size = 2 * R + 2 * SP, c = document.createElement('canvas');
  c.width = c.height = Math.ceil(size * dpr);
  const g = c.getContext('2d'); g.scale(dpr, dpr);
  const m = size / 2;
  g.save();
  g.shadowColor = 'rgba(40,18,0,.62)'; g.shadowBlur = R * 0.38 * dpr; g.shadowOffsetX = R * 0.07 * dpr; g.shadowOffsetY = R * 0.2 * dpr;
  g.fillStyle = '#000'; g.beginPath(); g.arc(m, m, R * 0.98, 0, 6.3); g.fill(); g.restore();
  let gr;
  if (color === 1) {
    gr = g.createRadialGradient(m - R * 0.34, m - R * 0.4, R * 0.04, m, m, R);
    gr.addColorStop(0, '#858585'); gr.addColorStop(0.16, '#444'); gr.addColorStop(0.58, '#111'); gr.addColorStop(1, '#000');
  } else {
    gr = g.createRadialGradient(m - R * 0.3, m - R * 0.36, R * 0.04, m, m, R);
    gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.55, '#f4f1e8'); gr.addColorStop(0.9, '#d6d2c4'); gr.addColorStop(1, '#b3aea0');
  }
  g.fillStyle = gr; g.beginPath(); g.arc(m, m, R, 0, 6.3); g.fill();
  if (color === 2) { // soft under-curve shade
    const sh = g.createRadialGradient(m + R * 0.25, m + R * 0.4, R * 0.1, m + R * 0.2, m + R * 0.3, R * 1.05);
    sh.addColorStop(0, 'rgba(120,110,90,0)'); sh.addColorStop(1, 'rgba(120,110,90,.28)');
    g.fillStyle = sh; g.beginPath(); g.arc(m, m, R, 0, 6.3); g.fill();
  }
  const hx = m - R * 0.36, hy = m - R * 0.42;
  const sp = g.createRadialGradient(hx, hy, 0, hx, hy, R * (color === 1 ? 0.5 : 0.38));
  sp.addColorStop(0, color === 1 ? 'rgba(255,255,255,.58)' : 'rgba(255,255,255,.95)'); sp.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = sp; g.beginPath(); g.arc(m, m, R, 0, 6.3); g.fill();
  c._size = size;
  return c;
}
function sprite(color) {
  if (!sprites) sprites = { 1: makeSprite(1), 2: makeSprite(2) };
  return sprites[color];
}
function drawStone(g, color, px, py, scale = 1, alpha = 1) {
  const sp = sprite(color), s = sp._size * scale;
  g.globalAlpha = alpha; g.drawImage(sp, px - s / 2, py - s / 2, s, s); g.globalAlpha = 1;
}

const ease = (t) => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);

function draw(now = performance.now()) {
  if (!S || !side) return;
  if (!bgCache) bgCache = makeBoardBg();
  const g = ctx;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, side, side);
  g.drawImage(bgCache, 0, 0, side, side);
  drawGrid(g);

  const V = viewState();
  const n = S.size, scoring = !V.rv && (S.phase === 'scoring' || (S.phase === 'done' && S.result && S.result.reason === 'score'));
  const dead = new Set(V.dead);
  let sc = null;
  if (scoring) sc = Go.score(game(), dead);

  // selection crosshair
  if (sel && myTurn()) {
    const [sx, sy] = pt(sel.x, sel.y);
    g.save(); g.strokeStyle = selErr ? 'rgba(200,50,30,.55)' : 'rgba(40,90,200,.45)'; g.lineWidth = Math.max(1, cell * 0.06);
    g.beginPath(); g.moveTo(pad, sy); g.lineTo(pad + (n - 1) * cell, sy); g.moveTo(sx, pad); g.lineTo(sx, pad + (n - 1) * cell); g.stroke(); g.restore();
  }

  // territory
  if (sc) {
    for (let i = 0; i < n * n; i++) {
      if ((V.board[i] === 0 || dead.has(i)) && sc.owner[i]) {
        const [px, py] = pt(i % n, (i / n) | 0), h = cell * 0.17;
        g.fillStyle = sc.owner[i] === 1 ? 'rgba(15,10,5,.85)' : 'rgba(255,252,240,.95)';
        g.strokeStyle = 'rgba(40,22,6,.5)'; g.lineWidth = 1;
        g.beginPath(); g.rect(px - h, py - h, h * 2, h * 2); g.fill(); g.stroke();
      }
    }
  }

  // stones
  const placing = new Map(anims.filter((a) => a.k === 'place').map((a) => [a.i, a]));
  for (let i = 0; i < n * n; i++) {
    const c = V.board[i]; if (!c) continue;
    const [px, py] = pt(i % n, (i / n) | 0);
    const an = placing.get(i);
    if (an) {
      const e = ease((now - an.t0) / an.dur);
      drawStone(g, c, px, py, 1 + 0.28 * (1 - e), 0.35 + 0.65 * e);
    } else if (dead.has(i)) {
      drawStone(g, c, px, py, 0.92, 0.38);
      g.save(); g.strokeStyle = c === 1 ? 'rgba(255,255,255,.7)' : 'rgba(0,0,0,.6)'; g.lineWidth = 1.6; const h = cell * 0.14;
      g.beginPath(); g.moveTo(px - h, py - h); g.lineTo(px + h, py + h); g.moveTo(px + h, py - h); g.lineTo(px - h, py + h); g.stroke(); g.restore();
    } else drawStone(g, c, px, py);
  }

  // captured stones fading away
  for (const a of anims) if (a.k === 'cap' && now >= a.t0) {
    const e = ease((now - a.t0) / a.dur), [px, py] = pt(a.i % n, (a.i / n) | 0);
    drawStone(g, a.color, px, py - e * cell * 0.25, 1 - 0.25 * e, 1 - e);
  }

  // last-move ring
  const lm = V.lastMove;
  if (lm && !lm.pass && V.board[lm.y * n + lm.x]) {
    const [px, py] = pt(lm.x, lm.y);
    g.save(); g.lineWidth = Math.max(1.6, cell * 0.09);
    g.strokeStyle = lm.color === 1 ? 'rgba(240,190,100,.95)' : 'rgba(190,100,20,.95)';
    g.beginPath(); g.arc(px, py, R * 0.46, 0, 6.3); g.stroke(); g.restore();
  }

  // ko marker
  if (S.phase === 'play' && V.ko >= 0 && V.board[V.ko] === 0) {
    const [px, py] = pt(V.ko % n, (V.ko / n) | 0), h = cell * 0.2;
    g.save(); g.strokeStyle = 'rgba(190,40,20,.9)'; g.lineWidth = Math.max(1.6, cell * 0.09); g.setLineDash([cell * 0.14, cell * 0.1]);
    g.strokeRect(px - h, py - h, h * 2, h * 2); g.restore();
  }

  // ghost stone
  if (sel && myTurn()) {
    const [px, py] = pt(sel.x, sel.y), pulse = 0.5 + 0.5 * Math.sin(now / 220);
    drawStone(g, me(), px, py, lifting ? 1.14 : 1, selErr ? 0.4 : 0.55 + 0.15 * pulse);
    if (selErr) {
      g.save(); g.strokeStyle = 'rgba(210,45,25,.95)'; g.lineWidth = Math.max(2, cell * 0.12); const h = cell * 0.2;
      g.beginPath(); g.moveTo(px - h, py - h); g.lineTo(px + h, py + h); g.moveTo(px + h, py - h); g.lineTo(px - h, py + h); g.stroke(); g.restore();
    }
  }

  // the move I've sent (waiting for the server), or the one the coach is unhappy with and the best answer to it
  const ring = ([x, y], color, dash) => {
    const [px, py] = pt(x, y); g.save(); g.strokeStyle = color; g.lineWidth = Math.max(2, cell * 0.11); if (dash) g.setLineDash([cell * 0.18, cell * 0.12]);
    g.beginPath(); g.arc(px, py, R * 1.06, 0, 6.3); g.stroke(); g.restore();
  };
  if (trying) { const [px, py] = pt(trying.x, trying.y); drawStone(g, me(), px, py, 1, 0.85); }
  if (advice && advice.move[0] >= 0) {
    const [px, py] = pt(...advice.move); drawStone(g, me(), px, py, 1, 0.75); ring(advice.move, 'rgba(215,50,30,.95)');
    const r = advice.reply; if (r && r[0] >= 0 && !V.board[r[1] * n + r[0]]) { const [qx, qy] = pt(...r); drawStone(g, Go.opp(me()), qx, qy, 0.9, 0.45); }
  }
  if (showing) ring(showing, 'rgba(40,150,70,.95)');
  const note = S.phase === 'done' && resultDismissed && noteAt(rvIdx === null ? S.moves.length : rvIdx);
  if (note && note.loss >= 1.5 && note.best[0] >= 0 && !V.board[note.best[1] * n + note.best[0]]) ring(note.best, 'rgba(40,150,70,.95)', true);

  // illegal-move pulse
  for (const a of anims) if (a.k === 'pulse') {
    const e = (now - a.t0) / a.dur; if (e < 0 || e > 1) continue;
    const [px, py] = pt(a.i % n, (a.i / n) | 0);
    g.save(); g.strokeStyle = `rgba(215,50,30,${1 - e})`; g.lineWidth = Math.max(2, cell * 0.12);
    g.beginPath(); g.arc(px, py, R * (0.6 + e * 0.9), 0, 6.3); g.stroke(); g.restore();
  }
}

let raf = 0;
function requestDraw() { if (!raf) raf = requestAnimationFrame(frame); }
function frame(now) {
  raf = 0;
  anims = anims.filter((a) => now < a.t0 + a.dur + 30);
  draw(now);
  if (anims.length || (sel && myTurn())) requestDraw();
}

/* ───────────────────────── touch / pointer input ───────────────────────── */
let down = null;
function canvasPos(e) {
  const r = canvas.getBoundingClientRect();
  const over = document.body.classList.contains('flip'); // the screen is upside down
  return { x: (over ? r.right - e.clientX : e.clientX - r.left) * (side / r.width), y: (over ? r.bottom - e.clientY : e.clientY - r.top) * (side / r.height) };
}
function snap(px, py) {
  const x = Math.round((px - pad) / cell), y = Math.round((py - pad) / cell);
  if (x < 0 || y < 0 || x >= S.size || y >= S.size) return null;
  return { x, y };
}
function setSel(p) {
  const same = sel && p && sel.x === p.x && sel.y === p.y;
  sel = p;
  if (!p) { selErr = null; hideToast(); return; }
  if (!same) haptic(4);
  const r = Go.play(game(), p.x, p.y);
  selErr = r.ok ? null : r;
  if (selErr) { toast(selErr.message, 'err', 6000, p.y); buzz(); }
  else hideToast();
}

// "Text mode": the reply field or chat box has focus (keyboard up). Taps on the board only dismiss the keyboard.
const typing = () => { const a = document.activeElement; return !!a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA') && a.type !== 'checkbox'; };
canvas.addEventListener('pointerdown', (e) => {
  if (!S) return;
  e.preventDefault();
  if (typing()) { document.activeElement.blur(); return; }
  const p = canvasPos(e);

  if (S.phase === 'scoring' && me()) {
    const s = snap(p.x, p.y);
    if (s && S.board[s.y * S.size + s.x]) { send({ t: 'toggleDead', x: s.x, y: s.y }); haptic(8); clack(0.4, 1.3); }
    return;
  }
  if (S.phase !== 'play') return;
  if (!me()) return;
  if (pending) return;
  if (advice) { advice = null; ui(); }
  if (!myTurn()) { toast(`It’s ${nameOf(S.turn)}’s turn — hang tight.`, 'info', 1800); return; }

  try { canvas.setPointerCapture(e.pointerId); } catch {}
  const touch = e.pointerType === 'touch' || e.pointerType === 'pen';
  const lift = touch ? cell * 1.0 : 0;
  down = { id: e.pointerId, lift, sx: p.x, sy: p.y, moved: false, confirm: false };

  if (sel) {
    const [qx, qy] = pt(sel.x, sel.y);
    if (Math.hypot(p.x - qx, p.y - qy) < cell * 0.75 && !selErr) { down.confirm = true; requestDraw(); return; }
  }
  aim(p, lift);
  lifting = true; requestDraw();
});
// The ghost floats `lift` above a touch so the finger doesn't hide it. Near the bottom edge the
// lift tapers to zero so the last rows stay reachable: aimY = max(y - lift, 2y - side).
function aimY(y, lift) { return lift ? Math.max(y - lift, 2 * y - side) : y; }
function aim(p, lift) {
  const s = snap(p.x, aimY(p.y, lift));
  if (!s) { return; }
  if (S.board[s.y * S.size + s.x]) { // occupied: don't select; tell them
    if (!sel || sel.x !== s.x || sel.y !== s.y) {
      setSel(null);
      toast('There’s already a stone there.', 'err', 1800, s.y);
      anims.push({ k: 'pulse', i: s.y * S.size + s.x, t0: performance.now(), dur: 500 });
    }
    return;
  }
  setSel(s);
}
canvas.addEventListener('pointermove', (e) => {
  if (!down || e.pointerId !== down.id) return;
  const p = canvasPos(e);
  if (Math.hypot(p.x - down.sx, p.y - down.sy) > 6) down.moved = true;
  if (down.confirm) { if (down.moved) down.confirm = false; else return; }
  aim(p, down.lift); requestDraw();
});
function endPointer(e, cancelled) {
  if (!down || e.pointerId !== down.id) return;
  const wasConfirm = down.confirm && !down.moved && !cancelled;
  down = null; lifting = false;
  if (wasConfirm) placeSel();
  requestDraw(); ui();
}
canvas.addEventListener('pointerup', (e) => endPointer(e, false));
canvas.addEventListener('pointercancel', (e) => endPointer(e, true));

function placeSel() {
  if (typing()) return;
  if (!sel || selErr || !myTurn() || pending) return;
  submit(sel);
}

/* ───────────────────────── HUD ───────────────────────── */
function fillPlayer(el, color) {
  const p = S.players[color];
  const chip = $('.chip', el); chip.className = 'chip ' + (p ? 'c' + color : 'c0');
  $('.pname', el).textContent = p ? p.name + (S.you === color && !shared() ? ' (you)' : '') : 'Waiting for opponent…';
  const sub = $('.psub', el);
  sub.textContent = '';
  if (p) {
    const d = document.createElement('span'); d.className = 'dot' + (p.online ? '' : ' off'); sub.appendChild(d);
    sub.appendChild(document.createTextNode(`${NAMES[color]}${shared() ? '' : ` · ${p.bot ? 'computer' : p.online ? 'online' : 'away'}`}${!p.bot && p.coach && p.coach !== 'off' ? ` · coach: ${COACH[p.coach].toLowerCase()}` : ''}`));
  } else sub.textContent = NAMES[color];
  $('.capn', el).textContent = viewState().captures[color];
  el.classList.toggle('turn', S.phase === 'play' && S.turn === color);
}

function ui() {
  if (!S) return;
  const m = host(), o = Go.opp(m);
  fillPlayer($('#pTop'), o); fillPlayer($('#pBot'), m);
  gameEl.classList.toggle('local', shared()); document.body.classList.toggle('flip', shared() && face && S.phase === 'play' && me() !== host());
  $('#menu [data-act=face]').hidden = !shared(); $('#menu [data-act=face]').textContent = 'Face to face: ' + (face ? 'on' : 'off');
  $('#menu [data-act=invite]').hidden = $('#menu [data-act=notif]').hidden = shared();
  $('#roomTag').textContent = S.room + (S.watchers ? ` · ${S.watchers} watching` : '');

  const st = $('#status'), L = $('#leftBtn'), M = $('#mainBtn');
  const nm = (c) => nameOf(c);
  const yours = shared() ? `<b>${nm(me())}</b> to play` : 'Your move';
  let status = '', leftTxt = 'Pass', leftOn = false, mainTxt = 'Place stone', mainOn = false;

  if (S.phase === 'waiting') {
    status = `Waiting for a friend — game code <b>${S.room}</b>`;
    mainTxt = 'Invite a friend'; mainOn = true; leftTxt = 'Pass';
  } else if (S.phase === 'play') {
    const lm = S.lastMove, n = S.size;
    const last = lm ? (lm.pass ? `${nm(lm.color)} passed` : `${nm(lm.color)} played ${Go.coord(n, lm.x, lm.y)}`) : '';
    if (!me()) status = `Watching · ${nm(S.turn)} to move`;
    else if (myTurn()) {
      if (pending && coached()) status = 'The coach is checking…';
      else if (showing && sel && sel.x === showing[0] && sel.y === showing[1]) status = `The coach suggests <b>${spot(showing)}</b>`;
      else if (selErr) status = `<span style="color:var(--danger)">Not allowed — pick another point</span>`;
      else if (sel) status = `Tap <b>${Go.coord(n, sel.x, sel.y)}</b> again or press Place`;
      else status = `${yours} <small>· ${last || 'tap the board to aim'}</small>`;
      if (!sel && S.ko >= 0) status = `${yours} <small>· ko at ${Go.coord(n, S.ko % n, (S.ko / n) | 0)} — can’t retake yet</small>`;
    } else status = `${nm(S.turn)} is thinking… <small>${last ? '· ' + last : ''}</small>`;
    leftOn = !!(myTurn() && !pending); mainOn = !!(myTurn() && sel && !selErr && !pending);
    mainTxt = myTurn() ? (sel && !selErr ? `Place ${Go.coord(n, sel.x, sel.y)}` : 'Place stone') : 'Waiting…';
    if (canNudge()) { mainTxt = `Nudge ${nm(S.turn)}`; mainOn = true; }
  } else if (S.phase === 'scoring') {
    const sc = Go.score(game(), new Set(S.dead));
    status = `Black <b>${sc.black}</b> · White <b>${sc.white}</b> + ${sc.komi} komi <small>· tap dead groups</small>`;
    const iAcc = S.accepts.includes(me());
    leftTxt = 'Resume'; leftOn = !!me();
    mainTxt = iAcc ? 'Waiting for ' + nm(Go.opp(me())) : 'Accept score';
    mainOn = !!me() && !iAcc;
    if (iAcc && canNudge()) { mainTxt = `Nudge ${nm(Go.opp(me()))}`; mainOn = true; }
  } else if (S.phase === 'done') {
    status = resultLine();
    leftTxt = 'Pass'; leftOn = false;
    const iVoted = S.rematch.includes(me());
    mainTxt = iVoted ? 'Waiting for ' + nm(Go.opp(me())) : 'Rematch'; mainOn = !!me() && !iVoted;
  }
  if (rvIdx !== null && replay()) status = `Reviewing the game <small>· slide to the end to see the result</small>`;
  st.innerHTML = status;
  L.textContent = leftTxt; L.disabled = !leftOn;
  M.textContent = mainTxt; M.disabled = !mainOn;

  const canResign = !!(me() && (S.phase === 'play' || S.phase === 'scoring'));
  $('#menu [data-act=resign]').hidden = !canResign; $('#resignLink').hidden = !canResign;
  $('#menu [data-act=coach]').hidden = $('#coachChip').hidden = !me() || S.phase === 'done' || S.phase === 'scoring';
  if (me()) $('#coachChip').textContent = coached() ? 'Coach: on' : 'Coach: off';
  paintCoach();
  $('#menu [data-act=sound]').textContent = 'Sound: ' + (soundOn ? 'on' : 'off');

  paintReview();
  // result overlay
  const showRes = S.phase === 'done' && !resultDismissed;
  $('#result').hidden = !showRes;
  if (showRes) fillResult();
}

function resultLine() {
  const r = S.result; if (!r) return '';
  if (r.reason === 'resign') return `${nameOf(Go.opp(r.winner))} resigned · <b>${nameOf(r.winner)}</b> wins`;
  return `<b>${nameOf(r.winner)}</b> wins by ${r.margin}`;
}
function fillResult() {
  const r = S.result, won = me() && r.winner === me();
  $('#resChip').className = 'trophy chip c' + r.winner;
  $('#resTitle').textContent = !me() || shared() ? `${nameOf(r.winner)} wins` : won ? 'You win!' : 'You lost.';
  $('#resBody').textContent = r.reason === 'resign'
    ? `${nameOf(Go.opp(r.winner))} resigned.`
    : `${nameOf(r.winner)} wins by ${r.margin}. Black ${r.black} · White ${r.white} + ${r.komi} komi.`;
  const box = $('#resStats'); box.textContent = '';
  for (const c of [1, 2]) {
    const ns = (S.notes || []).filter((k) => S.moves[k.n - 1] && S.moves[k.n - 1][2] === c); if (!ns.length) continue;
    const bad = ns.filter((k) => k.loss >= 6).length, avg = ns.reduce((s, k) => s + k.loss, 0) / ns.length, d = document.createElement('div');
    d.textContent = `${nameOf(c)}: ${bad} bad move${bad === 1 ? '' : 's'}, ${avg.toFixed(1)} points lost per move`; box.appendChild(d);
  }
  const voted = S.rematch.includes(me());
  const b = $('#rematchBtn'); b.textContent = voted ? 'Waiting for opponent…' : 'Rematch (swap colours)'; b.disabled = !me() || voted;
}

/* ───────────────────────── in-app confirm ───────────────────────── */
function askConfirm({ title, body, ok, danger }) {
  return new Promise((resolve) => {
    $('#cTitle').textContent = title; $('#cBody').textContent = body || '';
    const okb = $('#cOk'), no = $('#cNo'), box = $('#confirm');
    okb.textContent = ok; okb.className = 'btn big ' + (danger ? 'danger' : 'primary');
    box.hidden = false;
    const done = (v) => { box.hidden = true; okb.onclick = no.onclick = box.onclick = null; resolve(v); };
    okb.onclick = () => done(true); no.onclick = () => done(false);
    box.onclick = (e) => { if (e.target === box) done(false); };
  });
}
async function resign() {
  const live = S && me() && (S.phase === 'play' || S.phase === 'scoring');
  if (!live) return;
  if (await askConfirm({ title: shared() ? `${nameOf(me())} resigns?` : 'Resign this game?', body: `${nameOf(Go.opp(me()))} will win. You can start a rematch afterwards.`, ok: 'Resign', danger: true })) { send({ t: 'resign' }); haptic(12); }
}
$('#resignLink').addEventListener('click', resign);

/* ───────────────────────── buttons ───────────────────────── */
$('#leftBtn').addEventListener('click', () => {
  if (S.phase === 'play') { if (!tooSoon()) submit(null); }
  else if (S.phase === 'scoring') send({ t: 'resume' });
});
// A nudge is a text message you send yourself: it opens Messages with the game link ready to go.
function canNudge() {
  const o = me() && Go.opp(me()), p = o && S.players[o];
  if (!p || p.bot || S.bot || shared() || p.online) return false; // only worth nudging someone who has stepped away
  if (S.phase === 'play') return S.turn === o;
  return S.phase === 'scoring' && S.accepts.includes(me()) && !S.accepts.includes(o);
}
async function nudge() {
  const url = `${location.origin}${location.pathname}?r=${S.room}`;
  const what = S.phase === 'scoring' ? 'Your turn to accept the score' : 'Your move';
  const text = `${what} in our game of Go 🙂 ${url}`;
  const mobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
  if (mobile) { location.href = `sms:${/iPhone|iPad|iPod/i.test(navigator.userAgent) ? '&' : '?'}body=${encodeURIComponent(text)}`; return; }
  try { if (navigator.share) { await navigator.share({ text }); return; } } catch (e) { if (e && e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(text); toast('Nudge copied — paste it to your friend.', 'info'); }
  catch { prompt('Send this to your friend:', text); }
}
$('#mainBtn').addEventListener('click', () => {
  if (canNudge()) return nudge();
  if (S.phase === 'play') placeSel();
  else if (S.phase === 'waiting' && !S.bot) invite();
  else if (S.phase === 'scoring') send({ t: 'accept' });
  else if (S.phase === 'done') send({ t: 'rematch' });
});
$('#rematchBtn').addEventListener('click', () => send({ t: 'rematch' }));
$('#resCloseBtn').addEventListener('click', () => { resultDismissed = true; ui(); requestDraw(); });

const menu = $('#menu');
$('#moreBtn').addEventListener('click', (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; ui(); });
document.addEventListener('click', (e) => { if (!menu.hidden && !menu.contains(e.target)) menu.hidden = true; });
menu.addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  menu.hidden = true;
  switch (b.dataset.act) {
    case 'invite': if (S.bot) toast('You’re playing the computer — no invite needed.', 'info'); else invite(); break;
    case 'coach': openCoach(); break;
    case 'face': setFace(!face); ui(); requestDraw(); break;
    case 'learn': openLearn(); break;
    case 'notif': notifClick(); break;
    case 'sound': soundOn = !soundOn; store.set('gt.sound', soundOn ? '1' : '0'); clack(); ui(); break;
    case 'resign': resign(); break;
    case 'leave': // back to the lobby; your seat is kept, the game stays in "Your games"
      intent = null; S = null; document.body.classList.remove('flip'); closeSocket(); history.replaceState(null, '', location.pathname);
      codeEl.value = ''; showScreen('lobby');
      break;
  }
});

async function invite() {
  const url = `${location.origin}${location.pathname}?r=${S.room}`;
  const text = `Join my game of Go on GoTime — code ${S.room}`;
  try {
    if (navigator.share) { await navigator.share({ title: 'GoTime', text, url }); return; }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(url); toast('Invite link copied — paste it to your friend.', 'info'); }
  catch { prompt('Send this link to your friend:', url); }
}

/* ───────────────────────── chat ───────────────────────── */
const msgsEl = $('#msgs'), msgs = msgsEl, sheet = $('#sheet'), badge = $('#badge');
let unread = 0;
const EMOJI_ONLY = /^(?:\p{Extended_Pictographic}|️|‍){1,6}$/u;

function addChat(m, silent) {
  const el = document.createElement('div');
  const mine = m.cid && m.cid === clientId;
  if (m.system) { el.className = 'm sys'; el.textContent = m.text; }
  else {
    el.className = 'm' + (mine ? ' mine' : '') + (EMOJI_ONLY.test(m.text) ? ' emoji' : '');
    const f = document.createElement('span'); f.className = 'from'; f.textContent = m.from + (m.color ? ` · ${NAMES[m.color]}` : '');
    const t = document.createElement('span'); t.textContent = m.text;
    el.append(f, t);
  }
  const nearBottom = msgsEl.scrollHeight - msgsEl.scrollTop - msgsEl.clientHeight < 80;
  msgsEl.appendChild(el);
  if (nearBottom || silent) msgsEl.scrollTop = msgsEl.scrollHeight;
  if (!m.system) showInStrip(m, mine, silent);
  if (silent || m.system || mine) return;
  blip(); haptic(6);
  if (sheet.hidden) { unread++; updateBadge(); }
}
// The latest message stays visible under the board so you can read and answer without opening chat.
function showInStrip(m, mine, silent) {
  const b = $('#stripMsg');
  b.className = mine ? 'mine' : '';
  $('.sf', b).textContent = mine ? 'You' : m.from;
  $('.st', b).textContent = m.text;
  if (!silent && !mine) { void b.offsetWidth; b.classList.add('fresh'); }
}
function resetStrip() {
  const b = $('#stripMsg'); b.className = 'empty'; $('.sf', b).textContent = ''; $('.st', b).textContent = 'No messages yet — talk some smack'
}
function updateBadge() { badge.hidden = unread === 0; badge.textContent = unread > 9 ? '9+' : unread; }
$('#stripMsg').addEventListener('click', openChat);
$('#stripForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const i = $('#stripInput'), text = i.value.trim(); if (!text) return;
  send({ t: 'chat', text, name: myName }); i.value = ''; haptic(6); i.blur(); window.scrollTo(0, 0);
});
$('#stripInput').addEventListener('blur', () => setTimeout(() => window.scrollTo(0, 0), 50));
function openChat() {
  sheet.hidden = false; unread = 0; updateBadge(); fitSheet();
  requestAnimationFrame(() => { msgsEl.scrollTop = msgsEl.scrollHeight; });
}
function closeChat() { sheet.hidden = true; $('#chatInput').blur(); }
$('#chatBtn').addEventListener('click', openChat);
$('#sheetClose').addEventListener('click', closeChat);
$('#chatForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const i = $('#chatInput'), text = i.value.trim(); if (!text) return;
  send({ t: 'chat', text, name: myName }); i.value = ''; haptic(6);
});
$('#quick').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  send({ t: 'chat', text: b.textContent, name: myName }); haptic(6);
});
function fitSheet() {
  const v = window.visualViewport; if (!v) return;
  sheet.style.top = v.offsetTop + 'px'; sheet.style.bottom = 'auto'; sheet.style.height = v.height + 'px';
  if (!sheet.hidden) requestAnimationFrame(() => { msgsEl.scrollTop = msgsEl.scrollHeight; });
}
if (window.visualViewport) {
  visualViewport.addEventListener('resize', fitSheet);
  visualViewport.addEventListener('scroll', fitSheet);
}
$('#chatInput').addEventListener('focus', () => setTimeout(() => { window.scrollTo(0, 0); fitSheet(); }, 250));

/* ───────────────────────── alerts (web push) ───────────────────────── */
const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = navigator.standalone === true || (window.matchMedia && matchMedia('(display-mode: standalone)').matches);
let pushKey = null, swReg = null;
const canPush = () => !!(swReg && 'PushManager' in window && 'Notification' in window);
const b64uBytes = (s) => { s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return Uint8Array.from(atob(s), (c) => c.charCodeAt(0)); };
const sameKey = (buf, bytes) => { const a = new Uint8Array(buf || []); return a.length === bytes.length && a.every((v, i) => v === bytes[i]); };
const postJson = (url, body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

async function initPush() {
  if (!('serviceWorker' in navigator)) return;
  try { const r = await fetch('api/push/key'); if (!r.ok) return; pushKey = (await r.json()).key; } catch { return; }
  if (!pushKey) return;                                   // this server doesn't do push (e.g. local Node)
  try { swReg = await navigator.serviceWorker.register('sw.js'); } catch {}
  navigator.serviceWorker.addEventListener('message', (e) => { if (e.data && e.data.t === 'open' && e.data.room) openRoomFromAlert(e.data.room); });
  if (canPush() && Notification.permission === 'granted') { try { await subscribePush(); } catch {} } // keep server in sync
  await paintNotifBtn();
}
function openRoomFromAlert(room) { if (!myName) return; if (S && S.room === room) return; S = null; enterRoom(room); }

async function currentSub() { try { return swReg ? await swReg.pushManager.getSubscription() : null; } catch { return null; } }
async function paintNotifBtn() {
  const b = $('#notifBtn');
  if (!pushKey) { b.hidden = true; return; }
  if (!canPush()) {
    b.hidden = true; return;                              // e.g. an iPhone browser tab: no push there, so don't offer it
  }
  b.hidden = false;
  if (Notification.permission === 'denied') b.textContent = '🔔 Alerts are blocked — how to fix';
  else if (Notification.permission === 'granted' && await currentSub()) b.textContent = '🔔 Alerts are on — tap to turn off';
  else b.textContent = '🔔 Turn on “your move” alerts';
}
async function subscribePush() {
  const want = b64uBytes(pushKey);
  let sub = await swReg.pushManager.getSubscription();
  if (sub && !sameKey(sub.options && sub.options.applicationServerKey, want)) { await sub.unsubscribe(); sub = null; }
  if (!sub) sub = await swReg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: want });
  const r = await postJson('api/push/subscribe', { id: clientId, sub: sub.toJSON() });
  if (!r.ok) throw new Error('subscribe failed');
}
async function disablePush() {
  const sub = await currentSub();
  if (sub) { const endpoint = sub.endpoint; await sub.unsubscribe(); try { await postJson('api/push/unsubscribe', { id: clientId, endpoint }); } catch {} }
}
function showHelp(title, html) {
  $('#notifHelpTitle').textContent = title; $('#notifHelpBody').innerHTML = html; $('#notifHelp').hidden = false;
}
async function notifClick() {
  if (!pushKey) { toast('Alerts aren’t available on this server.', 'info'); return; }
  if (!canPush()) {
    showHelp('Get “your move” alerts', `<p>iPhone only sends alerts to apps on your Home Screen. It takes a minute:</p>
      <ol><li>In Safari, tap the <b>Share</b> button.</li><li>Choose <b>Add to Home Screen</b>, then <b>Add</b>.</li>
      <li>Open <b>GoTime</b> from your Home Screen.</li><li>Tap <b>“Turn on your move alerts”</b> there and allow notifications.</li></ol>
      <p>Your games live in Safari until you move them: in the Home Screen app, open <b>Move your games to another device</b> and use a code from Safari.</p>`);
    return;
  }
  if (Notification.permission === 'denied') {
    showHelp('Alerts are blocked', `<p>Notifications for GoTime were turned off. To fix it, open <b>Settings → Notifications → GoTime</b> and turn on <b>Allow Notifications</b>, then come back here.</p>`);
    return;
  }
  if (Notification.permission === 'granted' && await currentSub()) {
    await disablePush(); await paintNotifBtn(); toast('Alerts off.', 'info'); return;
  }
  const perm = await Notification.requestPermission();   // must be inside the tap
  if (perm === 'granted') { try { await subscribePush(); toast('Alerts on — we’ll ping you when it’s your move.', 'info', 3500); } catch { toast('Couldn’t turn on alerts. Try again.', 'err'); } }
  await paintNotifBtn();
}
$('#notifBtn').addEventListener('click', notifClick);

/* ───────────────────────── move games to another device ───────────────────────── */
const xfer = $('#xfer');
document.querySelectorAll('.overlay [data-close]').forEach((b) => b.addEventListener('click', () => { b.closest('.overlay').hidden = true; }));
$('#xferBtn').addEventListener('click', () => { $('#xferCode').hidden = true; $('#xferMsg').hidden = true; $('#xferInput').value = ''; xfer.hidden = false; });
$('#xferMake').addEventListener('click', async () => {
  const btn = $('#xferMake'); btn.disabled = true;
  try {
    const r = await postJson('api/transfer', { id: clientId, name: myName, rooms: games.map((g) => g.room) });
    const j = await r.json(); if (!r.ok) throw new Error(j.error);
    $('#xferCodeText').textContent = j.code; $('#xferCode').hidden = false; haptic(8);
  } catch { xferMsg('Couldn’t make a code. Check your connection and try again.'); }
  finally { btn.disabled = false; }
});
$('#xferInput').addEventListener('input', (e) => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, ''); });
$('#xferInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#xferUse').click(); });
function xferMsg(t, good) { const m = $('#xferMsg'); m.textContent = t; m.className = good ? 'ok' : 'err'; m.hidden = !t; }
$('#xferUse').addEventListener('click', async () => {
  const code = $('#xferInput').value.replace(/[^A-Z0-9]/g, '');
  if (code.length !== 8) return xferMsg('Codes are 8 letters and numbers, like K7QH-2MPD.');
  const btn = $('#xferUse'); btn.disabled = true;
  try {
    const r = await postJson('api/claim', { code }); const j = await r.json();
    if (!r.ok) return xferMsg(j.error || 'That code didn’t work.');
    clientId = j.id; store.set('gt.id', clientId);
    if (j.name) { myName = j.name; store.set('gt.name', myName); nameEl.value = myName; }
    for (const room of j.rooms || []) if (!games.some((g) => g.room === room)) games.push({ room, size: 0, phase: 'play', you: 0, turn: 0, moveNumber: 0, touched: Date.now() });
    saveGames();
    xferMsg(`Done — you’re ${myName || 'back in'} on this device.`, true);
    await refreshGames(true);
    renderGames();
    if (canPush() && Notification.permission === 'granted') { try { await subscribePush(); } catch {} }
    setTimeout(() => { xfer.hidden = true; }, 1400);
  } catch { xferMsg('Couldn’t reach the server. Try again.'); }
  finally { btn.disabled = false; }
});

/* ───────────────────────── presence ───────────────────────── */
// Tell the server when the app is backgrounded, so it sends a push instead of assuming we're looking.
const presence = () => send({ t: document.visibilityState === 'visible' ? 'here' : 'away' });
document.addEventListener('visibilitychange', presence);
addEventListener('pagehide', () => send({ t: 'away' }));

/* ───────────────────────── how to play ───────────────────────── */
const learn = $('#learn');
const openLearn = () => { learn.hidden = false; $('.learn-body').scrollTop = 0; };
const closeLearn = () => { learn.hidden = true; };
$('#learnBtn').addEventListener('click', openLearn);
$('#learnClose').addEventListener('click', closeLearn);
$('#learnDone').addEventListener('click', closeLearn);

/* ───────────────────────── boot ───────────────────────── */
(function boot() {
  const qs = new URLSearchParams(location.search);
  const urlRoom = (qs.get('r') || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
  if (urlRoom && myName) enterRoom(urlRoom);
  else {
    if (urlRoom) { codeEl.value = urlRoom; lobbyErr('You’ve been invited to game ' + urlRoom + ' — enter your name and tap Join.'); }
    refreshGames();
  }
  initPush();
})();

// Test hook (harmless in production): lets automated tests read state.
window.__gt = { get S() { return S; }, get geom() { return { side, cell, pad }; }, get sel() { return sel; } };
})();
