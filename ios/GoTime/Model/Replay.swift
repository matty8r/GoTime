import Foundation

/// A finished game replayed from its move list: the position after each move, for the review slider.
/// `nil` when the moves don't lead to the final board (games started before the server kept moves).
struct Replay: Equatable {
    struct Position: Equatable {
        var board: [Int]
        var captures: ByColor<Int>
        var lastMove: LastMove?
    }
    let size: Int
    /// positions[0] is the empty board; positions[k] is after k moves.
    let positions: [Position]
    var count: Int { positions.count - 1 }

    init?(size: Int, moves: [[Int]], finalBoard: [Int]) {
        guard size > 0, finalBoard.count == size * size else { return nil }
        var board = [Int](repeating: 0, count: size * size)
        var black = 0, white = 0
        var out = [Position(board: board, captures: ByColor(black: 0, white: 0), lastMove: nil)]
        for m in moves {
            guard m.count == 3, m[2] == 1 || m[2] == 2 else { return nil }
            let (x, y, color) = (m[0], m[1], m[2])
            let last: LastMove
            if x < 0 || y < 0 {
                last = LastMove(x: nil, y: nil, color: color, pass: true, captured: [])
            } else {
                // Superko was checked by the server when the move was played, so no history here.
                let rules = Rules(size: size, board: board, turn: color, seen: [])
                guard case .success(let played) = rules.play(x, y) else { return nil }
                board = played.board
                if color == 1 { black += played.captured.count } else { white += played.captured.count }
                last = LastMove(x: x, y: y, color: color, pass: false, captured: played.captured)
            }
            out.append(Position(board: board, captures: ByColor(black: black, white: white), lastMove: last))
        }
        guard board == finalBoard else { return nil }
        self.size = size
        positions = out
    }

    /// "Move 3 of 112 · Ann played A8", "Empty board", "Ann passed".
    func label(_ k: Int, name: (Int) -> String) -> String {
        guard k > 0, k < positions.count, let m = positions[k].lastMove else { return "Empty board" }
        let what = m.pass ? "\(name(m.color)) passed" : "\(name(m.color)) played \(Rules.coord(size, m.x ?? 0, m.y ?? 0))"
        return "Move \(k) of \(count) · \(what)"
    }
}
