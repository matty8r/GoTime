const BG = require('../shared/bg.js');
const Coach = require('../shared/coach.js');
const Cube = require('../shared/cube.js');
const { Room, makeCode } = require('../../lib/room.js');

const PROTOCOL = 1; // see docs/PROTOCOL.md
const BOTS = { basic: { name: 'Pip' }, strong: { name: 'Ace' } };
const COACH_NAME = { off: 'off', any: 'any mistake', slight: 'slightly bad moves', bad: 'bad moves', verybad: 'very bad moves' };
const KIND = { 1: 'a single game', 2: 'a gammon (2 points)', 3: 'a backgammon (3 points)' };
const TARGETS = [0, 3, 5, 7];    // match lengths; 0 = play on for as long as you like
const NO_CUBE = {
  off: 'This table is playing without the doubling cube.', crawford: 'No doubling this game: someone is one point from winning the match (the Crawford rule).',
  owner: 'Only the player who holds the cube can double.', max: 'The cube is already at 64.', enough: 'Winning at the present stake already wins you the match.',
};
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const BANTER = {
  hello: ['Good luck. You’ll need it.', 'May your dice be mediocre.', 'I’ve been practising my sixes.'],
  hit: ['Off you go. 😏', 'Say hi to the bar for me.', 'You left that there on purpose, right?'],
  dance: ['Knock knock. Nobody’s home.', 'Closed for the season.'],
  reply: ['Big talk for someone with that pip count.', 'Say that again after the next roll.', '🙂', 'Blame the dice. Everyone does.', 'Bold of you.'],
  double: ['Feeling brave?', 'Let’s make this interesting. 🎲', 'Double or nothing. Well, double or something.'],
  take: ['Oh, I’ll take that.', 'You’re on.', 'Fine by me.'],
  drop: ['Wise of me to walk away.', 'Not today.'],
  win: ['Good game! Rematch?', 'GG. The dice send their regards. 😌'],
  lose: ['Well played. I’ll be back.', 'Okay, okay, you win. This time.'],
};
const FROM_ROOM = new Set(['ping', 'sync', 'away', 'here', 'nudge', 'chat']); // messages lib/room.js handles as they are

/** A fair die from the platform's cryptographic generator. */
function die() {
  const a = new Uint8Array(1);
  do globalThis.crypto.getRandomValues(a); while (a[0] >= 252);
  return (a[0] % 6) + 1;
}

/** One backgammon table. Seats, chat, nudges and reminders come from Room; the dice, moves and coach are here. */
class Table extends Room {
  /** rules: { cube: play with the doubling cube, target: points that win the match (0 = no limit) } */
  constructor(code, rules = {}) {
    super(code, 9);
    this.rules = { cube: !!rules.cube, target: TARGETS.includes(rules.target) ? rules.target : 0 };
    this.crawfordDone = false;
    this.banter = BANTER;
    this.score = { 1: 0, 2: 0 };          // points over all games at this table (or this match)
    this.coach = { 1: 'off', 2: 'off' };
    this.verdict = null;                  // the last play judged, so confirming it doesn't judge it again
    this.reset();
  }

  die() { return die(); } // tests replace this

  colorName(c) { return c === 1 ? 'Ivory' : 'Walnut'; }

  addBot(level, humanColor) {
    if (!BOTS[level]) level = 'basic';
    const color = humanColor === 2 ? 1 : 2;
    this.bot = { level, color };
    this.seats[color] = { id: `bot-${level}-${this.code}`, name: BOTS[level].name };
    this.reset();
  }

