// What the coach needs to know about a room (see Judge in judge.mjs), as something that can be sent to it.
export const ask = (room, m) => ({
  code: room.code, gameNo: room.gameNo, size: room.size, komi: room.komi, moves: room.moves.map(([x, y, c]) => [x, y, c]), m,
  game: { turn: room.game.turn, moveNumber: room.game.moveNumber, passes: room.game.passes, board: room.game.board },
});
