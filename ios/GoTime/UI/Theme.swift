import SwiftUI

/// The web app's warm dark wood palette (public/style.css).
enum Theme {
    static let bg = Color(red: 0x14 / 255, green: 0x11 / 255, blue: 0x0d / 255)
    static let bg2 = Color(red: 0x1d / 255, green: 0x18 / 255, blue: 0x12 / 255)
    static let ink = Color(red: 0xf4 / 255, green: 0xea / 255, blue: 0xd6 / 255)
    static let muted = Color(red: 0xa6 / 255, green: 0x9a / 255, blue: 0x84 / 255)
    static let line = Color(red: 1, green: 236 / 255, blue: 200 / 255).opacity(0.10)
    static let accent = Color(red: 0xe8 / 255, green: 0xb4 / 255, blue: 0x5a / 255)
    static let accentInk = Color(red: 0x2a / 255, green: 0x1c / 255, blue: 0x06 / 255)
    static let danger = Color(red: 1, green: 0x7a / 255, blue: 0x66 / 255)
    static let card = Color(red: 1, green: 244 / 255, blue: 220 / 255).opacity(0.055)
    static let well = Color.black.opacity(0.3)
    static let online = Color(red: 0x62 / 255, green: 0xd2 / 255, blue: 0x6f / 255)
    static let offline = Color(red: 0x6b / 255, green: 0x62 / 255, blue: 0x52 / 255)

    static var background: some View {
        ZStack {
            bg
            RadialGradient(colors: [Color(red: 0x2b / 255, green: 0x22 / 255, blue: 0x17 / 255), bg],
                           center: UnitPoint(x: 0.5, y: -0.1), startRadius: 0, endRadius: 600)
        }
        .ignoresSafeArea()
    }

    static func rounded(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font {
        .system(size: size, weight: weight, design: .rounded)
    }
}

/// The tactile buttons: a lit top edge, a shadowed bottom edge, and a press that sinks.
struct GoButtonStyle: ButtonStyle {
    enum Kind { case plain, primary, danger }
    var kind: Kind = .plain
    var big = false
    /// Stretch to the width it's offered.
    var stretch = false
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        let pressed = configuration.isPressed
        configuration.label
            .font(Theme.rounded(big ? 18 : 16, .semibold))
            .foregroundStyle(kind == .plain ? Theme.ink : kind == .primary ? Theme.accentInk : Color(red: 0.16, green: 0.04, blue: 0.02))
            .lineLimit(1)
            .minimumScaleFactor(0.7)
            .padding(.horizontal, 14)
            .frame(maxWidth: big || stretch ? .infinity : nil, minHeight: big ? 56 : 50)
            .background(fill, in: RoundedRectangle(cornerRadius: big ? 18 : 16, style: .continuous))
            .overlay(alignment: .top) {
                RoundedRectangle(cornerRadius: big ? 18 : 16, style: .continuous)
                    .strokeBorder(LinearGradient(colors: [.white.opacity(kind == .plain ? 0.12 : 0.5), .clear, .black.opacity(0.35)],
                                                 startPoint: .top, endPoint: .bottom), lineWidth: 1.2)
            }
            .shadow(color: (kind == .primary ? Theme.accent.opacity(0.22) : .black.opacity(0.4)), radius: pressed ? 2 : 9, y: pressed ? 1 : 6)
            .scaleEffect(pressed ? 0.985 : 1)
            .offset(y: pressed ? 2 : 0)
            .saturation(enabled ? 1 : 0.3)
            .opacity(enabled ? 1 : 0.6)
            .animation(.easeOut(duration: 0.08), value: pressed)
    }

