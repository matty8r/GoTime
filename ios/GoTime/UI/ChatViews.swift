import SwiftUI
import MessageUI

/// The latest message under the board, with a reply box, so you can read and answer without opening chat.
struct ChatStrip: View {
    let session: GameSession
    let name: String
    @State private var draft = ""
    @State private var flash = false
    @FocusState private var focused: Bool

    var body: some View {
        let latest = session.connection.chat.last { !$0.system }
        let mine = latest?.cid == session.connection.myId
        VStack(spacing: 6) {
            Button { session.chatOpen = true } label: {
                Group {
                    if let m = latest {
                        (Text(mine ? "You" : m.from).foregroundColor(mine ? Theme.muted : Theme.accent).bold() + Text("  ") + Text(m.text).foregroundColor(Theme.ink))
                    } else {
                        Text("No messages yet — talk some smack").foregroundColor(Theme.muted)
                    }
                }
                .font(Theme.rounded(14))
                .lineLimit(2)
                .frame(maxWidth: .infinity, minHeight: 20, alignment: .leading)
                .padding(.horizontal, 12).padding(.vertical, 7)
                .background(flash ? Theme.accent.opacity(0.35) : .white.opacity(0.06), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(flash ? Theme.accent.opacity(0.8) : Theme.line))
            }
            .buttonStyle(.plain)
            .accessibilityLabel(latest.map { "Latest message from \(mine ? "you" : $0.from): \($0.text). Open chat." } ?? "Open chat")

            HStack(spacing: 8) {
                TextField("Reply…", text: $draft)
                    .font(Theme.rounded(16))
                    .foregroundStyle(Theme.ink)
                    .submitLabel(.send)
                    .focused($focused)
                    .onSubmit(send)
                    .padding(.horizontal, 12).padding(.vertical, 9)
                    .background(Theme.well, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(focused ? Theme.accent.opacity(0.75) : Theme.line))
                Button(action: send) {
                    Image(systemName: "arrow.up").font(.system(size: 18, weight: .bold)).foregroundStyle(Theme.accent)
                        .frame(width: 44, height: 40)
                        .background(Theme.accent.opacity(0.18), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Theme.accent.opacity(0.6)))
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Send")
            }
        }
        .onChange(of: focused) { _, f in session.typing = f }
        .onChange(of: session.typing) { _, t in if !t { focused = false } }
        .onDisappear { session.typing = false }
        .onChange(of: session.freshChat) { _, _ in
            flash = true
            withAnimation(.easeOut(duration: 1.2)) { flash = false }
        }
    }

    private func send() {
        guard !draft.trimmingCharacters(in: .whitespaces).isEmpty else { return }
        session.connection.say(draft)
        draft = ""
        focused = false
        Haptics.tap()
    }
}

/// The whole conversation, with quick replies.
struct ChatSheet: View {
    let session: GameSession
    let name: String
    @Environment(\.dismiss) private var dismiss
    @State private var draft = ""
    @FocusState private var focused: Bool

    private let quick = ["😏", "🔥", "😬", "Nice move", "Bold.", "Ko threat?", "Is that your final answer?"]

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Text("Chat").font(Theme.rounded(20, .bold)).foregroundStyle(Theme.ink)
                if let s = session.state {
                    Text(s.room + (s.watchers > 0 ? " · \(s.watchers) watching" : ""))
                        .font(Theme.rounded(13)).tracking(1.5).foregroundStyle(Theme.muted)
                }
                Spacer()
                Button { dismiss() } label: {
                    Image(systemName: "xmark").font(.system(size: 15, weight: .semibold)).foregroundStyle(Theme.ink)
                        .frame(width: 40, height: 40).background(.white.opacity(0.08), in: Circle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Close chat")
            }
            .padding(.horizontal, 16).padding(.top, 16).padding(.bottom, 10)

            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(spacing: 6) {
                        ForEach(session.connection.chat) { m in
                            Bubble(message: m, mine: m.cid == session.connection.myId).id(m.id)
                        }
                    }
                    .padding(.horizontal, 12).padding(.vertical, 4)
                }
                .defaultScrollAnchor(.bottom)
                .onChange(of: session.connection.chat.count) { _, _ in
                    if let last = session.connection.chat.last { withAnimation { proxy.scrollTo(last.id, anchor: .bottom) } }
                }
                .onChange(of: focused) { _, f in
                    if f, let last = session.connection.chat.last {
                        Task { try? await Task.sleep(for: .milliseconds(300)); withAnimation { proxy.scrollTo(last.id, anchor: .bottom) } }
                    }
                }
            }

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(quick, id: \.self) { q in
                        Button { session.connection.say(q); Haptics.tap() } label: {
                            Text(q).font(Theme.rounded(15, .semibold)).foregroundStyle(Theme.ink)
                                .padding(.horizontal, 14).padding(.vertical, 8)
                                .background(.white.opacity(0.08), in: Capsule())
                                .overlay(Capsule().strokeBorder(Theme.line))
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, 12)
            }
            .padding(.vertical, 8)

            HStack(spacing: 8) {
                TextField("Say something…", text: $draft)
                    .submitLabel(.send)
                    .focused($focused)
                    .onSubmit(send)
                    .goField()
                Button("Send", action: send).buttonStyle(GoButtonStyle(kind: .primary))
            }
            .padding(.horizontal, 12).padding(.bottom, 10)
        }
        .background(LinearGradient(colors: [Color(red: 33 / 255, green: 26 / 255, blue: 17 / 255), Color(red: 23 / 255, green: 19 / 255, blue: 13 / 255)], startPoint: .top, endPoint: .bottom).ignoresSafeArea())
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
        .onAppear { session.unread = 0 }
    }

    private func send() {
        guard !draft.trimmingCharacters(in: .whitespaces).isEmpty else { return }
        session.connection.say(draft)
        draft = ""
        Haptics.tap()
    }
}

