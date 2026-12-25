const Go = require('../shared/go.js');
const Bot = require('../shared/bot.js');

const DAY = 24 * 60 * 60 * 1000;
const REMIND_DAYS = [1, 3, 7];     // reminders to whoever owes a move, this long after it became theirs
const WARN_BEFORE = 2 * DAY;       // both players are warned this long before a quiet game is forgotten
const NUDGE_GAP = 10 * 60 * 1000;  // one nudge per player per ten minutes
const PROTOCOL = 1; // bump only for breaking changes to the client messages (see docs/PROTOCOL.md)
const BOTS = { basic: { name: 'Pebble' }, medium: { name: 'Slate' } };
// The coach warns before a move counts if it gives up at least this many points. `off` never warns.
const COACH = { off: Infinity, any: 1.5, slight: 3, bad: 6, verybad: 12 };
const COACH_NAME = { off: 'off', any: 'any mistake', slight: 'slightly bad moves', bad: 'bad moves', verybad: 'very bad moves' };
const gradeOf = (loss) => ['verybad', 'bad', 'slight', 'any'].find((k) => loss >= COACH[k]) || null;
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const BANTER = {
  hello: ['Good luck. You’ll need it.', 'Let’s go. Be gentle.', 'I’ve been practising on my own stones.'],
  capture: ['Mine now. 😏', 'That’ll leave a mark.', 'Thank you for the stones.'],
  captured: ['Ouch. Lucky shot.', 'Fine. Take it. Enjoy it.', 'Hm. I let you have that one.'],
  reply: ['Big talk for someone with that shape.', 'Say that again after the endgame.', '🙂', 'Bold of you.', 'Is that your final answer?'],
  win: ['Good game! Rematch?', 'GG. Better luck next time. 😌'],
  lose: ['Well played. I’ll be back.', 'Okay, okay — you win. This time.'],
};

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ'; // no I / L / O — easy to read aloud
const SIZES = [9, 13, 19];
const MAX_CHAT = 300;

function makeCode(taken) {
  for (;;) {
    let c = '';
    for (let i = 0; i < 4; i++) c += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
    if (!taken.has(c)) return c;
  }
}

function cleanName(n) {
  n = String(n || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 16);
  return n || 'Player';
}

/** One game table: two seats, any number of spectators, a chat log. */
class Room {
  constructor(code, size) {
    this.code = code;
    this.size = SIZES.includes(size) ? size : 19;
    this.komi = this.size === 9 ? 6.5 : 7.5;
    this.seats = { 1: null, 2: null }; // { id, name }
    this.conns = new Set();            // { id, send(obj) }
    this.chat = [];
    this.chatSeq = 0;
    this.gameNo = 1;            // which game in this room: 1, then up by one on each rematch (sent as `game`)
    this.touched = Date.now();
    this.notify = null;        // (clientId, payload) => void — set by the host to deliver push notifications
    this.lastChatPush = {};
    this.nudge = null;         // (clientId, payload) => Promise<boolean> — like notify, but says whether it reached a device
    this.nudgedAt = {};
    this.waitKey = '';         // what the game is waiting for (see waitingOn); when it changes the reminders start over
    this.waitSince = Date.now();
    this.reminded = 0;         // reminders sent for the current wait
    this.warned = 0;           // the `touched` an expiry warning was last sent for
    this.bot = null;           // { level, color } when one seat is the computer
    this.local = false;        // two people sharing one phone: whoever joins first moves for both seats
    this.botMarked = false;
    this.announced = new Set(); // spectator ids already announced, so a reconnect doesn't repeat the line
    this.requestBot = null;    // (delayMs) => void — set by the host to schedule botStep()
    this.met = null;           // (seatA, seatB) => void — set by the host to remember who has played whom
    this.paired = '';          // the last pair reported through met()
    this.banter = BANTER;
    this.coach = { 1: 'off', 2: 'off' }; // each player's coach level (a key of COACH)
    this.judge = null;         // coach/judge.mjs, set by the host when the coach is wanted and loaded; without it nobody is warned
    this.reset();
  }

  colorName(c) { return Go.COLOR_NAME[c]; }

