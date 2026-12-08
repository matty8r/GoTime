import SwiftUI

/// Name, your games, a new game (a friend or the computer), and joining by code.
struct LobbyView: View {
    @Environment(AppModel.self) private var app
    @State private var vsComputer = Prefs.vsComputer
    @State private var size = Prefs.size
    @State private var botLevel = Prefs.botLevel
    @State private var botColor = Prefs.botColor
    @State private var code = ""
    @State private var showTransfer = false
    @State private var showGuide = false
    @State private var showHistory = false
    @State private var forgetting: GameSummary?
    @FocusState private var focus: Field?
    enum Field { case name, code }

    private var effectiveSize: Int { vsComputer && size == 19 ? 13 : size }   // computers play 9×9 and 13×13

    var body: some View {
        @Bindable var app = app
        ScrollView {
            VStack(spacing: 18) {
                hero.padding(.top, 24)
                if !app.lobbyGames.isEmpty { gamesCard }
                newGameCard
                links
            }
            .padding(.horizontal, 14)
            .padding(.bottom, 24)
            .frame(maxWidth: 520)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(Theme.background)
        .refreshable { await app.refreshGames(); await app.refreshFriends() }
        .task { await app.refreshGames(); await app.refreshFriends() }
        .sheet(isPresented: $showTransfer) { TransferView().environment(app) }
        .sheet(isPresented: $showGuide) { GuideView() }
        .sheet(isPresented: $showHistory) { HistoryView().environment(app) }
        .confirmationDialog("Remove this game?", isPresented: Binding(get: { forgetting != nil }, set: { if !$0 { forgetting = nil } }),
                            titleVisibility: .visible, presenting: forgetting) { g in
            Button("Remove", role: .destructive) { app.forget(g.room) }
        } message: { g in
            Text("It leaves your list. You can rejoin later with code \(g.room).")
        }
    }

    private var hero: some View {
        VStack(spacing: 2) {
            ZStack {
                StoneChip(color: 1, size: 46).offset(x: -15, y: -11)
                StoneChip(color: 2, size: 46).offset(x: 15, y: 11)
            }
            .frame(width: 76, height: 76)
            .padding(.bottom, 8)
            Text("GoTime").font(Theme.rounded(40, .bold)).foregroundStyle(Theme.ink)
            Text("Go with friends. Talk smack.").font(Theme.rounded(16)).foregroundStyle(Theme.muted)
        }
        .accessibilityElement(children: .combine)
    }

    private var gamesCard: some View {
        Card {
            Text("YOUR GAMES").font(Theme.rounded(13, .bold)).tracking(1).foregroundStyle(Theme.muted)
            VStack(spacing: 6) {
                ForEach(app.lobbyGames) { g in gameRow(g) }
            }
        }
    }

    private func gameRow(_ g: GameSummary) -> some View {
        let (label, kind) = g.status
        let title = g.opponent.map { "vs \($0)" } ?? (g.you != 0 ? "Waiting for a friend" : g.title ?? "Game \(g.room)")
        let moves = g.moveNumber == 1 ? "1 move" : "\(g.moveNumber) moves"
        // A game in play can't be removed from here (resign it inside the game). One nobody joined, or one you're
        // only watching, can be, with a long press.
        let removable = g.phase == "waiting" || g.you == 0
        return Button { app.open(g.room) } label: {
            HStack(spacing: 10) {
                StoneChip(color: g.you, size: 26)
                VStack(alignment: .leading, spacing: 1) {
                    Text(title).font(Theme.rounded(16, .bold)).foregroundStyle(Theme.ink).lineLimit(1)
                    Text("\(g.size > 0 ? "\(g.size)×\(g.size) · " : "")\(moves) · \(ago(g.touched))")
                        .font(Theme.rounded(12)).foregroundStyle(Theme.muted).lineLimit(1)
                }
                Spacer(minLength: 4)
                Text(label)
                    .font(Theme.rounded(12, .bold))
                    .padding(.horizontal, 9).padding(.vertical, 4)
                    .foregroundStyle(kind == "go" ? Theme.accentInk : kind == "win" ? Color(red: 0.68, green: 0.94, blue: 0.71) : kind == "lose" ? Color(red: 1, green: 0.7, blue: 0.65) : Theme.ink)
                    .background(kind == "go" ? Theme.accent : kind == "win" ? Theme.online.opacity(0.22) : kind == "lose" ? Theme.danger.opacity(0.18) : .white.opacity(0.09),
                                in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .padding(.horizontal, 10).padding(.vertical, 8)
        .background(kind == "go" ? Theme.accent.opacity(0.10) : Theme.well, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(kind == "go" ? Theme.accent.opacity(0.7) : Theme.line))
        .contextMenu {
            if removable {
                Button(role: .destructive) { forgetting = g } label: { Label("Remove from list", systemImage: "trash") }
            }
        }
    }

    private var newGameCard: some View {
        @Bindable var app = app
        return Card {
            VStack(alignment: .leading, spacing: 6) {
                Text("Your name").font(Theme.rounded(13)).foregroundStyle(Theme.muted)
                TextField("Name", text: $app.name)
                    .textContentType(.nickname)
                    .textInputAutocapitalization(.words)
                    .autocorrectionDisabled()
                    .submitLabel(.done)
                    .focused($focus, equals: .name)
                    .onChange(of: app.name) { _, n in if n.count > 16 { app.name = String(n.prefix(16)) } }
                    .onSubmit { _ = app.needName() }
                    .goField()
            }

            Text("NEW GAME").font(Theme.rounded(13, .bold)).tracking(1).foregroundStyle(Theme.muted).padding(.top, 4)
            Choice(options: [(false, "A friend", "send a link"), (true, "The computer", "play now")], selection: $vsComputer)
                .onChange(of: vsComputer) { _, v in Prefs.vsComputer = v }

            label("Board")
            Choice(options: vsComputer
                   ? [(9, "9×9", "quick"), (13, "13×13", "medium")]
                   : [(9, "9×9", "quick"), (13, "13×13", "medium"), (19, "19×19", "classic")],
                   selection: Binding(get: { effectiveSize }, set: { size = $0; Prefs.size = $0 }))

            if vsComputer {
                label("Opponent")
                Choice(options: [("basic", "Pebble", "friendly"), ("medium", "Slate", "thinks ahead")], selection: $botLevel)
                    .onChange(of: botLevel) { _, v in Prefs.botLevel = v }
                label("You play")
                Choice(options: [(1, "Black", "moves first"), (2, "White", "gets komi")], selection: $botColor)
                    .onChange(of: botColor) { _, v in Prefs.botColor = v }
            }

            if !vsComputer && !app.friends.isEmpty {
                label("Challenge someone you’ve played")
                VStack(spacing: 6) {
                    ForEach(app.friends) { friendRow($0) }
                }
                label("Or someone new")
            }

            Button {
                focus = nil
                Task { await app.create(size: effectiveSize, vs: vsComputer ? (botLevel, botColor) : nil) }
            } label: {
                if app.busy { ProgressView().tint(Theme.accentInk) } else { Text(vsComputer ? "Start playing" : "Create game & invite") }
            }
            .buttonStyle(GoButtonStyle(kind: .primary, big: true))
            .disabled(app.busy)

            HStack(spacing: 10) {
                Rectangle().fill(Theme.line).frame(height: 1)
                Text("OR JOIN A FRIEND").font(Theme.rounded(12)).tracking(1).foregroundStyle(Theme.muted).fixedSize()
                Rectangle().fill(Theme.line).frame(height: 1)
            }

            HStack(spacing: 10) {
                TextField("CODE", text: $code)
                    .textInputAutocapitalization(.characters)
                    .autocorrectionDisabled()
                    .keyboardType(.asciiCapable)
                    .submitLabel(.go)
                    .multilineTextAlignment(.center)
                    .font(Theme.rounded(20, .heavy))
                    .tracking(7)
                    .focused($focus, equals: .code)
                    .onChange(of: code) { _, c in
                        let clean = String(c.uppercased().filter { ("A"..."Z").contains($0) }.prefix(4))
                        if clean != c { code = clean }
                    }
                    .onSubmit(join)
                    .goField()
                Button("Join", action: join)
                    .buttonStyle(GoButtonStyle())
                    .frame(width: 92)
            }

            if let err = app.lobbyError {
                Text(err).font(Theme.rounded(14)).foregroundStyle(Theme.danger).frame(maxWidth: .infinity).multilineTextAlignment(.center)
            }
        }
    }

    private func friendRow(_ f: Friend) -> some View {
        Button {
            focus = nil
            Task { await app.challenge(f, size: effectiveSize) }
        } label: {
            HStack(spacing: 10) {
                VStack(alignment: .leading, spacing: 1) {
                    Text(f.name).font(Theme.rounded(16, .bold)).foregroundStyle(Theme.ink).lineLimit(1)
                    Text(f.reachable ? "gets a notification" : "notifications off · send a link")
                        .font(Theme.rounded(12)).foregroundStyle(Theme.muted).lineLimit(1)
                }
                Spacer(minLength: 4)
                Text("Challenge").font(Theme.rounded(14, .bold)).foregroundStyle(Theme.accent)
            }
            .padding(.horizontal, 12).padding(.vertical, 8)
            .background(Theme.well, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Theme.line))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(app.busy)
        .accessibilityLabel("Challenge \(f.name)")
    }

    private func label(_ text: String) -> some View {
        Text(text).font(Theme.rounded(13)).foregroundStyle(Theme.muted).padding(.bottom, -6)
    }

    private func join() {
        focus = nil
        guard code.count == 4 else { app.lobbyError = "Game codes are 4 letters."; focus = .code; return }
        app.open(code)
    }

    private var links: some View {
        VStack(spacing: 0) {
            NotificationsLink()
            Button { showHistory = true } label: { Label("Game history", systemImage: "clock.arrow.circlepath") }
            Button("Move your games to another device") { showTransfer = true }
            Button("New to Go? Read the 60-second guide →") { showGuide = true }
        }
        .buttonStyle(LinkButtonStyle())
    }
}

struct LinkButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(Theme.rounded(15, .semibold))
            .foregroundStyle(Theme.accent)
            .padding(8)
            .opacity(configuration.isPressed ? 0.6 : 1)
    }
}

/// Moving your games: make a code here and type it on the other device, or the other way round.
struct TransferView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    @State private var made: String?
    @State private var input = ""
    @State private var message: (text: String, good: Bool)?
    @State private var working = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    Text("Your games and name belong to this phone. To carry on somewhere else — another phone, or from GoTime in Safari — move them with a one-time code.")
                        .foregroundStyle(Theme.ink.opacity(0.9))
                    Text("ON THE DEVICE YOU’RE LEAVING").font(Theme.rounded(13, .bold)).tracking(1).foregroundStyle(Theme.accent).padding(.top, 8)
                    Button {
                        Task {
                            working = true; defer { working = false }
                            do { made = try await app.makeTransferCode(); Haptics.good() }
                            catch { message = ("Couldn’t make a code. Check your connection and try again.", false) }
                        }
                    } label: { Text("Make a code") }
                    .buttonStyle(GoButtonStyle(kind: .primary, big: true))
                    if let made {
                        Text(made)
                            .font(Theme.rounded(34, .heavy)).tracking(4).foregroundStyle(Theme.accent)
                            .textSelection(.enabled)
                            .frame(maxWidth: .infinity).padding(16)
                            .background(Color.black.opacity(0.35), in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                            .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(Theme.accent.opacity(0.45)))
                        Text("Type it on the other device within 10 minutes. It works once.").font(Theme.rounded(13)).foregroundStyle(Theme.muted)
                    }
                    Text("ON THIS DEVICE, WITH A CODE").font(Theme.rounded(13, .bold)).tracking(1).foregroundStyle(Theme.accent).padding(.top, 14)
                    Text("This replaces who you are here with the other device’s player and adds their games.")
                        .font(Theme.rounded(14)).foregroundStyle(Theme.muted)
                    HStack(spacing: 10) {
                        TextField("K7QH-2MPD", text: $input)
                            .textInputAutocapitalization(.characters).autocorrectionDisabled()
                            .font(Theme.rounded(18, .bold))
                            .onChange(of: input) { _, v in
                                let clean = String(v.uppercased().filter { $0.isLetter || $0.isNumber || $0 == "-" }.prefix(9))
                                if clean != v { input = clean }
                            }
                            .goField()
                        Button("Use code", action: use).buttonStyle(GoButtonStyle()).fixedSize()
                    }
                    if let message {
                        Text(message.text).foregroundStyle(message.good ? Theme.online : Theme.danger).font(Theme.rounded(14))
                    }
                }
                .padding(18)
            }
            .background(Theme.background)
            .navigationTitle("Move your games")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .disabled(working)
        }
        .presentationDetents([.large])
    }

    private func use() {
        let code = input.filter { $0.isLetter || $0.isNumber }
        guard code.count == 8 else { message = ("Codes are 8 letters and numbers, like K7QH-2MPD.", false); return }
        Task {
            working = true; defer { working = false }
            do {
                try await app.claim(code)
                message = ("Done — you’re \(app.name.isEmpty ? "back in" : app.name) on this device.", true)
                Haptics.good()
                try? await Task.sleep(for: .seconds(1.4))
                dismiss()
            } catch {
                message = ((error as? API.Failure)?.message ?? "Couldn’t reach the server. Try again.", false)
            }
        }
    }
}
