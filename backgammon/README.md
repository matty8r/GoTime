# BackgammonTime

Backgammon with friends at https://branchesthreads.com/backgammon, with a coach that warns you before a bad move. Sister of GoTime.

- `shared/bg.js`: the rules. `shared/coach.js`: judges positions, for the coach and the computer players (Pip and Ace).
  `shared/net.js`: the trained network (generated).
- `lib/table.js`: one table (dice, turns, coach, score). Extends GoTime's `lib/room.js` for seats, chat, nudges and reminders.
- `worker/index.js`: the Cloudflare Worker, sharing `../worker/people.mjs` and `../worker/roomhost.mjs` with GoTime.
- `public/`: the web app. `docs/PROTOCOL.md`: for native clients.

From the repository root: `npm run test:bg`, `npm run bg:dev`, `npm run bg:deploy`.

## The coach's network

`train/train.c` learns by playing itself: no human games and no other program's data. It has two parts, one for contact
positions (128 hidden units) and one for races (48). GNU Backgammon is used only as an outside judge.

    gcc -O3 -march=native -ffast-math -pthread train.c -lm -o train
    ./train td a.net 1000000 0.1 0.01 3            # about 10 minutes
    ./train full b.net 60000 0.02 0.004 3 a.net    # about 10 minutes
    node export.js b.net > ../shared/net.js
    ./train positions b.net 500 77 | node bench.js > cases.json
    CASES=cases.json OUT=o0.json PART=0 PARTS=1 gnubg -t -q -p bench.py
    node bench.report.js o0.json && node falsealarm.js cases.json o0.json

Results for the network in use, against gnubg 2-ply on 1,000 fresh positions (these include odd ones that sensible play
rarely reaches). "Wrongly warned" is how often it would scold someone who plays gnubg's own best move.

| Level | Warnings gnubg agrees with | Real mistakes caught | Wrongly warned |
| --- | --- | --- | --- |
| Any mistake (0.02) | 91% | 93% | 15.3% |
| Slightly bad (0.04) | 87% | 93% | 8.9% |
| Bad (0.08) | 89% | 89% | 3.9% |
| Very bad (0.16) | 87% | 87% | 0.4% |

The mistakes in the first two columns are random plausible moves, so real players' closer decisions will be judged less
reliably. Ace's own choice gives up 0.0095 points per move on the same positions.

## Judging the cube

`shared/cube.js` turns the network's winning chances into cube decisions with Janowski's formulas, and in a match with match-winning
chances. Against GNU Backgammon 2-ply on 1,229 cube decisions (`train/cube.js`, `train/cube.py`):

| | double or roll | take or drop |
| --- | --- | --- |
| No limit: agrees | 94.8% | 96.1% |
| Match to 3, 5 or 7: agrees | 94.5% | 95.3% |
| Objects to the right decision, at "bad moves" | 1.8% | 3.1% |

Checker plays are judged by points, ignoring the cube and the match score. There is no Jacoby rule, and no beavers.
