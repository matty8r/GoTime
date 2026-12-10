import Foundation
import Observation
import SwiftUI

/// The whole app's state: who you are, the games this phone remembers, and the game on screen.
@MainActor @Observable
final class AppModel {
    var name: String = Prefs.name
    private(set) var games: [GameSummary] = Prefs.games
    private(set) var session: GameSession?
    var lobbyError: String?
    /// A game someone invited us to by link: shown on its own screen until joined or turned down.
    var invite: Invite?
    var busy = false
    /// People you've played, who can be challenged directly.
    private(set) var friends: [Friend] = []
    /// Finished games, newest first, kept on this phone.
    private(set) var history: [PastGame] = History.load()

    @ObservationIgnored private var refreshing = false
    @ObservationIgnored private(set) var foreground = true

    var id: String { Identity.id }

    init() {
        // Games that finished before there was a history, while the list still has them.
        keep(games.compactMap { PastGame($0) })
    }

    // MARK: Names

    /// Saves the name, or says why it can't be used.
    func needName() -> Bool {
        let n = String(name.trimmingCharacters(in: .whitespacesAndNewlines).prefix(16))
        guard !n.isEmpty else { lobbyError = "Pick a name so your friends know who’s talking smack."; return false }
        name = n
        Prefs.name = n
        lobbyError = nil
        return true
    }

    // MARK: Opening games

    func open(_ room: String) {
        let code = room.uppercased().filter { $0.isLetter }.prefix(4)
        guard code.count == 4 else { lobbyError = "Game codes are 4 letters."; return }
        let room = String(code)
        if session?.room == room { return }
        guard needName() else { return }
        session?.leave()
        let s = GameSession(room: room, name: name, app: self)
        session = s
        s.start(foreground: foreground)
        Haptics.tap()
    }

    func create(size: Int, vs: (level: String, color: Int)?) async {
        guard needName(), !busy else { return }
        busy = true
        defer { busy = false }
        do {
            let room = try await API.newGame(size: size, vs: vs)
            open(room)
        } catch {
            lobbyError = "Couldn’t reach the game server. Check your connection and try again."
        }
    }

    // MARK: Challenging people you've played

    /// Also picks up challenges sent to us, so one whose notification was missed still shows in "Your games".
    func refreshFriends() async {
        let asked = id
        guard let r = try? await API.friends(id: asked), asked == id else { return }
        friends = r.friends
        var seen = Prefs.seenChallenges
        let new = r.challenges.filter { !seen.contains($0.room) }
        guard !new.isEmpty else { return }
        for c in new where !games.contains(where: { $0.room == c.room }) { games.insert(GameSummary(room: c.room), at: 0) }
        seen += new.map(\.room)
        Prefs.seenChallenges = seen
        Prefs.games = games
        await refreshGames()
    }

    func challenge(_ friend: Friend, size: Int) async {
        guard needName(), !busy else { return }
        busy = true
        defer { busy = false }
        do {
            let r = try await API.challenge(id: id, name: name, friend: friend.friend, size: size)
            open(r.room)
        } catch {
            lobbyError = (error as? API.Failure)?.message ?? "Couldn’t reach the game server. Check your connection and try again."
        }
    }

    /// Back to the lobby. The seat is kept and the game stays in "Your games".
    func leaveGame() {
        session?.leave()
        session = nil
        Task { await refreshGames() }
    }

    /// The server said this game doesn't exist.
    func gameVanished(_ room: String, message: String) {
        keep(games.filter { $0.room == room }.compactMap(PastGame.init(expired:)))
        forget(room)
        session?.leave()
        session = nil
        lobbyError = message
    }

    // MARK: Links and notifications

    /// An invite link (https://branchesthreads.com/go/?r=ABCD), or a gotime:// link.
    /// A game you're already in opens straight away; a new one shows the invite screen first.
    func handle(url: URL) {
        guard let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems,
              let r = items.first(where: { $0.name == "r" })?.value else { return }
        let room = r.uppercased().filter { $0.isLetter }
        guard room.count == 4 else { return }
        if session?.room == room { invite = nil; return }
        if games.contains(where: { $0.room == room && $0.you != 0 }) && !Prefs.name.isEmpty { invite = nil; open(room); return }
        showInvite(room)
    }

    func showInvite(_ room: String) {
        lobbyError = nil
        invite = Invite(room: room)
        Task {
            do {
                let (found, missing) = try await API.games(id: id, rooms: [room])
                guard invite?.room == room else { return }
                if missing.contains(room) { invite?.state = .missing }
                else if let g = found.first { invite?.state = .found(g) }
                else { invite?.state = .unknown }
            } catch {
                guard invite?.room == room else { return }
                invite?.state = .unknown
            }
        }
    }