    private var fill: LinearGradient {
        switch kind {
        case .plain: LinearGradient(colors: [Color(red: 0x3a / 255, green: 0x31 / 255, blue: 0x26 / 255), Color(red: 0x2a / 255, green: 0x23 / 255, blue: 0x1a / 255)], startPoint: .top, endPoint: .bottom)
        case .primary: LinearGradient(colors: [Color(red: 0xf6 / 255, green: 0xcf / 255, blue: 0x80 / 255), Theme.accent, Color(red: 0xd8 / 255, green: 0x9b / 255, blue: 0x3c / 255)], startPoint: .top, endPoint: .bottom)
        case .danger: LinearGradient(colors: [Color(red: 1, green: 0xab / 255, blue: 0x9c / 255), Color(red: 0xf1 / 255, green: 0x70 / 255, blue: 0x5b / 255), Color(red: 0xd9 / 255, green: 0x50 / 255, blue: 0x3b / 255)], startPoint: .top, endPoint: .bottom)
        }
    }
}

/// A glossy stone, for chips and the logo. Colour 0 is an empty seat.
struct StoneChip: View {
    var color: Int
    var size: CGFloat = 30

    var body: some View {
        Group {
            if color == 1 {
                Circle().fill(RadialGradient(colors: [Color(white: 0.42), Color(white: 0.11), .black],
                                             center: UnitPoint(x: 0.32, y: 0.28), startRadius: 0, endRadius: size * 0.6))
            } else if color == 2 {
                Circle().fill(RadialGradient(colors: [.white, Color(red: 0.93, green: 0.91, blue: 0.86), Color(red: 0.72, green: 0.70, blue: 0.64)],
                                             center: UnitPoint(x: 0.32, y: 0.28), startRadius: 0, endRadius: size * 0.6))
            } else {
                Circle().strokeBorder(Theme.muted, style: StrokeStyle(lineWidth: 1, dash: [3, 3]))
                    .background(Circle().fill(.white.opacity(0.08)))
            }
        }
        .frame(width: size, height: size)
        .shadow(color: .black.opacity(color == 0 ? 0 : 0.5), radius: 4, y: 4)
    }
}

/// A card: a faint panel with a hairline edge.
struct Card<Content: View>: View {
    @ViewBuilder var content: Content
    var body: some View {
        VStack(alignment: .leading, spacing: 14) { content }
            .padding(18)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.card, in: RoundedRectangle(cornerRadius: 24, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 24, style: .continuous).strokeBorder(Theme.line))
    }
}

/// A row of choices, each with a small line under it.
struct Choice<Value: Hashable>: View {
    var options: [(value: Value, title: String, sub: String)]
    @Binding var selection: Value

    var body: some View {
        HStack(spacing: 8) {
            ForEach(options.indices, id: \.self) { i in
                let o = options[i]
                let on = o.value == selection
                Button { selection = o.value; Haptics.tick() } label: {
                    VStack(spacing: 1) {
                        Text(o.title).font(Theme.rounded(16, .bold)).foregroundStyle(Theme.ink)
                        Text(o.sub).font(Theme.rounded(11, .medium)).foregroundStyle(Theme.muted)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 9)
                    .background(on ? Theme.accent.opacity(0.16) : Theme.well, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(on ? Theme.accent.opacity(0.75) : Theme.line))
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
    }
}

/// A text field in the app's style.
struct GoField: ViewModifier {
    func body(content: Content) -> some View {
        content
            .font(Theme.rounded(17))
            .foregroundStyle(Theme.ink)
            .tint(Theme.accent)
            .padding(.horizontal, 14).padding(.vertical, 13)
            .background(Color.black.opacity(0.35), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Theme.line))
    }
}
extension View { func goField() -> some View { modifier(GoField()) } }

/// "5m ago" and so on, from milliseconds since 1970.
func ago(_ ms: Double) -> String {
    let m = max(0, Int(((Date().timeIntervalSince1970 * 1000 - ms) / 60000).rounded()))
    if m < 1 { return "just now" }
    if m < 60 { return "\(m)m ago" }
    let h = Int((Double(m) / 60).rounded())
    if h < 24 { return "\(h)h ago" }
    return "\(Int((Double(h) / 24).rounded()))d ago"
}