  /** Seat the computer. Call before anyone joins. */
  addBot(level, humanColor) {
    if (!BOTS[level]) level = 'basic';
    if (this.size === 19) this.size = 13, this.komi = 7.5; // computers play 9×9 and 13×13
    const color = humanColor === 1 ? 2 : 1;
    this.bot = { level, color };
    this.seats[color] = { id: `bot-${level}-${this.code}`, name: BOTS[level].name };
    this.reset();
  }

  /** Seat a second person who plays on the same phone as the first. Call before anyone joins. */
  addLocal(name) {
    this.local = true;
    this.seats[2] = { id: `local-${this.code}`, name: cleanName(String(name || '').trim() || 'Player 2') };
    this.reset();
  }
  isLocalId(id) { return this.local && id === `local-${this.code}`; }

  /** The colour client `id` acts for right now: their own, or on a shared phone whoever's turn it is. 0 for a spectator. */
  actsFor(id) { const c = this.colorOf(id); return c && this.local && this.phase === 'play' ? this.game.turn : c; }

  isBotId(id) { return !!this.bot && id === (this.seats[this.bot.color] || {}).id; }

  isOnline(id) {
    if (this.isBotId(id)) return true;
    if (this.isLocalId(id)) return [this.seats[1], this.seats[2]].some((s) => s && !this.isLocalId(s.id) && this.isOnline(s.id));
    for (const c of this.conns) if (c.id === id && !c.away) return true;
    return false;
  }

  /** Push to the player in `color`'s seat — only if they aren't looking at this game right now. */
  tell(color, payload) {
    const seat = this.seats[color];
    if (this.local || !this.notify || !seat || this.isBotId(seat.id) || this.isOnline(seat.id)) return;
    this.notify(seat.id, { room: this.code, ...payload });
  }

  reset() {
    this.game = Go.newGame(this.size, this.komi);
    this.phase = this.seats[1] && this.seats[2] ? 'play' : 'waiting';
    this.dead = new Set();
    this.accepts = new Set();
    this.rematch = new Set();
    this.result = null;
    this.botMarked = false;
    this.notes = []; // what the coach made of the moves it judged: { n (1 = first move), loss, best, warned? }
    this.verdict = null; // the last move judged, so confirming it doesn't judge it again
    this.moves = []; // every move and pass so far, [x, y, colour] (x = -1 for a pass); shown for review once the game is done
  }

  colorOf(id) {
    if (this.seats[1] && this.seats[1].id === id) return 1;
    if (this.seats[2] && this.seats[2].id === id) return 2;
    return 0;
  }

  name(color) { return this.seats[color] ? this.seats[color].name : this.colorName(color); }

  /** Report the two people at this table to the host, once per change of who they are. True if it did. */
  pair() {
    const a = this.seats[1], b = this.seats[2];
    if (!this.met || this.bot || this.local || !a || !b || a.id === b.id) return false;
    const key = JSON.stringify([a.id, a.name, b.id, b.name]);
    if (key === this.paired) return false;
    this.paired = key;
    this.met(a, b);
    return true;
  }

  /** A direct challenge: both seats are reserved before anyone connects. The challenger plays Black. */
  challenge(from, to) {
    this.seats = { 1: { id: from.id, name: cleanName(from.name) }, 2: { id: to.id, name: cleanName(to.name) } };
    this.phase = 'play';
    this.system(`${this.seats[1].name} challenged ${this.seats[2].name}.`);
    this.pair();
  }

  join(conn, name) {
    this.touched = Date.now();
    name = cleanName(name);
    conn.send({ t: 'hello', proto: PROTOCOL });
    this.conns.add(conn);
    let color = this.colorOf(conn.id);
    if (!color) {
      if (!this.seats[1]) color = 1;
      else if (!this.seats[2]) color = 2;
    }
    if (color) {
      const taken = !this.seats[color] || this.seats[color].id !== conn.id; // false when you're just rejoining your own seat
      this.seats[color] = { id: conn.id, name };
      if (taken && color === 2) this.tell(1, { title: `${name} joined your game`, body: `Ready when you are — you play ${this.colorName(1)}.` });
      if (this.phase === 'waiting' && this.seats[1] && this.seats[2]) this.phase = 'play';
      if (taken) this.system(`${name} sits down as ${this.colorName(color)}.`);
      this.pair();
    } else if (!this.announced.has(conn.id)) {
      this.announced.add(conn.id);
      if (this.announced.size > 50) this.announced.delete(this.announced.values().next().value);
      this.system(`${name} is watching.`);
    }
    conn.send({ t: 'chatlog', msgs: this.chat });
    this.broadcast();
    if (this.bot && color && !this.isBotId(conn.id) && this.chat.filter((m) => m.cid && this.isBotId(m.cid)).length === 0) this.botSay(pick(this.banter.hello));
    this.afterAction();
  }

