import SwiftUI

@main
struct GoTimeApp: App {
    @State private var app = AppModel()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(app)
                .preferredColorScheme(.dark)
                .onOpenURL { app.handle(url: $0) }
                .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
                    if let url = activity.webpageURL { app.handle(url: url) }
                }
        }
        .onChange(of: phase) { _, p in app.setForeground(p == .active) }
    }
}

struct RootView: View {
    @Environment(AppModel.self) private var app

    var body: some View {
        ZStack {
            if let s = app.session {
                GameView(session: s)
                    .id(s.room)
                    .transition(.move(edge: .trailing))
            } else {
                LobbyView()
                    .transition(.move(edge: .leading))
            }
        }
        .animation(.spring(duration: 0.35), value: app.session?.room)
        .tint(Theme.accent)
    }
}
