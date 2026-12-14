import SwiftUI

/// The game screen, laid out like the web app: the opponent, the board, you, a status line, the latest chat
/// message with a reply box, and the buttons.
struct GameView: View {
    @Environment(AppModel.self) private var app
    let session: GameSession
    @State private var confirmResign = false
    @State private var showGuide = false

    var body: some View {
        ZStack {
            Theme.background
            if let s = session.state {
                content(s)
            } else {
                VStack(spacing: 16) {
                    ProgressView().tint(Theme.accent)
                    Text("Joining \(session.room)…").font(Theme.rounded(15)).foregroundStyle(Theme.muted)
                    Button("My games") { app.leaveGame() }.buttonStyle(GoButtonStyle())
                }
            }
            if let s = session.state, s.phase == .done, !session.resultDismissed, s.result != nil {
                ResultCard(session: session, state: s)
                    .transition(.opacity)
            }
        }
        .overlay(alignment: .top) { ConnectionBanner(connection: session.connection) }
        .animation(.easeOut(duration: 0.25), value: session.resultDismissed)
        .animation(.easeOut(duration: 0.25), value: session.state?.phase)
        .sheet(isPresented: Binding(get: { session.chatOpen }, set: { session.chatOpen = $0 })) {
            ChatSheet(session: session, name: app.name)
        }
        .sheet(isPresented: $showGuide) { GuideView() }
        .fullScreenCover(isPresented: Binding(get: { session.replayOpen }, set: { session.replayOpen = $0 })) {
            if let s = session.state, let r = session.replay { ReplayView(state: s, replay: r, chat: session.connection.chat) }
        }
        .sheet(isPresented: Binding(get: { session.nudgeByText }, set: { session.nudgeByText = $0 })) {
            if let s = session.state {
                NudgeComposer(text: nudgeText(s), isPresented: Binding(get: { session.nudgeByText }, set: { session.nudgeByText = $0 })).ignoresSafeArea()
            }
        }
        .confirmationDialog("Resign this game?", isPresented: $confirmResign, titleVisibility: .visible) {
            Button("Resign", role: .destructive) { session.resign() }
        } message: {
            if let s = session.state { Text("\(s.name(3 - s.you)) will win. You can start a rematch afterwards.") }
        }
    }

    private func content(_ s: GameState) -> some View {
        let me = s.you == 0 ? 1 : s.you
        return VStack(spacing: 8) {
            PlayerBar(state: session.shown ?? s, color: 3 - me)
            ZStack {
                BoardView(session: session)
                    .modifier(Shake(amount: CGFloat(session.shakes)))
                    .animation(.linear(duration: 0.42), value: session.shakes)
                if let t = session.toast {
                    ToastView(toast: t)
                        .frame(maxHeight: .infinity, alignment: t.low ? .bottom : .top)
                        .padding(.horizontal, 8).padding(.vertical, 2)
                        .transition(.opacity.combined(with: .move(edge: t.low ? .bottom : .top)))
                        .id(t.id)
                        .allowsHitTesting(false)
                }
            }
            .animation(.easeOut(duration: 0.18), value: session.toast)
            .padding(.horizontal, -8)
            .frame(maxHeight: .infinity)
            PlayerBar(state: session.shown ?? s, color: me)
            if session.reviewing, let r = session.replay { ReviewBar(session: session, replay: r, state: s) }
            statusRow(s)
            ChatStrip(session: session, name: app.name)
            actions(s)
        }
        .padding(.horizontal, 14)
        .padding(.top, 6)
        .padding(.bottom, 8)
        .frame(maxWidth: 520)
    }

    // MARK: Status

