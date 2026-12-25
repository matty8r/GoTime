# BackgammonTime for iOS: build brief

A native SwiftUI client for https://branchesthreads.com/backgammon, the sister app of GoTime (`../../ios`). The server is live and
owns the game, dice and coach. Nothing here has been built yet.

1. `git pull` on `claude/affectionate-babbage-usid1z`; work and push there.
2. Read `../docs/PROTOCOL.md` (what differs from GoTime's protocol) and play a game on the web version. It is the reference for
   behaviour and look. The drawing code is in `../public/app.js` (`geom`, `makeBg`, `checker`, `drawDie`).

## Shape

- A separate app, own XcodeGen project here, bundle id `com.matty8r.backgammontime`, team CG3Q63736Q, iOS 18, portrait on iPhone.
- Reuse GoTime's files for everything that isn't the board: connection, identity (its **own** Keychain item, since ids aren't shared
  between the games), push, chat, lobby, invites, history, sounds, theme. Share the sources or copy them, whichever stays simpler.
- Rules: bundle `../shared/bg.js` and call it through JavaScriptCore (`BG.plays`, `nextSteps`, `apply`, `notation`). It has no
  dependencies. Porting to Swift is fine too if it passes the cases in `../test/bg.test.js`.

## Behaviour to match

- You sit at the bottom, with your 1 point bottom right. Everything is in the player's own numbering.
- Tap a checker, then its target; or drag it, lifted about one checker above the finger. If there is one target, a tap plays it. One drag may use
  several dice. Mark every place it can go, on top of the checkers; a hit gets a solid red ring around the enemy checker. Undo steps back; Done sends the whole turn as one `move`.
- A tap on the board while typing only closes the keyboard.
- Dice tumble when thrown. The opponent's `last.play` is animated step by step, with a heavier haptic on a hit.
- **Coach.** On a `coach` message the move has not been played. Show a card over the controls, never over the board: Take it back / Play it
  anyway (`confirm: true`) / Show me the better move. Levels: Off, Any mistake, Slightly bad moves, Bad moves (default), Very bad moves.
  Each player's level shows under their name. Send the saved level once, on first sitting down at a table.
- After the game: result with points and score, bad moves per player, then the review slider with loss, better move and "Next bad move".
- Nudge through the server (`nudge` / `nudged`), as in GoTime.

## Set up outside this folder

- Universal Links for `/backgammon/*` already name this bundle id (entitlement `applinks:branchesthreads.com`).
- Push: the Worker has the key id, team and bundle id. It still needs the secret: `npx wrangler secret put APNS_KEY -c
  backgammon/wrangler.jsonc`, fed straight from the .p8 file and never printed. **Ask Matt before doing this**, and before anything
  is uploaded to TestFlight.

## The doubling cube and matches

Everything is in `docs/PROTOCOL.md` (`double`, `take`, `drop`, `cube`, `noDouble`, `target`, `result.match`). As on the web:

- New game: "Play to" (No limit, 3, 5, 7) and "Doubling cube" (Off, On), remembered.
- The cube sits on the bar, in the middle showing 64 and turned sideways until it's used, then at its holder's end. While offered it's
  on the board, larger, showing the new stake. Faded in a Crawford game.
- When you may double, the Undo button reads "Double" and asks to confirm. Answering, it reads "Drop" (also confirmed) and the main
  button "Take it at 2".
- The coach's card for cube decisions: "Let me think", "Double anyway", "Roll instead".

## Two players on one phone

- New game has three choices: A friend, Computer, Same phone. The last asks for the second player's name and
  "Side by side" or "Face to face", all remembered. See the protocol for the server's side of it.
- Say names, never "you" ("Bea to roll", "Bea wins"). No chat, nudge, invite or alerts in these games.
- Side by side: the board stays put and its numbers change to the mover's. Face to face: the whole screen,
  cards and dialogs included, turns 180° for the player at the top. The menu can switch between them mid-game.
- Ignore Roll, Take and Pass for 0.6 s after the turn changes, so a second tap doesn't play the other's turn.

## How to play

Copy the text and pictures of the web guide (`#learn` in `public/index.html`, `FIGS` in `public/app.js`): "The game", then "Using the
app". Adjust only what differs in a native app, such as how alerts are turned on. A first-time visitor sees "New here? See how to play"
at the top of the home screen.
