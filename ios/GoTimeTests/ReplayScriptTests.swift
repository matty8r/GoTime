import AVFoundation
import XCTest
@testable import GoTime

final class ReplayScriptTests: XCTestCase {
    /// The 3×3 game from ReplayTests: Black (1,0), White (0,0), Black (0,1) captures, White passes.
    private let moves = [[1, 0, 1], [0, 0, 2], [0, 1, 1], [-1, -1, 2]]
    private var finalBoard: [Int] { var b = [Int](repeating: 0, count: 9); b[1] = 1; b[3] = 1; return b }

    private func message(_ id: Int, _ text: String, move: Int?, game: Int? = 1, system: Bool = false, from: String = "Ann", color: Int = 1) -> ChatMessage {
        var json: [String: Any] = ["id": id, "ts": 1000 + id, "from": from, "color": color, "text": text, "system": system]
        if let move { json["move"] = move }
        if let game { json["game"] = game }
        return try! JSONDecoder().decode(ChatMessage.self, from: JSONSerialization.data(withJSONObject: json))
    }

    func testTimings() {
        XCTAssertEqual(ReplayScript.seconds(for: "gg"), 2, accuracy: 0.1)
        XCTAssertEqual(ReplayScript.seconds(for: String(repeating: "a", count: 45)), 3.5, accuracy: 0.01)
        XCTAssertEqual(ReplayScript.seconds(for: String(repeating: "a", count: 300)), 5)
    }

    func testMovesAndChatInOrder() throws {
        let r = try XCTUnwrap(Replay(size: 3, moves: moves, finalBoard: finalBoard))
        let chat = [
            message(1, "Ann sits down as Black.", move: 0, system: true),
            message(2, "good luck!", move: 0),
            message(3, "Bold.", move: 2, from: "Bo", color: 2),
            message(4, "gotcha", move: 3),
            message(5, "from the last game", move: 1, game: 0),
            message(6, "untagged (older server)", move: nil, game: nil),
            message(7, "gg", move: 4, from: "Bo", color: 2),
        ]
        let s = ReplayScript(replay: r, chat: chat, game: 1)
        let kinds = s.beats.map { b -> String in
            switch b.kind {
            case .title: return "T"
            case .move: return "m\(b.position)"
            case .chat: return "c:\(b.message!.text)"
            case .finalBoard: return "F"
            case .result: return "R"
            }
        }
        XCTAssertEqual(kinds, ["T", "c:good luck!", "m1", "m2", "c:Bold.", "m3", "c:gotcha", "m4", "c:gg", "F", "R"])
        XCTAssertEqual(s.beats.first { $0.kind == .chat }?.position, 0)
        let talk = ["good luck!", "Bold.", "gotcha", "gg"].map(ReplayScript.seconds(for:)).reduce(0, +)
        XCTAssertEqual(s.duration, 1.6 + 4 * 0.25 + talk + 0.8 + 3.5, accuracy: 0.001)
    }

    func testWithoutAGameNumberUsesTheLatestGame() {
        let chat = [message(1, "old", move: 1, game: 1), message(2, "new", move: 1, game: 2)]
        XCTAssertEqual(ReplayScript.messages(chat, game: nil, moves: 4).map(\.text), ["new"])
        XCTAssertEqual(ReplayScript.messages([message(3, "no game field", move: 2, game: nil)], game: nil, moves: 4).map(\.text), ["no game field"])
    }

    /// Renders every frame and writes the movie; it should last as long as the script. The chat frame is attached.
    func testMovieMatchesTheScript() async throws {
        let r = try XCTUnwrap(Replay(size: 3, moves: moves, finalBoard: finalBoard))
        let json = #"{"t":"state","room":"ABCD","size":3,"komi":6.5,"board":[0,1,0,1,0,0,0,0,0],"phase":"done","moves":[[1,0,1],[0,0,2],[0,1,1],[-1,-1,2]],"players":{"1":{"name":"Ann"},"2":{"name":"Bo"}},"result":{"winner":1,"reason":"score","black":9,"white":0,"komi":6.5,"margin":2.5}}"#
        guard case .state(let state)? = ServerMessage.decode(Data(json.utf8)) else { return XCTFail("no state") }
        let s = ReplayScript(replay: r, chat: [message(1, "Bold move. Let’s see if it holds up when I come for that corner.", move: 2, from: "Bo", color: 2),
                                                message(2, "gotcha 😏", move: 3, from: "Ann", color: 1)], game: 1)
        let art = ReplayArt(state: state, replay: r)
        let frames = s.beats.map { art.image($0) }
        XCTAssertEqual(frames.first?.size, ReplayArt.size)
        for (n, i) in s.beats.indices.filter({ s.beats[$0].kind == .chat }).enumerated() {
            let a = XCTAttachment(image: frames[i]); a.name = "chat frame \(n + 1)"; a.lifetime = .keepAlways; add(a)
        }
        let a = XCTAttachment(image: frames.last!); a.name = "result frame"; a.lifetime = .keepAlways; add(a)
        let url = try await ReplayMovie.write(frames: frames, script: s, title: "test-replay")
        let duration = try await AVURLAsset(url: url).load(.duration).seconds
        XCTAssertEqual(duration, s.duration, accuracy: 0.1)
        let track = try await AVURLAsset(url: url).loadTracks(withMediaType: .video).first
        let size = try await track?.load(.naturalSize)
        XCTAssertEqual(size, ReplayArt.size)
    }
}
