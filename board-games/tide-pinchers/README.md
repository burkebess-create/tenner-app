# Tide Pinchers

A push-your-luck table game for 2 to 4 players on [Board](https://board.fun).
Hermit crabs dig loot out of a moonlit tide pool and pinch it from each other.
Empty seats can be played by robot crabs.

## How to play

- On your turn, tap shells to dig. Loot goes on your **sandbar**, in the open.
- **Two waves** in one turn wash your whole sandbar to the shared **tideline**.
- Dig up a kind that is on the tideline and you sweep all of that kind up.
- Dig up a kind a rival has out and the **pinch race** starts. When the ring
  flashes yellow, the digger taps the rival's loot and the rival taps CLAMP!
  First one wins. Tap too soon and you are out of that race.
- Tap **Stop digging** when you like. Whatever is still on your sandbar when
  your next turn starts goes in your **burrow**, safe for good.
- The game ends when the shells run out. Loot scores 1 to 3 points each, plus
  10 for every full set of six kinds.

The lobby can switch pinching from a race to automatic, for calmer games.

## Develop

    npm install
    npm run dev     # browser preview; mouse or touch
    npm test        # rules tests (Node 22.18 or newer)

`src/rules.ts` holds the rules, `src/main.ts` the table, input and Board hooks,
`src/art.ts` the drawing and `src/sound.ts` the sounds. No asset files.

## Put it on a Board

1. Download any Piece Set Model from https://dev.board.fun and save it as
   `public/model.tflite`. The game uses fingers only, but Board sends no touch
   input to an app without a model. The file is not committed.
2. `npm run pack`
3. `board-connect pair <board-ip>` once, and tap Approve on the Board.
4. `board-connect install tide-pinchers.webapp.zip --launch`

Keep `board.config.json` committed: it holds the app's identity on the device.