  leave(conn) {
    this.conns.delete(conn);
    this.broadcast();
  }

  system(text) {
    this.pushChat({ system: true, text });
  }

  pushChat(m) {
    // `move` (moves played so far) and `game` place each message in its game, for replays.
    const msg = { id: ++this.chatSeq, ts: Date.now(), move: this.moves.length, game: this.gameNo, ...m };
    this.chat.push(msg);
    if (this.chat.length > 100) this.chat.shift();
    for (const c of this.conns) c.send({ t: 'chat', msg });
  }

  /** Plain-JSON form of everything worth keeping (no connections). */
  serialize() {
    return {
      code: this.code, size: this.size, komi: this.komi, seats: this.seats,
      chat: this.chat, chatSeq: this.chatSeq, gameNo: this.gameNo, phase: this.phase,
      dead: [...this.dead], accepts: [...this.accepts], rematch: [...this.rematch],
      result: this.result, touched: this.touched, bot: this.bot, local: this.local || undefined, botMarked: this.botMarked, announced: [...this.announced], moves: this.moves, paired: this.paired,
      coach: this.coach, notes: this.notes,
      waitKey: this.waitKey, waitSince: this.waitSince, reminded: this.reminded, warned: this.warned,
      game: this.packGame(),
    };
  }

  packGame() { return { ...this.game, seen: [...this.game.seen] }; }
  unpackGame(g) { this.game = { ...g, seen: new Set(g.seen) }; }

  static deserialize(d) {
    const r = new this(d.code, d.size);
    r.komi = d.komi; r.seats = d.seats; r.chat = d.chat || []; r.chatSeq = d.chatSeq || 0; r.gameNo = d.gameNo || 1;
    r.phase = d.phase; r.dead = new Set(d.dead); r.accepts = new Set(d.accepts);
    r.rematch = new Set(d.rematch); r.result = d.result; r.touched = d.touched || Date.now();
    r.bot = d.bot || null; r.local = !!d.local; r.botMarked = !!d.botMarked; r.announced = new Set(d.announced || []); r.moves = d.moves || []; r.paired = d.paired || '';
    r.coach = d.coach || r.coach; r.notes = d.notes || [];
    r.unpackGame(d.game);
    r.waitKey = d.waitKey || ''; r.waitSince = d.waitSince || r.touched; r.reminded = d.reminded || 0; r.warned = d.warned || 0;
    if (!r.waitKey) r.trackWait(); // saved before reminders existed: start counting from the last activity
    return r;
  }

  /** Compact status for the "My games" list, from the point of view of client `id`. */
  summary(id) {
    const you = this.colorOf(id), opp = you ? 3 - you : 0, g = this.game;
    const nm = (c) => (this.seats[c] ? this.seats[c].name : null);
    return {
      room: this.code, size: this.size, phase: this.phase, you, turn: g.turn, moveNumber: g.moveNumber,
      opponent: opp ? nm(opp) : null, players: { 1: nm(1), 2: nm(2) },
      winner: this.result ? this.result.winner : 0, touched: this.touched, vsBot: this.bot ? this.bot.level : null, local: this.local || undefined,
    };
  }

  snapshot(forId) {
    const g = this.game;
    const online = (color) => !!(this.seats[color] && this.isOnline(this.seats[color].id));
    const seat = (color) => (this.seats[color] ? { name: this.seats[color].name, online: online(color), bot: this.isBotId(this.seats[color].id) || undefined, coach: this.coach[color] } : null);
    return {
      t: 'state',
      room: this.code, size: this.size, komi: this.komi,
      board: g.board, turn: g.turn, captures: g.captures, ko: g.ko, passes: g.passes,
      moveNumber: g.moveNumber, lastMove: g.lastMove, seen: [...g.seen],
      phase: this.phase, dead: [...this.dead], accepts: [...this.accepts],
      rematch: [...this.rematch], result: this.result,
      players: { 1: seat(1), 2: seat(2) },
      watchers: [...this.conns].filter((c) => !this.colorOf(c.id)).length,
      moves: this.phase === 'done' ? this.moves : undefined,
      notes: this.phase === 'done' ? this.notes : undefined,
      game: this.gameNo,
      you: this.actsFor(forId), local: this.local ? { host: this.isLocalId(this.seats[2].id) ? 1 : 2 } : undefined, bot: this.bot ? { ...this.bot, name: BOTS[this.bot.level].name } : null,
    };
  }

