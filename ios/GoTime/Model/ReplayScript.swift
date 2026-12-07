import Foundation

/// A finished game as a short film: a title, each move for a quarter of a second, each chat message between the
/// moves it was sent after (2–5 s, longer for longer messages), then the final board and the result.
struct ReplayScript {
    enum Kind: Equatable { case title, move, chat, finalBoard, result }

    struct Beat: Equatable {
        var kind: Kind
        /// The position on the board: 0 is the empty board, k is after k moves.
        var position: Int
        var message: ChatMessage?
        var seconds: Double
    }

    static let moveSeconds = 0.25
    static let titleSeconds = 1.6
    static let finalBoardSeconds = 0.8
    static let resultSeconds = 3.5

    let beats: [Beat]
    var duration: Double { beats.reduce(0) { $0 + $1.seconds } }

    /// 2 s for a short message, a second more for each 30 characters, never more than 5.
    static func seconds(for text: String) -> Double {
        min(5, 2 + Double(text.count) / 30)
    }

    /// The chat that belongs in this game's replay: what people said (not "X sits down"), placed by move.
    /// Messages from before the server marked them (no `move`) are left out. The room's chat runs across rematches,
    /// so only this game's: the state's game number when it has one, else the latest game the messages mention.
    static func messages(_ chat: [ChatMessage], game: Int?, moves: Int) -> [ChatMessage] {
        let placed = chat.filter { !$0.system && $0.move != nil && !$0.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
        let target = game ?? placed.compactMap { $0.game }.max()
        return placed
            .filter { target == nil || ($0.game ?? 1) == target }
            .filter { ($0.move ?? 0) <= moves }
    }

    init(replay: Replay, chat: [ChatMessage], game: Int?) {
        let said = ReplayScript.messages(chat, game: game, moves: replay.count)
        let after = Dictionary(grouping: said) { $0.move ?? 0 }
        func talk(_ k: Int) -> [Beat] {
            (after[k] ?? []).sorted { $0.ts < $1.ts }
                .map { Beat(kind: .chat, position: k, message: $0, seconds: ReplayScript.seconds(for: $0.text)) }
        }
        var b = [Beat(kind: .title, position: 0, message: nil, seconds: ReplayScript.titleSeconds)]
        b += talk(0)
        for k in stride(from: 1, through: replay.count, by: 1) {
            b.append(Beat(kind: .move, position: k, message: nil, seconds: ReplayScript.moveSeconds))
            b += talk(k)
        }
        b.append(Beat(kind: .finalBoard, position: replay.count, message: nil, seconds: ReplayScript.finalBoardSeconds))
        b.append(Beat(kind: .result, position: replay.count, message: nil, seconds: ReplayScript.resultSeconds))
        beats = b
    }
}
