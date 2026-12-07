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
    /// A game someone invited us to before we had a name: shown in the lobby's code field.
    var invitedRoom: String?
    var busy = false

    @ObservationIgnored private var refreshing = false
    @ObservationIgnored private(set) var foreground = true

    var id: String { Identity.id }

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
        guard needName() else { invitedRoom = room; return }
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

    /// Back to the lobby. The seat is kept and the game stays in "Your games".
    func leaveGame() {
        session?.leave()
        session = nil
        Task { await refreshGames() }
    }

    /// The server said this game doesn't exist.
    func gameVanished(_ room: String, message: String) {
        forget(room)
        session?.leave()
        session = nil
        lobbyError = message
    }

    // MARK: Links and notifications

    /// An invite link (https://branchesthreads.com/go/?r=ABCD), or a gotime:// link.
    func handle(url: URL) {
        guard let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems,
              let r = items.first(where: { $0.name == "r" })?.value else { return }
        let room = r.uppercased().filter { $0.isLetter }
        guard room.count == 4 else { return }
        if Prefs.name.isEmpty {
            invitedRoom = room
            leaveGame()
            lobbyError = "You’ve been invited to game \(room) — enter your name and tap Join."
        } else {
            open(room)
        }
    }

    // MARK: Foreground and background

    func setForeground(_ isForeground: Bool) {
        foreground = isForeground
        session?.connection.setForeground(isForeground)
        if isForeground && session == nil { Task { await refreshGames() } }
    }

    // MARK: Your games

    func remember(_ s: GameState) {
        var g = GameSummary(s)
        g.touched = Date().timeIntervalSince1970 * 1000
        upsert(g)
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
        Push.shared.registerAgain()
    }
}
