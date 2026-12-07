import SwiftUI

@main
struct GoTimeApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @State private var app = AppModel()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(app)
                .preferredColorScheme(.dark)
                .onAppear { Push.shared.app = app }
                .onOpenURL { app.handle(url: $0) }
                .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
                    if let url = activity.webpageURL { app.handle(url: url) }
                }
        }
        .onChange(of: phase) { _, p in
            // Only a real trip to the background counts as away: a permission alert makes the app briefly inactive.
            if p == .active { app.setForeground(true); Task { await Push.shared.refresh() } }
            else if p == .background { app.setForeground(false) }
        }
    }
}

struct RootView: View {
    @Environment(AppModel.self) private var app

    var body: some View {
        ZStack {
            if app.invite != nil {
                InviteView()
                    .transition(.move(edge: .bottom))
            } else if let s = app.session {
                GameView(session: s)
                    .id(s.room)
                    .transition(.move(edge: .trailing))
            } else {
                LobbyView()
                    .transition(.move(edge: .leading))
            }
        }
        .animation(.spring(duration: 0.35), value: app.session?.room)
        .animation(.spring(duration: 0.35), value: app.invite?.room)
        #if DEBUG
        .task {
            // UI tests open an invite link with -invite CODE.
            if let code = UserDefaults.standard.string(forKey: "invite"), let url = URL(string: "https://branchesthreads.com/go/?r=\(code)") {
                app.handle(url: url)
            }
        }
        #endif
        .tint(Theme.accent)
    }
}
