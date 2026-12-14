import Foundation

// The GoTime client protocol, v1 (docs/PROTOCOL.md). The server owns the game: the app sends intents and
// renders the `state` it gets back.

enum Server {
    static let base: URL = {
        #if DEBUG
        // UI tests point the app at a local server with -server http://127.0.0.1:8799/go/
        if let s = UserDefaults.standard.string(forKey: "server"), let url = URL(string: s) { return url }
        #endif
        return URL(string: "https://branchesthreads.com/go/")!
    }()
    static let api = URL(string: "api/v1/", relativeTo: base)!.absoluteURL
    static func socket(_ room: String) -> URL {
        var c = URLComponents(url: URL(string: "ws?r=\(room)", relativeTo: base)!, resolvingAgainstBaseURL: true)!
        c.scheme = base.scheme == "http" ? "ws" : "wss"
        return c.url!
    }
    static func invite(_ room: String) -> URL { URL(string: "https://branchesthreads.com/go/?r=\(room)")! }
    static let protocolVersion = 1
}

/// Something keyed by colour, sent as `{ "1": …, "2": … }`.
struct ByColor<T: Decodable>: Decodable {
    var black: T?
    var white: T?
    subscript(_ color: Int) -> T? { color == 1 ? black : color == 2 ? white : nil }

    private struct Key: CodingKey {
        var stringValue: String; var intValue: Int? { nil }
        init(stringValue: String) { self.stringValue = stringValue }
        init?(intValue: Int) { nil }
    }
    init(black: T? = nil, white: T? = nil) { self.black = black; self.white = white }
    /// Either an object keyed "1"/"2" (`players`) or an array indexed by colour, `[0, black, white]` (`captures`).
    init(from decoder: Decoder) throws {
        if var a = try? decoder.unkeyedContainer() {
            var items: [T?] = []
            while !a.isAtEnd { items.append((try? a.decode(T.self)) ?? { _ = try? a.decodeNil(); return nil }()) }
            black = items.count > 1 ? items[1] : nil
            white = items.count > 2 ? items[2] : nil
            return
        }
        let c = try decoder.container(keyedBy: Key.self)
        black = try? c.decodeIfPresent(T.self, forKey: Key(stringValue: "1"))
        white = try? c.decodeIfPresent(T.self, forKey: Key(stringValue: "2"))
    }
}
extension ByColor: Equatable where T: Equatable {}

struct Player: Decodable, Equatable {
    var name: String
    var online: Bool
    var bot: Bool

    enum CodingKeys: String, CodingKey { case name, online, bot }
    init(name: String, online: Bool = false, bot: Bool = false) { self.name = name; self.online = online; self.bot = bot }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        name = (try? c.decode(String.self, forKey: .name)) ?? "?"
        online = (try? c.decode(Bool.self, forKey: .online)) ?? false
        bot = (try? c.decode(Bool.self, forKey: .bot)) ?? false
    }
}

struct LastMove: Decodable, Equatable {
    var x: Int?
    var y: Int?
    var color: Int
    var pass: Bool
    var captured: [Int]

    enum CodingKeys: String, CodingKey { case x, y, color, pass, captured }
    init(x: Int?, y: Int?, color: Int, pass: Bool, captured: [Int]) {
        self.x = x; self.y = y; self.color = color; self.pass = pass; self.captured = captured
    }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        x = try c.decodeIfPresent(Int.self, forKey: .x)
        y = try c.decodeIfPresent(Int.self, forKey: .y)
        color = (try? c.decode(Int.self, forKey: .color)) ?? 0
        pass = (try? c.decode(Bool.self, forKey: .pass)) ?? false
        captured = (try? c.decode([Int].self, forKey: .captured)) ?? []
    }
}

struct GameResult: Decodable, Equatable {
    var winner: Int
    var reason: String          // "score" | "resign"
    var black: Double?
    var white: Double?
    var komi: Double?
    var margin: Double?
}

struct BotInfo: Decodable, Equatable {
    var level: String
    var color: Int
    var name: String
}

enum Phase: String, Decodable { case waiting, play, scoring, done }

struct GameState: Decodable, Equatable {
    var room: String
    var size: Int
    var komi: Double
    var board: [Int]
    var turn: Int
    var captures: ByColor<Int>
    var ko: Int
    var passes: Int
    var moveNumber: Int
    var lastMove: LastMove?
    var seen: [String]
    var phase: Phase
    var dead: [Int]
    var accepts: [Int]
    var rematch: [Int]
    var result: GameResult?
    var players: ByColor<Player>
    var watchers: Int
    var you: Int
    var bot: BotInfo?
    /// Only once the game is over: every move in order as [x, y, colour]; a pass is [-1, -1, colour].
    var moves: [[Int]]?
    /// Which game in the room this is, when the server says (rematches count up).
    var game: Int?

