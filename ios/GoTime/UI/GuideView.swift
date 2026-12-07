import SwiftUI

/// "How to play Go" — the web app's 60-second guide.
struct GuideView: View {
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 10) {
                    p("**The goal:** by the end, control more of the board than your opponent.").font(Theme.rounded(18))
                    h("1 · Taking turns")
                    p("Black goes first, then you alternate. Place a stone on any empty **intersection** (where the lines cross — not inside the squares). Stones never move once placed. You can also **pass**.")
                    h("2 · Capturing")
                    p("A stone’s **liberties** are the empty points right next to it. Stones of the same colour that touch form a group and share liberties. Take away every liberty and the stones are captured and removed.")
                    h("3 · Two things you can’t do")
                    bullet("**Suicide.** You can’t place a stone that would have no liberties — unless it captures something.")
                    bullet("**Ko.** You can’t make a move that recreates an earlier board position. In practice: if you just captured one stone, your opponent can’t instantly capture back — they must play elsewhere first, then may retake.")
                    p("GoTime checks both as you aim and tells you why.")
                    h("4 · Territory: what you’re really playing for")
                    p("Territory is the **empty points you surround** so completely that your opponent can’t get in. At the end, each of your stones and each point of your territory is worth one point.")
                    bullet("**Corners first, then sides, then the middle.** Edges act as free walls, so it takes the fewest stones to surround a corner.")
                    bullet("**Build loose walls, not tight ones.** Stones a gap or two apart still hold an area.")
                    bullet("**Stay connected.** A wall with a hole can be cut, and cut stones can be captured.")
                    bullet("**Don’t fill your own territory.** It gains nothing, and it can fill in the eyes your groups need.")
                    h("5 · Attacking and defending")
                    p("When a group is down to one liberty it’s in **atari** — one more move captures it. Save it by **extending** to gain liberties or **connecting** to a friendly group.")
                    p("Stones inside your territory that can’t make a living group are **dead**, even before they’re captured. At scoring you simply tap them off.")
                    h("6 · Staying alive: the two-eye rule")
                    p("An **eye** is an empty point inside your group, surrounded by your own stones. A group with **one** eye can be killed: the attacker fills every outside liberty, then plays inside the eye. A group with **two separate eyes** can’t be captured at all — playing in either eye would be suicide.")
                    h("7 · Ending & scoring")
                    p("When neither side can gain more, pass. Two passes in a row end the game. Together you tap any stones that are clearly dead, then both accept. Your score is your **stones plus the empty points you surround**. White adds **komi** (7.5, or 6.5 on 9×9) to make up for Black moving first.")
                    h("8 · Playing on your phone")
                    p("Touch the board to aim — a ghost stone floats just above your finger. Slide to adjust, lift, then tap it again (or press **Place**). A red ✕ means the move isn’t legal. **New? Try a 9×9 board** — games are quick.")
                    h("Learn more")
                    link("The Interactive Way to Go", "https://playgo.to/iwtg/en/", "Free, hands-on tutorial with puzzles")
                    link("Sensei’s Library: Rules of Go", "https://senseis.xmp.net/?RulesOfGoIntroductory", "A clear intro, with deeper pages on every rule")
                    link("Wikipedia: Rules of Go", "https://en.wikipedia.org/wiki/Rules_of_Go", "The full picture, including rule-set differences")
                    Button("Got it — let’s play") { dismiss() }
                        .buttonStyle(GoButtonStyle(kind: .primary, big: true))
                        .padding(.top, 18)
                }
                .padding(18)
                .frame(maxWidth: 520)
                .frame(maxWidth: .infinity)
            }
            .background(Theme.background)
            .navigationTitle("How to play Go")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
    }

    private func p(_ s: String) -> some View {
        Text(.init(s)).font(Theme.rounded(16.5)).foregroundStyle(Theme.ink.opacity(0.92)).fixedSize(horizontal: false, vertical: true)
    }
    private func h(_ s: String) -> some View {
        Text(s.uppercased()).font(Theme.rounded(14, .bold)).tracking(0.8).foregroundStyle(Theme.accent).padding(.top, 14)
    }
    private func bullet(_ s: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) { Text("•").foregroundStyle(Theme.accent); p(s) }
    }
    private func link(_ title: String, _ url: String, _ sub: String) -> some View {
        Link(destination: URL(string: url)!) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title + " ↗").font(Theme.rounded(16, .bold)).foregroundStyle(Theme.ink)
                Text(sub).font(Theme.rounded(14)).foregroundStyle(Theme.muted)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(14)
            .background(Theme.card, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Theme.line))
        }
    }
}
