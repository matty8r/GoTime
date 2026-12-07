import SwiftUI

/// Opening someone's invite link: who asked, what game, your name, and Join. Nothing about making games.
struct InviteView: View {
    @Environment(AppModel.self) private var app
    @FocusState private var naming: Bool

    var body: some View {
        @Bindable var app = app
        let invite = app.invite ?? Invite(room: "")
        ScrollView {
            VStack(spacing: 18) {
                header(invite).padding(.top, 40)
                switch invite.state {
                case .missing: missing(invite)
                case .loading: ProgressView().tint(Theme.accent).padding(30)
                default: joinCard(invite)
                }
            }
            .padding(.horizontal, 14)
            .padding(.bottom, 24)
            .frame(maxWidth: 520)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(Theme.background)
    }

    private func header(_ invite: Invite) -> some View {
        VStack(spacing: 6) {
            ZStack {
                StoneChip(color: 1, size: 46).offset(x: -15, y: -11)
                StoneChip(color: 2, size: 46).offset(x: 15, y: 11)
            }
            .frame(width: 76, height: 76)
            .padding(.bottom, 8)
            Text(title(invite))
                .font(Theme.rounded(30, .bold)).foregroundStyle(Theme.ink)
                .multilineTextAlignment(.center)
            Text(subtitle(invite))
                .font(Theme.rounded(16)).foregroundStyle(Theme.muted)
                .multilineTextAlignment(.center)
        }
        .accessibilityElement(children: .combine)
    }

    private func title(_ invite: Invite) -> String {
        switch invite.state {
        case .missing: return "Game not found"
        case .loading: return "You’re invited"
        default:
            if !invite.seatOpen { return "Game \(invite.room)" }
            if let host = invite.host { return "\(host) wants to play Go" }
            return "You’re invited to play Go"
        }
    }

    private func subtitle(_ invite: Invite) -> String {
        switch invite.state {
        case .missing: return "Game \(invite.room) has ended or the link is wrong."
        case .loading: return "Game \(invite.room)"
        case .unknown: return "Game \(invite.room)"
        case .found(let g):
            let board = g.size > 0 ? "\(g.size)×\(g.size) board" : "Game \(invite.room)"
            if g.vsBot != nil { return "\(board) · against the computer. You can watch." }
            if g.phase == "done" { return "\(board) · this game is over. You can look at the board." }
            if !invite.seatOpen { return "\(board) · both players have sat down. You can watch." }
            return "\(board) · you’ll take the open seat"
        }
    }

    private func joinCard(_ invite: Invite) -> some View {
        @Bindable var app = app
        return Card {
            VStack(alignment: .leading, spacing: 6) {
                Text("Your name").font(Theme.rounded(13)).foregroundStyle(Theme.muted)
                TextField("Name", text: $app.name)
                    .textContentType(.nickname)
                    .textInputAutocapitalization(.words)
                    .autocorrectionDisabled()
                    .submitLabel(.join)
                    .focused($naming)
                    .onChange(of: app.name) { _, n in if n.count > 16 { app.name = String(n.prefix(16)) } }
                    .onSubmit(join)
                    .goField()
            }
            Button(invite.seatOpen ? "Join game" : "Watch game", action: join)
                .buttonStyle(GoButtonStyle(kind: .primary, big: true))
            if let err = app.lobbyError {
                Text(err).font(Theme.rounded(14)).foregroundStyle(Theme.danger)
                    .frame(maxWidth: .infinity).multilineTextAlignment(.center)
            }
            Button("Not now") { app.declineInvite() }
                .buttonStyle(LinkButtonStyle())
                .frame(maxWidth: .infinity)
        }
        .onAppear { if app.name.isEmpty { naming = true } }
    }

    private func missing(_ invite: Invite) -> some View {
        Button("Back to GoTime") { app.declineInvite() }
            .buttonStyle(GoButtonStyle(kind: .primary, big: true))
            .padding(.horizontal, 4)
    }

    private func join() {
        naming = false
        app.acceptInvite()
    }
}