  reset() {
    if (!this.score) return; // called by Room's constructor, before ours has run
    const { target } = this.rules;
    if (this.result && this.result.match) { this.score = { 1: 0, 2: 0 }; this.crawfordDone = false; } // the match is over: start another
    // The Crawford rule: no doubling in the first game after someone gets within a point of winning the match.
    const crawford = !!target && this.rules.cube && !this.crawfordDone && Math.max(this.score[1], this.score[2]) === target - 1;
    if (crawford) this.crawfordDone = true;
    let a, b; do { a = this.die(); b = this.die(); } while (a === b);
    this.game = {
      board: BG.newBoard(), turn: a > b ? 1 : 2, stage: 'move', // the opening roll is played by whoever rolled higher
      dice: a > b ? [a, b] : [b, a], opening: { 1: a, 2: b }, moveNumber: 0, last: null, started: false,
      cube: this.rules.cube ? { value: 1, owner: 0, crawford } : null, // owner 0: in the middle, either may double
    };
    this.cubes = []; // every cube action: { at (moves played before it), p, action, value, loss?, best?, warned? }
    this.phase = this.seats[1] && this.seats[2] ? 'play' : 'waiting';
    this.rematch = new Set(); this.dead = new Set(); this.accepts = new Set();
    this.result = null;
    this.moves = [];
    this.verdict = null;
  }

  packGame() { return { ...this.game, score: this.score, coach: this.coach, rules: this.rules, crawfordDone: this.crawfordDone, cubes: this.cubes }; }
  unpackGame({ score, coach, rules, crawfordDone, cubes, ...game }) {
    this.game = { cube: null, ...game }; this.score = score; this.coach = coach;
    this.rules = rules || { cube: false, target: 0 }; this.crawfordDone = !!crawfordDone; this.cubes = cubes || []; // tables from before the cube have none
  }

  afterAction() {
    const g = this.game;
    if (this.phase === 'play' && !g.started) {
      g.started = true;
      this.system(`Opening roll: ${this.name(1)} ${g.opening[1]}, ${this.name(2)} ${g.opening[2]}. ${this.name(g.turn)} goes first.`);
    }
    this.trackWait();
    if (this.requestBot && this.botNeeded()) this.requestBot(this.phase === 'play' ? (g.stage === 'roll' ? 900 : g.stage === 'double' ? 1800 : 1300) : 900);
  }

  summary(id) {
    const you = this.colorOf(id), nm = (c) => (this.seats[c] ? this.seats[c].name : null), g = this.game;
    return {
      room: this.code, phase: this.phase, you, turn: this.phase === 'waiting' ? 0 : g.turn, stage: g.stage, moveNumber: g.moveNumber,
      opponent: you ? nm(3 - you) : null, target: this.rules.target, players: { 1: nm(1), 2: nm(2) }, score: this.score,
      winner: this.result ? this.result.winner : 0, points: this.result ? this.result.points : 0,
      touched: this.touched, vsBot: this.bot ? this.bot.level : null, local: this.local || undefined,
    };
  }

  snapshot(forId) {
    const g = this.game, waiting = this.phase === 'waiting';
    const seat = (c) => {
      const s = this.seats[c]; if (!s) return null;
      return { name: s.name, online: this.isOnline(s.id), bot: this.isBotId(s.id) || undefined, coach: this.coach[c] };
    };
    return {
      t: 'state', room: this.code, phase: this.phase, game: this.gameNo, you: this.actsFor(forId), local: this.local ? { host: 1 } : undefined,
      board: g.board, pips: { 1: BG.pips(g.board[1]), 2: BG.pips(g.board[2]) },
      turn: waiting ? 0 : g.turn, stage: waiting ? null : g.stage, dice: waiting ? null : g.dice, opening: waiting ? null : g.opening,
      cube: g.cube, target: this.rules.target, noDouble: this.cubeRefusal(this.actsFor(forId)),
      moveNumber: g.moveNumber, last: g.last, score: this.score, result: this.result, rematch: [...this.rematch],
      players: { 1: seat(1), 2: seat(2) }, watchers: [...this.conns].filter((c) => !this.colorOf(c.id)).length,
      moves: this.phase === 'done' ? this.moves : undefined, cubes: this.phase === 'done' ? this.cubes : undefined,
      bot: this.bot ? { ...this.bot, name: BOTS[this.bot.level].name } : null,
    };
  }

  botNeeded() {
    if (!this.bot) return false;
    const me = this.bot.color;
    if (this.phase === 'play') return this.game.turn === me;
    return this.phase === 'done' && this.rematch.has(3 - me) && !this.rematch.has(me);
  }