  broadcast() {
    for (const c of this.conns) c.send(this.snapshot(c.id));
  }

  /* ───────── computer player ───────── */
  botSay(text) {
    const seat = this.seats[this.bot.color];
    this.pushChat({ from: seat.name, color: this.bot.color, text, cid: seat.id });
  }

  botNeeded() {
    const b = this.bot; if (!b) return false;
    const me = b.color, you = 3 - me;
    if (this.phase === 'play') return this.game.turn === me;
    if (this.phase === 'scoring') return !this.botMarked || (this.accepts.has(you) && !this.accepts.has(me));
    if (this.phase === 'done') return this.rematch.has(you) && !this.rematch.has(me);
    return false;
  }

  // MARK: Waiting, reminders and nudges

  /** The colour whose move it is (or who has yet to accept the score), if it's a person; else 0. */
  waitingOn() {
    let c = 0;
    if (this.local) return 0; // nobody to remind: they're in the same room
    if (this.phase === 'play') c = this.game.turn;
    else if (this.phase === 'scoring' && this.accepts.size === 1) c = this.accepts.has(1) ? 2 : 1;
    const seat = this.seats[c];
    return seat && !this.isBotId(seat.id) && this.seats[Go.opp(c)] ? c : 0;
  }

  trackWait(now = Date.now()) {
    const c = this.waitingOn();
    const key = c ? `${this.gameNo}:${this.phase}:${this.game.moveNumber}:${c}` : '';
    if (key === this.waitKey) return;
    this.waitKey = key; this.waitSince = now; this.reminded = 0;
  }

  /** How long a room nobody's in is kept after its last activity: a month for a game in play, else a week. */
  keepMs() { return (this.phase === 'play' || this.phase === 'scoring' ? 30 : 7) * DAY; }

  /** When the next reminder or expiry warning is due (Infinity if none). */
  nextNotice() {
    let at = Infinity;
    if (this.waitKey && this.reminded < REMIND_DAYS.length) at = this.waitSince + REMIND_DAYS[this.reminded] * DAY;
    if (this.waitKey && this.warned !== this.touched) at = Math.min(at, this.touched + this.keepMs() - WARN_BEFORE);
    return at;
  }

  /** Sends whatever reminders and warnings are due. Doesn't count as activity. */
  sendNotices(now = Date.now()) {
    const c = this.waitingOn();
    if (!this.waitKey || !c) return;
    const other = Go.opp(c), them = this.name(other);
    while (this.reminded < REMIND_DAYS.length && now >= this.waitSince + REMIND_DAYS[this.reminded] * DAY) {
      const days = REMIND_DAYS[this.reminded++];
      const late = this.reminded === REMIND_DAYS.length || now < this.waitSince + REMIND_DAYS[this.reminded] * DAY;
      if (late) this.tell(c, { title: `${them} is waiting`, body: `It's been ${days === 1 ? 'a day' : `${days} days`} since your turn began. Tap to play.` });
    }
    if (this.warned !== this.touched && now >= this.touched + this.keepMs() - WARN_BEFORE) {
      this.warned = this.touched;
      for (const k of [1, 2]) {
        this.tell(k, { title: 'Your game is about to expire', body: `Your game with ${this.name(Go.opp(k))} ends in 2 days unless someone plays. Tap to open it.` });
      }
    }
  }

  afterAction() {
    this.trackWait();
    if (!this.requestBot || !this.botNeeded()) return;
    this.requestBot(this.phase === 'play' ? 700 + Math.random() * 700 : 900);
  }

