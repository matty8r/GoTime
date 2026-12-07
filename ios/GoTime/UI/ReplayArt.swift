import UIKit

/// Draws one frame of a game's replay at 1080×1350 (portrait, for socials and Messages): the two players with
/// their captures, the board in the app's wood and stones, a caption, and a chat bubble when someone is talking.
/// The player and the exported movie use the same frames. Safe to use off the main thread.
struct ReplayArt {
    static let size = CGSize(width: 1080, height: 1350)

    let state: GameState
    let replay: Replay
    private let geo: BoardGeometry
    private let boardOrigin = CGPoint(x: 70, y: 250)
    private let wood: UIImage
    private let stones: [Int: UIImage]

    init(state: GameState, replay: Replay) {
        self.state = state
        self.replay = replay
        geo = BoardGeometry(side: 940, n: replay.size)
        wood = BoardArt.makeWood(940)
        stones = [1: BoardArt.makeStone(1, geo), 2: BoardArt.makeStone(2, geo)]
    }

    // MARK: Colours and type

    private static func rgb(_ hex: UInt32, _ a: CGFloat = 1) -> UIColor {
        UIColor(red: CGFloat((hex >> 16) & 0xff) / 255, green: CGFloat((hex >> 8) & 0xff) / 255, blue: CGFloat(hex & 0xff) / 255, alpha: a)
    }
    private static let background = rgb(0x18130d), card = rgb(0x251e15), cardLine = rgb(0x483c2c)
    private static let ink = rgb(0xf4ead6), muted = rgb(0xa69a84), accent = rgb(0xe8b45a), line = rgb(0x3c2812)
    private static func rounded(_ size: CGFloat, _ weight: UIFont.Weight) -> UIFont {
        let f = UIFont.systemFont(ofSize: size, weight: weight)
        return f.fontDescriptor.withDesign(.rounded).map { UIFont(descriptor: $0, size: size) } ?? f
    }

    // MARK: Words

    func name(_ color: Int) -> String { state.name(color) }

    func caption(_ beat: ReplayScript.Beat) -> (String, String) {
        let n = replay.size
        switch beat.kind {
        case .title:
            return ("\(name(1)) vs \(name(2))", "\(n)×\(n) · \(replay.count) moves · played on GoTime")
        case .result:
            guard let r = state.result else { return ("Game over", "") }
            if r.reason == "resign" { return ("\(name(r.winner)) wins", "\(name(3 - r.winner)) resigned") }
            return ("\(name(r.winner)) wins by \(fmt(r.margin ?? 0))",
                    "Black \(fmt(r.black ?? 0)) · White \(fmt(r.white ?? 0)) + \(fmt(r.komi ?? state.komi)) komi")
        default:
            let k = beat.position
            guard k > 0, let m = replay.positions[k].lastMove else { return ("Empty board", "") }
            let took = m.captured.count
            let what = m.pass ? "\(name(m.color)) passes"
                : "\(name(m.color)) plays \(Rules.coord(n, m.x ?? 0, m.y ?? 0))" + (took > 0 ? " · captures \(took)" : "")
            return (what, "Move \(k) of \(replay.count)")
        }
    }

    // MARK: Drawing

    func image(_ beat: ReplayScript.Beat) -> UIImage {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        return UIGraphicsImageRenderer(size: Self.size, format: format).image { r in draw(r.cgContext, beat) }
    }