    /// Sits down in the invited game (or watches it, if it's full or over).
    func acceptInvite() {
        guard let room = invite?.room, needName() else { return }
        invite = nil
        open(room)
    }

    func declineInvite() {
        invite = nil
        lobbyError = nil
    }

    // MARK: Foreground and background

    func setForeground(_ isForeground: Bool) {
        foreground = isForeground
        session?.connection.setForeground(isForeground)
        if isForeground && session == nil { Task { await refreshGames(); await refreshFriends() } }
    }

    // MARK: Your games

    func remember(_ s: GameState) {
        var g = GameSummary(s)
        g.touched = Date().timeIntervalSince1970 * 1000
        upsert(g)
    }

    // MARK: History

    /// Saves a finished game with its moves and chat.
    func record(_ s: GameState, chat: [ChatMessage]) {
        if let g = PastGame(s, chat: chat) { keep([g]) }
    }

    private func keep(_ finished: [PastGame]) {
        var list = history
        for g in finished { History.add(g, to: &list) }
        guard list != history else { return }
        history = list
        History.save(list)
    }

    /// The server's room still shows this game (not expired, no rematch since).
    func stillOpen(_ g: PastGame) -> Bool {
        games.contains { $0.room == g.room && $0.phase == "done" && $0.moveNumber == g.moveNumber }
    }

    func delete(_ g: PastGame) {
        // Also drop it from the games list, or the next refresh would bring it back.
        if stillOpen(g) { forget(g.room) }
        history.removeAll { $0.id == g.id }
        History.save(history)
    }

    /// What the lobby shows: live games, and ones that finished in the last day.
    var lobbyGames: [GameSummary] {
        let dayAgo = (Date().timeIntervalSince1970 - 86_400) * 1000
        return sortedGames.filter { g in
            guard g.phase == "done" else { return true }
            let ended = PastGame(g).flatMap { p in history.first { $0.isSame(as: p) }?.ended }
            return (ended ?? g.touched) > dayAgo
        }
    }

    private func upsert(_ g: GameSummary) {
        if let i = games.firstIndex(where: { $0.room == g.room }) {
            var merged = g
            if merged.title == nil { merged.title = games[i].title }
            games[i] = merged
        } else {
            games.insert(g, at: 0)
        }
        Prefs.games = games
    }

    func forget(_ room: String) {
        games.removeAll { $0.room == room }
        Prefs.games = games
    }

    var sortedGames: [GameSummary] {
        games.sorted { a, b in a.rank != b.rank ? a.rank < b.rank : a.touched > b.touched }
    }

    func refreshGames() async {
        guard !games.isEmpty, !refreshing else { return }
        refreshing = true
        defer { refreshing = false }
        do {
            let (fresh, missing) = try await API.games(id: id, rooms: games.map(\.room))
            for f in fresh { upsert(f) }
            keep(fresh.compactMap { PastGame($0) })
            keep(games.filter { missing.contains($0.room) }.compactMap(PastGame.init(expired:)))
            games.removeAll { missing.contains($0.room) }
            Prefs.games = games
        } catch {}
    }

    // MARK: Moving games between devices

    func makeTransferCode() async throws -> String {
        try await API.makeTransferCode(id: id, name: name, rooms: games.map(\.room))
    }

    /// Becomes the player from another device: their id, name and games.
    func claim(_ code: String) async throws {
        let r = try await API.claim(code: code)
        Identity.replace(with: r.id)
        if let n = r.name, !n.isEmpty { name = n; Prefs.name = n }
        for room in r.rooms where !games.contains(where: { $0.room == room }) { games.append(GameSummary(room: room)) }
        Prefs.games = games
        await refreshGames()
        friends = []
        await refreshFriends()
        Push.shared.registerAgain()
    }
}

/// Someone you've played. `friend` is the server's handle for them, not their player id.
struct Friend: Decodable, Identifiable, Equatable {
    var friend: String
    var name: String
    /// They have notifications on, so a challenge reaches them without a link.
    var reachable: Bool
    var id: String { friend }
}

struct Challenge: Decodable {
    var room: String
}

/// A game someone sent us a link to, and what the server says about it.
struct Invite: Equatable {
    enum State: Equatable { case loading, found(GameSummary), missing, unknown }
    var room: String
    var state: State = .loading

    /// Who sent it: the one player already sitting down.
    var host: String? { if case .found(let g) = state { g.title } else { nil } }
    var game: GameSummary? { if case .found(let g) = state { g } else { nil } }
    /// Open for us to sit down: nobody has taken the second seat yet.
    var seatOpen: Bool { game.map { $0.phase == "waiting" && $0.vsBot == nil } ?? true }
}
