import Foundation
import Observation
import UIKit
import UserNotifications

/// Push notifications: asks once, registers the device token with the server on every launch (tokens change),
/// opens the right game when one is tapped, and stays quiet for the game already on screen.
@MainActor @Observable
final class Push: NSObject {
    static let shared = Push()

    private(set) var status: UNAuthorizationStatus = .notDetermined
    private(set) var token: String?
    @ObservationIgnored weak var app: AppModel?
    @ObservationIgnored private var asked = UserDefaults.standard.bool(forKey: "askedForAlerts")

    /// Debug builds run from Xcode get tokens from Apple's sandbox.
    static var sandbox: Bool {
        #if DEBUG
        true
        #else
        false
        #endif
    }

    func launched() {
        UNUserNotificationCenter.current().delegate = self
        Task { await refresh() }
    }

    func refresh() async {
        status = await UNUserNotificationCenter.current().notificationSettings().authorizationStatus
        if status == .authorized || status == .provisional || status == .ephemeral {
            UIApplication.shared.registerForRemoteNotifications()
        }
    }

    /// Asks for permission (from a tap, or the first time you sit down in a game with a friend).
    func request() async {
        asked = true
        UserDefaults.standard.set(true, forKey: "askedForAlerts")
        let granted = (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge])) ?? false
        await refresh()
        if granted { Haptics.good() }
    }

    /// The first game against a person is the moment alerts make sense.
    func offerIfFirstTime() {
        guard !asked, status == .notDetermined else { return }
        Task { await request() }
    }

    func registered(_ deviceToken: Data) {
        token = deviceToken.map { String(format: "%02x", $0) }.joined()
        send()
    }

    /// Sends the token to the server again (after a transfer code changes who we are).
    func registerAgain() { send() }

    private func send() {
        guard let token else { return }
        let id = Identity.id
        Task {
            try? await API.registerPush(id: id, token: token, sandbox: Push.sandbox)
            #if DEBUG
            await Push.saveStatus(id: id)
            #endif
        }
    }

    #if DEBUG
    /// Debug builds keep the server's push status for this player in Documents/push-status.json,
    /// so it can be copied off the phone (devicectl) without the id itself leaving it.
    static func saveStatus(id: String) async {
        var req = URLRequest(url: Server.api.appendingPathComponent("push/status"))
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["id": id])
        guard let (data, _) = try? await URLSession.shared.data(for: req),
              let dir = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first else { return }
        try? data.write(to: dir.appendingPathComponent("push-status.json"))
    }
    #endif

    func openSettings() {
        if let url = URL(string: UIApplication.openNotificationSettingsURLString) { UIApplication.shared.open(url) }
    }
}

extension Push: UNUserNotificationCenterDelegate {
    /// In the foreground: no banner for the game you're looking at (a push can cross with coming back).
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        let room = notification.request.content.userInfo["room"] as? String
        let showing = await MainActor.run { Push.shared.app?.session?.room }
        return room != nil && room == showing ? [] : [.banner, .list, .sound]
    }

    /// Tapped: open that game.
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        guard let room = response.notification.request.content.userInfo["room"] as? String else { return }
        await MainActor.run { Push.shared.app?.open(room) }
    }
}

final class AppDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        MainActor.assumeIsolated { Push.shared.launched() }
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        MainActor.assumeIsolated { Push.shared.registered(deviceToken) }
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {}
}
