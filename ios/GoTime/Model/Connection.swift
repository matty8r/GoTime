import Foundation
import Observation

/// One game's live connection: joins the room over a WebSocket, keeps it alive, reconnects with backoff, and
/// holds what the server last said. The screen renders `state`; it never decides what's legal.
@MainActor @Observable
final class GameConnection {
    enum Event {
        case moved(LastMove, before: GameState)
        case passed(color: Int)
        case scoringStarted
        case illegal(code: String, message: String, x: Int?, y: Int?)
        case chat(ChatMessage)
        case notice(String)
        case fatal(String)
        case newGame       // a rematch began, or the move count went backwards
        case nudged(sent: Bool, reason: String?)
    }

    let room: String
    private(set) var state: GameState?
    private(set) var chat: [ChatMessage] = []
    private(set) var connected = false
    private(set) var reconnecting = false
    private(set) var serverProtocol: Int?

    /// Told about each thing that happens, for sounds, haptics, toasts and animations.
    @ObservationIgnored var onEvent: ((Event) -> Void)?
    /// Told about each new state, to keep "Your games" up to date.
    @ObservationIgnored var onState: ((GameState) -> Void)?

    @ObservationIgnored private var task: URLSessionWebSocketTask?
    @ObservationIgnored private var generation = 0
    @ObservationIgnored private var retry = 0
    @ObservationIgnored private var pingTimer: Timer?
    @ObservationIgnored private var active = true          // false once the player leaves the game
    @ObservationIgnored private var foreground = true
    @ObservationIgnored private let id: String
    @ObservationIgnored private var name: String

    init(room: String, id: String = Identity.id, name: String) {
        self.room = room
        self.id = id
        self.name = name
    }

    // MARK: Connection

    func connect() {
        active = true
        closeSocket()
        generation += 1
        let gen = generation
        let task = URLSession.shared.webSocketTask(with: Server.socket(room))
        self.task = task
        task.resume()
        send(["t": "join", "id": id, "name": name, "room": room])
        if !foreground { send(["t": "away"]) }
        receive(task, gen)
        pingTimer?.invalidate()
        pingTimer = Timer.scheduledTimer(withTimeInterval: 25, repeats: true) { [weak self] _ in
            Task { @MainActor in self?.send(["t": "ping"]) }
        }
    }

    /// Leaves for good (back to the lobby). The seat is kept on the server.
    func close() {
        active = false
        closeSocket()
    }

    private func closeSocket() {
        pingTimer?.invalidate(); pingTimer = nil
        task?.cancel(with: .goingAway, reason: nil)
        task = nil
        connected = false
    }

    private func receive(_ task: URLSessionWebSocketTask, _ gen: Int) {
        task.receive { [weak self] result in
            Task { @MainActor in
                guard let self, gen == self.generation else { return }
                switch result {
                case .success(let message):
                    let data: Data?
                    switch message {
                    case .string(let s): data = s.data(using: .utf8)
                    case .data(let d): data = d
                    @unknown default: data = nil
                    }
                    if let data, let m = ServerMessage.decode(data) { self.handle(m) }
                    self.receive(task, gen)
                case .failure:
                    self.dropped(gen)
                }
            }
        }
    }

    private func dropped(_ gen: Int) {
        guard gen == generation else { return }
        connected = false
        pingTimer?.invalidate()
        guard active else { return }
        reconnecting = true
        retry += 1
        let delay = min(3.0, 0.4 * Double(retry))
        Task { @MainActor [weak self] in
            try? await Task.sleep(for: .seconds(delay))
            guard let self, gen == self.generation, self.active, self.foreground else { return }
            self.connect()
        }
    }

    // MARK: App in the background or foreground

    /// While away, the server counts this player offline and pushes instead.
    func setForeground(_ isForeground: Bool) {
        foreground = isForeground
        if isForeground {
            // Back from the background: rejoin if the socket died, else say we're here and ask for the latest state.
            if !connected || task == nil { if active { connect() } } else { send(["t": "here"]); send(["t": "sync"]) }
        } else {
            send(["t": "away"])
        }
    }

    func rename(_ newName: String) { name = newName }

    // MARK: Messages

    private func handle(_ m: ServerMessage) {
        switch m {
        case .hello(let proto):
            serverProtocol = proto
            connected = true; reconnecting = false; retry = 0
        case .state(let s):
            connected = true; reconnecting = false; retry = 0
            let old = state
            state = s
            onState?(s)
            guard let old, old.room == s.room else { return }
            if s.moveNumber < old.moveNumber || (old.phase == .done && s.phase == .play) { onEvent?(.newGame) }
            if s.moveNumber > old.moveNumber, let lm = s.lastMove {
                if lm.pass { onEvent?(.passed(color: lm.color)) } else { onEvent?(.moved(lm, before: old)) }
            }
            if s.phase == .scoring && old.phase != .scoring { onEvent?(.scoringStarted) }
        case .chatlog(let msgs):
            chat = msgs
        case .chat(let msg):
            chat.append(msg)
            if chat.count > 200 { chat.removeFirst(chat.count - 200) }
            onEvent?(.chat(msg))
        case .illegal(let code, let message, let x, let y):
            onEvent?(.illegal(code: code, message: message, x: x, y: y))
        case .error(let message, let fatal, let about):
            // A fatal error about another game (the server says which, when it knows) isn't ours to act on.
            if fatal, about == nil || about == room { close(); onEvent?(.fatal(message)) } else { onEvent?(.notice(message)) }
        case .nudged(let sent, let reason):
            onEvent?(.nudged(sent: sent, reason: reason))
        case .other:
            break
        }
    }

    func send(_ object: [String: Any]) {
        guard let task, let data = try? JSONSerialization.data(withJSONObject: object),
              let text = String(data: data, encoding: .utf8) else { return }
        task.send(.string(text)) { _ in }
    }

    // Intents
    func move(_ x: Int, _ y: Int) { send(["t": "move", "x": x, "y": y]) }
    func pass() { send(["t": "pass"]) }
    func resign() { send(["t": "resign"]) }
    func nudge() { send(["t": "nudge"]) }
    func toggleDead(_ x: Int, _ y: Int) { send(["t": "toggleDead", "x": x, "y": y]) }
    func accept() { send(["t": "accept"]) }
    func resume() { send(["t": "resume"]) }
    func rematch() { send(["t": "rematch"]) }
    func say(_ text: String) {
        let t = String(text.trimmingCharacters(in: .whitespacesAndNewlines).prefix(300))
        guard !t.isEmpty else { return }
        send(["t": "chat", "text": t, "name": name])
    }

    var myId: String { id }
}