    enum CodingKeys: String, CodingKey {
        case room, size, komi, board, turn, captures, ko, passes, moveNumber, lastMove, seen, phase, dead, accepts, rematch,
             result, players, watchers, you, bot, moves, game
    }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        room = try c.decode(String.self, forKey: .room)
        size = try c.decode(Int.self, forKey: .size)
        board = try c.decode([Int].self, forKey: .board)
        komi = (try? c.decode(Double.self, forKey: .komi)) ?? 7.5
        turn = (try? c.decode(Int.self, forKey: .turn)) ?? 1
        captures = (try? c.decode(ByColor<Int>.self, forKey: .captures)) ?? ByColor(black: 0, white: 0)
        ko = (try? c.decode(Int.self, forKey: .ko)) ?? -1
        passes = (try? c.decode(Int.self, forKey: .passes)) ?? 0
        moveNumber = (try? c.decode(Int.self, forKey: .moveNumber)) ?? 0
        lastMove = try? c.decodeIfPresent(LastMove.self, forKey: .lastMove)
        seen = (try? c.decode([String].self, forKey: .seen)) ?? []
        phase = (try? c.decode(Phase.self, forKey: .phase)) ?? .play
        dead = (try? c.decode([Int].self, forKey: .dead)) ?? []
        accepts = (try? c.decode([Int].self, forKey: .accepts)) ?? []
        rematch = (try? c.decode([Int].self, forKey: .rematch)) ?? []
        result = try? c.decodeIfPresent(GameResult.self, forKey: .result)
        players = (try? c.decode(ByColor<Player>.self, forKey: .players)) ?? ByColor()
        watchers = (try? c.decode(Int.self, forKey: .watchers)) ?? 0
        you = (try? c.decode(Int.self, forKey: .you)) ?? 0
        bot = try? c.decodeIfPresent(BotInfo.self, forKey: .bot)
        moves = try? c.decodeIfPresent([[Int]].self, forKey: .moves)
        game = try? c.decodeIfPresent(Int.self, forKey: .game)
    }

    func stone(_ x: Int, _ y: Int) -> Int { board[y * size + x] }
    var me: Int { you }
    var myTurn: Bool { phase == .play && you != 0 && turn == you }
    func name(_ color: Int) -> String { players[color]?.name ?? (color == 1 ? "Black" : "White") }
}

struct ChatMessage: Decodable, Identifiable, Equatable {
    var id: String
    var ts: Double
    var from: String
    var color: Int?
    var text: String
    var cid: String?
    var system: Bool
    /// How many moves had been played when it was sent, and which game in the room (rematches count up).
    /// Older messages have neither.
    var move: Int?
    var game: Int?

    enum CodingKeys: String, CodingKey { case id, ts, from, color, text, cid, system, move, game }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        if let n = try? c.decode(Int.self, forKey: .id) { id = String(n) } else { id = (try? c.decode(String.self, forKey: .id)) ?? UUID().uuidString }
        ts = (try? c.decode(Double.self, forKey: .ts)) ?? Date().timeIntervalSince1970 * 1000
        from = (try? c.decode(String.self, forKey: .from)) ?? ""
        color = try? c.decodeIfPresent(Int.self, forKey: .color)
        text = (try? c.decode(String.self, forKey: .text)) ?? ""
        cid = try? c.decodeIfPresent(String.self, forKey: .cid)
        system = (try? c.decode(Bool.self, forKey: .system)) ?? false
        move = try? c.decodeIfPresent(Int.self, forKey: .move)
        game = try? c.decodeIfPresent(Int.self, forKey: .game)
    }
}

/// A game in the "Your games" list, from `POST /api/games`, or made from a `state`.
struct GameSummary: Codable, Identifiable, Equatable {
    var room: String
    var size: Int
    var phase: String
    var you: Int
    var turn: Int
    var moveNumber: Int
    var opponent: String?
    var winner: Int
    var touched: Double          // ms since 1970
    var vsBot: String?
    var title: String?           // a name to show when there's no opponent yet

    var id: String { room }

