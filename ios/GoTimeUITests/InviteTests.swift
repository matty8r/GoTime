import XCTest

/// Opening an invite link shows its own screen, and Join sits you down in that game.
final class InviteTests: XCTestCase {
    func testInviteScreen() throws {
        let room = try newFriendGame()
        let app = XCUIApplication()
        app.launchArguments += ["-calm", "YES", "-invite", room]
        app.launch()

        let join = app.buttons["Join game"]
        XCTAssertTrue(join.waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["Create game & invite"].exists)
        shot(app, "1 invite")

        let name = app.textFields["Name"]
        name.tap()
        if let v = name.value as? String, !v.isEmpty, v != "Name" { name.clearAndType("") }
        name.typeText("Guest")
        join.tap()
        XCTAssertTrue(app.buttons["Pass"].waitForExistence(timeout: 10))
        sleep(1)
        shot(app, "2 joined")
    }

    func testMissingGame() {
        let app = XCUIApplication()
        app.launchArguments += ["-calm", "YES", "-invite", "QQQQ"]
        app.launch()
        XCTAssertTrue(app.buttons["Back to GoTime"].waitForExistence(timeout: 10))
        shot(app, "3 missing")
        app.buttons["Back to GoTime"].tap()
        XCTAssertTrue(app.staticTexts["GoTime"].waitForExistence(timeout: 5))
    }

    /// A 9×9 game with nobody in it yet, made straight on the server.
    private func newFriendGame() throws -> String {
        var req = URLRequest(url: URL(string: "https://branchesthreads.com/go/api/v1/new")!)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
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

extension XCUIElement {
    func clearAndType(_ text: String) {
        guard let v = value as? String else { return }
        typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: v.count) + text)
    }
}
