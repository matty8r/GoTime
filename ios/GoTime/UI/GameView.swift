import SwiftUI

/// The game screen. (Stage 1: players, the position as text, and the way back. The board comes in stage 2.)
struct GameView: View {
    @Environment(AppModel.self) private var app
    let session: GameSession

    var body: some View {
        VStack(spacing: 10) {
            if let s = session.state {
                PlayerBar(state: s, color: s.you == 0 ? 2 : 3 - s.you)
                Spacer()
                Text("Game \(s.room) · \(s.size)×\(s.size) · move \(s.moveNumber)").foregroundStyle(Theme.ink)
                Text(s.phase.rawValue).foregroundStyle(Theme.muted)
                Spacer()
                PlayerBar(state: s, color: s.you == 0 ? 1 : s.you)
            } else {
                Spacer()
                ProgressView("Joining \(session.room)…").tint(Theme.accent).foregroundStyle(Theme.muted)
                Spacer()
            }
            Button("My games") { app.leaveGame() }.buttonStyle(GoButtonStyle(big: true))
        }
        .padding(14)
        .background(Theme.background)
    }
}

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
                Text("CAPTURED").font(Theme.rounded(10)).tracking(0.6).foregroundStyle(Theme.muted)
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 8)
        .frame(minHeight: 58)
        .background(turn ? Theme.accent.opacity(0.10) : Theme.card, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(turn ? Theme.accent.opacity(0.8) : Theme.line))
        .shadow(color: turn ? Theme.accent.opacity(0.14) : .clear, radius: 12)
        .animation(.easeOut(duration: 0.25), value: turn)
        .accessibilityElement(children: .combine)
    }
}
