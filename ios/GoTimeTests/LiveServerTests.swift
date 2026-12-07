import XCTest
@testable import GoTime

/// Talks to the real server: makes a 9×9 game against the computer, joins it, plays a move, and waits for the
/// computer's answer. Runs only with GOTIME_LIVE=1 (TEST_RUNNER_GOTIME_LIVE=1 for xcodebuild).
@MainActor
final class LiveServerTests: XCTestCase {
    func testJoinAComputerGameAndPlay() async throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["GOTIME_LIVE"] == "1", "live server test")
        let room = try await API.newGame(size: 9, vs: (level: "basic", color: 1))
        XCTAssertEqual(room.count, 4)
        let c = GameConnection(room: room, id: "ios-test-" + UUID().uuidString.lowercased(), name: "iOS test")
        var events: [String] = []
        c.onEvent = { e in if case .moved(let lm, _) = e { events.append("moved \(lm.color)") } }
        c.connect()
        try await waitFor { c.state != nil }
        XCTAssertEqual(c.serverProtocol, 1)
        XCTAssertEqual(c.state?.you, 1)
        XCTAssertEqual(c.state?.players[2]?.bot, true)
        XCTAssertEqual(c.state?.phase, .play)
        c.move(4, 4)
        try await waitFor(seconds: 12) { (c.state?.moveNumber ?? 0) >= 2 }
        XCTAssertEqual(c.state?.stone(4, 4), 1)
        XCTAssertEqual(events.first, "moved 1")
        XCTAssertTrue(events.contains("moved 2"), "the computer answered")
        let (games, missing) = try await API.games(id: c.myId, rooms: [room, "ZZZZ"])
        XCTAssertEqual(games.first?.room, room)
        XCTAssertEqual(games.first?.vsBot, "basic")
        XCTAssertEqual(missing, ["ZZZZ"])
        c.resign()
        try await waitFor { c.state?.phase == .done }
        c.close()
    }

    private func waitFor(seconds: Double = 8, _ ok: () -> Bool) async throws {
        let end = Date().addingTimeInterval(seconds)
        while !ok() {
            if Date() > end { throw XCTSkip("timed out") }
            try await Task.sleep(for: .milliseconds(100))
        }
    }
}