  /** Do whatever the computer owes right now (called by the host after the delay it was asked for). */
  botStep() {
    if (!this.botNeeded()) return;
    const me = this.bot.color, seat = this.seats[me];
    let illegal = null;
    const conn = { id: seat.id, bot: true, send: (o) => { if (o.t === 'illegal') illegal = o; } };
    const act = (m) => this._handle(conn, m);
    if (this.phase === 'play') {
      let d;
      try { d = Bot.choose(this.game, this.bot.level, { me }); } catch (e) { d = { type: 'pass' }; }
      const before = this.game.captures[me];
      if (d.type === 'resign') { this.botSay('I think I’m done here. Well played.'); act({ t: 'resign' }); }
      else if (d.type === 'pass') act({ t: 'pass' });
      else {
        act({ t: 'move', x: d.x, y: d.y });
        if (illegal) { illegal = null; act({ t: 'pass' }); }
        else if (this.game.captures[me] > before && Math.random() < 0.3) this.botSay(pick(BANTER.capture));
      }
    } else if (this.phase === 'scoring') {
      if (!this.botMarked) {
        this.botMarked = true;
        let dead = [];
        try { dead = Bot.estimateDead(this.game, {}); } catch (e) {}
        this.dead = new Set(dead); this.accepts.clear();
        this.botSay(dead.length ? `I count ${dead.length} dead stone${dead.length > 1 ? 's' : ''}. Tap any you disagree with, then accept.` : 'Nothing looks dead to me. Accept if you agree.');
        this.broadcast();
      } else act({ t: 'accept' });
    } else if (this.phase === 'done') {
      act({ t: 'rematch' });
    }
    this.afterAction();
  }

  /* ───────── the coach ───────── */
  /** Is a coached person about to move? Then the host loads the judge, and may let it think ahead. */
  coachWanted() {
    const t = this.game.turn, seat = this.seats[t];
    return this.phase === 'play' && !!seat && !this.isBotId(seat.id) && this.coach[t] !== 'off';
  }

  /**
   * Has the coach object to this move (a board index, or size*size to pass)? If so the player has been told, and the
   * move isn't played until it comes again with confirm: true. Otherwise notes what it cost and returns false.
   */
  objects(conn, color, m, confirm) {
    const level = this.coach[color];
    if (level === 'off' || !this.judge) return false;
    const n = this.game.moveNumber, key = `${n}:${m}`;
    let v = this.verdict && this.verdict.key === key ? this.verdict : null;
    if (!v) {
      try { v = this.judge.verdict(this, m); } catch (e) { console.error('coach', e); this.judge = null; } // the game goes on without it
      if (!v) return false;
      v = { key, n, ...v, warned: !!(this.verdict && this.verdict.n === n && this.verdict.warned) };
    }
    this.verdict = v;
    const at = (i) => (i === this.size * this.size ? [-1, -1] : [i % this.size, Math.floor(i / this.size)]);
    const loss = Math.round(v.loss * 10) / 10;
    if (!confirm && loss >= COACH[level]) {
      v.warned = true; // warned this turn, whatever they then play
      conn.send({ t: 'coach', moveNumber: n, move: at(m), loss, grade: gradeOf(loss), level, best: at(v.best), reply: v.reply < 0 ? null : at(v.reply) });
      return true;
    }
    this.notes.push({ n: n + 1, loss, best: at(v.best), warned: v.warned || undefined });
    return false;
  }

  illegal(conn, code, message, extra) {
    conn.send({ t: 'illegal', code, message, ...extra });
  }

  handle(conn, msg) {
    this._handle(conn, msg);
    this.afterAction();
  }

  /** On a shared phone a second tap could otherwise play the other person's turn, so messages say which move they're for. */
  stale(conn, msg) {
    if (!this.local || !Number.isInteger(msg.n) || msg.n === this.game.moveNumber) return false;
    conn.send(this.snapshot(conn.id));
    return true;
  }

  /** `coach` with both: true, on a shared phone: the same level for both players. */
  coachBoth(msg, names) {
    if (!this.local || !msg.both || !Object.hasOwn(names, msg.level)) return false;
    if (this.coach[1] !== msg.level || this.coach[2] !== msg.level) {
      this.coach = { 1: msg.level, 2: msg.level };
      this.system(msg.level === 'off' ? 'The coach is off.' : `The coach warns both players about ${names[msg.level]}.`);
    }
    this.broadcast();
    return true;
  }