  botStep() {
    if (!this.botNeeded()) return;
    const me = this.bot.color, g = this.game, conn = { id: this.seats[me].id, bot: true, send: () => {} };
    if (this.phase === 'done') this._handle(conn, { t: 'rematch' });
    else if (g.stage === 'double') {
      const t = this.weigh(3 - me), take = t.drop - t.take + this.wobble() > 0;
      this._handle(conn, { t: take ? 'take' : 'drop', confirm: true });
      if (Math.random() < 0.6) this.botSay(pick(take ? BANTER.take : BANTER.drop));
    } else if (g.stage === 'roll') {
      let double = false;
      if (!this.cubeRefusal(me)) { const w = this.weigh(me); double = w.double && Math.min(w.take, w.drop) - w.roll + this.wobble() >= 0; }
      this._handle(conn, { t: double ? 'double' : 'roll', confirm: true });
      if (double && Math.random() < 0.6) this.botSay(pick(BANTER.double));
    }
    else {
      const play = Coach.choose(g.board, me, g.dice, this.bot.level);
      this._handle(conn, { t: 'move', play, confirm: true });
      if (this.phase === 'play' && this.game.last.hits && Math.random() < 0.3) this.botSay(pick(BANTER.hit));
    }
    this.afterAction();
  }

  /** Pip's feel for the cube is about as good as a casual player's. */
  wobble() { return this.bot.level === 'strong' ? 0 : (Math.random() + Math.random() - 1) * 0.3; }

  /* ───────── the doubling cube ───────── */
  /** What's at stake, as shared/cube.js wants it, with player p on roll. */
  stake(p) {
    const { cube } = this.game, { target } = this.rules, need = (c) => target - this.score[c];
    return { value: cube.value, owner: !cube.owner ? 0 : cube.owner === p ? 1 : 2, crawford: cube.crawford, target, away: target ? [need(p), need(3 - p)] : [0, 0] };
  }
  /** Why p can't double right now, ignoring whose turn it is ('' if they can). */
  cubeRefusal(p) { return !this.game.cube || !p ? 'off' : Cube.whyNot(this.stake(p)); }
  weigh(p) { const b = this.game.board; return Cube.weigh(b[p], b[3 - p], this.stake(p)); }

  /**
   * Judge a cube action. True if the coach objects: the player has been told and nothing has happened yet.
   * doubler is who is, or would be, offering the cube.
   */
  objects(conn, color, doubler, action, confirm) {
    const g = this.game, b = g.board, key = `${action}:${g.moveNumber}`, level = this.coach[color];
    const v = this.verdict && this.verdict.key === key ? this.verdict : { key, turn: `${g.moveNumber}:${g.stage}`, ...Cube.judge(b[doubler], b[3 - doubler], this.stake(doubler), action) };
    const best = v.loss < Coach.LEVELS.any ? action : { roll: 'double', double: 'roll', take: 'drop', drop: 'take' }[action];
    if (!confirm && v.loss >= Coach.LEVELS[level]) {
      this.verdict = { ...v, warned: true };
      conn.send({ t: 'coach', cube: action, best, loss: round(v.loss), grade: Coach.grade(v.loss), level, moveNumber: g.moveNumber });
      return true;
    }
    const warned = this.verdict && this.verdict.warned && this.verdict.turn === v.turn ? true : undefined;
    // A roll is only worth recording if it was a missed double.
    if (action !== 'roll' || best !== action) this.cubes.push({ at: this.moves.length, p: color, action, value: g.cube.value * (action === 'double' ? 2 : 1), loss: round(v.loss), best: best === action ? undefined : best, warned });
    this.verdict = null;
    return false;
  }

  /** Records a finished turn (an empty play when nothing could move) and hands over the dice. */
  endTurn(p, play, extra) {
    const g = this.game;
    g.last = { p, dice: g.dice, play, notation: BG.notation(g.board, p, play), hits: extra.hits || 0 };
    this.moves.push({ p, dice: g.dice, play, notation: g.last.notation, loss: extra.loss, best: extra.best, warned: extra.warned });
    if (extra.board) g.board = extra.board;
    g.moveNumber++; g.turn = 3 - p; g.stage = 'roll'; g.dice = null;
    this.verdict = null;
  }

