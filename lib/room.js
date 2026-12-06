const Go = require('../shared/go.js');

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
    this.touched = Date.now();
    this.notify = null;        // (clientId, payload) => void — set by the host to deliver push notifications
    this.lastChatPush = {};
    this.reset();
  }

  isOnline(id) {
    for (const c of this.conns) if (c.id === id && !c.away) return true;
    return false;
  }

  /** Push to the player in `color`'s seat — only if they aren't looking at this game right now. */
  tell(color, payload) {
    const seat = this.seats[color];
    if (!this.notify || !seat || this.isOnline(seat.id)) return;
    this.notify(seat.id, { room: this.code, ...payload });
  }

  reset() {
    this.game = Go.newGame(this.size, this.komi);
    this.phase = this.seats[1] && this.seats[2] ? 'play' : 'waiting';
    this.dead = new Set();
    this.accepts = new Set();
    this.rematch = new Set();
    this.result = null;
  }

  colorOf(id) {
    if (this.seats[1] && this.seats[1].id === id) return 1;
    if (this.seats[2] && this.seats[2].id === id) return 2;
    return 0;
  }

  name(color) { return this.seats[color] ? this.seats[color].name : Go.COLOR_NAME[color]; }

  join(conn, name) {
    this.touched = Date.now();
    name = cleanName(name);
    this.conns.add(conn);
    let color = this.colorOf(conn.id);
    if (!color) {
      if (!this.seats[1]) color = 1;
      else if (!this.seats[2]) color = 2;
    }
    if (color) {
      const newSeat = !this.seats[color];
      this.seats[color] = { id: conn.id, name };
      if (newSeat && color === 2) this.tell(1, { title: `${name} joined your game`, body: 'Ready when you are — you play Black.' });
      if (this.phase === 'waiting' && this.seats[1] && this.seats[2]) this.phase = 'play';
      this.system(`${name} sits down as ${Go.COLOR_NAME[color]}.`);
    } else {
      this.system(`${name} is watching.`);
    }
    conn.send({ t: 'chatlog', msgs: this.chat });
    this.broadcast();
  }

  leave(conn) {
    this.conns.delete(conn);
    this.broadcast();
  }

  system(text) {
    this.pushChat({ system: true, text });
  }

  pushChat(m) {
    const msg = { id: ++this.chatSeq, ts: Date.now(), ...m };
    this.chat.push(msg);
    if (this.chat.length > 100) this.chat.shift();
    for (const c of this.conns) c.send({ t: 'chat', msg });
  }

  /** Plain-JSON form of everything worth keeping (no connections). */
  serialize() {
    const g = this.game;
    return {
      code: this.code, size: this.size, komi: this.komi, seats: this.seats,
      chat: this.chat, chatSeq: this.chatSeq, phase: this.phase,
      dead: [...this.dead], accepts: [...this.accepts], rematch: [...this.rematch],
      result: this.result, touched: this.touched,
      game: { ...g, seen: [...g.seen] },
    };
  }

  static deserialize(d) {
    const r = new Room(d.code, d.size);
    r.komi = d.komi; r.seats = d.seats; r.chat = d.chat || []; r.chatSeq = d.chatSeq || 0;
    r.phase = d.phase; r.dead = new Set(d.dead); r.accepts = new Set(d.accepts);
    r.rematch = new Set(d.rematch); r.result = d.result; r.touched = d.touched || Date.now();
    r.game = { ...d.game, seen: new Set(d.game.seen) };
    return r;
  }

  /** Compact status for the "My games" list, from the point of view of client `id`. */
  summary(id) {
    const you = this.colorOf(id), opp = you ? 3 - you : 0, g = this.game;
    const nm = (c) => (this.seats[c] ? this.seats[c].name : null);
    return {
      room: this.code, size: this.size, phase: this.phase, you, turn: g.turn, moveNumber: g.moveNumber,
      opponent: opp ? nm(opp) : null, players: { 1: nm(1), 2: nm(2) },
      winner: this.result ? this.result.winner : 0, touched: this.touched,
    };
  }

  snapshot(forId) {
    const g = this.game;
    const online = (color) => !!(this.seats[color] && this.isOnline(this.seats[color].id));
    const seat = (color) => (this.seats[color] ? { name: this.seats[color].name, online: online(color) } : null);
    return {
      t: 'state',
      room: this.code, size: this.size, komi: this.komi,
      board: g.board, turn: g.turn, captures: g.captures, ko: g.ko, passes: g.passes,
      moveNumber: g.moveNumber, lastMove: g.lastMove, seen: [...g.seen],
      phase: this.phase, dead: [...this.dead], accepts: [...this.accepts],
      rematch: [...this.rematch], result: this.result,
      players: { 1: seat(1), 2: seat(2) },
      watchers: [...this.conns].filter((c) => !this.colorOf(c.id)).length,
      you: this.colorOf(forId),
    };
  }

  broadcast() {
    for (const c of this.conns) c.send(this.snapshot(c.id));
  }

  illegal(conn, code, message, extra) {
    conn.send({ t: 'illegal', code, message, ...extra });
  }

  handle(conn, msg) {
    this.touched = Date.now();
    const color = this.colorOf(conn.id);
    const nm = color ? this.name(color) : 'A spectator';

    switch (msg.t) {
      case 'ping': return;
      case 'away': conn.away = true; return this.broadcast();
      case 'here': conn.away = false; return this.broadcast();

      case 'chat': {
        const text = String(msg.text || '').replace(/\s+/g, ' ').trim().slice(0, MAX_CHAT);
        if (!text) return;
        const seat = this.seats[color];
        const from = seat ? seat.name : cleanName(msg.name);
        this.pushChat({ from, color, text, cid: conn.id });
        const other = Go.opp(color || 0);
        const rid = this.seats[other] && this.seats[other].id;
        if (color && rid && Date.now() - (this.lastChatPush[rid] || 0) > 20000 && !this.isOnline(rid)) {
          this.lastChatPush[rid] = Date.now();
          this.tell(other, { title: from, body: text.slice(0, 140) });
        }
        return;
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
        this.game = r.state;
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
        this.game = Go.pass(this.game);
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
        if (this.accepts.size < 2) this.tell(Go.opp(color), { title: `${nm} accepted the score`, body: 'Your turn to review and accept.' });
        if (this.accepts.size === 2) {
          const sc = Go.score(this.game, this.dead);
          this.phase = 'done';
          this.result = {
            winner: sc.winner, reason: 'score',
            black: sc.black, white: sc.white, komi: sc.komi, margin: sc.margin,
          };
          this.system(`${Go.COLOR_NAME[sc.winner]} wins by ${sc.margin}.`);
          this.tell(Go.opp(color), { title: 'Game over', body: `${this.name(sc.winner)} wins by ${sc.margin}.` });
        }
        return this.broadcast();
      }

      case 'resume': {
        if (this.phase !== 'scoring' || !color) return;
        this.phase = 'play';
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
        if (this.rematch.size < 2) this.tell(Go.opp(color), { title: `${nm} wants a rematch`, body: 'Open GoTime to accept.' });
        if (this.rematch.size === 2) {
          this.seats = { 1: this.seats[2], 2: this.seats[1] };
          this.reset();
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
  create(size) {
    const code = makeCode(this.map);
    const room = new Room(code, size);
    this.map.set(code, room);
    return room;
  }
  sweep() {
    const cutoff = Date.now() - 12 * 60 * 60 * 1000;
    for (const [code, room] of this.map) if (room.conns.size === 0 && room.touched < cutoff) this.map.delete(code);
  }
}

module.exports = { Room, Rooms, cleanName, makeCode };