  _handle(conn, msg) {
    this.touched = Date.now();
    if (this.stale(conn, msg)) return;
    const color = this.actsFor(conn.id);
    const nm = color ? this.name(color) : 'A spectator';

    switch (msg.t) {
      case 'ping': return;
      case 'sync': return conn.send(this.snapshot(conn.id)); // fresh state for this connection only
      case 'away': conn.away = true; return this.broadcast();
      case 'here': conn.away = false; return this.broadcast();

      case 'nudge': {
        const other = Go.opp(color || 0);
        if (!color || this.waitingOn() !== other) return conn.send({ t: 'nudged', sent: false, reason: 'notWaiting' });
        const rid = this.seats[other].id;
        if (Date.now() - (this.nudgedAt[rid] || 0) < NUDGE_GAP) return conn.send({ t: 'nudged', sent: false, reason: 'soon' });
        this.nudgedAt[rid] = Date.now();
        this.system(`${nm} nudged ${this.name(other)}.`);
        if (this.isOnline(rid)) return conn.send({ t: 'nudged', sent: true });
        if (!this.nudge) return conn.send({ t: 'nudged', sent: false, reason: 'noPush' });
        const body = this.phase === 'scoring' ? 'Have a look at the score and accept it.' : "It's your move. Tap to play.";
        this.nudge(rid, { room: this.code, title: `${nm} nudged you`, body })
          .then((sent) => conn.send({ t: 'nudged', sent, reason: sent ? undefined : 'noPush' }))
          .catch(() => conn.send({ t: 'nudged', sent: false, reason: 'noPush' }));
        return;
      }

      case 'chat': {
        const text = String(msg.text || '').replace(/\s+/g, ' ').trim().slice(0, MAX_CHAT);
        if (!text) return;
        const seat = this.seats[color];
        const from = seat ? seat.name : cleanName(msg.name);
        this.pushChat({ from, color, text, cid: conn.id });
        if (this.bot && color && !conn.bot && Math.random() < 0.45) this.botSay(pick(this.banter.reply));
        const other = Go.opp(color || 0);
        const rid = this.seats[other] && this.seats[other].id;
        if (color && rid && Date.now() - (this.lastChatPush[rid] || 0) > 20000 && !this.isOnline(rid)) {
          this.lastChatPush[rid] = Date.now();
          this.tell(other, { title: from, body: text.slice(0, 140) });
        }
        return;
      }

      case 'coach': {
        if (color && this.coachBoth(msg, COACH_NAME)) return;
        if (!color || !Object.hasOwn(COACH, msg.level) || msg.level === this.coach[color]) return;
        this.coach[color] = msg.level;
        this.system(msg.level === 'off' ? `${nm} turned the coach off.` : `${nm} set the coach to warn about ${COACH_NAME[msg.level]}.`);
        return this.broadcast();
      }

      case 'move': {
        if (this.phase === 'waiting') return this.illegal(conn, 'waiting', 'Waiting for your opponent to join.');
        if (this.phase !== 'play') return this.illegal(conn, 'phase', 'The game isn’t in play right now.');
        if (!color) return this.illegal(conn, 'spectator', 'You’re watching — only the two players can move.');
        if (color !== this.game.turn) {
          return this.illegal(conn, 'turn', `It’s ${Go.COLOR_NAME[this.game.turn]}’s turn, not yours.`);
        }
        const r = Go.play(this.game, msg.x, msg.y);
        if (!r.ok) return this.illegal(conn, r.code, r.message, { x: msg.x, y: msg.y });
        if (this.objects(conn, color, msg.y * this.size + msg.x, msg.confirm)) return;
        this.game = r.state;
        this.moves.push([msg.x, msg.y, color]);
        const n = r.captured.length;
        this.tell(Go.opp(color), {
          title: `${nm} played ${Go.coord(this.size, msg.x, msg.y)}`,
          body: n ? `Captured ${n} stone${n > 1 ? 's' : ''} — your move.` : 'Your move.',
        });
        return this.broadcast();
      }

      case 'pass': {
        if (this.phase !== 'play' || !color || color !== this.game.turn) {
          return this.illegal(conn, 'turn', 'You can only pass on your own turn.');
        }
        if (this.objects(conn, color, this.size * this.size, msg.confirm)) return;
        this.game = Go.pass(this.game);
        this.moves.push([-1, -1, color]);
        this.system(`${nm} passed.`);
        if (this.game.passes >= 2) {
          this.phase = 'scoring';
          this.dead.clear();
          this.accepts.clear();
          this.system('Both players passed. Tap any stones that are dead, then both accept the score.');
          this.tell(Go.opp(color), { title: `${nm} passed`, body: 'Both passed — time to mark dead stones and score.' });
        } else this.tell(Go.opp(color), { title: `${nm} passed`, body: 'Your move — or pass too to go to scoring.' });
        return this.broadcast();
      }

      case 'resign': {
        if (!color || (this.phase !== 'play' && this.phase !== 'scoring')) return;
        this.phase = 'done';
        this.result = { winner: Go.opp(color), reason: 'resign' };
        this.system(`${nm} resigned.`);
        this.tell(Go.opp(color), { title: `${nm} resigned`, body: 'You win!' });
        return this.broadcast();
      }

      case 'toggleDead': {
        if (this.phase !== 'scoring' || !color) return;
        const { size } = this.game;
        const x = msg.x, y = msg.y;
        if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= size || y >= size) return;
        const i = y * size + x;
        if (this.game.board[i] === Go.EMPTY) return;
        const g = Go.group(this.game.board, size, i);
        const markDead = !this.dead.has(i);
        for (const s of g.stones) markDead ? this.dead.add(s) : this.dead.delete(s);
        this.accepts.clear(); // any change reopens agreement
        return this.broadcast();
      }

      case 'accept': {
        if (this.phase !== 'scoring' || !color) return;
        this.accepts.add(color);
        if (this.local) this.accepts.add(Go.opp(color)); // they're looking at it together
        if (this.accepts.size < 2) this.tell(Go.opp(color), { title: `${nm} accepted the score`, body: 'Your turn to review and accept.' });
        if (this.accepts.size === 2) {
          const sc = Go.score(this.game, this.dead);
          this.phase = 'done';
          this.result = {
            winner: sc.winner, reason: 'score',
            black: sc.black, white: sc.white, komi: sc.komi, margin: sc.margin,
          };
          this.system(`${Go.COLOR_NAME[sc.winner]} wins by ${sc.margin}.`);
          if (this.bot) this.botSay(pick(sc.winner === this.bot.color ? BANTER.win : BANTER.lose));
          this.tell(Go.opp(color), { title: 'Game over', body: `${this.name(sc.winner)} wins by ${sc.margin}.` });
        }
        return this.broadcast();
      }

      case 'resume': {
        if (this.phase !== 'scoring' || !color) return;
        this.phase = 'play';
        this.botMarked = false;
        this.game = { ...this.game, passes: 0 };
        this.dead.clear();
        this.accepts.clear();
        this.system(`${nm} wants to keep playing — the game continues.`);
        this.tell(Go.opp(color), { title: `${nm} wants to keep playing`, body: 'The game continues.' });
        return this.broadcast();
      }

      case 'rematch': {
        if (this.phase !== 'done' || !color) return;
        this.rematch.add(color);
        if (this.local) this.rematch.add(Go.opp(color));
        if (this.rematch.size < 2) this.tell(Go.opp(color), { title: `${nm} wants a rematch`, body: 'Open GoTime to accept.' });
        if (this.rematch.size === 2) {
          this.seats = { 1: this.seats[2], 2: this.seats[1] };
          this.coach = { 1: this.coach[2], 2: this.coach[1] };
          this.gameNo += 1;
          this.reset();
          if (this.bot) this.bot.color = this.seats[1].id.startsWith('bot-') ? 1 : 2;
          this.system('Rematch! Colours swapped.');
        }
        return this.broadcast();
      }
    }
  }
}

class Rooms {
  constructor() {
    this.map = new Map();
    this.timer = setInterval(() => this.sweep(), 10 * 60 * 1000);
    this.timer.unref();
  }
  get(code) { return this.map.get(String(code || '').toUpperCase()); }
  create(size, vs, humanColor, local) {
    const code = makeCode(this.map);
    const room = new Room(code, size);
    if (vs) room.addBot(vs, humanColor);
    else if (local) room.addLocal(local);
    this.map.set(code, room);
    return room;
  }
  sweep() {
    // Same rule as the Worker: a game in play is kept a month after its last activity, others a week.
    const day = 24 * 60 * 60 * 1000;
    for (const [code, room] of this.map) {
      const keep = (room.phase === 'play' || room.phase === 'scoring' ? 30 : 7) * day;
      if (room.conns.size === 0 && room.touched < Date.now() - keep) this.map.delete(code);
    }
  }
}

module.exports = { Room, Rooms, cleanName, makeCode, PROTOCOL, COACH };
