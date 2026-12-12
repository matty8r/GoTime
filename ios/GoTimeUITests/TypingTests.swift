import XCTest

/// While the reply field has the keyboard, a tap on the board only puts the keyboard away: no ghost, no move.
final class TypingTests: XCTestCase {
    func testTapOnBoardWhileTypingOnlyClosesTheKeyboard() throws {
        let app = XCUIApplication()
        app.launchArguments += ["-calm", "YES", "-name", "Tester", "-vsComputer", "YES"]
        app.launch()

        let start = app.buttons["Start playing"]
        XCTAssertTrue(start.waitForExistence(timeout: 5))
        start.tap()
        XCTAssertTrue(app.buttons["Pass"].waitForExistence(timeout: 10))

        let board = app.otherElements.matching(NSPredicate(format: "label CONTAINS ' by ' AND label CONTAINS 'board'")).firstMatch
        XCTAssertTrue(board.waitForExistence(timeout: 5))
        let place = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Place ' AND NOT label == 'Place stone'")).firstMatch

        let reply = app.textFields["Reply…"]
        XCTAssertTrue(reply.waitForExistence(timeout: 5))
        reply.tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 3))

        // First tap: keyboard goes, nothing aimed.
        board.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 3), "the tap closes the keyboard")
        XCTAssertFalse(place.waitForExistence(timeout: 1), "and aims nothing")
        attach(app, "after tap while typing")

        // Second tap: aims as usual.
        board.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.6)).tap()
        XCTAssertTrue(place.waitForExistence(timeout: 3), "a tap after the keyboard is gone aims a stone")
        attach(app, "aiming after")
    }

    private func attach(_ app: XCUIApplication, _ name: String) {
        let a = XCTAttachment(screenshot: app.screenshot()); a.name = name; a.lifetime = .keepAlways; add(a)
    }
}
