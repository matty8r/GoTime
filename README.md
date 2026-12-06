# GoTime

Play Go with friends on your iPhone — with chat, so you can talk smack.

A mobile-first web app (installable to the Home Screen from Safari) backed by a tiny Node
server. No accounts: pick a name, start a game, share the 4-letter code or link.

## Run it

```bash
npm install
npm start            # http://localhost:3000   (PORT=… to change)
npm test             # rules + room tests
```

To play with friends who aren't on your Wi-Fi, the server needs to be reachable over HTTPS
(any Node host works: Render, Fly, Railway, a VPS…). HTTPS also unlocks the iOS share sheet
and clipboard for the invite button.

## What it does

- **Rooms** – new game (9×9 / 13×13 / 19×19) → share the code or link. Rejoin after a reload or
  dropped connection; extra people can spectate and chat.
- **Rules, enforced** (`shared/go.js`, the same file runs on server and phone):
  captures, **no suicide**, **ko** (positional superko — nothing may recreate an earlier board),
  turn order. Illegal points are flagged *as you aim*, with a plain-English reason, a red ✕ on the
  ghost stone and a disabled Place button; the server re-checks every move.
- **Scoring** – two passes → tap dead groups → both accept. Area scoring, komi 7.5 (6.5 on 9×9).
  Resign, rematch (colours swap), or resume if you passed too early.
- **Chat** – full sheet, quick-reaction chips (😏 🔥 😬 …), and a bubble over the board when a
  message arrives mid-game.
- **Feel** – wood board drawn procedurally, glossy stones with shadows, place/capture animations,
  synthesized stone-click sounds, haptic ticks, aim-and-confirm touch input (the ghost floats above
  your finger; tap it again or press Place).

## Layout

```
shared/go.js     rules engine (UMD: Node + browser)
lib/room.js      room/seat/chat/phase logic, transport-agnostic
server.js        static files + WebSocket (/ws)
public/          the iPhone UI
test/            node:test suites
```

## Known limits / next ideas

- Rooms live in server memory (cleared on restart, swept after 12 h idle).
- No undo, handicap stones, timers or move history/replay yet.
- Seki/dead-stone disputes are settled by the players (by design — it's how friends play).