  /** kind: 1 a single game, 2 a gammon, 3 a backgammon; the cube multiplies it. */
  finish(winner, kind, reason) {
    const cube = this.game.cube ? this.game.cube.value : 1, points = kind * cube, { target } = this.rules;
    this.phase = 'done';
    this.score[winner] += points;
    const match = !!target && this.score[winner] >= target;
    this.result = { winner, points, kind, cube, reason, match: match || undefined };
    if (reason === 'drop') {
      this.system(`${this.name(3 - winner)} dropped the double. ${this.name(winner)} gets ${points} point${points > 1 ? 's' : ''}.`);
      if (match) this.system(`${this.name(winner)} wins the match ${this.score[winner]}–${this.score[3 - winner]}!`);
      return this.tell(winner, { title: `${this.name(3 - winner)} dropped`, body: `You win ${points} point${points > 1 ? 's' : ''}${match ? ' and the match' : ''}!` });
    }
    const won = `${KIND[kind]}${cube > 1 ? ` with the cube on ${cube}: ${points} points` : ''}`;
    this.system(reason === 'resign' ? `${this.name(3 - winner)} resigned. ${this.name(winner)} gets ${points} point${points > 1 ? 's' : ''}.` : `${this.name(winner)} wins ${won}.`);
    if (match) this.system(`${this.name(winner)} wins the match ${this.score[winner]}–${this.score[3 - winner]}!`);
    if (this.bot && reason !== 'resign') this.botSay(pick(winner === this.bot.color ? BANTER.win : BANTER.lose));
    this.tell(3 - winner, { title: 'Game over', body: `${this.name(winner)} wins ${won}${match ? ', and the match' : ''}.` });
    if (reason === 'resign') this.tell(winner, { title: `${this.name(3 - winner)} resigned`, body: `You win ${points} point${points > 1 ? 's' : ''}!` });
  }

  /** Resigning costs a gammon only when one is really on: you've borne nothing off and they've brought everyone home. */
  resignCost(p) { const b = this.game.board; return !b[p][0] && BG.highest(b[3 - p]) <= 6 ? 2 : 1; }

