import Foundation
import Observation
import QuartzCore

/// The game on screen: its connection, plus what the screen shows on top of the server's state — the stone
/// you're aiming, animations, toasts and the result card.
@MainActor @Observable
final class GameSession {
    let room: String
    let connection: GameConnection

    // Aiming: a ghost stone waits at `selection` for a second tap (or Place).
    private(set) var selection: Point?
    private(set) var selectionRefusal: Rules.RefusalError?
    var lifting = false
    /// The reply field has the keyboard: a tap on the board only puts it away, and Place waits.
    var typing = false
    private(set) var pending = false

    private(set) var anims: [Anim] = []
    private(set) var toast: Toast?
    private(set) var shakes = 0
    var resultDismissed = false
    /// Reviewing a finished game: the move whose position is on screen (nil, or the last one, is the final view).
    var reviewIndex: Int?
    /// The replay film is on screen.
    var replayOpen = false
    var unread = 0
    var chatOpen = false { didSet { if chatOpen { unread = 0 } } }
    /// Counts chat messages from others, so the strip can flash.
    private(set) var freshChat = 0

    @ObservationIgnored private weak var app: AppModel?
    @ObservationIgnored private var toastTask: Task<Void, Never>?
    @ObservationIgnored private var pendingTask: Task<Void, Never>?
    @ObservationIgnored private var rulesCache: (moveNumber: Int, phase: Phase, rules: Rules)?
    @ObservationIgnored private var replayCache: (key: String, replay: Replay?)?
    @ObservationIgnored private var lastState: GameState?

    struct Point: Equatable { var x: Int; var y: Int }

    struct Anim: Identifiable {
        enum Kind { case place, capture, pulse }
        var kind: Kind
        var index: Int
        var color: Int
        var start: CFTimeInterval
        var duration: CFTimeInterval
        let id = UUID()
        var end: CFTimeInterval { start + duration }
    }

    struct Toast: Equatable {
        var text: String
        var isError: Bool
        /// Shown at the bottom of the board, so it doesn't hide the row being talked about.
        var low: Bool
        var id = UUID()
    }

    init(room: String, name: String, app: AppModel) {
        self.room = room
        self.app = app
        connection = GameConnection(room: room, name: name)
        connection.onState = { [weak self, weak app] s in
            app?.remember(s)
            self?.stateChanged(s)
        }
        connection.onEvent = { [weak self] e in self?.handle(e) }
    }

    var state: GameState? { connection.state }
    var me: Int { state?.you ?? 0 }
    var myTurn: Bool { state?.myTurn ?? false }

    func start(foreground: Bool) {
        connection.connect()
        if !foreground { connection.setForeground(false) }
    }

    func leave() { connection.close() }

    /// The rules for the position on screen, built once per state.
    var rules: Rules? {
        guard let s = state else { return nil }
        if let c = rulesCache, c.moveNumber == s.moveNumber, c.phase == s.phase, c.rules.board == s.board { return c.rules }
        let r = Rules(s)
        rulesCache = (s.moveNumber, s.phase, r)
        return r
    }

    // MARK: Reviewing a finished game

    /// The finished game's moves replayed, or nil (not over, or an older game without a full record).
    var replay: Replay? {
        guard let s = state, s.phase == .done, let moves = s.moves else { return nil }
        let key = "\(s.room) \(s.moveNumber) \(moves.count)"
        if let c = replayCache, c.key == key { return c.replay }
        let r = Replay(size: s.size, moves: moves, finalBoard: s.board)
        replayCache = (key, r)
        return r
    }

    /// The review bar is up: the result card was put aside and there's a replay to scrub.
    var reviewing: Bool { resultDismissed && replay != nil }

    /// Part-way through a review (not at the final position).
    var reviewingEarlier: Bool {
        guard reviewing, let r = replay, let k = reviewIndex else { return false }
        return k < r.count
    }

    /// What the board and the player bars show: the state, or the reviewed position in place of its board.
    var shown: GameState? {
        guard var s = state, reviewingEarlier, let r = replay, let k = reviewIndex else { return state }
        let p = r.positions[k]
        s.board = p.board
        s.captures = p.captures
        s.lastMove = p.lastMove
        s.dead = []
        s.ko = -1
        s.result = nil      // no territory until the end
        return s
    }

    // MARK: Server events

    private func stateChanged(_ s: GameState) {
        pending = false
        pendingTask?.cancel()
        if let old = lastState, old.phase != s.phase || old.moveNumber != s.moveNumber { clearSelection() }
        if s.phase != .play { clearSelection() }
        if lastState == nil, s.you != 0, s.bot == nil { Push.shared.offerIfFirstTime() }
        lastState = s
        app?.record(s, chat: connection.chat)
    }

