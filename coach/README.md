# The Go coach

Before a coached move counts, `judge.mjs` compares it with the best move the engine can find and reports how many
points it gives up. `lib/room.js` decides whether that is worth a warning (levels in `COACH`).

| File | What it is |
| --- | --- |
| `engine.cpp` | The engine: runs the network and a small tree search. Rules, ladders and input features are KataGo's own code, compiled in. |
| `engine.wasm` | Built by `build.sh` (Emscripten and a KataGo checkout needed). Committed, so nobody needs those to deploy. |
| `engine.mjs`, `judge.mjs` | Loading it, and turning a search into a verdict. |
| `net/b10.bin` | KataGo's `g170-b10c128-s1141046784-d204142634` network, converted by `export.py` to half precision (6 MB). |
| `KATAGO-LICENSE` | KataGo's licence (MIT), which covers its code and the network here. |

    git clone https://github.com/lightvector/KataGo ~/katago && coach/build.sh ~/katago
    python3 coach/export.py g170e-b10c128-s1141046784-d204142634.bin.gz coach/net/b10.bin half

On Cloudflare the coach is a Worker of its own, `gotime-coach` (`worker.js`, `wrangler.jsonc`, `npm run coach:deploy`), which the
game's Worker asks through its `COACH` binding. Cloudflare may kill a script that computes this hard, and this way that never
drops a player's connection: the game asks again, and if there's still no answer plays on unjudged. The coach reads ahead while
a coached player is deciding, so the verdict is quick.

## How it was checked

* **Same answers as KataGo.** On 36 positions (12 each on 9×9, 13×13 and 19×19) one look at the position gives the same
  win rate, score, move probabilities and ownership as KataGo v1.16.4, to within 0.0001 at full precision. Half precision
  moves the score by at most 0.05 points. (8-bit weights moved it by up to 2, so they aren't used.)

* **Same judgement as a much stronger network.** On held-out positions, KataGo's 20-block network (160, 100 and 60 visits on 9×9,
  13×13 and 19×19) judged a played move, and the coach judged the same one. "Caught" is how many of the moves that are truly that
  bad the coach also puts at that level; "wrongly" is how often it would object to the big network's own best move.

  | Level (points lost) | 9×9 (92): agrees, caught, wrongly | 13×13 (40) | 19×19 (60) |
  | --- | --- | --- | --- |
  | Any mistake (1.5) | 92%, 45/49, 4% | 88%, 21/24, 3% | 88%, 32/38, 5% |
  | Slightly bad (3) | 82%, 25/38, 2% | 90%, 16/19, 3% | 87%, 25/30, 2% |
  | Bad (6) | 89%, 18/24, 1% | 85%, 11/15, 3% | 85%, 14/19, 2% |
  | Very bad (12) | 95%, 10/12, 0% | 88%, 2/5, 0% | 92%, 4/7, 0% |

  It errs towards staying quiet, and tends to underrate the largest blunders.
