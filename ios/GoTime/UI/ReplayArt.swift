import UIKit

/// Draws one frame of a game's replay at 1080×1920 (9:16, for stories, reels and Messages): one player's card
/// at the top and the other's at the bottom, the board between them in the app's wood and stones, a caption under
/// the board, and when someone talks, a bubble beside their own card, never over the board.
/// The player and the exported movie use the same frames. Safe to use off the main thread.
struct ReplayArt {
    static let size = CGSize(width: 1080, height: 1920)

    let state: GameState
    let replay: Replay
    private let geo: BoardGeometry
    private let boardOrigin = CGPoint(x: 90, y: 490)
    private let wood: UIImage
    private let stones: [Int: UIImage]

    init(state: GameState, replay: Replay) {
        self.state = state
        self.replay = replay
        geo = BoardGeometry(side: 900, n: replay.size)
        wood = BoardArt.makeWood(900)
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

    /// Whoever is sharing sits at the bottom, as in the app; for a spectator, Black.
    var bottomColor: Int { state.you == 2 ? 2 : 1 }

    // Where things go, top to bottom.
    private static let topCard = CGRect(x: 70, y: 70, width: 940, height: 130)
    private static let topTalk = CGRect(x: 70, y: 222, width: 940, height: 246)       // between the top card and the board
    private static let captionY: CGFloat = 1404
    private static let bottomTalk = CGRect(x: 70, y: 1512, width: 940, height: 228)  // between the caption and the bottom card
    private static let bottomCard = CGRect(x: 70, y: 1760, width: 940, height: 130)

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

        // The players: one at the top, one at the bottom.
        for (color, rect) in [(3 - bottomColor, Self.topCard), (bottomColor, Self.bottomCard)] {
            let card = UIBezierPath(roundedRect: rect, cornerRadius: 32)
            Self.card.setFill(); card.fill()
            Self.cardLine.setStroke(); card.lineWidth = 2; card.stroke()
            let x0 = rect.minX, y0 = rect.minY
            stones[color]?.draw(in: chip(CGPoint(x: x0 + 66, y: y0 + 65), radius: 38))
            text(name(color), Self.rounded(46, .bold), Self.ink, CGRect(x: x0 + 124, y: y0 + 12, width: 560, height: 58))
            text(color == 1 ? "Black" : "White", Self.rounded(28, .medium), Self.muted, CGRect(x: x0 + 124, y: y0 + 72, width: 300, height: 40))
            text("\(pos.captures[color] ?? 0)", Self.rounded(46, .bold), Self.ink, CGRect(x: rect.maxX - 230, y: y0 + 12, width: 200, height: 58), align: .right)
            text("captured", Self.rounded(28, .medium), Self.muted, CGRect(x: rect.maxX - 230, y: y0 + 72, width: 200, height: 40), align: .right)
        }
        text("GoTime", Self.rounded(28, .semibold), Self.accent, CGRect(x: W - 300, y: 18, width: 260, height: 40), align: .right)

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

        if beat.kind == .chat, let msg = beat.message { bubble(msg, top: msg.color != bottomColor) }

        // The caption.
        let (big, small) = caption(beat)
        let headline = beat.kind == .title || beat.kind == .result
        text(big, Self.rounded(headline ? 60 : 44, .bold), Self.ink, CGRect(x: 40, y: Self.captionY, width: W - 80, height: 74), align: .center)
        if !small.isEmpty {
            text(small, Self.rounded(32, .semibold), Self.muted, CGRect(x: 40, y: Self.captionY + 66, width: W - 80, height: 44), align: .center)
        }
    }

    /// A message in a bubble beside its sender's card (below the top card, or above the bottom one), its tail
    /// pointing at their stone. Black's bubbles are dark, White's are cream. Long messages get smaller type.
    private func bubble(_ m: ChatMessage, top: Bool) {
        let zone = top ? Self.topTalk : Self.bottomTalk
        let inset: CGFloat = 30, tail: CGFloat = 22
        let white = m.color == 2
        let fill = white ? Self.rgb(0xf4efe4) : Self.rgb(0x0f0c09)
        let ink = white ? Self.rgb(0x1d160d) : Self.ink
        let para = NSMutableParagraphStyle(); para.lineBreakMode = .byWordWrapping
        let maxText = CGSize(width: zone.width - 2 * inset, height: zone.height - tail - 2 * inset)
        var font = Self.rounded(46, .semibold), box = CGRect.zero
        for size in [46, 40, 35, 31, 28] as [CGFloat] {
            font = Self.rounded(size, .semibold)
            box = (m.text as NSString).boundingRect(with: CGSize(width: maxText.width, height: .greatestFiniteMagnitude), options: [.usesLineFragmentOrigin],
                                                    attributes: [.font: font, .paragraphStyle: para], context: nil)
            if box.height <= maxText.height { break }
        }
        let w = min(zone.width, max(220, ceil(box.width) + 2 * inset)), h = min(maxText.height, ceil(box.height)) + 2 * inset
        let x = zone.minX
        let y = top ? zone.minY + tail : zone.maxY - tail - h
        let body = CGRect(x: x, y: y, width: w, height: h)
        let path = UIBezierPath(roundedRect: body, cornerRadius: 34)
        // The tail, under the sender's stone on the card.
        let tx = Self.topCard.minX + 66
        let tailPath = UIBezierPath()
        if top {
            tailPath.move(to: CGPoint(x: tx - 20, y: body.minY + 1)); tailPath.addLine(to: CGPoint(x: tx, y: body.minY - tail)); tailPath.addLine(to: CGPoint(x: tx + 20, y: body.minY + 1))
        } else {
            tailPath.move(to: CGPoint(x: tx - 20, y: body.maxY - 1)); tailPath.addLine(to: CGPoint(x: tx, y: body.maxY + tail)); tailPath.addLine(to: CGPoint(x: tx + 20, y: body.maxY - 1))
        }
        tailPath.close()
        fill.setFill(); path.fill(); tailPath.fill()
        (white ? Self.rgb(0xd8d0bd) : Self.accent.withAlphaComponent(0.45)).setStroke()
        path.lineWidth = 2.5; path.stroke()
        fill.setFill(); tailPath.fill()
        (m.text as NSString).draw(with: CGRect(x: body.minX + inset, y: body.minY + inset, width: maxText.width, height: h - 2 * inset),
                                  options: [.usesLineFragmentOrigin, .truncatesLastVisibleLine],
                                  attributes: [.font: font, .foregroundColor: ink, .paragraphStyle: para], context: nil)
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