    private func statusRow(_ s: GameState) -> some View {
        ZStack {
            status(s)
                .font(Theme.rounded(15, .semibold))
                .foregroundStyle(Theme.ink)
                .multilineTextAlignment(.center)
                .lineLimit(2)
                .minimumScaleFactor(0.8)
                .padding(.horizontal, session.canResign ? 66 : 0)
            if session.canResign {
                Button("Resign") { confirmResign = true }
                    .font(Theme.rounded(13, .bold))
                    .foregroundStyle(Theme.danger)
                    .padding(.horizontal, 11).padding(.vertical, 6)
                    .background(Theme.danger.opacity(0.10), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Theme.danger.opacity(0.35)))
                    .frame(maxWidth: .infinity, alignment: .trailing)
            }
        }
        .frame(minHeight: 22)
    }

    private func status(_ s: GameState) -> Text {
        let small = { (t: String) in Text(t).font(Theme.rounded(13, .medium)).foregroundColor(Theme.muted) }
        let bold = { (t: String) in Text(t).bold() }
        switch s.phase {
        case .waiting:
            return s.bot != nil ? Text("Setting up…") : Text("Waiting for a friend — game code ") + bold(s.room)
        case .play:
            let last = s.lastMove.map { m -> String in
                if m.pass { return "\(s.name(m.color)) passed" }
                return "\(s.name(m.color)) played \(Rules.coord(s.size, m.x ?? 0, m.y ?? 0))"
            } ?? ""
            if s.you == 0 { return Text("Watching · \(s.name(s.turn)) to move") }
            if s.myTurn {
                if session.selectionRefusal != nil { return Text("Not allowed — pick another point").foregroundColor(Theme.danger) }
                if let sel = session.selection { return Text("Tap ") + bold(Rules.coord(s.size, sel.x, sel.y)) + Text(" again or press Place") }
                if s.ko >= 0 { return Text("Your move ") + small("· ko at \(Rules.coord(s.size, s.ko % s.size, s.ko / s.size)) — can’t retake yet") }
                return Text("Your move ") + small("· " + (last.isEmpty ? "tap the board to aim" : last))
            }
            return Text("\(s.name(s.turn)) is thinking… ") + small(last.isEmpty ? "" : "· " + last)
        case .scoring:
            guard let sc = session.rules?.score(dead: Set(s.dead)) else { return Text("") }
            return Text("Black ") + bold(fmt(sc.black)) + Text(" · White ") + bold(fmt(sc.white)) + Text(" + \(fmt(sc.komi)) komi ") + small("· tap dead groups")
        case .done:
            if session.reviewingEarlier { return Text("Reviewing the game ") + small("· slide to the end to see the result") }
            guard let r = s.result else { return Text("Game over") }
            if r.reason == "resign" { return Text("\(s.name(3 - r.winner)) resigned · ") + bold("\(s.name(r.winner)) wins") }
            return bold(s.name(r.winner)) + Text(" wins by \(fmt(r.margin ?? 0))")
        }
    }

    // MARK: Buttons

    private func actions(_ s: GameState) -> some View {
        let main = mainAction(s)
        return HStack(spacing: 10) {
            Button { session.chatOpen = true } label: {
                Image(systemName: "bubble.left.and.bubble.right.fill").font(.system(size: 17))
            }
            .buttonStyle(GoButtonStyle())
            .overlay(alignment: .topTrailing) {
                if session.unread > 0 {
                    Text(session.unread > 9 ? "9+" : "\(session.unread)")
                        .font(Theme.rounded(13, .bold)).foregroundStyle(.white)
                        .padding(.horizontal, 6).frame(minWidth: 22, minHeight: 22)
                        .background(Color(red: 1, green: 0.36, blue: 0.29), in: Capsule())
                        .offset(x: 4, y: -6)
                        .allowsHitTesting(false)
                }
            }
            .accessibilityLabel(session.unread > 0 ? "Chat, \(session.unread) unread" : "Chat")

            Button(s.phase == .scoring ? "Resume" : "Pass") {
                if s.phase == .play { session.connection.pass(); Haptics.tap() } else if s.phase == .scoring { session.connection.resume(); Haptics.tap() }
            }
            .buttonStyle(GoButtonStyle(stretch: true))
            .disabled(!(s.phase == .play ? session.myTurn : s.phase == .scoring && s.you != 0))
            .frame(minWidth: 76, maxWidth: 110)

            Group {
                if main.share {
                    ShareLink(item: Server.invite(s.room), message: Text("Join my game of Go on GoTime — code \(s.room)")) { Text(main.title) }
                } else {
                    Button(main.title) { main.run() }
                }
            }
            .buttonStyle(GoButtonStyle(kind: .primary, stretch: true))
            .disabled(!main.enabled)
            .layoutPriority(1)

            moreMenu(s)
        }
    }

    private struct MainAction { var title: String; var enabled: Bool; var share = false; var run: () -> Void = {} }

    private func mainAction(_ s: GameState) -> MainAction {
        let opp = 3 - s.you
        switch s.phase {
        case .waiting:
            return s.bot == nil ? MainAction(title: "Invite a friend", enabled: true, share: true) : MainAction(title: "Starting…", enabled: false)
        case .play:
            if session.canNudge { return MainAction(title: session.nudgingNow ? "Nudging…" : "Nudge \(s.name(s.turn))", enabled: !session.nudgingNow) { session.nudge() } }
            if !s.myTurn { return MainAction(title: "Waiting…", enabled: false) }
            if let sel = session.selection, session.selectionRefusal == nil {
                return MainAction(title: "Place \(Rules.coord(s.size, sel.x, sel.y))", enabled: session.canPlace && !session.typing) { session.place() }
            }
            return MainAction(title: "Place stone", enabled: false)
        case .scoring:
            let accepted = s.accepts.contains(s.you)
            if accepted && session.canNudge { return MainAction(title: session.nudgingNow ? "Nudging…" : "Nudge \(s.name(opp))", enabled: !session.nudgingNow) { session.nudge() } }
            if accepted { return MainAction(title: "Waiting for \(s.name(opp))", enabled: false) }
            return MainAction(title: "Accept score", enabled: s.you != 0) { session.connection.accept(); Haptics.tap() }
        case .done:
            let voted = s.rematch.contains(s.you)
            return MainAction(title: voted ? "Waiting for \(s.name(opp))" : "Rematch", enabled: s.you != 0 && !voted) { session.connection.rematch(); Haptics.tap() }
        }
    }

    private func moreMenu(_ s: GameState) -> some View {
        Menu {
            if s.bot == nil {
                ShareLink(item: Server.invite(s.room), message: Text("Join my game of Go on GoTime — code \(s.room)")) {
                    Label("Invite a friend", systemImage: "person.badge.plus")
                }
            }
            NotificationsMenuItem()
            Button { showGuide = true } label: { Label("How to play", systemImage: "book") }
            Button {
                Sounds.shared.on.toggle()
                if Sounds.shared.on { Sounds.shared.clack() }
            } label: {
                Label(Sounds.shared.on ? "Sound: on" : "Sound: off", systemImage: Sounds.shared.on ? "speaker.wave.2" : "speaker.slash")
            }
            if session.canResign {
                Button(role: .destructive) { confirmResign = true } label: { Label("Resign", systemImage: "flag") }
            }
            Divider()
            Button { app.leaveGame() } label: { Label("My games", systemImage: "square.grid.2x2") }
        } label: {
            Image(systemName: "ellipsis").font(.system(size: 18, weight: .bold)).frame(width: 28)
        }
        .buttonStyle(GoButtonStyle())
        .accessibilityLabel("More")
    }

    private func nudgeText(_ s: GameState) -> String {
        let what = s.phase == .scoring ? "Your turn to accept the score" : "Your move"
        return "\(what) in our game of Go 🙂 \(Server.invite(s.room).absoluteString)"
    }
}

