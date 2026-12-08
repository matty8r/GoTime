import XCTest

/// A finished game moves into History, replays from there, and can only be deleted there.
/// Needs a local server (`wrangler dev --port 8799`); run with TEST_RUNNER_GOTIME_LOCAL=1.
final class HistoryUITests: XCTestCase {
    private let server = "http://127.0.0.1:8799/go/"

    func testFinishedGameInHistory() async throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["GOTIME_LOCAL"] == "1", "needs a local server")
        var req = URLRequest(url: URL(string: server + "api/v1/new")!)
        req.httpMethod = "POST"
        req.httpBody = try JSONSerialization.data(withJSONObject: ["size": 9])
        let (data, _) = try await URLSession.shared.data(for: req)
        let room = try XCTUnwrap((try JSONSerialization.jsonObject(with: data) as? [String: Any])?["room"] as? String)
        let opponent = "Hal\(Int.random(in: 1000...9999))"
        let socket = URLSession.shared.webSocketTask(with: URL(string: "ws://127.0.0.1:8799/go/ws?r=\(room)")!)
        socket.resume()
        func send(_ text: String) async throws {
            try await socket.send(.string(text))
            try await Task.sleep(for: .milliseconds(500))
        }
        try await send("{\"t\":\"join\",\"id\":\"hal-\(UUID().uuidString)\",\"name\":\"\(opponent)\",\"room\":\"\(room)\"}")

        let app = await XCUIApplication()
        await MainActor.run {
            app.launchArguments += ["-calm", "YES", "-server", server, "-invite", room, "-name", "Tester"]
            app.launch()
            XCTAssertTrue(app.buttons["Join game"].waitForExistence(timeout: 10))
            app.buttons["Join game"].tap()
            XCTAssertTrue(app.buttons["Pass"].waitForExistence(timeout: 10))
        }
        try await send("{\"t\":\"move\",\"x\":4,\"y\":4}")
        try await send("{\"t\":\"resign\"}")

        await MainActor.run {
            XCTAssertTrue(app.buttons["Review the game"].waitForExistence(timeout: 10))
            app.terminate()
            app.launchArguments = ["-calm", "YES", "-server", server, "-name", "Tester"]
            app.launch()
            let history = app.buttons["Game history"]
            XCTAssertTrue(history.waitForExistence(timeout: 10))
            shot(app, "1 lobby")
            XCTAssertFalse(app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Remove '")).firstMatch.exists)
            for _ in 0..<6 where !history.isHittable { app.swipeUp() }
            history.tap()
            // The lobby row behind the sheet names them too; only History says how it ended.
            let row = app.buttons.matching(NSPredicate(format: "label CONTAINS %@ AND label CONTAINS %@", opponent, "resignation")).firstMatch
            XCTAssertTrue(app.navigationBars["History"].waitForExistence(timeout: 5))
            XCTAssertTrue(row.waitForExistence(timeout: 5))
            shot(app, "2 history")
            row.tap()
            XCTAssertTrue(app.images["replayFrame"].waitForExistence(timeout: 10))
            shot(app, "3 replay from history")
            app.buttons["Done"].tap()
            XCTAssertTrue(row.waitForExistence(timeout: 5))
            row.swipeLeft()
            app.buttons["Delete"].firstMatch.tap()
            let confirm = app.buttons["Delete game"]
            XCTAssertTrue(confirm.waitForExistence(timeout: 5))
            shot(app, "4 confirm delete")
            confirm.tap()
            XCTAssertTrue(row.waitForNonExistence(timeout: 5))
            app.buttons["Close history"].tap()
        }
        socket.cancel(with: .normalClosure, reason: nil)
    }

    @MainActor private func shot(_ app: XCUIApplication, _ name: String) {
        let a = XCTAttachment(screenshot: app.screenshot())
        a.name = name
        a.lifetime = .keepAlways
        add(a)
    }
}
