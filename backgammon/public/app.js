(() => {
'use strict';
const BG = window.BG;
const $ = (s, r = document) => r.querySelector(s);
const NAMES = { 1: 'Ivory', 2: 'Walnut' };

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
let clientId = store.get('bg.id');
if (!clientId) { clientId = uid(); store.set('bg.id', clientId); }
let myName = store.get('bg.name', store.get('gt.name', ''));
let soundOn = store.get('bg.sound', '1') === '1';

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
let ws, retry = 0, intent = null, S = null, pending = false, pingTimer = 0;

// URLs are relative to the page, so the app works at "/" (local) and "/backgammon/" (branchesthreads.com).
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

let mode = store.get('bg.mode', 'friend'); if (!['friend', 'computer', 'local'].includes(mode)) mode = 'friend';
let face = store.get('bg.face', '0') === '1'; // two people on one phone, sitting across from each other
let botLevel = store.get('bg.bl', 'basic') === 'strong' ? 'strong' : 'basic';
let target = Number(store.get('bg.target', '0')); if (![0, 3, 5, 7].includes(target)) target = 0;
let cubeOn = store.get('bg.cube', '0') === '1';
function paintNew() {
  document.querySelectorAll('#targetSeg button').forEach((b) => b.classList.toggle('on', Number(b.dataset.target) === target));
  document.querySelectorAll('#cubeSeg button').forEach((b) => b.classList.toggle('on', (b.dataset.cube === '1') === cubeOn));
  document.querySelectorAll('#modeSeg button').forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
  document.querySelectorAll('#botLevel button').forEach((b) => b.classList.toggle('on', b.dataset.level === botLevel));
  $('#botOpts').hidden = mode !== 'computer'; $('#localOpts').hidden = mode !== 'local';
  document.querySelectorAll('#faceSeg button').forEach((b) => b.classList.toggle('on', (b.dataset.face === '1') === face));
  $('#createBtn').textContent = mode !== 'friend' ? 'Start playing' : 'Create game & invite';
}
paintNew();
$('#modeSeg').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; mode = b.dataset.mode; store.set('bg.mode', mode); paintNew(); haptic(); });
$('#targetSeg').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; target = Number(b.dataset.target); store.set('bg.target', target); paintNew(); haptic(); });
$('#cubeSeg').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; cubeOn = b.dataset.cube === '1'; store.set('bg.cube', cubeOn ? '1' : '0'); paintNew(); haptic(); });
$('#botLevel').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; botLevel = b.dataset.level; store.set('bg.bl', botLevel); paintNew(); haptic(); });
$('#faceSeg').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { setFace(b.dataset.face === '1'); paintNew(); haptic(); } });
function setFace(on) { face = on; store.set('bg.face', on ? '1' : '0'); }
const name2El = $('#name2'); name2El.value = store.get('bg.name2', '');
name2El.addEventListener('keydown', (e) => { if (e.key === 'Enter') name2El.blur(); });
const secondPlayer = () => { const n = name2El.value.trim().slice(0, 16); store.set('bg.name2', n); return { local: { name: n || 'Player 2' } }; };
const nameEl = $('#name'), codeEl = $('#code');
nameEl.value = myName;
function needName() {
  myName = nameEl.value.trim().slice(0, 16);
  if (!myName) { lobbyErr('Pick a name so your friends know who’s talking smack.'); nameEl.focus(); return false; }
  store.set('bg.name', myName); lobbyErr(''); return true;
}
$('#createBtn').addEventListener('click', async () => {
  if (!needName()) return;
  const btn = $('#createBtn'); btn.disabled = true;
  try {
    const r = await fetch('api/new', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cube: cubeOn, target, ...(mode === 'local' ? secondPlayer() : mode === 'computer' ? { vs: { level: botLevel } } : {}) }) });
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
try { games = JSON.parse(store.get('bg.games', '[]')) || []; } catch {}
const saveGames = () => store.set('bg.games', JSON.stringify(games.slice(0, 30)));
function upsertGame(sum) {
  const i = games.findIndex((g) => g.room === sum.room);
  if (i >= 0) games[i] = { ...games[i], ...sum }; else games.unshift(sum);
  saveGames();
}
function forgetGame(room) { games = games.filter((g) => g.room !== room); saveGames(); renderGames(); }
function rememberGame(s) {
  const you = s.local ? s.local.host : s.you, opp = you ? s.players[3 - you] : null;
  upsertGame({
    local: !!s.local, players: { 1: s.players[1] && s.players[1].name, 2: s.players[2] && s.players[2].name },
    room: s.room, score: s.score, stage: s.stage, phase: s.phase, you, turn: s.turn, moveNumber: s.moveNumber,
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
  return g.turn === g.you ? [g.stage === 'roll' ? 'Your roll' : 'Your move', 'go'] : ['Their turn', ''];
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
    sub.textContent = `${g.score && g.you ? `${g.score[g.you]}–${g.score[3 - g.you]} · ` : ''}${g.moveNumber === 1 ? '1 move' : (g.moveNumber || 0) + ' moves'}${g.local ? ' · same phone' : ''} · ${ago(g.touched || Date.now())}`;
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
let done = [];             // the steps of my move so far, not yet sent: [[from, to]…]
let selPt = 0;             // my point whose checker is selected (0 = none)
let drag = null;           // { from, x, y, moved } while a checker is under the finger
let flight = null;         // checkers sliding: { base, steps: [[p, from, to]…], t0 }
let diceT0 = 0;            // when the dice on show were thrown (for the tumble)
let advice = null;         // the coach's message about the move I just tried
let showing = null;        // the coach's better move, while it's on the board
let resultDismissed = false, toastTimer = 0;
const STEP_MS = 300, ROLL_MS = 650;
const COACH = { off: 'Off', any: 'Any mistake', slight: 'Slightly bad moves', bad: 'Bad moves', verybad: 'Very bad moves' };
let coachPref = store.get('bg.coach', 'bad'); if (!COACH[coachPref]) coachPref = 'bad';

const me = () => (S && S.you) || 0; // on a shared phone, whoever's turn it is
const shared = () => !!(S && S.local);
const host = () => (shared() ? S.local.host : me() || 1); // whose side of the table the phone is on
let turnAt = 0;                      // when the turn last changed: on a shared phone, a tap right after it was meant for the turn before
const tooSoon = () => shared() && performance.now() - turnAt < 600;
const seen = host;                 // whose side of the board we're sitting on; it stays put on a shared phone
const across = () => !!me() && me() !== seen();
const myTurn = () => !!(S && S.phase === 'play' && me() && S.turn === me());
const mayDouble = () => myTurn() && S.stage === 'roll' && !!S.cube && S.noDouble === '';
const moving = () => myTurn() && S.stage === 'move' && !pending;

/** The position with my unsent steps applied. */
function live() {
  if (!done.length) return S.board;
  const b = BG.copy(S.board); for (const [f, t] of done) raw(b, me(), f, t); return b;
}
function raw(b, p, f, t) { const q = 3 - p; b[p][f]--; b[p][t]++; if (t && b[q][25 - t] === 1) { b[q][25 - t] = 0; b[q][25]++; return true; } return false; }

let stepCache = {};
function nexts(steps = done) {
  if (!myTurn() || S.stage !== 'move') return [];
  const k = S.room + S.game + ':' + S.moveNumber + ':' + JSON.stringify(steps);
  if (stepCache.k !== S.moveNumber + S.room + S.game) stepCache = { k: S.moveNumber + S.room + S.game };
  return stepCache[k] || (stepCache[k] = BG.nextSteps(S.board, me(), S.dice, steps));
}
/** Everywhere the checker on `from` can get to, one die or several: Map(to -> steps). */
function targets(from) {
  const out = new Map(); let ring = [{ at: from, steps: [] }];
  while (ring.length) {
    const next = [];
    for (const r of ring) for (const s of nexts([...done, ...r.steps])) {
      if (s.from !== r.at || out.has(s.to)) continue;
      const steps = [...r.steps, [s.from, s.to]]; out.set(s.to, steps); if (s.to) next.push({ at: s.to, steps });
    }
    ring = next;
  }
  return out;
}
const complete = () => moving() && !nexts().length;

/* ───────────────────────── game review ───────────────────────── */
let rvIdx = null, replayCache = null;
function replay() {
  if (!S || S.phase !== 'done' || !Array.isArray(S.moves) || !S.moves.length) return null;
  const key = S.room + ':' + S.game;
  if (replayCache && replayCache.key === key) return replayCache.states;
  let b = BG.newBoard(); const states = [b];
  for (const m of S.moves) { b = BG.copy(b); for (const [f, t] of m.play) raw(b, m.p, f, t); states.push(b); }
  replayCache = { key, states }; return states;
}
function setReview(i) {
  const st = replay(); if (!st) return;
  i = Math.max(0, Math.min(st.length - 1, i)); rvIdx = i; flight = null; ui(); requestDraw(); haptic(4);
}
const lossWords = (l) => (l >= 0.16 ? 'very bad' : l >= 0.08 ? 'bad' : l >= 0.04 ? 'slightly bad' : 'a small mistake');
function paintReview() {
  const st = S && S.phase === 'done' && resultDismissed ? replay() : null;
  $('#review').hidden = !st;
  if (!st) { rvIdx = null; return; }
  const last = st.length - 1, i = rvIdx === null ? last : rvIdx, sl = $('#rvSlider');
  sl.max = last; sl.value = i;
  const L = $('#reviewLabel'); L.textContent = '';
  const line = (t, c) => { const d = document.createElement('div'); d.textContent = t; if (c) d.className = c; L.appendChild(d); };
  const m = i ? S.moves[i - 1] : null;
  line(m ? `${i} of ${last} · ${nameOf(m.p)} ${m.dice.join('-')}: ${m.notation}` : 'The start');
  if (m && m.best) line(`${lossWords(m.loss)[0].toUpperCase() + lossWords(m.loss).slice(1)}, −${m.loss.toFixed(2)}. Better: ${m.best.notation}`, 'rv-bad');
  else line(m && m.loss != null && m.play.length ? 'Good move' : '\u00a0', 'rv-ok');
  for (const c of (S.cubes || []).filter((c) => c.at === i && c.action !== 'roll')) line(`${nameOf(c.p)} ${{ double: `doubled to ${c.value}`, take: 'took', drop: 'dropped' }[c.action]}${c.best ? ` (−${c.loss.toFixed(2)}: better to ${c.best})` : ''}`, c.best ? 'rv-bad' : 'rv-ok');
  for (const c of (S.cubes || []).filter((c) => c.at === i && c.action === 'roll')) line(`${nameOf(c.p)} should have doubled here (−${c.loss.toFixed(2)})`, 'rv-bad');
  $('#rvStart').disabled = $('#rvBack').disabled = i === 0;
  $('#rvFwd').disabled = $('#rvEnd').disabled = i === last;
  const worse = (from, dir) => { for (let k = from + dir; k >= 1 && k <= last; k += dir) if ((S.moves[k - 1].loss || 0) >= 0.08 || (S.cubes || []).some((c) => c.at === k && c.loss >= 0.08)) return k; return 0; };
  $('#rvMiss').hidden = !worse(0, 1); $('#rvMiss').onclick = () => setReview(worse(i === last ? 0 : i, 1) || worse(0, 1));
}
$('#rvSlider').addEventListener('input', (e) => setReview(Number(e.target.value)));
$('#rvStart').addEventListener('click', () => setReview(0));
$('#rvBack').addEventListener('click', () => setReview((rvIdx === null ? replay().length - 1 : rvIdx) - 1));
$('#rvFwd').addEventListener('click', () => setReview((rvIdx === null ? replay().length - 1 : rvIdx) + 1));
$('#rvEnd').addEventListener('click', () => setReview(Infinity));

function onState(s) {
  const old = S, fresh = !old || old.room !== s.room;
  const newGame = !fresh && s.game !== old.game;
  S = s; intent = { room: s.room };
  const turned = fresh || newGame || s.moveNumber !== old.moveNumber || s.turn !== old.turn || s.stage !== old.stage;
  if (turned || s.phase !== old.phase) pending = false;
  if (fresh || s.turn !== old.turn) turnAt = performance.now();
  if (s.phase !== 'done') rvIdx = null;
  rememberGame(s);
  if (fresh) {
    history.replaceState(null, '', '?r=' + s.room);
    flight = null; done = []; selPt = 0; drag = null; advice = showing = null; resultDismissed = false; unread = 0; diceT0 = 0;
    showScreen('game'); layout();
  } else if (turned) {
    const mine = s.last && s.last.p === (s.local ? old.you : me());
    if (newGame) { resultDismissed = false; flight = null; }
    else if (s.moveNumber === old.moveNumber + 1 && s.last) {
      if (!s.last.play.length) { diceT0 = performance.now(); clatter(); toast(`${mine && !s.local ? 'You' : nameOf(s.last.p)} rolled ${s.last.dice.join('-')}: no legal move.`, 'info', 4000); }
      else if (!mine) fly(old.board, s.last.play.map(([f, t]) => [s.last.p, f, t]));
    }
    if (s.stage === 'move' && s.dice && (newGame || old.stage !== 'move' || old.phase === 'waiting')) { diceT0 = performance.now(); clatter(); }
    if (s.stage === 'double' && old.stage !== 'double') { clack(1, 0.7); haptic(20); }
    if (old.stage === 'double' && s.stage === 'roll' && s.phase === 'play') { clack(1, 0.9); if (s.turn === me()) toast(`${nameOf(3 - me())} takes. You’re playing for ${s.cube.value}.`, 'info', 3500); }
    done = []; selPt = 0; drag = null; advice = showing = null;
  }
  // Bring my usual coach setting to a table I've just sat down at.
  if (s.you && s.phase !== 'done' && s.moveNumber === 0 && s.game === 1 && s.players[s.you].coach === 'off' && coachPref !== 'off' && !coachSent.has(s.room)) {
    coachSent.add(s.room); send({ t: 'coach', level: coachPref, both: !!s.local });
  }
  ui(); requestDraw();
}
const coachSent = new Set();

function fly(base, steps) {
  flight = { base: BG.copy(base), steps, t0: performance.now() };
  const b = BG.copy(base);
  steps.forEach(([p, f, t], i) => { const hit = raw(b, p, f, t); setTimeout(() => { clack(hit ? 1 : 0.7, hit ? 0.8 : 1.15); haptic(hit ? 18 : 8); }, (i + 1) * STEP_MS - 40); });
  requestDraw();
}
function clatter() { for (let i = 0; i < 5; i++) clack(0.35 + Math.random() * 0.3, 1.5 + Math.random() * 0.6, i * 0.075 + Math.random() * 0.03); haptic(12); }

function nameOf(c) { const p = S && S.players[c]; return p ? p.name : NAMES[c]; }
function onIllegal(m) {
  pending = false; done = []; selPt = 0; advice = showing = null;
  buzz(); haptic(30); toast(m.message, 'err', 4200); shake(); ui(); requestDraw();
}
function shake() {
  const b = $('#boardBox'); b.classList.remove('shake'); void b.offsetWidth; b.classList.add('shake');
  setTimeout(() => b.classList.remove('shake'), 450);
}
function toast(text, kind, ms = 3200) {
  const t = $('#toast'); t.textContent = text; t.className = (kind === 'info' ? 'info ' : '') + 'show';
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

/* ───────────────────────── the coach ───────────────────────── */
function onCoach(m) {
  if (!S || m.moveNumber !== S.moveNumber) return;
  pending = false; advice = m; blip(); haptic(20); ui(); requestDraw();
}
const CUBE_DO = { roll: 'Roll', double: 'Double', take: 'Take', drop: 'Drop' };
function paintCoach() {
  const c = $('#coachCard'); c.hidden = !advice; if (!advice) return;
  const cube = advice.cube; $('#coachBack').textContent = cube ? 'Let me think' : 'Take it back';
  $('#coachPlay').textContent = cube ? `${CUBE_DO[cube]} anyway` : 'Play it anyway'; $('#coachShow').textContent = cube ? `${CUBE_DO[advice.best]} instead` : 'Show me the better move';
  if (cube) {
    $('#coachTitle').textContent = { roll: 'You should double first', double: 'It’s not time to double', take: 'You should drop this', drop: 'You should take this' }[cube];
    $('#coachBody').textContent = `${{ roll: 'Rolling without doubling', double: 'Doubling now', take: 'Taking', drop: 'Dropping' }[cube]} gives up about ${advice.loss.toFixed(2)} points on average${S.cube.value > 1 ? `, times the ${S.cube.value} on the cube` : ''}.`;
    return;
  }
  const word = { any: 'There’s a better move', slight: 'That’s slightly bad', bad: 'That’s a bad move', verybad: 'That’s a very bad move' }[advice.grade];
  $('#coachTitle').textContent = word;
  $('#coachBody').textContent = `${advice.notation} gives up about ${advice.loss.toFixed(2)} points on average, compared with the best move for this roll.`;
}
$('#coachBack').addEventListener('click', () => { advice = null; done = []; selPt = 0; haptic(6); ui(); requestDraw(); });
$('#coachPlay').addEventListener('click', () => { if (advice.cube) return cubeAct(advice.cube, true); const p = advice.play; advice = null; pending = true; send({ t: 'move', play: p, confirm: true, n: S.moveNumber }); haptic(10); ui(); });
$('#coachShow').addEventListener('click', () => {
  if (advice.cube) return cubeAct(advice.best, true);
  showing = { play: advice.best, notation: advice.bestNotation }; advice = null; selPt = 0;
  done = showing.play.slice(); fly(S.board, done.map(([f, t]) => [me(), f, t])); ui();
});
function paintCoachPick() {
  document.querySelectorAll('.coach-pick button').forEach((b) => { const on = b.dataset.coach === coachPref; b.classList.toggle('on', on); b.setAttribute('aria-checked', on); });
  $('.coach-lobby summary').textContent = coachPref === 'off' ? 'Coach: off' : `Coach warns about: ${COACH[coachPref].toLowerCase()}`;
}
document.querySelectorAll('.coach-pick').forEach((el) => {
  el.innerHTML = Object.entries({ off: 'Never warns you', any: 'Loses 0.02 points or more', slight: '0.04 or more', bad: '0.08 or more', verybad: '0.16 or more' })
    .map(([k, d]) => `<button type="button" role="radio" data-coach="${k}">${COACH[k]}<small>${d}</small></button>`).join('');
  el.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    coachPref = b.dataset.coach; store.set('bg.coach', coachPref); paintCoachPick(); haptic(6);
    if (S && me()) { coachSent.add(S.room); send({ t: 'coach', level: coachPref }); }
  });
});
paintCoachPick();
const openCoach = () => { if (S && me()) coachPref = S.players[me()].coach; paintCoachPick(); const w = $('#coachWho'); w.hidden = !shared(); w.textContent = shared() ? `This sets the coach for ${nameOf(me())}. You can each have your own.` : ''; $('#coachSet').hidden = false; };
$('#coachChip').addEventListener('click', openCoach);

/* ───────────────────────── board rendering ───────────────────────── */
const canvas = $('#board'), ctx = canvas.getContext('2d');
let W = 0, H = 0, dpr = 1, G = null, bgCache = null;

/** Sizes for a board w × h. Columns: 6 points, bar, 6 points, tray. */
function geom(w, h) {
  const rim = Math.max(8, w * 0.026), num = Math.max(11, w * 0.034), u = (w - rim * 3) / 14.15, top = rim + num, bot = h - rim - num;
  return { w, h, rim, num, u, top, bot, bar: u * 1.05, r: Math.min(u * 0.49, (h - 2 * top) / 21), tray: w - rim - u * 1.1, tri: (bot - top) * 0.41, x0: rim };
}
const flip = (p, n) => (p === seen() ? n : 25 - n);   // a player's point, in the numbering of whoever we're sitting with
function colX(g, n) { const c = n <= 12 ? 12 - n : n - 13; return g.x0 + g.u * (c + 0.5) + (c >= 6 ? g.bar : 0); }
/** Centre of the k-th checker (from 0) of `count` that player p has on their point n. */
function spot(g, p, n, k, count) {
  const mine = p === seen(), mid = (g.top + g.bot) / 2, d = g.r * 2;
  if (n === 25) { const s = Math.min(d, g.tri * 0.8 / Math.max(1, count)); return [g.x0 + g.u * 6 + g.bar / 2, mine ? mid + g.r * 2.1 + k * s : mid - g.r * 2.1 - k * s]; }
  if (n === 0) { const s = ((g.bot - g.top) * 0.45) / 15; return [g.tray + g.u * 0.55, mine ? g.bot - s * (k + 0.6) : g.top + s * (k + 0.6)]; }
  const v = flip(p, n), low = v <= 12, s = Math.min(d * 0.985, (g.tri * 1.09 - d) / Math.max(1, count - 1));
  return [colX(g, v), low ? g.bot - g.r - k * s : g.top + g.r + k * s];
}

function layout() {
  if (!S || gameEl.hidden) return;
  const wrap = $('#boardWrap'), w = Math.floor(wrap.clientWidth), h = Math.floor(Math.min(wrap.clientHeight, w * 1.12));
  if (w < 80 || h < 80) return;
  W = Math.min(w, Math.floor(h * 1.5)); H = h; dpr = Math.min(window.devicePixelRatio || 1, 3); G = geom(W, H);
  canvas.style.width = W + 'px'; canvas.style.height = H + 'px'; canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
  $('#boardBox').style.width = W + 'px'; $('#boardBox').style.height = H + 'px';
  bgCache = null; requestDraw();
}
new ResizeObserver(layout).observe($('#boardWrap'));
addEventListener('resize', layout);
addEventListener('orientationchange', () => setTimeout(layout, 200));

function rng(seed) { return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

function makeBg(g, scale, far) { // far: number the points for the player at the top
  const c = document.createElement('canvas'); c.width = Math.round(g.w * scale); c.height = Math.round(g.h * scale);
  const x = c.getContext('2d'); x.scale(scale, scale); const r = rng(7);
  const wood = x.createLinearGradient(0, 0, g.w, g.h); wood.addColorStop(0, '#7a4a25'); wood.addColorStop(0.5, '#643a1b'); wood.addColorStop(1, '#4e2b13');
  x.fillStyle = wood; x.fillRect(0, 0, g.w, g.h);
  for (let i = 0; i < 90; i++) { const y = r() * g.h; x.strokeStyle = r() < 0.5 ? 'rgba(30,12,0,.13)' : 'rgba(255,205,150,.06)'; x.lineWidth = 0.5 + r() * 1.4; x.beginPath(); x.moveTo(0, y); x.bezierCurveTo(g.w * 0.3, y + r() * 8 - 4, g.w * 0.7, y + r() * 8 - 4, g.w, y + r() * 6 - 3); x.stroke(); }
  const well = (l, t, w, h, col) => {
    x.save(); x.beginPath(); x.roundRect(l, t, w, h, 5); x.clip(); x.fillStyle = col; x.fillRect(l, t, w, h);
    for (let i = 0; i < w * h / 26; i++) { x.fillStyle = r() < 0.5 ? 'rgba(0,0,0,.05)' : 'rgba(255,255,255,.028)'; x.fillRect(l + r() * w, t + r() * h, 1.2, 1.2); }
    x.shadowColor = 'rgba(0,0,0,.75)'; x.shadowBlur = 12; x.shadowOffsetY = 3; x.strokeStyle = '#2b1507'; x.lineWidth = 3; x.beginPath(); x.roundRect(l - 1.5, t - 1.5, w + 3, h + 3, 6); x.stroke(); x.restore();
  };
  const hh = g.bot - g.top, right = g.x0 + g.u * 6 + g.bar;
  well(g.x0, g.top, g.u * 6, hh, '#22463c'); well(right, g.top, g.u * 6, hh, '#22463c');
  const half = hh * 0.47; well(g.tray, g.top, g.u * 1.1, half, '#1a332c'); well(g.tray, g.bot - half, g.u * 1.1, half, '#1a332c');
  for (let n = 1; n <= 24; n++) {
    const cx = colX(g, n), low = n <= 12, y = low ? g.bot : g.top, tip = low ? g.bot - g.tri : g.top + g.tri, light = n % 2 === 0;
    const gr = x.createLinearGradient(0, y, 0, tip); if (light) { gr.addColorStop(0, '#d9b98a'); gr.addColorStop(1, '#c39d69'); } else { gr.addColorStop(0, '#8c3b25'); gr.addColorStop(1, '#a34a30'); }
    x.fillStyle = gr; x.beginPath(); x.moveTo(cx - g.u * 0.47, y); x.lineTo(cx, tip); x.lineTo(cx + g.u * 0.47, y); x.closePath(); x.fill();
    x.strokeStyle = 'rgba(0,0,0,.25)'; x.lineWidth = 0.7; x.stroke();
    x.fillStyle = 'rgba(255,232,200,.62)'; x.font = `600 ${Math.round(g.num * 0.78)}px ui-rounded, system-ui, sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText(far ? 25 - n : n, cx, low ? g.bot + g.num * 0.62 : g.top - g.num * 0.6);
  }
  const b = x.createLinearGradient(g.x0 + g.u * 6, 0, right, 0); b.addColorStop(0, 'rgba(0,0,0,.4)'); b.addColorStop(0.2, 'rgba(255,220,170,.12)'); b.addColorStop(0.8, 'rgba(0,0,0,0)'); b.addColorStop(1, 'rgba(0,0,0,.4)');
  x.fillStyle = b; x.fillRect(g.x0 + g.u * 6, 0, g.bar, g.h);
  return c;
}

function checker(x, p, cx, cy, r, { lift = 0, glow = false, alpha = 1 } = {}) {
  x.save(); x.globalAlpha = alpha;
  if (glow) { x.beginPath(); x.arc(cx, cy, r + 2.5, 0, 7); x.fillStyle = 'rgba(255,214,120,.95)'; x.shadowColor = 'rgba(255,200,90,.9)'; x.shadowBlur = 9; x.fill(); x.shadowBlur = 0; }
  x.shadowColor = 'rgba(0,0,0,.55)'; x.shadowBlur = 4 + lift * 12; x.shadowOffsetY = 2 + lift * 9;
  const a = p === 1 ? ['#fffaf0', '#eadfc8', '#bfae8c'] : ['#8a5836', '#4b2a16', '#241107'];
  const g = x.createRadialGradient(cx - r * 0.35, cy - r * 0.4, r * 0.1, cx, cy, r); g.addColorStop(0, a[0]); g.addColorStop(0.65, a[1]); g.addColorStop(1, a[2]);
  x.fillStyle = g; x.beginPath(); x.arc(cx, cy, r, 0, 7); x.fill();
  x.shadowColor = 'transparent';
  x.lineWidth = Math.max(0.8, r * 0.08); x.strokeStyle = p === 1 ? 'rgba(120,98,60,.55)' : 'rgba(255,205,150,.38)';
  x.beginPath(); x.arc(cx, cy, r * 0.66, 0, 7); x.stroke();
  x.strokeStyle = p === 1 ? 'rgba(255,255,255,.8)' : 'rgba(0,0,0,.35)'; x.beginPath(); x.arc(cx, cy + 0.8, r * 0.62, 0, 7); x.stroke();
  x.restore();
}
/** Every checker of a position. `hide` = {p, n}: leave out the top one there (it's being moved). */
function drawCheckers(x, g, b, hide, glow = new Set()) {
  for (const p of [1, 2]) for (let n = 0; n <= 25; n++) {
    const all = b[p][n], count = all - (hide && hide.p === p && hide.n === n ? 1 : 0);
    for (let k = 0; k < count; k++) {
      const [cx, cy] = spot(g, p, n, k, count);
      if (n === 0) { // borne off: stacked edge-on in the tray
        const w = g.u * 0.86, h = ((g.bot - g.top) * 0.45) / 15 - 1.2; x.fillStyle = p === 1 ? '#eadfc8' : '#5a341c'; x.strokeStyle = p === 1 ? '#a3926d' : '#231006'; x.lineWidth = 0.8;
        x.beginPath(); x.roundRect(cx - w / 2, cy - h / 2, w, h, 2); x.fill(); x.stroke(); continue;
      }
      checker(x, p, cx, cy, g.r, { glow: p === me() && k === count - 1 && glow.has(n) });
    }
    if (n && count > 5) {
      const [cx, cy] = spot(g, p, n, count - 1, count); x.fillStyle = p === 1 ? '#3a2a12' : '#ffe9cc'; x.font = `800 ${Math.round(g.r * 0.95)}px ui-rounded, system-ui`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(count, cx, cy + 0.5);
    }
  }
}
const PIPS = { 1: [[0, 0]], 2: [[-1, -1], [1, 1]], 3: [[-1, -1], [0, 0], [1, 1]], 4: [[-1, -1], [1, -1], [-1, 1], [1, 1]], 5: [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]], 6: [[-1, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [1, 1]] };
function drawDie(x, cx, cy, s, v, p, turn, dim) {
  x.save(); x.translate(cx, cy); x.rotate(turn); x.globalAlpha = dim ? 0.38 : 1;
  x.shadowColor = 'rgba(0,0,0,.6)'; x.shadowBlur = 8; x.shadowOffsetY = 3;
  const g = x.createLinearGradient(-s / 2, -s / 2, s / 2, s / 2); if (p === 1) { g.addColorStop(0, '#fffdf6'); g.addColorStop(1, '#dccfb2'); } else { g.addColorStop(0, '#7c4a2a'); g.addColorStop(1, '#3a1e0e'); }
  x.fillStyle = g; x.beginPath(); x.roundRect(-s / 2, -s / 2, s, s, s * 0.2); x.fill(); x.shadowColor = 'transparent';
  x.fillStyle = p === 1 ? '#2a1a0c' : '#ffe9cc';
  for (const [a, b] of PIPS[v]) { x.beginPath(); x.arc(a * s * 0.26, b * s * 0.26, s * 0.095, 0, 7); x.fill(); }
  x.restore();
}
/** Which dice my unsent steps have used up, for dimming: an array matching the dice on show. */
function usedDice(dice) {
  const used = dice.map(() => false); if (dice[0] === dice[1]) return dice.map((_, i) => i < done.length);
  for (const [f, t] of done) { let i = dice.findIndex((d, k) => !used[k] && d === f - t); if (i < 0) { const big = Math.min(...dice.filter((d, k) => !used[k] && d > f)); i = dice.indexOf(big); } if (i >= 0) used[i] = true; }
  return used;
}

let raf = 0;
function requestDraw() { if (!raf) raf = requestAnimationFrame(frame); }
function frame(now) {
  raf = 0; if (!S || !G) return; let again = false;
  if (!bgCache || bgCache.far !== across()) { bgCache = makeBg(G, dpr, across()); bgCache.far = across(); }
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(bgCache, 0, 0); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const rv = rvIdx !== null && replay(); let b = rv ? rv[rvIdx] : live(), hide = null, air = null;
  if (flight && !rv) {
    const i = Math.max(0, Math.floor((now - flight.t0) / STEP_MS)); // a frame's clock can start just before t0
    if (i >= flight.steps.length) flight = null;
    else {
      again = true; b = BG.copy(flight.base); for (const [p, f, t] of flight.steps.slice(0, i)) raw(b, p, f, t);
      const [p, f, t] = flight.steps[i], q = Math.min(1, Math.max(0, (now - flight.t0 - i * STEP_MS) / (STEP_MS - 40))), e = q < 0.5 ? 2 * q * q : 1 - Math.pow(-2 * q + 2, 2) / 2;
      const from = spot(G, p, f, b[p][f] - 1, b[p][f]), to = spot(G, p, t, b[p][t], b[p][t] + 1); hide = { p, n: f };
      air = [p, from[0] + (to[0] - from[0]) * e, from[1] + (to[1] - from[1]) * e, Math.sin(q * Math.PI)];
    }
  }
  const from = drag ? drag.from : selPt, idle = moving() && !flight && !rv && !advice && now - diceT0 > ROLL_MS;
  const can = new Set(idle && !from && !showing ? nexts().map((s) => s.from) : []);
  if (drag && drag.moved) { hide = { p: me(), n: drag.from }; }
  drawCheckers(ctx, G, b, hide, from ? new Set(drag && drag.moved ? [] : [from]) : can);
  if (from && idle) for (const to of targets(from).keys()) markTarget(to); // on top, or a checker already there would hide it
  if (air) checker(ctx, air[0], air[1], air[2], G.r * (1 + air[3] * 0.12), { lift: air[3] });
  if (rv && rvIdx) arrows(S.moves[rvIdx - 1]);
  if (S.cube && !rv && S.phase !== 'waiting') drawCube();
  drawDice(now, rv); if (now - diceT0 < ROLL_MS) again = true;
  if (drag && drag.moved) checker(ctx, me(), drag.x, drag.y - G.r * 1.1, G.r * 1.22, { lift: 1 });
  if (again) requestDraw();
}
/** The cube sits on the bar: in the middle, or at the end of whoever holds it. While it's being offered it's out on the board. */
function drawCube() {
  const { value, owner, crawford } = S.cube, offered = S.stage === 'double' && S.phase === 'play', s = offered ? G.u * 1.5 : G.bar * 0.8, mid = (G.top + G.bot) / 2;
  const cx = offered ? (S.turn === seen() ? G.x0 + G.u * 9 + G.bar : G.x0 + G.u * 3) : G.x0 + G.u * 6 + G.bar / 2, cy = offered || !owner ? mid : owner === seen() ? G.bot - s * 0.55 : G.top + s * 0.55;
  const n = offered ? value * 2 : value === 1 ? 64 : value, x = ctx;
  x.save(); x.translate(cx, cy); x.globalAlpha = crawford ? 0.35 : 1; if (owner && owner !== seen()) x.rotate(Math.PI); else if (!owner && !offered) x.rotate(-Math.PI / 2);
  x.shadowColor = offered ? 'rgba(255,200,90,.9)' : 'rgba(0,0,0,.6)'; x.shadowBlur = offered ? 16 : 6; x.shadowOffsetY = offered ? 0 : 2;
  const g = x.createLinearGradient(-s / 2, -s / 2, s / 2, s / 2); g.addColorStop(0, '#fffdf6'); g.addColorStop(1, '#d8caa9'); x.fillStyle = g; x.beginPath(); x.roundRect(-s / 2, -s / 2, s, s, s * 0.18); x.fill(); x.shadowColor = 'transparent';
  x.strokeStyle = 'rgba(120,98,60,.6)'; x.lineWidth = 1; x.stroke(); x.fillStyle = '#7d2414'; x.font = `800 ${Math.round(s * 0.55)}px ui-rounded, system-ui, sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(n, 0, s * 0.03); x.restore();
}
function markTarget(to) {
  const b = live(), n = b[me()][to], hit = to > 0 && b[3 - me()][25 - to] === 1;
  // An empty slot on the point; around the blot if it's a hit; around the top checker if the stack is already tall.
  const tall = n >= 5, [cx, cy] = tall ? spot(G, me(), to, n - 1, n) : spot(G, me(), to, n, n + 1);
  ctx.save(); ctx.lineWidth = hit ? 3 : 2; ctx.strokeStyle = hit ? '#ff6a4d' : '#ffd678'; ctx.fillStyle = hit ? 'rgba(255,90,60,.12)' : 'rgba(255,214,120,.25)';
  if (hit) { ctx.shadowColor = 'rgba(255,90,60,.9)'; ctx.shadowBlur = 10; } else ctx.setLineDash([4, 3]);
  ctx.beginPath(); if (to) ctx.arc(cx, cy, G.r * (hit || tall ? 1.08 : 0.95), 0, 7); else ctx.roundRect(G.tray + 2, (across() ? G.top : G.bot - (G.bot - G.top) * 0.47) + 2, G.u * 1.1 - 4, (G.bot - G.top) * 0.47 - 4, 5); ctx.fill(); ctx.stroke(); ctx.restore();
}
function arrows(m) { // review: how each checker got where it is
  ctx.save(); ctx.strokeStyle = 'rgba(255,214,120,.85)'; ctx.fillStyle = 'rgba(255,214,120,.95)'; ctx.lineWidth = 2.2; const b = replay()[rvIdx];
  for (const [f, t] of m.play) {
    const a = spot(G, m.p, f, Math.max(0, b[m.p][f]), b[m.p][f] + 1), z = spot(G, m.p, t, Math.max(0, b[m.p][t] - 1), Math.max(1, b[m.p][t]));
    ctx.beginPath(); ctx.moveTo(...a); ctx.quadraticCurveTo((a[0] + z[0]) / 2, (a[1] + z[1]) / 2 + (H / 2 - (a[1] + z[1]) / 2) * 0.35, ...z); ctx.stroke(); ctx.beginPath(); ctx.arc(...z, 4, 0, 7); ctx.fill();
  }
  ctx.restore();
}
function drawDice(now, rv) {
  let dice = S.dice, p = S.turn, dim = false;
  if (S.stage === 'double' && !rv && S.phase === 'play') return; // the cube is there instead
  if (rv) { const m = rvIdx ? S.moves[rvIdx - 1] : null; if (!m) return; dice = m.dice; p = m.p; }
  else if (!dice) { if (!S.last || S.phase === 'waiting') return; dice = S.last.dice; p = S.last.p; dim = now - diceT0 > ROLL_MS && !flight; } // the roll just played stays on the table, faded
  const s = G.u * 1.18, mine = p === seen(), cx = mine ? G.x0 + G.u * 9 + G.bar : G.x0 + G.u * 3, cy = (G.top + G.bot) / 2;
  const list = dice[0] === dice[1] ? [dice[0], dice[0], dice[0], dice[0]] : dice, used = p === me() && !rv && S.dice ? usedDice(list) : [], q = Math.max(0, Math.min(1, (now - diceT0) / ROLL_MS));
  list.forEach((v, i) => {
    const off = (i - (list.length - 1) / 2) * s * 1.22, spin = rv ? 0 : (1 - q) * (1 - q) * (i % 2 ? -9 : 8);
    drawDie(ctx, cx + off, cy - (rv ? 0 : Math.abs(Math.sin(q * Math.PI * 2.5)) * (1 - q) * s * 1.6), s, q < 0.85 && !rv ? 1 + Math.floor(now / 60 + i * 2) % 6 : v, p, spin + (i % 2 ? 0.07 : -0.05), dim || used[i]);
  });
}

/* ───────────────────────── touch / pointer input ───────────────────────── */
const typing = () => { const a = document.activeElement; return !!a && a.tagName === 'INPUT' && a.type === 'text'; };
function at(e) { const r = canvas.getBoundingClientRect(); if (document.body.classList.contains('flip')) return [r.right - e.clientX, r.bottom - e.clientY]; return [e.clientX - r.left, e.clientY - r.top]; }
/** Which of my points is at (x, y): 1…24, 25 the bar, 0 my tray, or -1. */
function hitPoint(x, y) {
  const mid = (G.top + G.bot) / 2;
  if (x > G.tray - 4) return (y > mid) !== across() ? 0 : -1;
  let c = (x - G.x0) / G.u; if (c >= 6) { if (x < G.x0 + G.u * 6 + G.bar) return 25; c = (x - G.x0 - G.bar) / G.u; }
  c = Math.max(0, Math.min(11, Math.floor(c))); const n = y > mid ? 12 - c : 13 + c; return across() ? 25 - n : n;
}
function go(from, to) {
  const steps = targets(from).get(to); if (!steps) return false;
  const before = live(), slid = drag && drag.moved; showing = null;
  const b = BG.copy(before); let hit = false; for (const [f, t] of steps) hit = raw(b, me(), f, t) || hit;
  done = [...done, ...steps]; selPt = 0;
  if (slid) { clack(hit ? 1 : 0.75, hit ? 0.8 : 1.15); haptic(hit ? 18 : 8); } else fly(before, steps.map(([f, t]) => [me(), f, t]));
  return true;
}
let wasTyping = false;
canvas.addEventListener('pointerdown', (e) => {
  wasTyping = typing(); if (wasTyping) { document.activeElement.blur(); return; } // a tap while typing only closes the keyboard
  if (rvIdx !== null || advice || flight || !moving()) return;
  const [x, y] = at(e), n = hitPoint(x, y); if (n < 1) return;
  if (selPt && targets(selPt).has(n) && n !== selPt) return;  // tapping where the selected checker can go
  if (nexts().some((s) => s.from === n)) { drag = { from: n, x, y, x0: x, y0: y, moved: false }; try { canvas.setPointerCapture(e.pointerId); } catch {} haptic(4); requestDraw(); }
});
canvas.addEventListener('pointermove', (e) => {
  if (!drag) return; [drag.x, drag.y] = at(e);
  if (Math.hypot(drag.x - drag.x0, drag.y - drag.y0) > 9) drag.moved = true; requestDraw();
});
canvas.addEventListener('pointerup', (e) => {
  if (wasTyping || !S) return; const [x, y] = at(e);
  if (myTurn() && S.stage === 'roll' && !pending && rvIdx === null) return roll();
  if (!moving() || advice || flight) { drag = null; return; }
  const d = drag;
  if (d && d.moved) {
    const n = hitPoint(d.x, d.y - G.r * 1.1), ts = targets(d.from);
    // Forgiving drops: the nearest place it may go, if the finger let go within about one column of it.
    let to = ts.has(n) ? n : -1;
    if (to < 0) { let bd = G.u * 1.3; for (const t of ts.keys()) { const c = live()[me()][t], [cx, cy] = spot(G, me(), t, c, c + 1); const q = Math.abs(cx - d.x) + ((cy > H / 2) === (d.y - G.r > H / 2) || !t ? 0 : 1e3); if (q < bd) { bd = q; to = t; } } }
    if (to < 0 || !go(d.from, to)) { selPt = 0; if (n !== d.from) { buzz(); toast(whyNot(d.from, n), 'err', 2600); } }
  } else {
    const n = hitPoint(x, y);
    if (selPt && n !== selPt && go(selPt, n)) { /* moved */ }
    else if (d) { const ts = targets(d.from); if (selPt === d.from) selPt = 0; else if (ts.size === 1) { selPt = 0; go(d.from, [...ts.keys()][0]); } else selPt = d.from; }
    else { if (n > 0 && live()[me()][n] && !complete()) toast(whyNot(n, -1), 'err', 2600); selPt = 0; }
  }
  drag = null; ui(); requestDraw();
});
canvas.addEventListener('pointercancel', () => { drag = null; requestDraw(); });
function whyNot(from, to) {
  const b = live(), m = b[me()], o = b[S.turn === 1 ? 2 : 1];
  if (complete()) return 'You’ve used your whole roll. Press Done.';
  if (m[25] && from !== 25) return 'You have a checker on the bar. Bring it in first.';
  if (to > 0 && to < 25 && o[25 - to] >= 2) return 'That point is blocked: two or more of their checkers are there.';
  if (to === 0 && BG.highest(m) > 6) return 'You can’t bear off until all your checkers are home.';
  return to < 0 ? 'That checker can’t move with what’s left of this roll.' : 'That doesn’t fit your dice.';
}
/** Roll, double, take or drop. */
function cubeAct(t, confirm) { if (pending) return; pending = true; advice = null; send({ t, confirm: confirm || undefined, n: S.moveNumber }); haptic(12); ui(); }
function roll() { if (pending || advice || tooSoon()) return; pending = true; send({ t: 'roll', n: S.moveNumber }); haptic(12); ui(); }

/* ───────────────────────── HUD ───────────────────────── */
function fillPlayer(el, color) {
  const p = S.players[color];
  $('.chip', el).className = 'chip ' + (p ? 'c' + color : 'c0');
  $('.pname', el).textContent = p ? p.name + (S.you === color && !shared() ? ' (you)' : '') : 'Waiting for opponent…';
  const sub = $('.psub', el); sub.textContent = '';
  if (p) {
    const d = document.createElement('span'); d.className = 'dot' + (p.online ? '' : ' off'); sub.appendChild(d);
    const coach = p.bot ? '' : p.coach === 'off' ? ' · no coach' : ` · coach: ${COACH[p.coach].toLowerCase()}`;
    sub.appendChild(document.createTextNode(`${shared() ? NAMES[color] : p.bot ? 'computer' : p.online ? 'online' : 'away'}${coach}`));
  } else sub.textContent = NAMES[color];
  const rv = rvIdx !== null && replay();
  $('.pipn', el).textContent = rv ? BG.pips(rv[rvIdx][color]) : done.length && !advice ? BG.pips(live()[color]) : S.pips[color];
  $('.ptsn', el).textContent = S.score[color]; $('.ptsn', el).nextElementSibling.textContent = S.target ? `of ${S.target}` : 'points';
  el.classList.toggle('turn', S.phase === 'play' && S.turn === color);
}
function ui() {
  if (!S) return;
  const m = seen(), o = 3 - m; fillPlayer($('#pTop'), o); fillPlayer($('#pBot'), m);
  gameEl.classList.toggle('local', shared()); document.body.classList.toggle('flip', shared() && face && S.phase === 'play' && me() !== host());
  $('#menu [data-act=face]').hidden = !shared(); $('#menu [data-act=face]').textContent = 'Face to face: ' + (face ? 'on' : 'off');
  $('#menu [data-act=invite]').hidden = $('#menu [data-act=notif]').hidden = shared();
  $('#roomTag').textContent = S.room + (S.watchers ? ` · ${S.watchers} watching` : '');
  const L = $('#leftBtn'), M = $('#mainBtn'), st = $('#status'); st.textContent = '';
  const say = (t, small) => { st.append(t); if (small) { const s = document.createElement('small'); s.textContent = ' · ' + small; st.append(s); } };
  let mainTxt = 'Roll', mainOn = false, leftTxt = 'Undo', leftOn = !!(moving() && done.length && !advice);
  if (S.phase === 'waiting') { say(`Waiting for a friend. Code ${S.room}`); mainTxt = 'Invite a friend'; mainOn = true; }
  else if (S.phase === 'play') {
    const l = S.last, last = l ? `${l.p === me() && !shared() ? 'you' : nameOf(l.p)}: ${l.dice.join('-')} ${l.notation}` : '';
    const stake = S.cube ? S.cube.value : 1, doubler = 3 - S.turn;
    if (!me()) say(`Watching. ${nameOf(S.turn)} to ${{ roll: 'roll', move: 'move', double: 'answer a double' }[S.stage]}`, last);
    else if (S.stage === 'double' && myTurn()) { say(`${nameOf(doubler)} doubles to ${stake * 2}`, `dropping costs ${stake}`); leftTxt = 'Drop'; leftOn = !pending && !advice; mainTxt = pending ? 'One moment…' : `Take it at ${stake * 2}`; mainOn = !pending; }
    else if (myTurn()) {
      if (S.stage === 'roll') { say(shared() ? `${nameOf(me())} to roll` : 'Your roll', last); mainTxt = pending ? 'Rolling…' : 'Roll the dice'; mainOn = !pending; if (mayDouble()) { leftTxt = 'Double'; leftOn = !pending && !advice; } if (S.cube && S.cube.crawford && !last) say('', 'no doubling this game'); }
      else if (showing) { say(`Better: ${showing.notation}`, 'press Done to play it'); mainTxt = 'Done'; mainOn = complete(); }
      else if (complete()) { say(BG.notation(S.board, me(), done), 'press Done'); mainTxt = 'Done'; mainOn = !pending; }
      else { say(`${shared() ? nameOf(me()) : 'You'} rolled ${S.dice.join('-')}`, live()[me()][25] ? 'bring in your checker from the bar' : selPt ? 'tap where it goes' : 'tap or drag a checker'); mainTxt = pending ? 'Playing…' : 'Done'; }
    } else {
      say(S.stage === 'double' ? `You doubled to ${stake * 2}. ${nameOf(S.turn)} is deciding` : `${nameOf(S.turn)} is ${S.stage === 'roll' ? 'about to roll' : `playing ${S.dice.join('-')}`}`, last); mainTxt = 'Waiting…';
      if (canNudge()) { mainTxt = `Nudge ${nameOf(S.turn)}`; mainOn = true; }
    }
  } else {
    say(rvIdx !== null ? 'Reviewing the game' : resultLine());
    const voted = S.rematch.includes(me()); mainTxt = voted ? 'Waiting for ' + nameOf(3 - me()) : again(); mainOn = !!me() && !voted;
  }
  L.textContent = leftTxt; L.disabled = !leftOn; M.textContent = mainTxt; M.disabled = !mainOn || !!advice;
  const canResign = !!(me() && S.phase === 'play');
  $('#menu [data-act=resign]').hidden = !canResign;
  $('#menu [data-act=sound]').textContent = 'Sound: ' + (soundOn ? 'on' : 'off');
  $('#menu [data-act=coach]').hidden = $('#coachChip').hidden = !me() || S.phase === 'done';
  if (me()) $('#coachChip').textContent = S.players[me()].coach === 'off' ? 'Coach: off' : 'Coach: on';
  paintReview(); paintCoach();
  const showRes = S.phase === 'done' && !resultDismissed && !flight; $('#result').hidden = !showRes; if (showRes) fillResult();
  else if (S.phase === 'done' && flight) setTimeout(ui, 350);
}
const KIND = { 1: 'a single game', 2: 'a gammon', 3: 'a backgammon' };
function resultLine() {
  const r = S.result; if (!r) return '';
  const kind = r.kind || r.points, x = r.cube > 1 ? `${kind} × ${r.cube} = ${r.points}` : r.points;
  if (r.reason === 'drop') return `${nameOf(3 - r.winner)} dropped the double. ${nameOf(r.winner)} gets ${r.points}`;
  return r.reason === 'resign' ? `${nameOf(3 - r.winner)} resigned. ${nameOf(r.winner)} gets ${x}` : `${nameOf(r.winner)} wins ${KIND[kind]} (${x})`;
}
const again = () => (!S.target ? 'Rematch' : S.result && S.result.match ? 'New match' : 'Next game');
function fillResult() {
  const r = S.result, won = me() && r.winner === me();
  $('#resChip').className = 'trophy chip c' + r.winner;
  $('#resTitle').textContent = !me() || shared() ? `${nameOf(r.winner)} wins${r.match ? ' the match' : ''}` : r.match ? (won ? 'You win the match!' : 'You lost the match.') : won ? 'You win!' : 'You lost.';
  $('#resBody').textContent = `${resultLine()}. The score is ${nameOf(1)} ${S.score[1]}, ${nameOf(2)} ${S.score[2]}${S.target && !r.match ? `, playing to ${S.target}` : ''}.`;
  const box = $('#resStats'); box.textContent = '';
  for (const p of [seen(), 3 - seen()]) {
    const ms = (S.moves || []).filter((m) => m.p === p && m.loss != null); if (!ms.length) continue;
    const bad = ms.filter((m) => m.loss >= 0.08).length, avg = ms.reduce((s, m) => s + m.loss, 0) / ms.length, d = document.createElement('div');
    d.textContent = `${nameOf(p)}: ${bad} bad move${bad === 1 ? '' : 's'}, ${avg.toFixed(3)} points lost per move${((n) => (n ? `, ${n} bad cube decision${n > 1 ? 's' : ''}` : ''))((S.cubes || []).filter((c) => c.p === p && c.loss >= 0.08).length)}`; box.appendChild(d);
  }
  const voted = S.rematch.includes(me()), b = $('#rematchBtn'); b.textContent = voted ? 'Waiting for opponent…' : again(); b.disabled = !me() || voted;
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
  const live = S && me() && S.phase === 'play';
  if (!live) return;
  if (await askConfirm({ title: shared() ? `${nameOf(me())} resigns?` : 'Resign this game?', body: `${nameOf(3 - me())} gets ${((n) => `${n} point${n > 1 ? 's' : ''}`)((!S.board[me()][0] && BG.highest(S.board[3 - me()]) <= 6 ? 2 : 1) * (S.cube ? S.cube.value : 1))}. You can start a rematch afterwards.`, ok: 'Resign', danger: true })) { send({ t: 'resign' }); haptic(12); }
}

/* ───────────────────────── buttons ───────────────────────── */
$('#leftBtn').addEventListener('click', async () => {
  if (mayDouble()) { if (await askConfirm({ title: `Double to ${S.cube.value * 2}?`, body: `${nameOf(3 - me())} can drop and lose ${S.cube.value}, or play on for ${S.cube.value * 2} and hold the cube.`, ok: 'Double' }) && mayDouble()) cubeAct('double'); return; }
  if (myTurn() && S.stage === 'double') { if (await askConfirm({ title: 'Drop the double?', body: `You lose this game and ${nameOf(3 - me())} gets ${S.cube.value}.`, ok: 'Drop', danger: true }) && myTurn() && S.stage === 'double') cubeAct('drop'); return; }
  if (!done.length || flight) return; done = showing ? [] : done.slice(0, -1); showing = null; selPt = 0; clack(0.4, 1.3); haptic(6); ui(); requestDraw(); });
// A nudge is a text message you send yourself: it opens Messages with the game link ready to go.
function canNudge() {
  const o = me() && 3 - me(), p = o && S.players[o];
  if (!p || p.bot || S.bot || shared() || p.online) return false; // only worth nudging someone who has stepped away
  return S.phase === 'play' && S.turn === o;
}
async function nudge() {
  const url = `${location.origin}${location.pathname}?r=${S.room}`;
  const text = `Your move in our backgammon game 🎲 ${url}`;
  const mobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
  if (mobile) { location.href = `sms:${/iPhone|iPad|iPod/i.test(navigator.userAgent) ? '&' : '?'}body=${encodeURIComponent(text)}`; return; }
  try { if (navigator.share) { await navigator.share({ text }); return; } } catch (e) { if (e && e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(text); toast('Nudge copied — paste it to your friend.', 'info'); }
  catch { prompt('Send this to your friend:', text); }
}
$('#mainBtn').addEventListener('click', () => {
  if (canNudge()) return nudge();
  if (S.phase === 'play' && myTurn()) {
    if (S.stage === 'double') { if (!tooSoon()) cubeAct('take'); }
    else if (S.stage === 'roll') { if (!pending) roll(); }
    else if (complete()) { pending = true; const play = done; send({ t: 'move', play, confirm: !!showing, n: S.moveNumber }); haptic(10); ui(); }
  } else if (S.phase === 'waiting' && !S.bot) invite();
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
    case 'face': setFace(!face); ui(); requestDraw(); break;
    case 'learn': openLearn(); break;
    case 'coach': openCoach(); break;
    case 'notif': notifClick(); break;
    case 'sound': soundOn = !soundOn; store.set('bg.sound', soundOn ? '1' : '0'); clack(); ui(); break;
    case 'resign': resign(); break;
    case 'leave': // back to the lobby; your seat is kept, the game stays in "Your games"
      intent = null; S = null; document.body.classList.remove('flip'); closeSocket(); history.replaceState(null, '', location.pathname);
      codeEl.value = ''; showScreen('lobby');
      break;
  }
});

async function invite() {
  const url = `${location.origin}${location.pathname}?r=${S.room}`;
  const text = `Play me at backgammon on BackgammonTime. Code ${S.room}`;
  try {
    if (navigator.share) { await navigator.share({ title: 'BackgammonTime', text, url }); return; }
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
      <li>Open <b>BackgammonTime</b> from your Home Screen.</li><li>Tap <b>“Turn on your move alerts”</b> there and allow notifications.</li></ol>
      <p>Your games live in Safari until you move them: in the Home Screen app, open <b>Move your games to another device</b> and use a code from Safari.</p>`);
    return;
  }
  if (Notification.permission === 'denied') {
    showHelp('Alerts are blocked', `<p>Notifications for BackgammonTime were turned off. To fix it, open <b>Settings → Notifications → BackgammonTime</b> and turn on <b>Allow Notifications</b>, then come back here.</p>`);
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
    clientId = j.id; store.set('bg.id', clientId);
    if (j.name) { myName = j.name; store.set('bg.name', myName); nameEl.value = myName; }
    for (const room of j.rooms || []) if (!games.some((g) => g.room === room)) games.push({ room, phase: 'play', you: 0, turn: 0, moveNumber: 0, touched: Date.now() });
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
const openLearn = () => { learn.hidden = false; $('.learn-body', learn).scrollTop = 0; drawGuide(); };
const closeLearn = () => { learn.hidden = true; };
$('#learnBtn').addEventListener('click', openLearn);
$('#learnClose').addEventListener('click', closeLearn);
$('#learnDone').addEventListener('click', closeLearn);

$('#learnNew').addEventListener('click', openLearn);
$('#learnNew').hidden = !!myName; // someone's first visit
document.querySelectorAll('[data-jump]').forEach((b) => b.addEventListener('click', () => $('#' + b.dataset.jump).scrollIntoView({ behavior: 'smooth' })));

// The guide's pictures are the real board. you / they: checkers by each side's own point numbers.
const START = { 24: 2, 13: 5, 8: 3, 6: 5 };
const FIGS = {
  start: { you: START, they: START, route: true },
  move: { you: START, they: START, dice: [3, 1], play: [[8, 5], [6, 5]] },
  hit: { you: START, they: { 24: 1, 21: 1, 13: 5, 8: 3, 6: 5 }, dice: [4, 2], play: [[8, 4], [6, 4]], rings: [[4, 'hit']] },
  bar: { you: { 25: 1, 13: 4, 8: 3, 6: 5, 5: 2 }, they: { 13: 4, 8: 3, 6: 4, 5: 2, 4: 2 }, dice: [5, 3], play: [[25, 22]], rings: [[20, 'no']] },
  off: { you: { 6: 3, 5: 3, 4: 3, 3: 2, 2: 2, 0: 2 }, they: { 7: 1, 6: 4, 5: 3, 4: 3, 3: 2, 2: 2 }, dice: [6, 4], play: [[6, 0], [4, 0]] },
  app: { you: START, they: START, dice: [3, 1], glow: 8, rings: [[7, 'to'], [5, 'to'], [4, 'to']] },
};
function drawGuide() {
  const p = seen(), w = Math.min(360, learn.clientWidth - 36), h = w * 0.86, k = Math.min(window.devicePixelRatio || 1, 3), g = geom(w, h), wood = makeBg(g, k), mid = (g.top + g.bot) / 2;
  document.querySelectorAll('.youAre').forEach((e) => { e.textContent = p === 1 ? 'cream' : 'brown'; });
  document.querySelectorAll('[data-fig]').forEach((c) => {
    const f = FIGS[c.dataset.fig], b = { [p]: Array(26).fill(0), [3 - p]: Array(26).fill(0) }; Object.assign(b[p], f.you); Object.assign(b[3 - p], f.they);
    c.style.width = w + 'px'; c.style.height = h + 'px'; c.width = Math.round(w * k); c.height = Math.round(h * k);
    const x = c.getContext('2d'); x.drawImage(wood, 0, 0); x.scale(k, k); drawCheckers(x, g, b);
    if (f.glow) { const n = b[p][f.glow]; checker(x, p, ...spot(g, p, f.glow, n - 1, n), g.r, { glow: true }); }
    const top = (n, extra = 0) => { const q = b[p][n]; return spot(g, p, n, q + extra, q + extra + 1); };
    for (const [n, kind] of f.rings || []) {
      const [cx, cy] = kind === 'no' ? spot(g, 3 - p, 25 - n, 2, 3) : kind === 'hit' ? spot(g, 3 - p, 25 - n, 0, 1) : top(n);
      x.save(); x.lineWidth = 2.4; x.strokeStyle = kind === 'to' ? '#ffd678' : '#ff6a4d'; x.fillStyle = 'rgba(255,214,120,.25)';
      if (kind === 'no') { const d = g.r * 0.6; x.lineWidth = 4; x.lineCap = 'round'; x.beginPath(); x.moveTo(cx - d, cy - d); x.lineTo(cx + d, cy + d); x.moveTo(cx + d, cy - d); x.lineTo(cx - d, cy + d); x.stroke(); }
      else { if (kind === 'to') x.setLineDash([4, 3]); x.beginPath(); x.arc(cx, cy, g.r * (kind === 'hit' ? 1.1 : 0.95), 0, 7); if (kind === 'to') x.fill(); x.stroke(); }
      x.restore();
    }
    const arrow = (pts) => { // a curve through its middle point, with a head
      const [a, m, z] = pts, t = Math.atan2(z[1] - m[1], z[0] - m[0]), s = 9;
      x.save(); x.strokeStyle = x.fillStyle = '#ffd678'; x.lineWidth = 3; x.shadowColor = 'rgba(0,0,0,.8)'; x.shadowBlur = 4;
      x.beginPath(); x.moveTo(...a); x.quadraticCurveTo(...m, z[0] - Math.cos(t) * s * 0.7, z[1] - Math.sin(t) * s * 0.7); x.stroke();
      x.beginPath(); x.moveTo(...z); x.lineTo(z[0] - s * Math.cos(t - 0.5), z[1] - s * Math.sin(t - 0.5)); x.lineTo(z[0] - s * Math.cos(t + 0.5), z[1] - s * Math.sin(t + 0.5)); x.fill(); x.restore();
    };
    const count = {};
    (f.play || []).forEach(([a, z]) => {
      const from = spot(g, p, a, b[p][a] - 1, b[p][a]), hit = b[3 - p][25 - z] === 1 && z, extra = count[z] = (count[z] ?? -1) + 1;
      const to = z ? (hit && !extra ? spot(g, 3 - p, 25 - z, 0, 1) : top(z, extra)) : [g.tray + g.u * 0.55, g.bot - g.tri * (0.75 + extra * 0.35)];
      arrow([from, [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2 + (mid - (from[1] + to[1]) / 2) * 0.55], to]);
    });
    if (f.route) {
      const l = colX(g, 12), r = colX(g, 1), d = g.u * 0.75; x.save(); x.strokeStyle = '#ffd678'; x.lineWidth = 3; x.shadowColor = 'rgba(0,0,0,.8)'; x.shadowBlur = 4; x.lineJoin = 'round';
      x.beginPath(); x.moveTo(r, mid - d); x.lineTo(l + d, mid - d); x.quadraticCurveTo(l, mid - d, l, mid); x.quadraticCurveTo(l, mid + d, l + d, mid + d); x.lineTo(r - 14, mid + d); x.stroke(); x.restore();
      arrow([[r - 16, mid + d], [r - 8, mid + d], [r + 2, mid + d]]);
    }
    if (f.dice) f.dice.forEach((v, i) => drawDie(x, g.x0 + (f.glow ? g.u * 9 + g.bar : g.u * 3) + (i - 0.5) * g.u * 1.4, mid, g.u * 1.15, v, p, i ? 0.07 : -0.05, false));
  });
}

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
window.__bg = { get S() { return S; }, get G() { return G; }, spot: (p, n, k, c) => spot(G, p, n, k, c), get done() { return done; }, get flight() { return flight; }, nexts, targets };
})();