func fmt(_ v: Double) -> String { v == v.rounded() ? String(Int(v)) : String(format: "%.1f", v) }

/// A player: their stone, name, whether they're here, and how many stones they've captured.
struct PlayerBar: View {
    let state: GameState
    let color: Int

    var body: some View {
        let p = state.players[color]
        let turn = state.phase == .play && state.turn == color
        HStack(spacing: 12) {
            StoneChip(color: p == nil ? 0 : color, size: 30)
            VStack(alignment: .leading, spacing: 1) {
                Text(p.map { $0.name + (state.you == color ? " (you)" : "") } ?? "Waiting for opponent…")
                    .font(Theme.rounded(17, .semibold)).foregroundStyle(Theme.ink).lineLimit(1)
                HStack(spacing: 5) {
                    if let p {
                        Circle().fill(p.online || p.bot ? Theme.online : Theme.offline).frame(width: 7, height: 7)
                        Text("\(color == 1 ? "Black" : "White") · \(p.bot ? "computer" : p.online ? "online" : "away")")
                    } else {
                        Text(color == 1 ? "Black" : "White")
                    }
                }
                .font(Theme.rounded(12)).foregroundStyle(Theme.muted)
            }
            Spacer()
            VStack(alignment: .trailing, spacing: 0) {
                Text("\(state.captures[color] ?? 0)").font(Theme.rounded(22, .heavy)).monospacedDigit().foregroundStyle(Theme.ink)
                    .contentTransition(.numericText())
                Text("CAPTURED").font(Theme.rounded(10)).tracking(0.6).foregroundStyle(Theme.muted)
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 8)
        .frame(minHeight: 54)
        .background(turn ? Theme.accent.opacity(0.10) : Theme.card, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(turn ? Theme.accent.opacity(0.8) : Theme.line))
        .shadow(color: turn ? Theme.accent.opacity(0.14) : .clear, radius: 12)
        .animation(.easeOut(duration: 0.25), value: turn)
        .accessibilityElement(children: .combine)
    }
}

struct ToastView: View {
    let toast: GameSession.Toast
    var body: some View {
        Text(toast.text)
            .font(Theme.rounded(14.5, .semibold))
            .foregroundStyle(toast.isError ? Color(red: 1, green: 0.85, blue: 0.82) : Color(red: 0.85, green: 0.95, blue: 0.81))
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 14).padding(.vertical, 11)
            .background(toast.isError ? Color(red: 40 / 255, green: 14 / 255, blue: 10 / 255).opacity(0.94) : Color(red: 20 / 255, green: 32 / 255, blue: 18 / 255).opacity(0.94),
                        in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous)
                .strokeBorder(toast.isError ? Theme.danger.opacity(0.55) : Color(red: 0.47, green: 0.82, blue: 0.43).opacity(0.5)))
            .shadow(color: .black.opacity(0.5), radius: 11, y: 8)
    }
}

