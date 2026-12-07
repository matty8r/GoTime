import Foundation
import Observation

/// The game on screen: its connection, plus what the screen shows on top of the server's state.
@MainActor @Observable
final class GameSession {
    let room: String
    let connection: GameConnection
    var toast: Toast?
    @ObservationIgnored private weak var app: AppModel?
    @ObservationIgnored private var toastTask: Task<Void, Never>?

    struct Toast: Equatable {
        var text: String
        var isError: Bool
        var id = UUID()
    }

    init(room: String, name: String, app: AppModel) {
        self.room = room
        self.app = app
        connection = GameConnection(room: room, name: name)
        connection.onState = { [weak app] s in app?.remember(s) }
        connection.onEvent = { [weak self] e in self?.handle(e) }
    }

    var state: GameState? { connection.state }

    func start(foreground: Bool) {
        connection.connect()
        if !foreground { connection.setForeground(false) }
    }

    func leave() { connection.close() }

    private func handle(_ e: GameConnection.Event) {
        switch e {
        case .fatal(let message): app?.gameVanished(room, message: message)
        case .notice(let message): show(message, error: true)
        case .illegal(_, let message, _, _): show(message, error: true)
        case .passed(let color): show("\(state?.name(color) ?? "They") passed.", error: false)
        case .scoringStarted: show("Both passed — tap any dead stones, then accept the score.", error: false, seconds: 4.5)
        default: break
        }
    }

    func show(_ text: String, error: Bool, seconds: Double = 3.2) {
        let t = Toast(text: text, isError: error)
        toast = t
        toastTask?.cancel()
        toastTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(seconds))
            guard !Task.isCancelled, self?.toast?.id == t.id else { return }
            self?.toast = nil
        }
    }

    func hideToast() { toastTask?.cancel(); toast = nil }
}
