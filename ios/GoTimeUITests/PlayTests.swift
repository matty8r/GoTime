import XCTest

/// Plays a short game against the computer on the real server, with screenshots attached at each step.
final class PlayTests: XCTestCase {
    func testPlayAComputerGame() throws {
        let app = XCUIApplication()
        app.launchArguments += ["-calm", "YES"]
        app.launch()
        shot(app, "1 lobby")

        let name = app.textFields["Name"]
        XCTAssertTrue(name.waitForExistence(timeout: 5))
        name.tap()
        name.typeText("Tester\n")
        button(app, "The computer").tap()
        button(app, "9×9").tap()
        shot(app, "2 new game vs computer")
        app.buttons["Start playing"].tap()

        let pass = app.buttons["Pass"]
        XCTAssertTrue(pass.waitForExistence(timeout: 10))
        sleep(1)
        shot(app, "3 game")

        // Aim at the middle of the board (a lifted touch aims about two points higher), then tap the ghost.
        let board = app.otherElements.matching(NSPredicate(format: "label BEGINSWITH '9 by 9 board'")).firstMatch
        XCTAssertTrue(board.waitForExistence(timeout: 5))
        board.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.7)).tap()
        sleep(1)
        shot(app, "4 aiming")
        let place = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Place '")).firstMatch
        XCTAssertTrue(place.waitForExistence(timeout: 3))
        place.tap()
        sleep(4)
        shot(app, "5 after the computer's reply")

        button(app, "Chat").tap()
        sleep(1)
        shot(app, "6 chat")
    }

    private func button(_ app: XCUIApplication, _ prefix: String) -> XCUIElement {
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", prefix)).firstMatch
    }

    private func shot(_ app: XCUIApplication, _ name: String) {
        let a = XCTAttachment(screenshot: app.screenshot())
        a.name = name
        a.lifetime = .keepAlways
        add(a)
    }
}