private struct Bubble: View {
    let message: ChatMessage
    let mine: Bool

    private var emojiOnly: Bool {
        let t = message.text.trimmingCharacters(in: .whitespaces)
        return !t.isEmpty && t.count <= 6 && t.unicodeScalars.allSatisfy { $0.properties.isEmojiPresentation || $0.properties.isEmoji && $0.value > 0x238C || $0.value == 0xFE0F || $0.value == 0x200D }
    }

    var body: some View {
        if message.system {
            Text(message.text).font(Theme.rounded(12.5)).foregroundStyle(Theme.muted).multilineTextAlignment(.center)
                .frame(maxWidth: .infinity).padding(.vertical, 2)
        } else if emojiOnly {
            Text(message.text).font(.system(size: 44))
                .frame(maxWidth: .infinity, alignment: mine ? .trailing : .leading)
        } else {
            VStack(alignment: .leading, spacing: 1) {
                if !mine {
                    Text(message.from + (message.color.map { $0 == 1 ? " · Black" : " · White" } ?? ""))
                        .font(Theme.rounded(11.5)).foregroundStyle(Theme.muted)
                }
                Text(message.text).font(Theme.rounded(16)).foregroundStyle(mine ? Theme.accentInk : Theme.ink).textSelection(.enabled)
            }
            .padding(.horizontal, 13).padding(.vertical, 9)
            .background(mine ? AnyShapeStyle(LinearGradient(colors: [Color(red: 0xf1 / 255, green: 0xc3 / 255, blue: 0x6f / 255), Color(red: 0xe0 / 255, green: 0xa5 / 255, blue: 0x48 / 255)], startPoint: .top, endPoint: .bottom)) : AnyShapeStyle(.white.opacity(0.08)),
                        in: RoundedRectangle(cornerRadius: 18, style: .continuous))
            .frame(maxWidth: 300, alignment: mine ? .trailing : .leading)
            .frame(maxWidth: .infinity, alignment: mine ? .trailing : .leading)
            .transition(.scale(scale: 0.97).combined(with: .opacity))
        }
    }
}

/// A nudge is a text message you send yourself: Messages opens with the game link ready to go.
struct NudgeComposer: UIViewControllerRepresentable {
    let text: String
    @Binding var isPresented: Bool

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIViewController(context: Context) -> UIViewController {
        guard MFMessageComposeViewController.canSendText() else {
            return UIHostingController(rootView: ShareFallback(text: text, isPresented: $isPresented))
        }
        let vc = MFMessageComposeViewController()
        vc.body = text
        vc.messageComposeDelegate = context.coordinator
        return vc
    }

    func updateUIViewController(_ uiViewController: UIViewController, context: Context) {}

    final class Coordinator: NSObject, MFMessageComposeViewControllerDelegate {
        let parent: NudgeComposer
        init(_ parent: NudgeComposer) { self.parent = parent }
        func messageComposeViewController(_ controller: MFMessageComposeViewController, didFinishWith result: MessageComposeResult) {
            parent.isPresented = false
        }
    }
}

/// Where Messages isn't available (an iPad without it, the simulator): share the nudge some other way.
private struct ShareFallback: View {
    let text: String
    @Binding var isPresented: Bool
    var body: some View {
        VStack(spacing: 16) {
            Text("Send them a nudge").font(Theme.rounded(22, .bold)).foregroundStyle(Theme.ink)
            Text(text).font(Theme.rounded(15)).foregroundStyle(Theme.muted).multilineTextAlignment(.center).textSelection(.enabled)
            ShareLink(item: text) { Text("Share…") }.buttonStyle(GoButtonStyle(kind: .primary, big: true))
            Button("Close") { isPresented = false }.buttonStyle(GoButtonStyle(big: true))
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Theme.background)
    }
}
