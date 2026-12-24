/*
 * The doubling cube: who may double, and how good doubling, taking and dropping are. Pure functions, no I/O.
 *
 * A stake is { value, owner, target, away, crawford }: the cube's value; who owns it (0 = in the middle, 1 = the player
 * on roll, 2 = the other); the match length (0 = no limit); points each still needs, [on roll, other]; and whether this
 * is the Crawford game (no doubling).
 *
 * The judging follows Rick Janowski's "Take-Points in Money Games": the truth lies between a cube nobody can use again
 * ("dead") and one used with perfect timing ("live"). In a match, points are replaced by the chance of winning the match.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./coach.js'));
  else root.Cube = factory(root.Coach);
})(typeof self !== 'undefined' ? self : this, function (Coach) {
  'use strict';
  const MAX = 64;
  const LIVELY = 0.68; // how far from dead to live a real cube is

  /* ───────── match winning chances ───────── */
  const G = 0.25, cache = {}; // share of wins that are gammons, between equal players
  /** The chance that the player who needs `a` points beats the one who needs `b`, before a game. post: Crawford is over. */
  function match(a, b, post) {
    if (a <= 0) return 1; if (b <= 0) return 0;
    if (a === 1 && b === 1) return 0.5;
    if (a === 1) return 1 - match(b, 1, post);
    const k = `${a},${b},${post ? 1 : 0}`; if (cache[k] !== undefined) return cache[k];
    let v;
    if (b === 1) v = post // the trailer doubles at once after the Crawford game, and can't during it
      ? 0.5 * ((1 - G) * match(a - 2, 1, true) + G * match(a - 4, 1, true))
      : 0.5 * ((1 - G) * match(a - 1, 1, true) + G * match(a - 2, 1, true));
    else { const lead = Math.abs(a - b), x = 0.85 * lead / (Math.max(a, b) + 6); v = a < b ? 0.5 + x : 0.5 - x; } // Janowski's rule of thumb
    return (cache[k] = v);
  }
  /** What winning (or, below 0, losing) `points` is worth to the player on roll. */
  function worth(s, points) {
    if (!s.target) return points;
    const [a, b] = s.away, post = s.crawford || a === 1 || b === 1;
    return points > 0 ? match(a - points, b, post) : match(a, b + points, post);
  }

  /* ───────── rules ───────── */
  /** May this side (0 = on roll, 1 = other) turn a cube standing at `v`, as far as the stakes go? */
  const useful = (s, side, v) => !s.crawford && v < MAX && (!s.target || s.away[side] > v);
  /** '' if the player on roll may double now, else the reason not. */
  function whyNot(s) {
    if (s.crawford) return 'crawford';
    if (s.owner === 2) return 'owner';
    if (s.value >= MAX) return 'max';
    if (!useful(s, 0, s.value)) return 'enough';
    return '';
  }

  /* ───────── judging ───────── */
  /** The value of the position at cube `v` when `owner` holds it, for the chances o = [win, gammon, bg, lose g, lose bg]. */
  function valuer(s, o) {
    const p = o[0], q = 1 - p, u = (k) => worth(s, k);
    // Average value of a win and of a loss at each cube value.
    const win = (v) => (p > 1e-6 ? ((p - o[1]) * u(v) + (o[1] - o[2]) * u(2 * v) + o[2] * u(3 * v)) / p : u(v));
    const lose = (v) => (q > 1e-6 ? ((q - o[3]) * u(-v) + (o[3] - o[4]) * u(-2 * v) + o[4] * u(-3 * v)) / q : u(-v));
    const line = (pts, x) => { for (let i = 1; i < pts.length; i++) if (x <= pts[i][0] || i === pts.length - 1) { const [a, c] = pts[i - 1], [b, d] = pts[i]; return b - a < 1e-9 ? d : c + (d - c) * (x - a) / (b - a); } };
    const solve = (pts, y) => { let lo = 0, hi = 1; for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (line(pts, m) < y) lo = m; else hi = m; } return (lo + hi) / 2; };
    const memo = {};
    /** Value against winning chance, with a live cube, as corner points of a line. */
    function live(v, owner) {
      const k = v + ':' + owner; if (memo[k]) return memo[k];
      const pts = [[0, lose(v)]];
      if (owner !== 1 && useful(s, 1, v)) pts.push([solve(live(2 * v, 1), u(-v)), u(-v)]); // they double, and I'm just as happy to drop
      if (owner !== 2 && useful(s, 0, v)) pts.push([solve(live(2 * v, 2), u(v)), u(v)]);   // I double, and they're just as happy to drop
      pts.push([1, win(v)]);
      return (memo[k] = pts);
    }
    return (v, owner) => LIVELY * line(live(v, owner), p) + (1 - LIVELY) * (p * win(v) + q * lose(v));
  }

  /**
   * For the player on roll, before rolling: { roll, take, drop, double, takeIt } where roll, take and drop are the values of
   * not doubling, doubling and being taken, doubling and being dropped, in points at the present cube.
   */
  function weigh(me, opp, s) {
    const f = valuer(s, Coach.outlook(me, opp)), v = s.value, mid = worth(s, v), unit = (mid - worth(s, -v)) / 2 || 1;
    const at = (x) => (x - mid) / unit + 1; // 1 = a win at the present cube, -1 = a loss
    const take = at(f(2 * v, 2)), drop = 1, dbl = Math.min(take, drop);
    let roll = at(f(v, s.owner)), double = dbl > roll - 1e-9; // on a tie it can only help: they might take
    // If losing now would lose the match anyway, doubling risks nothing, and waiting a roll to do it costs nothing either.
    if (s.target && s.away[1] <= v && double) roll = dbl;
    return { roll, take, drop, double, takeIt: take < drop };
  }
  /**
   * What an action gave up, in points at the present cube. action: 'roll' | 'double' | 'take' | 'drop'.
   * For 'take' and 'drop', me/opp/stake are still the doubler's.
   */
  function judge(me, opp, s, action) {
    const w = weigh(me, opp, s), dbl = Math.min(w.take, w.drop);
    const loss = action === 'roll' ? dbl - w.roll : action === 'double' ? w.roll - dbl : action === 'take' ? w.take - w.drop : w.drop - w.take;
    return { loss: Math.max(0, loss), ...w };
  }
  return { MAX, match, whyNot, weigh, judge };
});
