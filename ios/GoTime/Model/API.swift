import Foundation

/// The HTTP half of the protocol. Bodies are JSON; errors come back as `{ error }` with a 4xx status.
enum API {
    struct Failure: LocalizedError {
        var message: String
        var errorDescription: String? { message }
    }

    private struct ErrorBody: Decodable { var error: String? }

    static func post<T: Decodable>(_ path: String, _ body: [String: Any], as: T.Type = T.self) async throws -> T {
        var req = URLRequest(url: Server.api.appending(path: path))
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try JSONSerialization.data(withJSONObject: body)
        req.timeoutInterval = 15
        let (data, response) = try await URLSession.shared.data(for: req)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            throw Failure(message: (try? JSONDecoder().decode(ErrorBody.self, from: data))?.error ?? "The server said \(status).")
        }
        return try JSONDecoder().decode(T.self, from: data)
    }

    /// Makes a game; with `vs`, against the computer. Returns its code.
    static func newGame(size: Int, vs: (level: String, color: Int)?) async throws -> String {
        struct R: Decodable { var room: String }
        var body: [String: Any] = ["size": size]
        if let vs { body["vs"] = ["level": vs.level, "color": vs.color] }
        return try await post("new", body, as: R.self).room
    }

    static func games(id: String, rooms: [String]) async throws -> (games: [GameSummary], missing: [String]) {
        struct R: Decodable { var games: [GameSummary]; var missing: [String]? }
        let r = try await post("games", ["id": id, "rooms": Array(rooms.prefix(30))], as: R.self)
        return (r.games, r.missing ?? [])
    }

    static func friends(id: String) async throws -> (friends: [Friend], challenges: [Challenge]) {
        struct R: Decodable { var friends: [Friend]; var challenges: [Challenge] }
        let r = try await post("friends", ["id": id], as: R.self)
        return (r.friends, r.challenges)
    }

    /// A new game against someone you've played. `sent` is false when they couldn't be notified.
    static func challenge(id: String, name: String, friend: String, size: Int) async throws -> (room: String, sent: Bool) {
        struct R: Decodable { var room: String; var sent: Bool }
        let r = try await post("challenge", ["id": id, "name": name, "friend": friend, "size": size], as: R.self)
        return (r.room, r.sent)
    }

    static func makeTransferCode(id: String, name: String, rooms: [String]) async throws -> String {
        struct R: Decodable { var code: String }
        return try await post("transfer", ["id": id, "name": name, "rooms": rooms], as: R.self).code
    }

    static func claim(code: String) async throws -> (id: String, name: String?, rooms: [String]) {
        struct R: Decodable { var id: String; var name: String?; var rooms: [String]? }
        let r = try await post("claim", ["code": code], as: R.self)
        return (r.id, r.name, r.rooms ?? [])
    }

    struct Ok: Decodable { var ok: Bool? }

    static func registerPush(id: String, token: String, sandbox: Bool) async throws {
        _ = try await post("push/register", ["id": id, "kind": "apns", "token": token, "sandbox": sandbox], as: Ok.self)
    }

    static func unregisterPush(id: String, token: String) async throws {
        _ = try await post("push/unregister", ["id": id, "kind": "apns", "token": token], as: Ok.self)
    }
}