/// The board shakes when a move is refused: three swings, back to rest at each whole number.
struct Shake: GeometryEffect {
    var amount: CGFloat
    var animatableData: CGFloat { get { amount } set { amount = newValue } }
    func effectValue(size: CGSize) -> ProjectionTransform {
        ProjectionTransform(CGAffineTransform(translationX: 7 * sin(amount * .pi * 6), y: 0))
    }
}

/// Shown while the connection is down.
struct ConnectionBanner: View {
    let connection: GameConnection
    var body: some View {
        if connection.reconnecting && !connection.connected {
            Text("Reconnecting…")
                .font(Theme.rounded(13, .semibold))
                .foregroundStyle(Color(red: 1, green: 0.82, blue: 0.78))
                .padding(.horizontal, 14).padding(.vertical, 6)
                .background(Color(red: 59 / 255, green: 29 / 255, blue: 23 / 255), in: Capsule())
                .padding(.top, 4)
                .transition(.opacity)
        }
    }
}

/// The game-over card: who won and how, a rematch, or a look at the board.
struct ResultCard: View {
    let session: GameSession
    let state: GameState

    var body: some View {
        let r = state.result!
        let won = state.you != 0 && r.winner == state.you
        let voted = state.rematch.contains(state.you)
        ZStack {
            Color(red: 10 / 255, green: 8 / 255, blue: 5 / 255).opacity(0.7).ignoresSafeArea()
            VStack(spacing: 12) {
                StoneChip(color: r.winner, size: 64)
                Text(state.you == 0 ? "\(state.name(r.winner)) wins" : won ? "You win!" : "You lost.")
                    .font(Theme.rounded(26, .bold)).foregroundStyle(Theme.ink).padding(.top, 6)
                Text(r.reason == "resign"
                     ? "\(state.name(3 - r.winner)) resigned."
                     : "\(state.name(r.winner)) wins by \(fmt(r.margin ?? 0)). Black \(fmt(r.black ?? 0)) · White \(fmt(r.white ?? 0)) + \(fmt(r.komi ?? state.komi)) komi.")
                    .font(Theme.rounded(15)).foregroundStyle(Theme.muted).multilineTextAlignment(.center).padding(.bottom, 6)
                Button(voted ? "Waiting for opponent…" : "Rematch (swap colours)") { session.connection.rematch(); Haptics.tap() }
                    .buttonStyle(GoButtonStyle(kind: .primary, big: true))
                    .disabled(state.you == 0 || voted)
                if session.replay != nil {
                    Button { session.resultDismissed = true; session.replayOpen = true } label: {
                        Label("Play replay", systemImage: "play.fill")
                    }
                    .buttonStyle(GoButtonStyle(big: true))
                    .accessibilityIdentifier("playReplayFromResult")
                }
                Button(session.replay != nil ? "Review the game" : "Look at the board") { session.resultDismissed = true }
                    .buttonStyle(GoButtonStyle(big: true))
            }
            .padding(.horizontal, 20).padding(.top, 26).padding(.bottom, 20)
            .frame(maxWidth: 340)
            .background(Color(red: 35 / 255, green: 28 / 255, blue: 19 / 255), in: RoundedRectangle(cornerRadius: 28, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 28, style: .continuous).strokeBorder(Theme.accent.opacity(0.4)))
            .shadow(color: .black.opacity(0.7), radius: 30, y: 24)
            .padding(24)
            .onAppear { if won { Haptics.good() } }
        }
    }
}

