# BackgammonTime client protocol (v1)

Same design as GoTime's (`../../docs/PROTOCOL.md`): the server owns the game, the dice and the coach; a client sends
intents and draws the state it gets back. **Everything not described here is identical to GoTime**: identity, the
`push/*`, `transfer`, `claim`, `friends` and `games` endpoints, `join`, `sync`, `ping`, `away`/`here`, `chat`, `nudge`,
`chatlog`, `error`, `illegal`, `hello`.

Base URL `https://branchesthreads.com/backgammon/` (`/api/v1/…` and `/api/…` are the same). WebSocket
`wss://branchesthreads.com/backgammon/ws?r=CODE`. Friends, games and push registrations are separate from GoTime's.

| Request | Body | Response |
| --- | --- | --- |
| `POST /api/new` | `{ vs?: { level: "basic"\|"strong", color?: 1\|2 }, cube?: bool, target?: 0\|3\|5\|7 }` | `{ room }`. `cube` plays with the doubling cube, `target` is the match length (0, the default: no limit). `basic` is Pip, `strong` is Ace; `color` is yours (default 1). |
| `POST /api/challenge` | `{ id, name, friend, cube?, target? }` | `{ room, sent }` |

`Summary` (from `/api/games`) = `{ room, phase, you, turn, stage, moveNumber, opponent, players, score, target, winner, points, touched, vsBot }`.

## Points and plays

Players are 1 (Ivory) and 2 (Walnut). **Every player's moves and checkers use that player's own numbering**: points
24…1, home board 6…1, `25` = the bar, `0` = borne off. Your point `n` is your opponent's `25 - n`.

- `board` = `{ "1": [26 numbers], "2": [26 numbers] }`; `board[p][n]` is how many checkers p has on p's point n.
- A **play** is a list of single-checker steps, one per die: `[[13, 8], [6, 5]]`. One checker using both dice is two steps.

Draw the board with yourself at the bottom, 1 at the bottom right, 12 bottom left, 13 top left, 24 top right.

`shared/bg.js` has the full rules with no dependencies. A native client can run it in JavaScriptCore, or port it:
`plays(board, p, dice)` (every legal play), `nextSteps(board, p, dice, stepsSoFar)` (what can be tapped next),
`notation(boardBefore, p, play)`. `test/bg.test.js` is a good conformance suite for a port.

## Two players on one phone

`local: { name }` in `POST api/new`, exactly as in GoTime's protocol ("Two players on one phone"). `host` is
always 1. The board keeps the host's side at the bottom; the numbers printed on it, the taps and the moves are
in the numbering of `you`, whoever is to play. A cube decision belongs to the player who has to answer.

## Client → server

| `t` | Fields | Meaning |
| --- | --- | --- |
| `roll` | `confirm?` | Roll, when it's your turn and `stage` is `"roll"`. If nothing can move, the turn passes by itself. |
| `double` | `confirm?` | Offer to double, instead of rolling. Allowed when `state.noDouble` is `""` on your turn to roll. |
| `take` / `drop` | `confirm?` | Answer a double, when it's your turn and `stage` is `"double"`. |
| `move` | `play`, `confirm?` | The whole turn at once, when `stage` is `"move"`. Taking steps back before sending is up to the client. |
| `coach` | `level`: `off`, `any`, `slight`, `bad`, `verybad` | Your coach setting at this table. Both players see it. |
| `resign` | | Costs 1 point, or 2 if you've borne nothing off and your opponent has every checker home. |
| `rematch` | | Vote. Both votes start the next game; seats and score stay. After a finished match the score starts again. |

## Server → client

**`state`**: `room, phase ("waiting"|"play"|"done"), game, you, board, pips {1,2}, turn, stage ("roll"|"double"|"move"), dice [high, low] | null,
opening {1,2} (one die each; the higher starts and plays both), moveNumber, last, score {1,2}, target, cube, noDouble, result, rematch,
players {1,2: { name, online, bot?, coach } | null}, watchers, bot, moves (only when done)`.

- `last` = `{ p, dice, play, notation, hits }`, the turn just finished. An empty `play` means nothing could move.
  When `moveNumber` goes up by one and `last.p` isn't you, animate `last.play` from the board you had.
- `cube` = `{ value, owner, crawford }`, or null when playing without it. `owner` 0 = in the middle (either may double), else who holds it.
  In `stage` `"double"` the cube still shows the present stake, and `turn` is the player who has to **answer**. A take doubles
  `value`, gives the cube to the taker, and it's the doubler's turn to roll. `crawford`: no doubling this game.
- `noDouble` = why you couldn't double, whoever's turn it is: `""` (you could), `off`, `owner`, `crawford`, `max` (64) or `enough`
  (a win at this stake already takes the match).
- `target` = points that win the match, 0 for no limit.
- `result` = `{ winner, points, kind: 1|2|3, cube, reason: "off"|"resign"|"drop", match? }`; `points` is `kind` × `cube`; `match` is
  true when that wins the match.
- `cubes` (only when done) = `[{ at, p, action, value, loss, best?, warned? }]`: every double, take and drop, in order, made after `at`
  moves; an entry with `action: "roll"` is a double that should have been offered and wasn't.
- `moves` = `[{ p, dice, play, notation, loss?, best?: { play, notation }, warned? }]`: the whole game, for review. `loss` is what
  the play gave up in points; `best` is there when that's 0.02 or more; `warned` if the coach spoke up that turn.

**`coach`**: `{ loss, grade, level, moveNumber, play, notation, best, bestNotation }`, sent only to you, in answer to a `move` that
gives up at least your level's limit (`any` 0.02, `slight` 0.04, `bad` 0.08, `verybad` 0.16). **The move has not been played.**
Offer: take it back (send nothing, let them move again), play it anyway (send the same `move` with `confirm: true`), or
show `best`. `grade` is how bad it is, whatever the level.

For the cube, `coach` is `{ cube, best, loss, grade, level, moveNumber }` instead: `cube` is what you tried (`roll`, `double`, `take` or
`drop`) and `best` what the coach would do. `roll` means you should double first. Send the same message with `confirm: true` to go
ahead, or send `best` with `confirm: true`.

**`illegal`** codes: `cube, waiting, phase, turn, spectator, rolled, roll, bad, illegal, unused` (not using as much of the roll as possible).
