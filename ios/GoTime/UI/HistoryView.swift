import SwiftUI

/// Finished games: tap to replay, swipe to delete. This is the only place a finished game can be removed.
struct HistoryView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    @State private var playing: PastGame?
    @State private var deleting: PastGame?

    var body: some View {
        NavigationStack {
            Group {
                if app.history.isEmpty {
                    ContentUnavailableView("No finished games yet", systemImage: "clock.arrow.circlepath",
                                           description: Text("Games you finish are kept here."))
                } else {
                    List(app.history) { g in
                        row(g)
                            .listRowBackground(Theme.well)
                            .swipeActions(allowsFullSwipe: false) {
                                Button { deleting = g } label: { Label("Delete", systemImage: "trash") }.tint(Theme.danger)
                            }
                            .contextMenu {
                                if app.stillOpen(g) {
                                    Button { open(g) } label: { Label("Open game", systemImage: "square.grid.3x3") }
                                }
                                Button(role: .destructive) { deleting = g } label: { Label("Delete", systemImage: "trash") }
                            }
                    }
                    .scrollContentBackground(.hidden)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Theme.background)
            .navigationTitle("History")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button { dismiss() } label: { Image(systemName: "xmark") }
                        .accessibilityLabel("Close history").help("Close history")
                }
            }
            .confirmationDialog("Delete this game?", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }),
                                titleVisibility: .visible, presenting: deleting) { g in
                Button("Delete game", role: .destructive) { app.delete(g) }
            } message: { _ in
                Text("Its result and replay are removed from this phone for good.")
            }
        }
        .fullScreenCover(item: $playing) { g in
            if let r = g.replay { ReplayView(state: r.state, replay: r.replay, chat: r.chat) }
        }
    }

    private func row(_ g: PastGame) -> some View {
        let replayable = g.record != nil
        let date = Date(timeIntervalSince1970: g.ended / 1000).formatted(date: .abbreviated, time: .omitted)
        let moves = g.moveNumber == 1 ? "1 move" : "\(g.moveNumber) moves"
        return Button {
            if replayable { playing = g } else if app.stillOpen(g) { open(g) }
        } label: {
            HStack(spacing: 10) {
                StoneChip(color: g.you, size: 26)
                VStack(alignment: .leading, spacing: 1) {
                    Text("vs \(g.opponent ?? "?")").font(Theme.rounded(16, .bold)).foregroundStyle(Theme.ink).lineLimit(1)
                    Text("\(g.size)×\(g.size) · \(moves) · \(date)").font(Theme.rounded(12)).foregroundStyle(Theme.muted)
                    Text(g.outcome).font(Theme.rounded(13, .bold)).foregroundStyle(g.won ? Theme.online : Theme.ink)
                }
                Spacer(minLength: 4)
                if replayable { Image(systemName: "play.circle").font(.system(size: 22)).foregroundStyle(Theme.accent) }
                else if app.stillOpen(g) { Image(systemName: "chevron.right").foregroundStyle(Theme.muted) }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityHint(replayable ? "Plays the replay" : app.stillOpen(g) ? "Opens the game" : "No replay was saved")
    }

    private func open(_ g: PastGame) {
        dismiss()
        app.open(g.room)
    }
}
