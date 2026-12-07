import Foundation

/// A Swift port of shared/go.js, for previewing a move before it's sent (the red ✕ while aiming) and for the
/// running score while marking dead stones. The server re-checks every move; this only has to agree with it,
/// which is why `hash` reproduces go.js's `hashBoard` bit for bit (superko compares against the server's `seen`).
struct Rules {
    var size: Int
    var komi: Double
    var board: [Int]
    var turn: Int
    var seen: Set<String>
    var ko: Int

    init(_ s: GameState) {
        size = s.size; komi = s.komi; board = s.board; turn = s.turn; seen = Set(s.seen); ko = s.ko
    }
    init(size: Int, board: [Int], turn: Int = 1, komi: Double = 7.5, seen: Set<String>? = nil, ko: Int = -1) {
        self.size = size; self.board = board; self.turn = turn; self.komi = komi; self.ko = ko
        self.seen = seen ?? [Rules.hash(board)]
    }

    struct Refusal: Equatable { var code: String; var message: String }
    struct Played { var board: [Int]; var captured: [Int]; var ko: Int }

    func neighbors(_ i: Int) -> [Int] {
        let x = i % size, y = i / size
        var r: [Int] = []
        if x > 0 { r.append(i - 1) }
        if x < size - 1 { r.append(i + 1) }
        if y > 0 { r.append(i - size) }
        if y < size - 1 { r.append(i + size) }
        return r
    }

    /// The connected stones of one colour at i, and their liberties.
    func group(_ board: [Int], _ i: Int) -> (stones: [Int], libs: Set<Int>) {
        let color = board[i]
        var stones = [i], seen: Set<Int> = [i], libs = Set<Int>()
        var k = 0
        while k < stones.count {
            for n in neighbors(stones[k]) {
                if board[n] == 0 { libs.insert(n) }
                else if board[n] == color && !seen.contains(n) { seen.insert(n); stones.append(n) }
            }
            k += 1
        }
        return (stones, libs)
    }

    /// go.js's `hashBoard`: two 32-bit lanes mixed with Math.imul, printed in base 36.
    static func hash(_ board: [Int]) -> String {
        var h1: UInt32 = 0xdeadbeef, h2: UInt32 = 0x41c6ce57
        for v in board {
            let ch = UInt32(truncatingIfNeeded: v + 1)
            h1 = (h1 ^ ch) &* 2654435761
            h2 = (h2 ^ ch) &* 1597334677
        }
        h1 = ((h1 ^ (h1 >> 16)) &* 2246822507) ^ ((h2 ^ (h2 >> 13)) &* 3266489909)
        h2 = ((h2 ^ (h2 >> 16)) &* 2246822507) ^ ((h1 ^ (h1 >> 13)) &* 3266489909)
        return String(h2, radix: 36) + "-" + String(h1, radix: 36)
    }

    /// Plays a stone for `turn` at (x, y), or says why not, in the server's words.
    func play(_ x: Int, _ y: Int) -> Result<Played, RefusalError> {
        guard x >= 0, y >= 0, x < size, y < size else {
            return .failure(RefusalError(code: "off", message: "That point is off the board."))
        }
        let i = y * size + x
        guard board[i] == 0 else {
            return .failure(RefusalError(code: "occupied", message: "There’s already a stone there."))
        }
        var b = board
        let color = turn, other = 3 - turn
        b[i] = color
        var captured: [Int] = []
        for n in neighbors(i) where b[n] == other {
            let g = group(b, n)
            if g.libs.isEmpty { for s in g.stones { b[s] = 0; captured.append(s) } }
        }
        let mine = group(b, i)
        if mine.libs.isEmpty {
            return .failure(RefusalError(code: "suicide", message: "Suicide isn’t allowed — that stone would have no liberties and capture nothing."))
        }
        if seen.contains(Rules.hash(b)) {
            return .failure(RefusalError(code: "ko", message: ko == i
                ? "Ko! You can’t retake straight away. Play somewhere else first — a ko threat — then you may retake."
                : "Ko rule: that would recreate a board position that has already happened."))
        }
        var newKo = -1
        if captured.count == 1 && mine.stones.count == 1 && mine.libs.count == 1 { newKo = captured[0] }
        return .success(Played(board: b, captured: captured, ko: newKo))
    }

    struct RefusalError: Error, Equatable { var code: String; var message: String }

    struct Score { var black: Double; var white: Double; var komi: Double; var winner: Int; var margin: Double; var owner: [Int] }

    /// Area scoring: stones plus surrounded empty points, white adds komi. `dead` stones count as empty.
    func score(dead: Set<Int>) -> Score {
        let n = size * size
        var b = board
        for i in dead where i < n { b[i] = 0 }
        var owner = [Int](repeating: 0, count: n)
        var black = 0, white = 0
        var seen = [Bool](repeating: false, count: n)
        for i in 0..<n {
            if b[i] != 0 { owner[i] = b[i]; if b[i] == 1 { black += 1 } else { white += 1 }; continue }
            if seen[i] { continue }
            var region = [i], borders = Set<Int>()
            seen[i] = true
            var k = 0
            while k < region.count {
                for m in neighbors(region[k]) {
                    if b[m] == 0 { if !seen[m] { seen[m] = true; region.append(m) } } else { borders.insert(b[m]) }
                }
                k += 1
            }
            if borders.count == 1, let c = borders.first {
                for r in region { owner[r] = c }
                if c == 1 { black += region.count } else { white += region.count }
            }
        }
        let whiteTotal = Double(white) + komi
        let winner = Double(black) > whiteTotal ? 1 : 2
        return Score(black: Double(black), white: Double(white), komi: komi, winner: winner,
                     margin: abs(Double(black) - whiteTotal), owner: owner)
    }

    static let columns = Array("ABCDEFGHJKLMNOPQRST")     // no I, as is traditional
    static func coord(_ size: Int, _ x: Int, _ y: Int) -> String { "\(columns[x])\(size - y)" }

    /// Star points (hoshi) for the board sizes GoTime plays.
    static func starPoints(_ n: Int) -> [(Int, Int)] {
        let st = n == 9 ? [2, 4, 6] : n == 13 ? [3, 6, 9] : n == 19 ? [3, 9, 15] : []
        var out: [(Int, Int)] = []
        for sx in st { for sy in st {
            if n == 9 && !((sx == 4 && sy == 4) || (sx != 4 && sy != 4)) { continue }
            if n == 13 && !((sx == 6 && sy == 6) || (sx != 6 && sy != 6)) { continue }
            out.append((sx, sy))
        } }
        return out
    }
}
