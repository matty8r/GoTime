import SwiftUI
import UIKit

/// Plays a finished game back as a short film (a quarter second a move, the chat between moves), and shares it
/// as a movie.
struct ReplayView: View {
    let state: GameState
    let replay: Replay
    let chat: [ChatMessage]
    @Environment(\.dismiss) private var dismiss

    @State private var frames: [UIImage] = []
    @State private var script: ReplayScript?
    @State private var index = 0
    @State private var playing = false
    @State private var player: Task<Void, Never>?
    @State private var exporting: Double?
    @State private var shareURL: URL?
    @State private var failed: String?

    var body: some View {
        NavigationStack {
            VStack(spacing: 14) {
                Group {
                    if index < frames.count {
                        Image(uiImage: frames[index]).resizable().scaledToFit()
                            .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                            .accessibilityLabel(frameLabel)
                            .accessibilityIdentifier("replayFrame")
                    } else {
                        ProgressView().tint(Theme.accent).frame(maxWidth: .infinity, maxHeight: .infinity)
                    }
                }
                .frame(maxHeight: .infinity)

                if let script {
                    ProgressView(value: elapsed(script), total: max(script.duration, 0.01)).tint(Theme.accent)
                        .accessibilityHidden(true)
                }
                controls
                if let exporting {
                    ProgressView("Making the movie…", value: exporting).tint(Theme.accent).font(Theme.rounded(13)).foregroundStyle(Theme.muted)
                }
                if let failed { Text(failed).font(Theme.rounded(13)).foregroundStyle(Theme.danger) }
            }
            .padding(16)
            .background(Theme.background)
            .navigationTitle("Replay")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { stop(); dismiss() } } }
        }
        .task { await prepare() }
        .onDisappear { stop() }
        .sheet(item: Binding(get: { shareURL.map(ShareItem.init) }, set: { shareURL = $0?.url })) { item in
            ShareSheet(items: [item.url]).ignoresSafeArea()
        }
    }

    private var controls: some View {
        HStack(spacing: 12) {
            Button { restart() } label: { Image(systemName: "backward.end.fill") }
                .buttonStyle(GoButtonStyle())
                .accessibilityLabel("Restart").help("Restart")
            Button { playing ? stop() : play() } label: {
                Label(playing ? "Pause" : "Play replay", systemImage: playing ? "pause.fill" : "play.fill")
            }
            .buttonStyle(GoButtonStyle(kind: .primary, stretch: true))
            .accessibilityIdentifier("playReplay")
            Button { Task { await share() } } label: { Image(systemName: "square.and.arrow.up") }
                .buttonStyle(GoButtonStyle())
                .disabled(exporting != nil || frames.isEmpty)
                .accessibilityLabel("Share as a movie").help("Share as a movie")
        }
        .disabled(frames.isEmpty)
    }

    private var frameLabel: String {
        guard let s = script, index < s.beats.count else { return "" }
        let beat = s.beats[index]
        if let m = beat.message { return "\(m.from) says: \(m.text)" }
        let (a, b) = ReplayArt(state: state, replay: replay).caption(beat)
        return [a, b].filter { !$0.isEmpty }.joined(separator: ". ")
    }

    private func elapsed(_ s: ReplayScript) -> Double {
        s.beats.prefix(index).reduce(0) { $0 + $1.seconds }
    }

    // MARK: Playing

    private func prepare() async {
        guard frames.isEmpty else { return }
        let s = ReplayScript(replay: replay, chat: chat, game: state.game)
        let (st, rp) = (state, replay)
        let made = await Task.detached(priority: .userInitiated) { () -> [UIImage] in
            let art = ReplayArt(state: st, replay: rp)
            return s.beats.map { art.image($0) }
        }.value
        script = s
        frames = made
        play()
    }

    private func play() {
        guard let script, !frames.isEmpty else { return }
        if index >= script.beats.count - 1 { index = 0 }
        playing = true
        player?.cancel()
        player = Task { @MainActor in
            while !Task.isCancelled, index < script.beats.count {
                try? await Task.sleep(for: .seconds(script.beats[index].seconds))
                if Task.isCancelled { return }
                if index == script.beats.count - 1 { break }
                index += 1
                if script.beats[index].kind == .move { Haptics.tick() }
            }
            playing = false
        }
    }

    private func stop() {
        player?.cancel()
        player = nil
        playing = false
    }

    private func restart() {
        stop()
        index = 0
        play()
    }

    // MARK: Sharing

    private func share() async {
        guard let script, !frames.isEmpty else { return }
        stop()
        failed = nil
        exporting = 0
        defer { exporting = nil }
        let title = "\(state.name(1)) vs \(state.name(2)) - GoTime".replacingOccurrences(of: "/", with: "-")
        do {
            shareURL = try await ReplayMovie.write(frames: frames, script: script, title: title) { p in
                Task { @MainActor in if exporting != nil { exporting = p } }
            }
        } catch {
            failed = "Couldn’t make the movie. Try again."
        }
    }
}

private struct ShareItem: Identifiable {
    let url: URL
    var id: String { url.absoluteString }
}

/// The system share sheet, for a movie file.
struct ShareSheet: UIViewControllerRepresentable {
    let items: [Any]
    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: items, applicationActivities: nil)
    }
    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}