    private func draw(_ g: CGContext, _ beat: ReplayScript.Beat) {
        let W = Self.size.width
        let pos = replay.positions[min(beat.position, replay.count)]
        g.setFillColor(Self.background.cgColor)
        g.fill(CGRect(origin: .zero, size: Self.size))

        // The players.
        for (color, x0) in [(1, CGFloat(70)), (2, CGFloat(560))] {
            let card = UIBezierPath(roundedRect: CGRect(x: x0, y: 60, width: 450, height: 130), cornerRadius: 30)
            Self.card.setFill(); card.fill()
            Self.cardLine.setStroke(); card.lineWidth = 2; card.stroke()
            stones[color]?.draw(in: chip(CGPoint(x: x0 + 62, y: 125), radius: 34))
            text(name(color), Self.rounded(44, .bold), Self.ink, CGRect(x: x0 + 116, y: 70, width: 230, height: 56))
            text(color == 1 ? "Black" : "White", Self.rounded(28, .medium), Self.muted, CGRect(x: x0 + 116, y: 128, width: 200, height: 40))
            text("\(pos.captures[color] ?? 0)", Self.rounded(44, .bold), Self.ink, CGRect(x: x0 + 300, y: 70, width: 120, height: 56), align: .right)
            text("captured", Self.rounded(28, .medium), Self.muted, CGRect(x: x0 + 260, y: 128, width: 160, height: 40), align: .right)
        }
        text("GoTime", Self.rounded(28, .semibold), Self.accent, CGRect(x: W - 300, y: 8, width: 260, height: 40), align: .right)

        // The board.
        let o = boardOrigin, side = geo.side, n = replay.size
        g.saveGState()
        g.translateBy(x: o.x, y: o.y)
        UIBezierPath(roundedRect: CGRect(x: 0, y: 0, width: side, height: side), cornerRadius: 26).addClip()
        wood.draw(in: CGRect(x: 0, y: 0, width: side, height: side))
        g.setStrokeColor(Self.line.cgColor); g.setLineWidth(1.6)
        for i in 0..<n {
            let a = geo.point(i, 0), b = geo.point(i, n - 1), c = geo.point(0, i), d = geo.point(n - 1, i)
            g.move(to: a); g.addLine(to: b); g.move(to: c); g.addLine(to: d)
        }
        g.strokePath()
        g.setFillColor(Self.line.cgColor)
        for (x, y) in Rules.starPoints(n) {
            let p = geo.point(x, y); let r = max(4, geo.cell * 0.07)
            g.fillEllipse(in: CGRect(x: p.x - r, y: p.y - r, width: 2 * r, height: 2 * r))
        }
        let labels = Self.rounded(min(30, max(16, geo.cell * 0.24)), .semibold), labelColor = Self.rgb(0x6e4e28)
        for i in 0..<n {
            let top = geo.point(i, 0), left = geo.point(0, i)
            let h = ceil(labels.lineHeight), w = h * 2.4
            text(String(Rules.columns[i]), labels, labelColor, CGRect(x: top.x - w / 2, y: geo.pad * 0.42 - h / 2, width: w, height: h), align: .center)
            text("\(n - i)", labels, labelColor, CGRect(x: geo.pad * 0.42 - w / 2, y: left.y - h / 2, width: w, height: h), align: .center)
        }

        let final = beat.kind == .result && state.result?.reason == "score"
        let dead: Set<Int> = final ? Set(state.dead) : []
        for (i, c) in pos.board.enumerated() where c != 0 {
            guard let img = stones[c] else { continue }
            let p = geo.point(i)
            img.draw(in: CGRect(x: p.x - img.size.width / 2, y: p.y - img.size.height / 2, width: img.size.width, height: img.size.height),
                     blendMode: .normal, alpha: dead.contains(i) ? 0.45 : 1)
        }
        if final {
            let owner = Rules(size: n, board: pos.board).score(dead: dead).owner
            for i in owner.indices where owner[i] != 0 && (pos.board[i] == 0 || dead.contains(i)) {
                let p = geo.point(i), r = geo.cell * 0.16
                g.setFillColor(owner[i] == 1 ? Self.rgb(0x120e0a).cgColor : Self.rgb(0xfcf8ee).cgColor)
                g.fill(CGRect(x: p.x - r, y: p.y - r, width: 2 * r, height: 2 * r))
            }
        }
        if beat.kind == .move || beat.kind == .chat, let m = pos.lastMove, !m.pass, let x = m.x, let y = m.y {
            let p = geo.point(x, y), r = geo.radius * 0.38
            g.setStrokeColor(Self.accent.cgColor); g.setLineWidth(max(4, geo.cell * 0.05))
            g.strokeEllipse(in: CGRect(x: p.x - r, y: p.y - r, width: 2 * r, height: 2 * r))
        }
        g.restoreGState()

        if beat.kind == .chat, let msg = beat.message { bubble(msg) }

        // The caption.
        let (big, small) = caption(beat)
        let headline = beat.kind == .title || beat.kind == .result
        text(big, Self.rounded(headline ? 64 : 44, .bold), Self.ink, CGRect(x: 40, y: headline ? 1205 : 1215, width: W - 80, height: 80), align: .center)
        if !small.isEmpty {
            text(small, Self.rounded(34, .semibold), Self.muted, CGRect(x: 40, y: 1290, width: W - 80, height: 46), align: .center)
        }
    }

    /// A message laid over the lower part of the board, with who said it.
    private func bubble(_ m: ChatMessage) {
        let width: CGFloat = 900, inset: CGFloat = 30
        let body = Self.rounded(42, .semibold)
        let para = NSMutableParagraphStyle(); para.lineBreakMode = .byWordWrapping
        let attrs: [NSAttributedString.Key: Any] = [.font: body, .foregroundColor: Self.ink, .paragraphStyle: para]
        let textWidth = width - 2 * inset
        let bounds = (m.text as NSString).boundingRect(with: CGSize(width: textWidth, height: 420), options: [.usesLineFragmentOrigin], attributes: attrs, context: nil)
        let textHeight = min(ceil(bounds.height), 420)
        let height = inset + 44 + 10 + textHeight + inset
        let rect = CGRect(x: (Self.size.width - width) / 2, y: boardOrigin.y + geo.side - 30 - height, width: width, height: height)
        let path = UIBezierPath(roundedRect: rect, cornerRadius: 30)
        UIColor(red: 20 / 255, green: 16 / 255, blue: 11 / 255, alpha: 0.93).setFill(); path.fill()
        Self.accent.withAlphaComponent(0.55).setStroke(); path.lineWidth = 3; path.stroke()
        var nameX = rect.minX + inset
        if let c = m.color, c == 1 || c == 2, let s = stones[c] {
            s.draw(in: chip(CGPoint(x: nameX + 20, y: rect.minY + inset + 22), radius: 20))
            nameX += 54
        }
        text(m.from.isEmpty ? "Someone" : m.from, Self.rounded(32, .bold), Self.accent, CGRect(x: nameX, y: rect.minY + inset, width: width - 2 * inset - 54, height: 44))
        (m.text as NSString).draw(with: CGRect(x: rect.minX + inset, y: rect.minY + inset + 54, width: textWidth, height: textHeight),
                                  options: [.usesLineFragmentOrigin, .truncatesLastVisibleLine], attributes: attrs, context: nil)
    }

    /// Where to draw a stone image so its disc (not its shadow margin) has this radius.
    private func chip(_ c: CGPoint, radius: CGFloat) -> CGRect {
        let full = radius * (geo.radius + geo.shadowPad) / geo.radius
        return CGRect(x: c.x - full, y: c.y - full, width: 2 * full, height: 2 * full)
    }

    private func text(_ s: String, _ font: UIFont, _ color: UIColor, _ rect: CGRect, align: NSTextAlignment = .left) {
        let para = NSMutableParagraphStyle(); para.alignment = align; para.lineBreakMode = .byTruncatingTail
        (s as NSString).draw(in: rect, withAttributes: [.font: font, .foregroundColor: color, .paragraphStyle: para])
    }
}
