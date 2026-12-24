/**
 * The Go coach's opinion of a move: how many points it gives up against the best one.
 * Used by lib/room.js through room.judge. One Judge serves every room in the process; it remembers the position
 * it last looked at, so thinking ahead (think) makes the verdict quicker.
 */
import { load, read } from './engine.mjs';

export const LOOKS = { 9: 64, 13: 48, 19: 40 }; // positions read before the best move is settled
const EACH = { 9: 24, 13: 20, 19: 16 };         // and at least this many for each of the two moves compared

export class Judge {
  constructor(module, weights) { this.x = load(module, weights); this.key = ''; }

  /** Set up the room's position, unless it's already there. */
  position(room) {
    const g = room.game, n = room.size, key = `${room.code}:${room.gameNo}:${g.moveNumber}:${g.turn}:${room.moves.length}`;
    if (key === this.key) return;
    this.key = key;
    const x = this.x;
    x.start(n, room.komi);
    // Replay the game, so that ko and repeated positions are known. If the record isn't complete, just place the stones.
    let turn = 1;
    const ok = room.moves.length === g.moveNumber && room.moves.every(([mx, my, c]) => {
      if (c !== turn) return false;
      turn = 3 - turn;
      return x.playMove(mx < 0 ? n * n : my * n + mx);
    }) && turn === g.turn;
    if (ok) return;
    x.start(n, room.komi);
    g.board.forEach((c, i) => { if (c) x.setup(i, c === 1 ? 1 : 0); });
    x.toMove(g.turn === 1 ? 1 : 0);
  }

  /** Read a little further into the position; true once that's enough. */
  think(room, more = 8) {
    this.position(room);
    this.x.look(1);
    const v = Math.min(LOOKS[room.size], read(this.x, 1)[0] + more);
    this.x.look(v);
    return v >= LOOKS[room.size];
  }

  /** m is a board index, or size*size to pass. best and reply are the same (reply -1: none). Loss is in points. */
  verdict(room, m) {
    const x = this.x, n = room.size, pass = n * n, sign = room.game.turn === 1 ? 1 : -1;
    this.position(room);
    x.look(LOOKS[n]);
    const best = read(x, 5)[4];
    if (!x.probe(m, EACH[n])) return null; // the engine thinks it's illegal: no opinion
    const [, , played, reply] = read(x, 4);
    if (m === best) return { loss: 0, best, reply };
    x.probe(best, EACH[n]);
    let loss = Math.max(0, sign * (read(x, 3)[2] - played));
    // A second pass ends the game rather than giving the opponent another move, so it costs half as much.
    if (m === pass && room.game.passes === 1) loss /= 2;
    return { loss, best, reply };
  }
}
