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

To play with friends who aren't on your Wi-Fi it has to be hosted over HTTPS (which also
unlocks the iOS share sheet and clipboard for the invite button). See **Deploying** below.

## Deploying to branchesthreads.com/go (Cloudflare)

The same rules/room code runs as a Cloudflare Worker: the static UI is embedded in the Worker script (`worker/bundle.cjs`, so deploy is a single upload),
one **Durable Object per game room** (state is persisted, so games survive evictions/deploys,
and abandoned rooms are deleted after 12 h). `wrangler.jsonc` routes only `branchesthreads.com/go`
and `/go/*` to it — the rest of the site (Pages) is untouched.

```bash
npm install
npm run cf:dev        # local Worker at http://localhost:8787/go/
npx wrangler login    # or set CLOUDFLARE_API_TOKEN (the "Edit Cloudflare Workers" template works)
npm run coach:deploy  # the coach, a Worker of its own (coach/README.md); needed before the first cf:deploy
npm run cf:deploy
```

The app uses relative URLs, so it also runs at `/` under plain `npm start`.

## What it does

- **Rooms** – new game (9×9 / 13×13 / 19×19) → share the code or link. Rejoin after a reload or
  dropped connection; extra people can spectate and chat.
- **Two players on one phone** – side by side, or face to face with the screen turning round each move.
- **Rules, enforced** (`shared/go.js`, the same file runs on server and phone):
  captures, **no suicide**, **ko** (positional superko — nothing may recreate an earlier board),
  turn order. Illegal points are flagged *as you aim*, with a plain-English reason, a red ✕ on the
  ghost stone and a disabled Place button; the server re-checks every move.
- **Scoring** – two passes → tap dead groups → both accept. Area scoring, komi 7.5 (6.5 on 9×9).
  Resign, rematch (colours swap), or resume if you passed too early.
- **Chat** – full sheet, quick-reaction chips (😏 🔥 😬 …), and a bubble over the board when a
  message arrives mid-game.
- **Alerts** – Web Push "your move" / chat / game-over notifications to the Home Screen app (iOS 16.4+).
  Sent only when you're not looking at that game (the app reports when it's backgrounded). No accounts:
  each phone has a private ID. Cloudflare build only; needs the `VAPID_PRIVATE_JWK` secret
  (`wrangler secret put VAPID_PRIVATE_JWK`) and the matching public key in `wrangler.jsonc`.
  If the key pair is regenerated, phones silently re-subscribe next time the lobby opens.
- **Move to another device** – one-time 8-character code (10 min, single use) carries your identity and
  game list to a new phone or from Safari to the Home Screen app (iOS keeps their storage separate).
- **Feel** – wood board drawn procedurally, glossy stones with shadows, place/capture animations,
  synthesized stone-click sounds, haptic ticks, aim-and-confirm touch input (the ghost floats above
  your finger; tap it again or press Place).

## Native clients

The server is client-agnostic: see [`docs/PROTOCOL.md`](docs/PROTOCOL.md) for the HTTP and WebSocket protocol, push (Web Push and APNs) and Universal Links.

## Layout

```
shared/go.js     rules engine (UMD: Node + browser)
lib/room.js      room/seat/chat/phase logic, transport-agnostic
server.js        Node host: static files + WebSocket (/ws) for local play
worker/index.js  Cloudflare host: Worker + GoRoom Durable Object
wrangler.jsonc   Cloudflare config (routes, bundling, Durable Objects)
coach/           The coach: a small KataGo network and the engine that runs it (see coach/README.md)
public/          the iPhone UI
test/            node:test suites
```

## Known limits / next ideas

- On the Node server rooms live in memory (cleared on restart); on Cloudflare they're persisted.
- `/go/api/new` has no rate limit yet.
- Push can't be exercised end-to-end from CI (no Apple/Google); tests cover the RFC 8291 vector, a fake push service and the service worker.
- No undo, handicap stones, timers or move history/replay yet.
- Seki/dead-stone disputes are settled by the players (by design — it's how friends play).
