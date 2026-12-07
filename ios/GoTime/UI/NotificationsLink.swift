import SwiftUI
import UserNotifications

/// The lobby's alerts link: turn on "your move" alerts, see that they're on, or how to unblock them.
struct NotificationsLink: View {
    @State private var push = Push.shared

    var body: some View {
        switch push.status {
        case .denied:
            Button("🔔 Alerts are off — turn them on in Settings") { push.openSettings() }
        case .notDetermined:
            Button("🔔 Turn on “your move” alerts") { Task { await push.request() } }
        default:
            EmptyView()
        }
    }
}

/// The game menu's alerts item.
struct NotificationsMenuItem: View {
    @State private var push = Push.shared

    var body: some View {
        switch push.status {
        case .notDetermined:
            Button { Task { await push.request() } } label: { Label("Turn on alerts", systemImage: "bell") }
        case .denied:
            Button { push.openSettings() } label: { Label("Alerts are off…", systemImage: "bell.slash") }
        default:
            Button { push.openSettings() } label: { Label("Alerts are on", systemImage: "bell.badge") }
        }
    }
}
