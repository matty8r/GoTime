import Foundation
import Security

/// The player's id: a random string that *is* the identity (it owns their seats, game list and push
/// registrations), so it lives in the Keychain, not in UserDefaults.
enum Identity {
    private static let service = "com.matty8r.gotime"
    private static let account = "player-id"

    static var id: String {
        if let existing = read() { return existing }
        let fresh = UUID().uuidString.lowercased()
        write(fresh)
        return fresh
    }

    /// Takes over another device's id (a transfer code).
    static func replace(with id: String) { write(id) }

    private static func read() -> String? {
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
                                kSecAttrAccount as String: account, kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne]
        var out: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let data = out as? Data,
              let s = String(data: data, encoding: .utf8), s.count >= 8 else { return nil }
        return s
    }

    private static func write(_ value: String) {
        let base: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
                                   kSecAttrAccount as String: account]
        SecItemDelete(base as CFDictionary)
        var add = base
        add[kSecValueData as String] = Data(value.utf8)
        add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
        SecItemAdd(add as CFDictionary, nil)
    }
}

/// Small preferences that aren't secret.
enum Prefs {
    private static let d = UserDefaults.standard
    static var name: String { get { d.string(forKey: "name") ?? "" } set { d.set(newValue, forKey: "name") } }
    static var sound: Bool { get { d.object(forKey: "sound") as? Bool ?? true } set { d.set(newValue, forKey: "sound") } }
    static var size: Int { get { d.object(forKey: "size") as? Int ?? 19 } set { d.set(newValue, forKey: "size") } }
    static var vsComputer: Bool { get { d.bool(forKey: "vsComputer") } set { d.set(newValue, forKey: "vsComputer") } }
    static var botLevel: String { get { d.string(forKey: "botLevel") ?? "basic" } set { d.set(newValue, forKey: "botLevel") } }
    static var botColor: Int { get { d.object(forKey: "botColor") as? Int ?? 1 } set { d.set(newValue, forKey: "botColor") } }

    static var seenChallenges: [String] {
        get { d.stringArray(forKey: "seenChallenges") ?? [] }
        set { d.set(Array(newValue.suffix(30)), forKey: "seenChallenges") }
    }

    static var games: [GameSummary] {
        get { (d.data(forKey: "games")).flatMap { try? JSONDecoder().decode([GameSummary].self, from: $0) } ?? [] }
        set { d.set(try? JSONEncoder().encode(Array(newValue.prefix(30))), forKey: "games") }
    }
}