    private func handle(_ e: GameConnection.Event) {
        let now = CACurrentMediaTime()
        switch e {
        case .moved(let lm, _):
            guard let s = state, let x = lm.x, let y = lm.y else { return }
            anims.append(Anim(kind: .place, index: y * s.size + x, color: lm.color, start: now, duration: 0.24))
            Sounds.shared.clack()
            Haptics.stone()
            for (n, c) in lm.captured.enumerated() {
                anims.append(Anim(kind: .capture, index: c, color: 3 - lm.color, start: now + 0.06, duration: 0.42))
                Sounds.shared.clack(strength: 0.55, pitch: 0.8 + Double(n % 3) * 0.12, delay: 0.07 + Double(min(n, 5)) * 0.045)
            }
            if !lm.captured.isEmpty {
                Task { try? await Task.sleep(for: .milliseconds(70)); Haptics.capture() }
            }
        case .passed(let color):
            show("\(state?.name(color) ?? "They") passed.", error: false)
            Sounds.shared.blip()
        case .scoringStarted:
            show("Both passed — tap any dead stones, then accept the score.", error: false, seconds: 4.5)
        case .newGame:
            anims = []
            resultDismissed = false
            reviewIndex = nil
        case .illegal(_, let message, let x, let y):
            pending = false
            Sounds.shared.buzz()
            Haptics.refuse()
            show(message, error: true, seconds: 4.2, row: y)
            shakes += 1
            if let x, let y, let s = state { anims.append(Anim(kind: .pulse, index: y * s.size + x, color: 0, start: now, duration: 0.65)) }
        case .chat(let m):
            if let s = state { app?.record(s, chat: connection.chat) }     // "gg" after the end belongs in the replay
            let mine = m.cid == connection.myId
            if !m.system && !mine {
                freshChat += 1
                Sounds.shared.blip()
                Haptics.tap()
                if !chatOpen { unread += 1 }
            }
        case .nudged(let sent, let reason):
            nudged(sent: sent, reason: reason)
        case .notice(let message):
            show(message, error: true)
        case .fatal(let message):
            app?.gameVanished(room, message: message)
        }
    }

    /// Drops finished animations; true while any are still running.
    func pruneAnimations(_ now: CFTimeInterval) -> Bool {
        if anims.contains(where: { now >= $0.end + 0.03 }) { anims.removeAll { now >= $0.end + 0.03 } }
        return !anims.isEmpty
    }

    // MARK: Aiming and placing

    /// Aims at a point: an empty one shows the ghost stone (with a red ✕ if the rules refuse it); an
    /// occupied one says so.
    func aim(at p: Point) {
        guard let s = state, let rules else { return }
        if s.board[p.y * s.size + p.x] != 0 {
            if selection != p {
                clearSelection()
                show("There’s already a stone there.", error: true, seconds: 1.8, row: p.y)
                anims.append(Anim(kind: .pulse, index: p.y * s.size + p.x, color: 0, start: CACurrentMediaTime(), duration: 0.5))
            }
            return
        }
        guard selection != p else { return }
        selection = p
        Haptics.tick()
        switch rules.play(p.x, p.y) {
        case .success: selectionRefusal = nil; hideToast()
        case .failure(let r):
            selectionRefusal = r
            show(r.message, error: true, seconds: 6, row: p.y)
            Sounds.shared.buzz()
        }
    }

    func clearSelection() {
        if selection != nil, selectionRefusal != nil { hideToast() }
        selection = nil
        selectionRefusal = nil
    }

    var canPlace: Bool { myTurn && selection != nil && selectionRefusal == nil && !pending }

    func place() {
        guard canPlace, let p = selection else { return }
        pending = true
        connection.move(p.x, p.y)
        selection = nil
        selectionRefusal = nil
        pendingTask?.cancel()
        pendingTask = Task { [weak self] in          // a safety net if the reply is lost
            try? await Task.sleep(for: .seconds(2.5))
            guard !Task.isCancelled else { return }
            self?.pending = false
        }
    }

    func toggleDead(_ p: Point) {
        guard let s = state, s.phase == .scoring, me != 0, s.board[p.y * s.size + p.x] != 0 else { return }
        connection.toggleDead(p.x, p.y)
        Haptics.tick()
        Sounds.shared.clack(strength: 0.4, pitch: 1.3)
    }

    func notYourTurn() {
        guard let s = state else { return }
        show("It’s \(s.name(s.turn))’s turn — hang tight.", error: false, seconds: 1.8)
    }

    // MARK: Buttons

    /// Someone who has stepped away and whose move it is (or whose turn to accept the score) can be nudged.
    var canNudge: Bool {
        guard let s = state, me != 0, s.bot == nil, let p = s.players[3 - me], !p.bot, !p.online else { return false }
        if s.phase == .play { return s.turn == 3 - me }
        return s.phase == .scoring && s.accepts.contains(me) && !s.accepts.contains(3 - me)
    }

    /// A nudge is on its way to the server.
    private(set) var nudgingNow = false
    /// They have no notifications (or the server didn't answer): offer to send the nudge as a text instead.
    var nudgeByText = false

    /// Nudges through the notification system; if that can't reach them, falls back to a text you send.
    func nudge() {
        guard canNudge, !nudgingNow else { return }
        nudgingNow = true
        connection.nudge()
        Task { @MainActor [weak self] in
            try? await Task.sleep(for: .seconds(5))
            guard let self, self.nudgingNow else { return }
            self.nudgingNow = false
            self.nudgeByText = true     // an older server, or no answer
        }
    }

    private func nudged(sent: Bool, reason: String?) {
        guard nudgingNow else { return }
        nudgingNow = false
        let them = state.map { $0.name(3 - me) } ?? "them"
        if sent { show("Nudged \(them). They’ll get a notification.", error: false); Haptics.tap() }
        else if reason == "soon" { show("You nudged \(them) a few minutes ago.", error: false) }
        else if reason == "notWaiting" { show("It’s not \(them)’s move.", error: false) }
        else { nudgeByText = true }
    }

    var canResign: Bool { me != 0 && (state?.phase == .play || state?.phase == .scoring) }

    func resign() { connection.resign(); Haptics.tap() }

    // MARK: Toasts

    func show(_ text: String, error: Bool, seconds: Double = 3.2, row: Int? = nil) {
        let low = row.map { r in (state?.size).map { r < $0 / 2 } ?? false } ?? false
        let t = Toast(text: text, isError: error, low: low)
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
