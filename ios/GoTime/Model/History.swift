import Foundation

/// A finished game you played, kept on this phone so it outlives the server's room (which is dropped after a
/// quiet spell). `record` holds what the replay needs, when the app saw the final board.
struct PastGame: Codable, Identifiable, Equatable {
    var room: String
    /// Which game in the room (rematches count up); 0 when only the games list told us about it.
    var game: Int
    var size: Int
    var you: Int
    var winner: Int
    var moveNumber: Int
    var opponent: String?
    var resigned: Bool?
    var margin: Double?
    var ended: Double          // ms since 1970
    var record: Record?
    /// The server forgot it before it finished (nobody moved for a long time).
    var expired: Bool?

    var id: String { "\(room)-\(game)-\(moveNumber)-\(winner)" }

    /// The final state and the chat, in the server's own shape. Players' ids are never stored.
    struct Record: Codable, Equatable {
        struct State: Codable, Equatable {
            struct Name: Codable, Equatable { var name: String }
            struct Result: Codable, Equatable {
                var winner: Int, reason: String
                var black: Double?, white: Double?, komi: Double?, margin: Double?
            }
            var room: String, size: Int, komi: Double, board: [Int], dead: [Int], moves: [[Int]]
            var phase: String, you: Int, moveNumber: Int, game: Int?
            var players: [String: Name]
            var result: Result?
        }
        struct Line: Codable, Equatable {
            var id: String, ts: Double, from: String, color: Int?, text: String, move: Int?, game: Int?
        }
        var state: State
        var chat: [Line]
    }

    /// What ReplayView takes, or nil if there's nothing to play.
    var replay: (state: GameState, replay: Replay, chat: [ChatMessage])? {
        guard let record, let s = try? JSONEncoder().encode(record.state), let c = try? JSONEncoder().encode(record.chat),
              let state = try? JSONDecoder().decode(GameState.self, from: s),
              let chat = try? JSONDecoder().decode([ChatMessage].self, from: c),
              let replay = Replay(size: state.size, moves: record.state.moves, finalBoard: state.board) else { return nil }
        return (state, replay, chat)
    }

    var won: Bool { winner == you }

    var outcome: String {
        if expired == true { return "Expired before it finished" }
        if winner == 0 { return "Finished" }
        let how = resigned == true ? " · resignation" : margin.map { " by \($0.formatted())" } ?? ""
        return (won ? "Won" : "Lost") + how
    }

    /// From the games list: the result, but no moves.
    init?(_ g: GameSummary) {
        guard g.phase == "done", g.you != 0 else { return nil }
        room = g.room; game = 0; size = g.size; you = g.you; winner = g.winner; moveNumber = g.moveNumber
        opponent = g.opponent; ended = g.touched
    }

    /// A game in play that the server no longer has: kept so it doesn't just vanish from the list.
    init?(expired g: GameSummary) {
        guard g.phase == "play" || g.phase == "scoring", g.you != 0, g.opponent != nil else { return nil }
        room = g.room; game = 0; size = g.size; you = g.you; winner = 0; moveNumber = g.moveNumber
        opponent = g.opponent; ended = g.touched; expired = true
    }

    /// From the live game: everything.
    init?(_ s: GameState, chat: [ChatMessage]) {
        guard s.phase == .done, s.you != 0 else { return nil }
        room = s.room; game = s.game ?? 0; size = s.size; you = s.you; winner = s.result?.winner ?? 0
        moveNumber = s.moveNumber; opponent = s.players[3 - s.you]?.name
        resigned = s.result.map { $0.reason == "resign" }
        margin = s.result?.margin
        ended = Date().timeIntervalSince1970 * 1000
        guard let moves = s.moves, Replay(size: s.size, moves: moves, finalBoard: s.board) != nil else { return }
        var players: [String: Record.State.Name] = [:]
        for color in [1, 2] { if let p = s.players[color] { players[String(color)] = .init(name: p.name) } }
        let result = s.result.map { Record.State.Result(winner: $0.winner, reason: $0.reason, black: $0.black, white: $0.white, komi: $0.komi, margin: $0.margin) }
        record = Record(
            state: .init(room: s.room, size: s.size, komi: s.komi, board: s.board, dead: s.dead, moves: moves,
                         phase: "done", you: s.you, moveNumber: s.moveNumber, game: s.game, players: players, result: result),
            chat: ReplayScript.messages(chat, game: s.game, moves: moves.count).map {
                .init(id: $0.id, ts: $0.ts, from: $0.from, color: $0.color, text: $0.text, move: $0.move, game: $0.game)
            })
    }

    /// The same game heard about twice.
    func isSame(as o: PastGame) -> Bool {
        room == o.room && winner == o.winner && moveNumber == o.moveNumber && (game == o.game || game == 0 || o.game == 0)
    }
}

enum History {
    static let limit = 200

    /// Adds a game, or fills in one already there. Newest first.
    static func add(_ new: PastGame, to list: inout [PastGame]) {
        if let i = list.firstIndex(where: { $0.isSame(as: new) }) {
            let old = list[i]
            var m = new
            m.ended = old.ended
            m.game = max(old.game, new.game)
            m.opponent = new.opponent ?? old.opponent
            m.resigned = new.resigned ?? old.resigned
            m.margin = new.margin ?? old.margin
            m.record = new.record ?? old.record
            list[i] = m
        } else {
            list.append(new)
            list.sort { $0.ended > $1.ended }
            if list.count > limit { list.removeLast(list.count - limit) }
        }
    }

    private static var file: URL {
        URL.applicationSupportDirectory.appending(path: "history.json")
    }

    static func load() -> [PastGame] {
        (try? Data(contentsOf: file)).flatMap { try? JSONDecoder().decode([PastGame].self, from: $0) } ?? []
    }

    static func save(_ list: [PastGame]) {
        try? FileManager.default.createDirectory(at: .applicationSupportDirectory, withIntermediateDirectories: true)
        try? JSONEncoder().encode(list).write(to: file, options: .atomic)
    }
}