    enum CodingKeys: String, CodingKey { case room, size, phase, you, turn, moveNumber, opponent, winner, touched, vsBot, title, players }
    init(room: String, size: Int = 0, phase: String = "play", you: Int = 0, turn: Int = 0, moveNumber: Int = 0,
         opponent: String? = nil, winner: Int = 0, touched: Double = Date().timeIntervalSince1970 * 1000, vsBot: String? = nil, title: String? = nil) {
        self.room = room; self.size = size; self.phase = phase; self.you = you; self.turn = turn; self.moveNumber = moveNumber
        self.opponent = opponent; self.winner = winner; self.touched = touched; self.vsBot = vsBot; self.title = title
    }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        room = try c.decode(String.self, forKey: .room)
        size = (try? c.decode(Int.self, forKey: .size)) ?? 0
        phase = (try? c.decode(String.self, forKey: .phase)) ?? "play"
        you = (try? c.decode(Int.self, forKey: .you)) ?? 0
        turn = (try? c.decode(Int.self, forKey: .turn)) ?? 0
        moveNumber = (try? c.decode(Int.self, forKey: .moveNumber)) ?? 0
        opponent = try? c.decodeIfPresent(String.self, forKey: .opponent)
        winner = (try? c.decodeIfPresent(Int.self, forKey: .winner)) ?? 0
        touched = (try? c.decode(Double.self, forKey: .touched)) ?? Date().timeIntervalSince1970 * 1000
        vsBot = try? c.decodeIfPresent(String.self, forKey: .vsBot)
        if let t = try? c.decodeIfPresent(String.self, forKey: .title) { title = t }
        else if let p = try? c.decodeIfPresent(ByColor<String>.self, forKey: .players) { title = p.black ?? p.white }
    }
    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(room, forKey: .room); try c.encode(size, forKey: .size); try c.encode(phase, forKey: .phase)
        try c.encode(you, forKey: .you); try c.encode(turn, forKey: .turn); try c.encode(moveNumber, forKey: .moveNumber)
        try c.encodeIfPresent(opponent, forKey: .opponent); try c.encode(winner, forKey: .winner); try c.encode(touched, forKey: .touched)
        try c.encodeIfPresent(vsBot, forKey: .vsBot); try c.encodeIfPresent(title, forKey: .title)
    }

    init(_ s: GameState) {
        let opp = s.you != 0 ? s.players[3 - s.you] : nil
        self.init(room: s.room, size: s.size, phase: s.phase.rawValue, you: s.you, turn: s.turn, moveNumber: s.moveNumber,
                  opponent: opp?.name, winner: s.result?.winner ?? 0, vsBot: s.bot?.level,
                  title: s.players[1]?.name ?? s.players[2]?.name)
    }

    /// The label and kind of the pill in the list: "go" (yours to act on), "win", "lose" or plain.
    var status: (label: String, kind: String) {
        if phase == "waiting" { return ("Waiting", "") }
        if you == 0 { return (phase == "done" ? "Finished" : "Watching", "") }
        if phase == "done" { return winner == you ? ("You won", "win") : ("You lost", "lose") }
        if phase == "scoring" { return ("Scoring", "go") }
        return turn == you ? ("Your move", "go") : ("Their move", "")
    }
    var rank: Int { phase == "done" ? 2 : status.kind == "go" ? 0 : 1 }
}

/// What the server sends over the WebSocket.
enum ServerMessage {
    case hello(proto: Int)
    case state(GameState)
    case chatlog([ChatMessage])
    case chat(ChatMessage)
    case illegal(code: String, message: String, x: Int?, y: Int?)
    case error(message: String, fatal: Bool, room: String?)
    /// The answer to a nudge: whether it reached one of their devices, and if not why ("noPush", "soon", "notWaiting").
    case nudged(sent: Bool, reason: String?)
    case other

    static func decode(_ data: Data) -> ServerMessage? {
        struct Envelope: Decodable { var t: String }
        let d = JSONDecoder()
        guard let env = try? d.decode(Envelope.self, from: data) else { return nil }
        switch env.t {
        case "hello":
            struct H: Decodable { var proto: Int? }
            return .hello(proto: (try? d.decode(H.self, from: data))?.proto ?? 1)
        case "state":
            guard let s = try? d.decode(GameState.self, from: data) else { return nil }
            return .state(s)
        case "chatlog":
            struct L: Decodable { var msgs: [ChatMessage] }
            return .chatlog((try? d.decode(L.self, from: data))?.msgs ?? [])
        case "chat":
            struct C: Decodable { var msg: ChatMessage }
            guard let c = try? d.decode(C.self, from: data) else { return nil }
            return .chat(c.msg)
        case "nudged":
            struct N: Decodable { var sent: Bool?; var reason: String? }
            let n = try? d.decode(N.self, from: data)
            return .nudged(sent: n?.sent ?? false, reason: n?.reason)
        case "illegal":
            struct I: Decodable { var code: String?; var message: String?; var x: Int?; var y: Int? }
            let i = try? d.decode(I.self, from: data)
            return .illegal(code: i?.code ?? "", message: i?.message ?? "That move isn’t allowed.", x: i?.x, y: i?.y)
        case "error":
            struct E: Decodable { var message: String?; var fatal: Bool?; var room: String? }
            let e = try? d.decode(E.self, from: data)
            return .error(message: e?.message ?? "Something went wrong.", fatal: e?.fatal ?? false, room: e?.room)
        default:
            return .other    // unknown messages are ignored: the protocol only grows within a version
        }
    }
}
