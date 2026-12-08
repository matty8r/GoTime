import XCTest

/// Someone you've played appears under "A friend", and challenging them opens a game.
/// Needs a local server (`wrangler dev --port 8799`); run with TEST_RUNNER_GOTIME_LOCAL=1.
final class ChallengeTests: XCTestCase {
    private let server = "http://127.0.0.1:8799/go/"

    func testChallengeAFormerOpponent() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["GOTIME_LOCAL"] == "1", "needs a local server")
        let room = try newGame()
        // Sit Pat down first, then the app takes the other seat through the invite screen.
        let pat = URLSession.shared.webSocketTask(with: URL(string: "ws://127.0.0.1:8799/go/ws?r=\(room)")!)
        pat.resume()
        let sat = expectation(description: "Pat sits down")
        pat.send(.string("{\"t\":\"join\",\"id\":\"pat-\(UUID().uuidString)\",\"name\":\"Pat\",\"room\":\"\(room)\"}")) { _ in }
        pat.receive { _ in sat.fulfill() }
        wait(for: [sat], timeout: 10)

        let app = XCUIApplication()
        app.launchArguments += ["-calm", "YES", "-server", server, "-invite", room, "-name", "Tester", "-vsComputer", "NO"]
        app.launch()
        let join = app.buttons["Join game"]
        XCTAssertTrue(join.waitForExistence(timeout: 10))
        join.tap()
        XCTAssertTrue(app.buttons["Pass"].waitForExistence(timeout: 10))
        pat.cancel(with: .goingAway, reason: nil)

        app.terminate()
        app.launchArguments = ["-calm", "YES", "-server", server, "-name", "Tester", "-vsComputer", "NO"]
        app.launch()
        let challenge = app.buttons["Challenge Pat"].firstMatch
        XCTAssertTrue(challenge.waitForExistence(timeout: 10))
        if !challenge.isHittable { app.swipeUp() }
        shot(app, "1 friends")
        challenge.tap()
        // Pat has no notifications, so this is an ordinary new game waiting for a link.
        XCTAssertTrue(app.buttons["Pass"].waitForExistence(timeout: 10))
        sleep(1)
        shot(app, "2 challenged")
    }

    private func newGame() throws -> String {
        var req = URLRequest(url: URL(string: server + "api/v1/new")!)
        req.httpMethod = "POST"
        req.httpBody = try JSONSerialization.data(withJSONObject: ["size": 9])
        let done = expectation(description: "new game")
        var room: String?
        URLSession.shared.dataTask(with: req) { data, _, _ in
            if let data, let o = try? JSONSerialization.jsonObject(with: data) as? [String: Any] { room = o["room"] as? String }
            done.fulfill()
        }.resume()
        wait(for: [done], timeout: 15)
        return try XCTUnwrap(room)
    }

    private func shot(_ app: XCUIApplication, _ name: String) {
        let a = XCTAttachment(screenshot: app.screenshot())
        a.name = name
        a.lifetime = .keepAlways
        add(a)
    }
}