/// Scrubbing through a finished game: ⏮ ◀ slider ▶ ⏭, and which move is on the board.
struct ReviewBar: View {
    let session: GameSession
    let replay: Replay
    let state: GameState

    var body: some View {
        let k = min(session.reviewIndex ?? replay.count, replay.count)
        VStack(spacing: 4) {
            Text(replay.label(k, name: state.name))
                .font(Theme.rounded(13, .semibold)).foregroundStyle(Theme.muted)
                .monospacedDigit()
                .lineLimit(1).minimumScaleFactor(0.8)
                .accessibilityIdentifier("reviewLabel")
            HStack(spacing: 6) {
                step("backward.end.fill", "First move", to: 0, enabled: k > 0)
                step("chevron.left", "Previous move", to: k - 1, enabled: k > 0)
                Slider(value: Binding(get: { Double(k) }, set: { go(Int($0.rounded())) }),
                       in: 0...Double(max(replay.count, 1)), step: 1)
                    .tint(Theme.accent)
                    .disabled(replay.count == 0)
                    .accessibilityLabel("Move")
                    .accessibilityValue(replay.label(k, name: state.name))
                step("chevron.right", "Next move", to: k + 1, enabled: k < replay.count)
                step("forward.end.fill", "Last move", to: replay.count, enabled: k < replay.count)
                Button { session.replayOpen = true } label: {
                    Image(systemName: "play.rectangle.fill").font(.system(size: 17, weight: .bold)).frame(width: 34, height: 30)
                }
                .buttonStyle(.plain)
                .foregroundStyle(Theme.accent)
                .accessibilityLabel("Play replay")
                .help("Play replay")
            }
        }
        .padding(.horizontal, 10).padding(.vertical, 6)
        .background(Theme.card, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Theme.line))
    }

    private func step(_ icon: String, _ label: String, to i: Int, enabled: Bool) -> some View {
        Button { go(i) } label: {
            Image(systemName: icon).font(.system(size: 14, weight: .bold)).frame(width: 30, height: 30)
        }
        .buttonStyle(.plain)
        .foregroundStyle(enabled ? Theme.ink : Theme.muted.opacity(0.5))
        .disabled(!enabled)
        .accessibilityLabel(label)
        .help(label)
    }

    private func go(_ i: Int) {
        let n = max(0, min(replay.count, i))
        if n == (session.reviewIndex ?? replay.count) { return }
        session.reviewIndex = n
        Haptics.tick()
    }
}
