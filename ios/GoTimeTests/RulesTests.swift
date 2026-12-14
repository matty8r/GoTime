import XCTest
@testable import GoTime

/// The Swift rules must agree with shared/go.js. These numbers come from running go.js itself.
final class RulesTests: XCTestCase {
    let moves = [(2, 2), (3, 2), (3, 3), (4, 3), (2, 4), (3, 4), (1, 3), (2, 3)]
    let goJSHashes = ["ip9q9o-fnbpi5", "rdwsjd-gdws34", "ty65p1-1daspgf", "62kpjr-tvaghy", "1sb7zp3-10jk2mj", "1ji3nff-1vwun6n", "5qfqo6-1mdnl06", "1o3jt11-wozrpp", "9zcztz-1blekrk"]

    func testHashMatchesGoJS() {
        var rules = Rules(size: 9, board: Array(repeating: 0, count: 81))
        XCTAssertEqual(Rules.hash(rules.board), goJSHashes[0])
        for (k, (x, y)) in moves.enumerated() {
            guard case .success(let p) = rules.play(x, y) else { return XCTFail("move \(k) refused") }
            rules.board = p.board; rules.ko = p.ko; rules.turn = 3 - rules.turn; rules.seen.insert(Rules.hash(p.board))
            XCTAssertEqual(Rules.hash(p.board), goJSHashes[k + 1], "after move \(k)")
        }
        // White just captured at D6 (3,3); Black may not retake at once.
        XCTAssertEqual(rules.ko, 30)
        if case .failure(let r) = rules.play(3, 3) { XCTAssertEqual(r.code, "ko") } else { XCTFail("ko retake allowed") }
        let s = rules.score(dead: [])
        XCTAssertEqual(s.black, 3); XCTAssertEqual(s.white, 5)
        XCTAssertEqual(s.winner, 2); XCTAssertEqual(s.margin, 9.5)
    }

    func testOccupiedAndSuicide() {
        // A white stone in the corner with black on both sides: White playing into (0,0) is suicide.
        var b = Array(repeating: 0, count: 81)
        b[1] = 1; b[9] = 1
        let r = Rules(size: 9, board: b, turn: 2)
        if case .failure(let e) = r.play(0, 0) { XCTAssertEqual(e.code, "suicide") } else { XCTFail() }
        if case .failure(let e) = r.play(1, 0) { XCTAssertEqual(e.code, "occupied") } else { XCTFail() }
    }

    func testStateDecodes() throws {
        let json = """
        {"t":"state","room":"ABCD","size":9,"komi":6.5,"board":[0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],"turn":1,"captures":[0,3,2],
         "ko":-1,"passes":0,"moveNumber":0,"lastMove":null,"seen":[],"phase":"waiting","dead":[],"accepts":[],"rematch":[],
         "result":null,"players":{"1":{"name":"Matt","online":true},"2":null},"watchers":0,"you":1,"bot":null,"later":"ignored"}
        """
        guard case .state(let s) = ServerMessage.decode(Data(json.utf8)) else { return XCTFail("no state") }
        XCTAssertEqual(s.room, "ABCD"); XCTAssertEqual(s.captures[1], 3); XCTAssertEqual(s.captures[2], 2); XCTAssertEqual(s.players[1]?.name, "Matt")
        XCTAssertNil(s.players[2]); XCTAssertEqual(s.phase, .waiting); XCTAssertEqual(s.komi, 6.5)
    }
}

final class ReplayTests: XCTestCase {
    /// On 3×3: Black (1,0), White (0,0), Black (0,1) captures the white corner stone, White passes.
    func testReplayWithCapture() throws {
        let moves = [[1, 0, 1], [0, 0, 2], [0, 1, 1], [-1, -1, 2]]
        var final = [Int](repeating: 0, count: 9)
        final[1] = 1; final[3] = 1
        let r = try XCTUnwrap(Replay(size: 3, moves: moves, finalBoard: final))
        XCTAssertEqual(r.count, 4)
        XCTAssertEqual(r.positions[0].board, [Int](repeating: 0, count: 9))
        XCTAssertEqual(r.positions[2].board[0], 2)
        XCTAssertNotEqual(r.positions[3].board, r.positions[2].board)
        XCTAssertEqual(r.positions[3].board[0], 0)                            // captured
        XCTAssertEqual(r.positions[2].captures.black, 0)
        XCTAssertEqual(r.positions[3].captures.black, 1)
        XCTAssertEqual(r.positions[3].lastMove?.captured, [0])
        XCTAssertEqual(r.positions[4].board, r.positions[3].board)            // a pass changes nothing
        let name = { (c: Int) in c == 1 ? "Ann" : "Bo" }
        XCTAssertEqual(r.label(0, name: name), "Empty board")
        XCTAssertEqual(r.label(1, name: name), "Move 1 of 4 · Ann played \(Rules.coord(3, 1, 0))")
        XCTAssertEqual(r.label(4, name: name), "Move 4 of 4 · Bo passed")
    }

    /// A record that doesn't reach the final board (an older game) gives no replay, so no scrubber.
    func testPartialRecordIsRejected() {
        var final = [Int](repeating: 0, count: 9)
        final[1] = 1; final[3] = 1; final[8] = 2
        XCTAssertNil(Replay(size: 3, moves: [[1, 0, 1], [0, 0, 2], [0, 1, 1]], finalBoard: final))
    }

    func testDoneStateDecodesMoves() throws {
        let json = #"{"t":"state","room":"ABCD","size":3,"board":[0,1,0,1,0,0,0,0,0],"phase":"done","moves":[[1,0,1],[0,0,2],[0,1,1],[-1,-1,2]]}"#
        guard case .state(let s)? = ServerMessage.decode(Data(json.utf8)) else { return XCTFail("no state") }
        XCTAssertEqual(s.moves?.count, 4)
        XCTAssertNotNil(Replay(size: s.size, moves: s.moves ?? [], finalBoard: s.board))
    }

    func testNudgedDecodes() {
        guard case .nudged(let sent, let reason)? = ServerMessage.decode(Data(#"{"t":"nudged","sent":false,"reason":"noPush"}"#.utf8)) else { return XCTFail() }
        XCTAssertFalse(sent); XCTAssertEqual(reason, "noPush")
        guard case .nudged(true, nil)? = ServerMessage.decode(Data(#"{"t":"nudged","sent":true}"#.utf8)) else { return XCTFail() }
    }
}
