import XCTest
@testable import GoTime

final class HistoryTests: XCTestCase {
    private func state(game: Int = 1) throws -> GameState {
        let json = #"{"t":"state","room":"ABCD","size":3,"komi":6.5,"board":[0,1,0,1,0,0,0,0,0],"phase":"done","moveNumber":4,"you":2,"game":\#(game),"moves":[[1,0,1],[0,0,2],[0,1,1],[-1,-1,2]],"players":{"1":{"name":"Ann"},"2":{"name":"Bo"}},"result":{"winner":1,"reason":"score","black":9,"white":0,"komi":6.5,"margin":2.5}}"#
        return try JSONDecoder().decode(GameState.self, from: Data(json.utf8))
    }

    private var summary: GameSummary {
        GameSummary(room: "ABCD", size: 3, phase: "done", you: 2, moveNumber: 4, opponent: "Ann", winner: 1, touched: 1000)
    }

    func testTheReplaySurvivesSaving() throws {
        let chat = try JSONDecoder().decode([ChatMessage].self, from: Data(#"[{"id":1,"ts":1,"from":"Ann","color":1,"text":"gg","cid":"secret-id","move":4,"game":1}]"#.utf8))
        let past = try XCTUnwrap(PastGame(state(), chat: chat))
        let data = try JSONEncoder().encode(past)
        XCTAssertFalse(String(decoding: data, as: UTF8.self).contains("secret-id"))
        let r = try XCTUnwrap(JSONDecoder().decode(PastGame.self, from: data).replay)
        XCTAssertEqual(r.replay.count, 4)
        XCTAssertEqual(r.state.name(1), "Ann")
        XCTAssertEqual(r.state.result?.margin, 2.5)
        XCTAssertEqual(r.chat.map(\.text), ["gg"])
        XCTAssertEqual(past.outcome, "Lost by 2.5")
    }

    func testTheSameGameIsKeptOnceAndRematchesSeparately() throws {
        var list: [PastGame] = []
        History.add(try XCTUnwrap(PastGame(summary)), to: &list)
        History.add(try XCTUnwrap(PastGame(state(), chat: [])), to: &list)
        XCTAssertEqual(list.count, 1)
        XCTAssertNotNil(list[0].record)
        XCTAssertEqual(list[0].ended, 1000, "keeps when we first heard it ended")
        History.add(try XCTUnwrap(PastGame(summary)), to: &list)
        XCTAssertNotNil(list[0].record, "a later list refresh doesn't lose the moves")
        History.add(try XCTUnwrap(PastGame(state(game: 2), chat: [])), to: &list)
        XCTAssertEqual(list.count, 2)
    }

    func testUnfinishedAndWatchedGamesAreLeftOut() {
        XCTAssertNil(PastGame(GameSummary(room: "ABCD", phase: "play", you: 1)))
        XCTAssertNil(PastGame(GameSummary(room: "ABCD", phase: "done", you: 0)))
    }

    func testAGameInPlayTheServerForgotIsKeptAsExpired() throws {
        let g = try XCTUnwrap(PastGame(expired: GameSummary(room: "WXYZ", size: 19, phase: "play", you: 1, moveNumber: 40, opponent: "Theron", touched: 5000)))
        XCTAssertEqual(g.outcome, "Expired before it finished")
        XCTAssertFalse(g.won)
        XCTAssertNil(g.replay)
        XCTAssertNil(PastGame(expired: GameSummary(room: "WXYZ", phase: "waiting", you: 1)), "nobody joined: nothing to keep")
        XCTAssertNil(PastGame(expired: GameSummary(room: "WXYZ", phase: "play", you: 0, opponent: "Ann")), "only watching")
    }
}
