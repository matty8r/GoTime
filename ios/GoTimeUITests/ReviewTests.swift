import XCTest

/// A finished game (played here over two sockets: a capture, two passes, both accept) opened in the app as a
/// spectator: "Review the game", then scrub back to the capture and forward to the end.
final class ReviewTests: XCTestCase {
    func testReviewAFinishedGame() async throws {
        let room = try await finishedGame()
        let app = await XCUIApplication()
        await MainActor.run {
            app.launchArguments += ["-calm", "YES", "-invite", room]
            app.launch()
        }
        await MainActor.run {
            let watch = app.buttons["Watch game"]
            XCTAssertTrue(watch.waitForExistence(timeout: 10))
            let name = app.textFields["Name"]
            if (name.value as? String ?? "").isEmpty || name.value as? String == "Name" { name.tap(); name.typeText("Viewer") }
            watch.tap()
            let review = app.buttons["Review the game"]
            XCTAssertTrue(review.waitForExistence(timeout: 10))
            shot(app, "1 result card")
            review.tap()
            let label = app.staticTexts["reviewLabel"]
            XCTAssertTrue(label.waitForExistence(timeout: 5))
            XCTAssertTrue(label.label.hasPrefix("Move 5 of 5"), label.label)
            shot(app, "2 review at the end")
            app.buttons["First move"].tap()
            XCTAssertEqual(label.label, "Empty board")
            for _ in 0..<3 { app.buttons["Next move"].tap() }
            XCTAssertTrue(label.label.hasPrefix("Move 3 of 5 · "), label.label)
            XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Reviewing the game'")).firstMatch.exists)
            shot(app, "3 review at the capture")
            app.buttons["Last move"].tap()
            XCTAssertTrue(label.label.hasPrefix("Move 5 of 5"), label.label)

            // The replay: plays on its own, then makes a movie for the share sheet.
            app.buttons["Play replay"].tap()
            let frame = app.images["replayFrame"]
            XCTAssertTrue(frame.waitForExistence(timeout: 10))
            sleep(1)
            shot(app, "4 replay playing")
            app.buttons["Share as a movie"].tap()
            let sheet = app.otherElements["ActivityListView"]
            let appeared = sheet.waitForExistence(timeout: 15) || app.buttons["Save Video"].waitForExistence(timeout: 2)
            shot(app, "5 share sheet")
            XCTAssertTrue(appeared, "share sheet didn't appear")
            app.terminate()     // an open share sheet otherwise keeps the run from finishing
        }
    }

    // MARK: Playing a game straight on the server

    private func finishedGame() async throws -> String {
        var req = URLRequest(url: URL(string: "https://branchesthreads.com/go/api/v1/new")!)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try JSONSerialization.data(withJSONObject: ["size": 9])
        let (data, _) = try await URLSession.shared.data(for: req)
        let room = try XCTUnwrap((try JSONSerialization.jsonObject(with: data) as? [String: Any])?["room"] as? String)

        let black = Seat(room: room, name: "Ann"), white = Seat(room: room, name: "Bo")
        try await black.join(); try await white.join()
        try await black.send(["t": "move", "x": 1, "y": 0])
        try await white.send(["t": "move", "x": 0, "y": 0])
        try await white.send(["t": "chat", "text": "Corner’s mine. Good luck getting it back.", "name": "Bo"])
        try await black.send(["t": "move", "x": 0, "y": 1])      // captures the corner stone
        try await white.send(["t": "pass"])
        try await black.send(["t": "pass"])
        try await white.send(["t": "accept"])
        try await black.send(["t": "accept"])
        black.close(); white.close()
        return room
    }

    private final class Seat {
        let room: String, name: String, id = UUID().uuidString
        let task: URLSessionWebSocketTask
        init(room: String, name: String) {
            self.room = room; self.name = name
            task = URLSession.shared.webSocketTask(with: URL(string: "wss://branchesthreads.com/go/ws?r=\(room)")!)
            task.resume()
        }
        func join() async throws { try await send(["t": "join", "id": id, "name": name, "room": room]) }
        /// Sends, then waits for the state that follows.
        func send(_ m: [String: Any]) async throws {
            let text = String(decoding: try JSONSerialization.data(withJSONObject: m), as: UTF8.self)
            try await task.send(.string(text))
            while true {
                guard case .string(let s) = try await task.receive() else { continue }
                if s.contains("\"t\":\"state\"") || s.contains("\"t\":\"illegal\"") || (m["t"] as? String == "chat" && s.contains("\"t\":\"chat\"")) { break }
            }
            try await Task.sleep(for: .milliseconds(250))
        }
        func close() { task.cancel(with: .normalClosure, reason: nil) }
    }

    @MainActor private func shot(_ app: XCUIApplication, _ name: String) {
        let a = XCTAttachment(screenshot: app.screenshot())
        a.name = name
        a.lifetime = .keepAlways
        add(a)
    }
}
