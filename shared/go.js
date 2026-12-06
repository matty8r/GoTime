/*
 * GoTime rules engine. Pure functions, no DOM, no Node APIs, so the exact same
 * file runs on the server (authoritative) and in the browser (instant feedback).
 *
 * Rules implemented:
 *  - Captures, with liberties computed per connected group
 *  - Suicide is illegal (unless the move captures)
 *  - Ko: positional superko — a move may never recreate any earlier board position
 *  - Two consecutive passes end play; area scoring (stones + territory) with komi
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GoRules = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const EMPTY = 0, BLACK = 1, WHITE = 2;
  const opp = (c) => 3 - c;
  const COLOR_NAME = { 1: 'Black', 2: 'White' };

  function neighbors(size, i) {
    const x = i % size, y = (i / size) | 0, r = [];
    if (x > 0) r.push(i - 1);
    if (x < size - 1) r.push(i + 1);
    if (y > 0) r.push(i - size);
    if (y < size - 1) r.push(i + size);
    return r;
  }

  // Connected same-colour stones containing point i, plus their liberties.
  function group(board, size, i) {
    const color = board[i];
    const stones = [i], seen = new Set([i]), libs = new Set();
    for (let k = 0; k < stones.length; k++) {
      for (const n of neighbors(size, stones[k])) {
        if (board[n] === EMPTY) libs.add(n);
        else if (board[n] === color && !seen.has(n)) { seen.add(n); stones.push(n); }
      }
    }
    return { stones, libs };
  }

  // 64-bit-ish order-sensitive hash of a board; short enough to ship to clients.
  function hashBoard(board) {
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < board.length; i++) {
      const ch = board[i] + 1;
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (h2 >>> 0).toString(36) + '-' + (h1 >>> 0).toString(36);
  }

  function fromBoard(size, board, turn, komi) {
    const b = board.slice();
    return {
      size, komi: komi == null ? 7.5 : komi, board: b, turn: turn || BLACK,
      captures: [0, 0, 0], seen: new Set([hashBoard(b)]),
      ko: -1, passes: 0, moveNumber: 0, lastMove: null,
    };
  }

  function newGame(size, komi) {
    return fromBoard(size, new Array(size * size).fill(EMPTY), BLACK, komi);
  }

  /**
   * Try to play a stone for state.turn at (x, y).
   * Returns { ok:true, state, captured:[indices] } or { ok:false, code, message }.
   * Never mutates `state`.
   */
  function play(state, x, y) {
    const { size } = state, color = state.turn;
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= size || y >= size) {
      return { ok: false, code: 'off', message: 'That point is off the board.' };
    }
    const i = y * size + x;
    if (state.board[i] !== EMPTY) {
      return { ok: false, code: 'occupied', message: 'There’s already a stone there.' };
    }

    const board = state.board.slice();
    board[i] = color;

    const captured = [];
    for (const n of neighbors(size, i)) {
      if (board[n] === opp(color)) {
        const g = group(board, size, n);
        if (g.libs.size === 0) {
          for (const s of g.stones) { board[s] = EMPTY; captured.push(s); }
        }
      }
    }

    const mine = group(board, size, i);
    if (mine.libs.size === 0) {
      return {
        ok: false, code: 'suicide',
        message: 'Suicide isn’t allowed — that stone would have no liberties and capture nothing.',
      };
    }

    const key = hashBoard(board);
    if (state.seen.has(key)) {
      const immediate = state.ko === i;
      return {
        ok: false, code: 'ko',
        message: immediate
          ? 'Ko! You can’t retake straight away. Play somewhere else first — a ko threat — then you may retake.'
          : 'Ko rule: that would recreate a board position that has already happened.',
      };
    }

    // A new simple-ko point exists when we captured exactly one stone with a lone stone
    // that is left with exactly one liberty (the point we just captured).
    let ko = -1;
    if (captured.length === 1 && mine.stones.length === 1 && mine.libs.size === 1) ko = captured[0];

    const captures = state.captures.slice();
    captures[color] += captured.length;
    const seen = new Set(state.seen);
    seen.add(key);

    return {
      ok: true, captured,
      state: {
        size, komi: state.komi, board, turn: opp(color), captures, seen, ko,
        passes: 0, moveNumber: state.moveNumber + 1,
        lastMove: { x, y, color, captured },
      },
    };
  }

  function pass(state) {
    return {
      ...state, turn: opp(state.turn), ko: -1, passes: state.passes + 1,
      moveNumber: state.moveNumber + 1, lastMove: { pass: true, color: state.turn, captured: [] },
    };
  }

  // Area scoring. `dead` is a Set/array of board indices of stones agreed dead.
  function score(state, dead) {
    const { size, komi } = state, n = size * size;
    const b = state.board.slice();
    for (const i of dead || []) b[i] = EMPTY;
    const owner = new Array(n).fill(EMPTY);
    let black = 0, white = 0;
    const seen = new Array(n).fill(false);
    for (let i = 0; i < n; i++) {
      if (b[i] !== EMPTY) { owner[i] = b[i]; if (b[i] === BLACK) black++; else white++; continue; }
      if (seen[i]) continue;
      const region = [i], borders = new Set();
      seen[i] = true;
      for (let k = 0; k < region.length; k++) {
        for (const m of neighbors(size, region[k])) {
          if (b[m] === EMPTY) { if (!seen[m]) { seen[m] = true; region.push(m); } }
          else borders.add(b[m]);
        }
      }
      if (borders.size === 1) {
        const c = [...borders][0];
        for (const r of region) owner[r] = c;
        if (c === BLACK) black += region.length; else white += region.length;
      }
    }
    const whiteTotal = white + komi;
    const winner = black > whiteTotal ? BLACK : WHITE;
    return { black, white, komi, whiteTotal, winner, margin: Math.abs(black - whiteTotal), owner };
  }

  const colLetters = 'ABCDEFGHJKLMNOPQRST'; // no "I", as is traditional
  function coord(size, x, y) { return colLetters[x] + (size - y); }

  return {
    EMPTY, BLACK, WHITE, COLOR_NAME, opp, neighbors, group, hashBoard,
    newGame, fromBoard, play, pass, score, coord, colLetters,
  };
});
