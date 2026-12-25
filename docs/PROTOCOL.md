# GoTime client protocol (v1)

The server owns the game. A client — the web app or a native iOS app — sends *intents* ("I want to play
D4") and renders the *state* the server sends back. It never decides what is legal; the server checks
every move. Clients may still run `shared/go.js` locally to show an illegal point before a move is sent.

Base URL: `https://branchesthreads.com/go/`. Every HTTP path below also works as `/api/v1/…`
(for example `/go/api/v1/new`); `/api/…` without `v1` is the same thing. WebSocket: `wss://branchesthreads.com/go/ws?r=CODE`.

## Identity

There are no accounts. A client makes a random id (≥ 8, ≤ 64 characters; the web app uses a UUID),
stores it, and sends it on every request. **The id is the identity**: whoever holds it owns that player's
seats, game list and push registrations, so treat it like a password (Keychain on iOS).
Open question: Sign in with Apple would replace this with real accounts. Moving to another device today
uses a transfer code (below).

Names are free text, trimmed to 16 characters. Game codes are 4 letters, A–Z without I, L, O.

## HTTP

All bodies are JSON. Errors are `{ "error": "message" }` with a 4xx status.

| Request | Body | Response |
| --- | --- | --- |
| `POST /api/new` | `{ size: 9\|13\|19, vs?: { level: "basic"\|"medium", color: 1\|2 } }` | `{ room }`. With `vs`, the computer takes the colour opposite `color` (1 = you play Black); computer games are 9×9 or 13×13 (19 becomes 13). |
| `POST /api/games` | `{ id, rooms: [code…] }` (≤ 30) | `{ games: [Summary], missing: [code…] }` — "my games" list. Forget `missing` codes. |
| `POST /api/friends` | `{ id }` | `{ friends: [{ friend, name, lastPlayed, reachable }], challenges: [{ room, from, size, at }] }` — people you've played (newest first, ≤ 20) and challenges sent to you in the last 12 h. See Challenges. |
| `POST /api/challenge` | `{ id, name, friend, size }` | `{ room, sent }` — new game against a friend. One per friend per minute (429). |
| `POST /api/transfer` | `{ id, name, rooms }` | `{ code: "ABCD-EFGH", expiresInMinutes: 10 }` |
| `POST /api/claim` | `{ code }` | `{ id, name, rooms }` — one use. |
| `GET /api/push/key` | – | `{ key }` Web Push public key, or `null`. Native apps ignore it. |
| `POST /api/push/subscribe`, `/unsubscribe` | Web Push subscription (web only) | `{ ok }` |
| `POST /api/push/register` | `{ id, kind: "apns", token, sandbox? }` | `{ ok }` — see Push. |
| `POST /api/push/unregister` | `{ id, kind: "apns", token }` | `{ ok }` |
| `POST /api/push/status` | `{ id }` | `{ apns: n, last: { status, reason, at } \| null }` — how many iOS devices are registered, and Apple's last answer (`200` ok; `BadDeviceToken` etc.). For debugging. |

`Summary` = `{ room, size, phase, you, turn, moveNumber, opponent, players: {1,2}, winner, touched, vsBot }`.
`you` is 1 (Black), 2 (White) or 0 (spectator). `vsBot` is `null`, `"basic"` or `"medium"`.

## WebSocket

Open `…/ws?r=CODE`, then send `join` as the first message. Messages are JSON objects with a string `t`.
Unknown `t` values must be ignored (the protocol only grows within a major version).
Send `{t:"ping"}` every ~25 s to keep the connection alive, and reconnect with backoff on close. Send exactly the text `{"t":"ping"}`: the hosted server answers it with `{"t":"pong"}` without waking the room.

### Client → server

| `t` | Fields | Meaning |
| --- | --- | --- |
| `join` | `id, name, room` | Sit down (first free seat), rejoin your seat, or watch if both are taken. |
| `move` | `x, y` (0-based, `(0,0)` top-left), `confirm?` | Play a stone on your turn. With `confirm: true` the coach doesn't object. |
| `pass` | `confirm?` | Pass on your turn. Two in a row start scoring. |
| `coach` | `level`: `off`\|`any`\|`slight`\|`bad`\|`verybad` | Set your own coach level. See The coach. |
| `resign` | | Resign (during play or scoring). |
| `toggleDead` | `x, y` | Scoring: mark or unmark the group at that point as dead. Clears both accepts. |
| `accept` | | Scoring: accept the current marks. Both players accepting ends the game. |
| `resume` | | Scoring: go back to play (e.g. passed too early). |
| `rematch` | | After the game: vote. Both votes start a new game with colours swapped. |
| `chat` | `text` (≤ 300), `name` | Send a chat message. |
| `sync` | | Ask for a fresh `state` for this connection only (no rejoin, no broadcast). |
| `away` / `here` | | App backgrounded / foregrounded. While `away`, you count as offline for push and "online" dots. |
| `ping` | | Keep-alive. |

### Server → client

* `hello` `{ proto }` — first message after `join`. `proto` is this document's major version (1).
* `chatlog` `{ msgs: [Chat…] }` — chat history (newest last, ≤ 100), sent once after joining.
* `chat` `{ msg: Chat }` — one new message.
  `Chat` = `{ id, ts, from, color, text, cid, move, game }` for people, or `{ id, ts, system: true, text, move, game }` for announcements.
  `cid` is the sender's id; compare it with yours to spot your own messages.
  `move` is how many moves (passes included) had been played when it was sent, so a replay can show it after that
  move (`move` = 0: before the first; = the number of moves: after the last). `game` is which game in the room it
  belongs to (the same as `state.game`). The chat runs on across rematches, so compare it to keep one game's
  messages. Messages from before these fields existed have neither.
* `state` — the whole game, sent after every change (render from this; don't patch):

  ```
  room, size, komi
  board        array of size*size: 0 empty, 1 black, 2 white; index = y*size + x
  turn         1 | 2      whose move it is
  captures     [0, black, white]   an array of three: index 1 = stones Black has captured, index 2 = White (index 0 unused)
  ko           index of the point you may not play because of simple ko, or -1
  passes       consecutive passes so far
  moveNumber, lastMove  { x, y, color } | { pass: true, color } | null
  seen         board hashes for superko (only needed to preview legality locally)
  phase        "waiting" | "play" | "scoring" | "done"
  dead         indices marked dead (scoring)
  accepts      colours that have accepted the score
  rematch      colours that voted for a rematch
  result       null | { winner, reason: "score"|"resign", black, white, komi, margin }
  players      { "1": …, "2": … }  an object keyed by colour; each null or { name, online, bot?, coach }; coach is that player's level
  watchers     number of spectators
  moves        only when phase is "done": every move in order, as [x, y, colour]; a pass is [-1, -1, colour].
               Replay them from an empty board (colours alternate, Black first) to scrub through the game.
               Absent for games that were already under way before this field existed — check that the replay ends
               on the final `board`, and hide the scrubber if it doesn't.
  notes        only when phase is "done": what the coach made of the moves it judged, [{ n, loss, best, warned? }].
               n is the move's number (1 = the first), loss is in points, best is the better move as [x, y].
  game         which game in this room: 1, then one more after each rematch (chat messages carry the same number)
  you          your colour (0 = spectator)
  bot          null | { level, color, name }   when one seat is the computer
  ```
* `coach` `{ moveNumber, move, loss, grade, level, best, reply }` — the coach objects to the move you just sent, which has **not** been played. See The coach.
* `illegal` `{ code, message, x?, y? }` — your move/pass was refused. `code` is one of
  `off`, `occupied`, `suicide`, `ko`, `waiting`, `phase`, `spectator`, `turn`. `message` is plain English, safe to show.
* `error` `{ message, fatal?, room? }` — `fatal: true` means the game doesn't exist; go back to the lobby and forget the code. `room` is the code the error is about (when known), so a client can ignore errors for a game it has already left.

### The coach

Each player has a coach level, `off` until they send `coach`. When a coached player sends `move` or `pass`, the server
first compares it with the best move it can find. `loss` is how many points it gives up on the final score. A level
objects from: `any` 1.5, `slight` 3, `bad` 6, `verybad` 12.

If it objects, the move isn't played. Only that player gets `coach`, with `move`, `best` and `reply` (the opponent's best
answer, or null) as `[x, y]`, a pass being `[-1, -1]`; `grade` is the most serious level the loss reaches. The client then offers:

* **Take it back**: nothing to send, it is still your turn.
* **Play it anyway**: send the same move again with `confirm: true`.
* **Show me the better move**: put `best` on the board for the player to confirm, and send it as an ordinary `move`.

Judging takes from a few tenths of a second to a couple of seconds, so show the stone and say the coach is checking until
`state`, `coach` or `illegal` arrives. Drop a `coach` whose `moveNumber` isn't the current one. If the coach can't run, the
move is simply played. Levels stay with the players through rematches. The web app remembers the player's last choice
(default `bad`) and sends it when they sit down at a new game. After the game, `notes` drive "Next bad move" in the review.

### Phases

`waiting` (one seat empty) → `play` → two passes → `scoring` (mark dead, both `accept`) → `done` → `rematch`.
`resign` jumps to `done` from `play` or `scoring`. `resume` goes back from `scoring` to `play`.

### Computer players

A game created with `vs` has a seat whose `players[n].bot` is `true`. It moves a second or so after its turn,
chats, proposes dead stones when scoring starts, accepts once you do, and accepts rematches. A client needs
no special handling beyond not offering an invite link for such a game.

## Two players on one phone

`POST api/new` with `local: { name: "Bea" }` (instead of `vs`) seats a second person who plays on the
creator's phone. The first client to join gets the other seat and acts for both.

- `state.local` is `{ host: 1|2 }`, the colour whose side of the table the phone is on; absent in other games.
  `/api/games` summaries carry `local: true`. A client that joins later only watches.
- `state.you` is the colour that acts now, so while playing it **changes every turn**. Use `local.host` for
  anything that belongs to a seat, such as which player is drawn at the bottom.
- One `accept` or `rematch` counts for both. `resign` resigns for whoever's turn it is, so name them when asking.
- Add `n: state.moveNumber` to anything that plays a turn. If it's stale the server ignores the message and
  sends `state` again, so a double tap can't play the other person's turn.
- `coach` with `both: true` sets both players' level; without it, the level of whoever's turn it is.
- There are no pushes, reminders, nudges or friends from these games, and the web app hides the chat.
- The web app's "Face to face" option turns the whole screen 180° when the player across from the host is to
  play. It's a setting on the phone; the server doesn't know about it.

## Push notifications

The server pushes "your move", chat, "passed", "resigned", score and game-over events, but only to a player who
is **not** connected and foregrounded in that game (so `away`/`here` matter). Payload: `title`, `body`, `room`.

**Web**: standard Web Push (VAPID), registered with `/api/push/subscribe`.

**iOS (APNs)**: after the user allows notifications and iOS returns a device token, send
`POST /api/push/register { id, kind: "apns", token, sandbox }` (hex string; `sandbox: true` for debug builds
run from Xcode). The notification is a normal alert with `thread-id` and `apns-collapse-id` set to the game
code, and a custom top-level key `room` with the game code — open that game when the user taps it.
Register again on every launch (tokens can change); the server keeps the latest five per id and forgets
tokens Apple reports dead. Server settings: `APNS_KEY` (secret, the `.p8` text), `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_BUNDLE_ID`.

## Challenges

The server remembers who has sat down against whom (people only, not computer players). Each friend is named by
an opaque `friend` handle, so one player is never given another's id, and you can only challenge your own friends.

If `reachable` (they have push registered), `challenge` seats you as Black and them as White, sends them a push
with the game's `room`, and returns `sent: true` if a push service accepted it. Otherwise the other seat is left
open: share the invite link as for any new game. There is no decline: an ignored challenge expires with the room.
Add rooms from `challenges` to your games list (once each), so a missed notification doesn't lose the game.
The local Node server (`server.js`) doesn't offer these two requests.

## Universal Links

`https://branchesthreads.com/.well-known/apple-app-site-association` lists the app for paths under `/go/`
once the `APPLE_APP_ID` setting (`TEAMID.bundle.id`) is set; until then the request falls through to the site.
Invite links look like `https://branchesthreads.com/go/?r=ABCD`. The app should add the
*Associated Domains* entitlement `applinks:branchesthreads.com`, read `r` from the URL, and join that room.
Anyone without the app still gets the web version.

## Versioning

`PROTOCOL` in `lib/room.js` is announced in `hello`. Adding fields or messages does not change it; renaming or
removing them, or changing their meaning, does — the server would then keep serving the old version in parallel
for as long as shipped apps need it.