  _handle(conn, msg) {
    if (FROM_ROOM.has(msg.t)) return super._handle(conn, msg);
    this.touched = Date.now();
    if (this.stale(conn, msg)) return;
    const color = this.actsFor(conn.id), g = this.game;
    if (!color) return this.illegal(conn, 'spectator', 'You’re watching. Only the two players can do that.');
    const nm = this.name(color), other = 3 - color;

    switch (msg.t) {
      case 'coach': {
        if (this.coachBoth(msg, COACH_NAME)) return;
        if (!Object.hasOwn(COACH_NAME, msg.level) || msg.level === this.coach[color]) return;
        this.coach[color] = msg.level;
        this.system(msg.level === 'off' ? `${nm} turned the coach off.` : `${nm} set the coach to warn about ${COACH_NAME[msg.level]}.`);
        return this.broadcast();
      }

      case 'double':
      case 'take':
      case 'drop':
      case 'roll':
      case 'move': {
        if (this.phase === 'waiting') return this.illegal(conn, 'waiting', 'Waiting for your opponent to join.');
        if (this.phase !== 'play') return this.illegal(conn, 'phase', 'This game is over.');
        if (g.turn !== color) return this.illegal(conn, 'turn', `It’s ${this.name(other)}’s turn.`);
        if (msg.t === 'take' || msg.t === 'drop') {
          if (g.stage !== 'double') return this.illegal(conn, 'cube', 'Nobody has doubled.');
          if (this.objects(conn, color, other, msg.t, msg.confirm)) return;
          if (msg.t === 'drop') { this.finish(other, 1, 'drop'); return this.broadcast(); }
          g.cube = { ...g.cube, value: g.cube.value * 2, owner: color };
          g.turn = other; g.stage = 'roll';
          this.system(`${nm} took the double. The cube is on ${g.cube.value}, and ${nm} holds it.`);
          this.tell(other, { title: `${nm} took your double`, body: `You’re playing for ${g.cube.value}. Your roll.` });
          return this.broadcast();
        }
        if (g.stage === 'double') return this.illegal(conn, 'cube', 'Take or drop the double first.');
        if (msg.t === 'double') {
          if (g.stage !== 'roll') return this.illegal(conn, 'rolled', 'You can only double before you roll.');
          const no = this.cubeRefusal(color);
          if (no) return this.illegal(conn, 'cube', NO_CUBE[no]);
          if (this.objects(conn, color, color, 'double', msg.confirm)) return;
          g.stage = 'double'; g.turn = other; // it's now up to them
          this.system(`${nm} doubles to ${g.cube.value * 2}.`);
          this.tell(other, { title: `${nm} doubles to ${g.cube.value * 2}`, body: 'Take it and play on, or drop and lose the game?' });
          return this.broadcast();
        }
        if (msg.t === 'roll') {
          if (g.stage !== 'roll') return this.illegal(conn, 'rolled', 'You’ve already rolled.');
          if (!this.cubeRefusal(color) && this.objects(conn, color, color, 'roll', msg.confirm)) return;
          g.dice = [this.die(), this.die()].sort((x, y) => y - x);
          g.stage = 'move';
          if (!BG.plays(g.board, color, g.dice).length) {
            const roll = g.dice.join('-');
            this.endTurn(color, [], {});
            this.system(`${nm} rolled ${roll} and can’t move.`);
            if (this.bot && color !== this.bot.color && g.board[color][25] && Math.random() < 0.3) this.botSay(pick(BANTER.dance));
            this.tell(other, { title: `${nm} can’t move`, body: `They rolled ${roll}. Your roll.` });
          }
          return this.broadcast();
        }
        if (g.stage !== 'move') return this.illegal(conn, 'roll', 'Roll the dice first.');
        const r = BG.apply(g.board, color, g.dice, msg.play);
        if (!r.ok) return this.illegal(conn, r.code, r.message);

        const key = BG.keyOf(r.board[color], r.board[other]);
        const v = this.verdict && this.verdict.key === key ? this.verdict : { key, ...Coach.judge(g.board, color, g.dice, r.board) };
        const level = this.coach[color];
        if (!msg.confirm && v.loss >= Coach.LEVELS[level]) {
          this.verdict = { ...v, warned: true };
          return conn.send({
            t: 'coach', loss: round(v.loss), grade: Coach.grade(v.loss), level, moveNumber: g.moveNumber,
            play: msg.play, notation: BG.notation(g.board, color, msg.play), best: v.best, bestNotation: BG.notation(g.board, color, v.best),
          });
        }
        const warned = this.verdict && this.verdict.warned ? true : undefined; // warned this turn, whatever they then played
        this.endTurn(color, msg.play, {
          board: r.board, hits: r.hits, loss: round(v.loss), warned,
          best: v.loss >= Coach.LEVELS.any ? { play: v.best, notation: BG.notation(g.board, color, v.best) } : undefined,
        });
        const points = BG.won(r.board, color);
        if (points) this.finish(color, points, 'off');
        else this.tell(other, { title: `${nm} played ${g.last.notation}`, body: r.hits ? `You’ve been hit${r.hits > 1 ? ' twice' : ''}. Your roll.` : 'Your roll.' });
        return this.broadcast();
      }

      case 'resign': {
        if (this.phase !== 'play') return;
        this.finish(other, this.resignCost(color), 'resign');
        return this.broadcast();
      }

      case 'rematch': {
        if (this.phase !== 'done') return;
        this.rematch.add(color);
        if (this.local) this.rematch.add(other);
        if (this.rematch.size < 2) this.tell(other, { title: `${nm} wants a rematch`, body: 'Tap to accept.' });
        else { this.gameNo += 1; this.reset(); }
        return this.broadcast();
      }
    }
  }
}
const round = (x) => Math.round(x * 1000) / 1000;

module.exports = { Table, TARGETS, makeCode, PROTOCOL, BOTS, COACH_NAME };
