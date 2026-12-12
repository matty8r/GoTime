import SwiftUI
import UIKit

/// The board's measurements for a given side length: the web app's `layout()`.
struct BoardGeometry: Equatable {
    var side: CGFloat
    var n: Int
    var cell: CGFloat { side / (CGFloat(n) - 1 + 1.7) }
    var pad: CGFloat { cell * 0.85 }
    var radius: CGFloat { cell * 0.485 }
    var shadowPad: CGFloat { radius * 0.55 }

    func point(_ x: Int, _ y: Int) -> CGPoint { CGPoint(x: pad + CGFloat(x) * cell, y: pad + CGFloat(y) * cell) }
    func point(_ i: Int) -> CGPoint { point(i % n, i / n) }

    func snap(_ p: CGPoint) -> GameSession.Point? {
        let x = Int(((p.x - pad) / cell).rounded()), y = Int(((p.y - pad) / cell).rounded())
        guard x >= 0, y >= 0, x < n, y < n else { return nil }
        return .init(x: x, y: y)
    }

    /// The ghost floats `lift` above a finger so it isn't hidden; near the bottom edge the lift tapers to zero so
    /// the last rows stay reachable.
    func aimY(_ y: CGFloat, lift: CGFloat) -> CGFloat { lift > 0 ? max(y - lift, 2 * y - side) : y }
}

/// The wood and the two stones, drawn once per board size as images (the web app's sprites).
@MainActor
final class BoardArt {
    static let shared = BoardArt()
    private var key: BoardGeometry?
    private(set) var wood: UIImage?
    private(set) var black: UIImage?
    private(set) var white: UIImage?

    func prepare(_ g: BoardGeometry) {
        guard key != g, g.side > 40 else { return }
        key = g
        wood = Self.makeWood(g.side)
        black = Self.makeStone(1, g)
        white = Self.makeStone(2, g)
    }

    func stone(_ color: Int) -> UIImage? { color == 1 ? black : white }

    nonisolated static func color(_ hex: UInt32, _ a: CGFloat = 1) -> CGColor {
        UIColor(red: CGFloat((hex >> 16) & 0xff) / 255, green: CGFloat((hex >> 8) & 0xff) / 255, blue: CGFloat(hex & 0xff) / 255, alpha: a).cgColor
    }

    /// A seeded random sequence (the web app's mulberry32), so the grain is the same every time.
    private struct Rng {
        var seed: UInt32
        mutating func next() -> CGFloat {
            seed = seed &+ 0x6D2B79F5
            var t = (seed ^ (seed >> 15)) &* (1 | seed)
            t = (t &+ ((t ^ (t >> 7)) &* (61 | t))) ^ t
            return CGFloat(t ^ (t >> 14)) / 4294967296
        }
    }

    nonisolated static func makeWood(_ side: CGFloat) -> UIImage {
        UIGraphicsImageRenderer(size: CGSize(width: side, height: side)).image { r in
            let g = r.cgContext
            let space = CGColorSpaceCreateDeviceRGB()
            let base = CGGradient(colorsSpace: space, colors: [color(0xe6bb75), color(0xdcaa5f), color(0xcf9a4d)] as CFArray, locations: [0, 0.45, 1])!
            g.drawLinearGradient(base, start: .zero, end: CGPoint(x: side, y: side), options: [])
            var rnd = Rng(seed: 11)
            // Broad tonal planks.
            for _ in 0..<9 {
                let y = rnd.next() * side, h = side * (0.08 + rnd.next() * 0.18)
                let dark = rnd.next() < 0.5
                let mid = dark ? color(0x6e3c0a, 0.07) : color(0xffe1a0, 0.10)
                let grad = CGGradient(colorsSpace: space, colors: [color(0, 0), mid, color(0, 0)] as CFArray, locations: [0, 0.5, 1])!
                g.saveGState(); g.clip(to: CGRect(x: 0, y: y, width: side, height: h))
                g.drawLinearGradient(grad, start: CGPoint(x: 0, y: y), end: CGPoint(x: 0, y: y + h), options: [])
                g.restoreGState()
            }
            // Fine wavy grain.
            for _ in 0..<190 {
                let y0 = rnd.next() * side, amp = 1.5 + rnd.next() * 6, f = 0.004 + rnd.next() * 0.012, ph = rnd.next() * 6.28
                let path = CGMutablePath()
                var x: CGFloat = -8
                while x <= side + 8 {
                    let y = y0 + sin(x * f + ph) * amp + sin(x * f * 3.3 + ph * 1.7) * amp * 0.28
                    if x == -8 { path.move(to: CGPoint(x: x, y: y)) } else { path.addLine(to: CGPoint(x: x, y: y)) }
                    x += 7
                }
                let rr = (95 + rnd.next() * 40) / 255, gg = (55 + rnd.next() * 30) / 255, bb = (12 + rnd.next() * 22) / 255
                g.setStrokeColor(UIColor(red: rr, green: gg, blue: bb, alpha: 0.03 + rnd.next() * 0.08).cgColor)
                g.setLineWidth(0.5 + rnd.next() * 2.1)
                g.addPath(path); g.strokePath()
            }
            // Knots and pores.
            for _ in 0..<30 {
                let x = rnd.next() * side, y = rnd.next() * side
                g.setFillColor(color(0x5a320a, 0.04 + rnd.next() * 0.06))
                let w = 1 + rnd.next() * 7, h = 0.5 + rnd.next() * 1.2
                g.fillEllipse(in: CGRect(x: x - w, y: y - h, width: w * 2, height: h * 2))
            }
            // Vignette and a lit inner edge.
            let vg = CGGradient(colorsSpace: space, colors: [color(0, 0), color(0x462300, 0.30)] as CFArray, locations: [0, 1])!
            g.drawRadialGradient(vg, startCenter: CGPoint(x: side / 2, y: side / 2), startRadius: side * 0.35,
                                 endCenter: CGPoint(x: side / 2, y: side / 2), endRadius: side * 0.78, options: [.drawsAfterEndLocation])
            g.setStrokeColor(color(0xfff0c8, 0.35)); g.setLineWidth(1.5)
            g.stroke(CGRect(x: 0.75, y: 0.75, width: side - 1.5, height: side - 1.5))
        }
    }

    nonisolated static func makeStone(_ c: Int, _ geo: BoardGeometry) -> UIImage {
        let R = geo.radius, size = 2 * R + 2 * geo.shadowPad, m = size / 2
        return UIGraphicsImageRenderer(size: CGSize(width: size, height: size)).image { r in
            let g = r.cgContext
            let space = CGColorSpaceCreateDeviceRGB()
            g.saveGState()
            g.setShadow(offset: CGSize(width: R * 0.07, height: R * 0.2), blur: R * 0.38, color: color(0x281200, 0.62))
            g.setFillColor(UIColor.black.cgColor)
            g.fillEllipse(in: CGRect(x: m - R * 0.98, y: m - R * 0.98, width: R * 1.96, height: R * 1.96))
            g.restoreGState()
            let disc = CGRect(x: m - R, y: m - R, width: 2 * R, height: 2 * R)
            g.saveGState(); g.addEllipse(in: disc); g.clip()
            if c == 1 {
                let gr = CGGradient(colorsSpace: space, colors: [color(0x858585), color(0x444444), color(0x111111), color(0x000000)] as CFArray, locations: [0, 0.16, 0.58, 1])!
                g.drawRadialGradient(gr, startCenter: CGPoint(x: m - R * 0.34, y: m - R * 0.4), startRadius: R * 0.04, endCenter: CGPoint(x: m, y: m), endRadius: R, options: [.drawsAfterEndLocation])
            } else {
                let gr = CGGradient(colorsSpace: space, colors: [color(0xffffff), color(0xf4f1e8), color(0xd6d2c4), color(0xb3aea0)] as CFArray, locations: [0, 0.55, 0.9, 1])!
                g.drawRadialGradient(gr, startCenter: CGPoint(x: m - R * 0.3, y: m - R * 0.36), startRadius: R * 0.04, endCenter: CGPoint(x: m, y: m), endRadius: R, options: [.drawsAfterEndLocation])
                let sh = CGGradient(colorsSpace: space, colors: [color(0x786e5a, 0), color(0x786e5a, 0.28)] as CFArray, locations: [0, 1])!
                g.drawRadialGradient(sh, startCenter: CGPoint(x: m + R * 0.25, y: m + R * 0.4), startRadius: R * 0.1, endCenter: CGPoint(x: m + R * 0.2, y: m + R * 0.3), endRadius: R * 1.05, options: [.drawsAfterEndLocation])
            }
            let hx = m - R * 0.36, hy = m - R * 0.42
            let sp = CGGradient(colorsSpace: space, colors: [color(0xffffff, c == 1 ? 0.58 : 0.95), color(0xffffff, 0)] as CFArray, locations: [0, 1])!
            g.drawRadialGradient(sp, startCenter: CGPoint(x: hx, y: hy), startRadius: 0, endCenter: CGPoint(x: hx, y: hy), endRadius: R * (c == 1 ? 0.5 : 0.38), options: [])
            g.restoreGState()
        }
    }
}

/// The board: wood, grid, stones, territory while scoring, the last move, ko, the ghost stone you're aiming, and
/// animations. Touch to aim (the ghost floats above your finger), lift, tap the ghost again to place.
struct BoardView: View {
    let session: GameSession
    @State private var touch: Touch?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// No breathing ghost with Reduce Motion on (or `-calm YES`, which UI tests use so the app can go idle).
    private var calm: Bool { reduceMotion || UserDefaults.standard.bool(forKey: "calm") }

    private struct Touch {
        var start: CGPoint
        var lift: CGFloat
        var moved = false
        var confirm = false
        var handled = false     // a tap that did its job on touch-down (scoring, not your turn)
    }

    var body: some View {
        GeometryReader { proxy in
            let side = floor(min(proxy.size.width, proxy.size.height))
            if let s = session.shown, side > 80 {
                let geo = BoardGeometry(side: side, n: s.size)
                let animating = !session.anims.isEmpty || (session.selection != nil && session.myTurn && !calm)
                TimelineView(.animation(paused: !animating)) { timeline in
                    Canvas { ctx, _ in
                        let now = CACurrentMediaTime()
                        draw(ctx, s, geo, now)
                    }
                    .onChange(of: timeline.date) { _, _ in _ = session.pruneAnimations(CACurrentMediaTime()) }
                }
                .frame(width: side, height: side)
                .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                .shadow(color: .black.opacity(0.55), radius: 20, y: 18)
                .contentShape(Rectangle())
                .gesture(DragGesture(minimumDistance: 0, coordinateSpace: .local)
                    .onChanged { v in changed(v, s, geo) }
                    .onEnded { v in ended(v, cancelled: false) })
                .onAppear { BoardArt.shared.prepare(geo) }
                .onChange(of: geo) { _, g in BoardArt.shared.prepare(g) }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .accessibilityElement()
                .accessibilityLabel(accessibilityText(s))
            }
        }
    }

    // MARK: Touch

    private func changed(_ v: DragGesture.Value, _ s: GameState, _ geo: BoardGeometry) {
        if touch == nil {
            var t = Touch(start: v.startLocation, lift: geo.cell)
            // Typing a reply: the tap just closes the keyboard, so a stone isn't aimed or placed by accident.
            if session.typing { session.typing = false; t.handled = true; touch = t; return }
            if s.phase == .scoring && session.me != 0 {
                if let p = geo.snap(v.startLocation) { session.toggleDead(p) }
                t.handled = true; touch = t; return
            }
            guard s.phase == .play, session.me != 0 else { t.handled = true; touch = t; return }
            guard session.myTurn else { session.notYourTurn(); t.handled = true; touch = t; return }
            if let sel = session.selection, session.selectionRefusal == nil {
                let q = geo.point(sel.x, sel.y)
                if hypot(v.startLocation.x - q.x, v.startLocation.y - q.y) < geo.cell * 0.75 { t.confirm = true; touch = t; return }
            }
            touch = t
            aim(v.location, t.lift, geo)
            session.lifting = true
            return
        }
        guard var t = touch, !t.handled else { return }
        if hypot(v.location.x - t.start.x, v.location.y - t.start.y) > 6 { t.moved = true }
        if t.confirm {
            if t.moved { t.confirm = false; session.lifting = true } else { touch = t; return }
        }
        touch = t
        aim(v.location, t.lift, geo)
    }

    private func aim(_ p: CGPoint, _ lift: CGFloat, _ geo: BoardGeometry) {
        guard let pt = geo.snap(CGPoint(x: p.x, y: geo.aimY(p.y, lift: lift))) else { return }
        session.aim(at: pt)
    }

    private func ended(_ v: DragGesture.Value, cancelled: Bool) {
        let place = (touch?.confirm ?? false) && !(touch?.moved ?? true) && !cancelled
        touch = nil
        session.lifting = false
        if place { session.place() }
    }

    // MARK: Drawing

    private func ease(_ t: Double) -> Double { 1 - pow(1 - min(1, max(0, t)), 3) }

    private func drawStone(_ ctx: GraphicsContext, _ color: Int, _ p: CGPoint, _ geo: BoardGeometry, scale: CGFloat = 1, alpha: Double = 1) {
        guard let img = BoardArt.shared.stone(color) else { return }
        let size = (2 * geo.radius + 2 * geo.shadowPad) * scale
        var c = ctx
        c.opacity = alpha
        c.draw(Image(uiImage: img), in: CGRect(x: p.x - size / 2, y: p.y - size / 2, width: size, height: size))
    }

    private func cross(_ ctx: GraphicsContext, _ p: CGPoint, _ h: CGFloat, _ color: Color, _ width: CGFloat) {
        var path = Path()
        path.move(to: CGPoint(x: p.x - h, y: p.y - h)); path.addLine(to: CGPoint(x: p.x + h, y: p.y + h))
        path.move(to: CGPoint(x: p.x + h, y: p.y - h)); path.addLine(to: CGPoint(x: p.x - h, y: p.y + h))
        ctx.stroke(path, with: .color(color), style: StrokeStyle(lineWidth: width, lineCap: .round))
    }

    private func draw(_ ctx: GraphicsContext, _ s: GameState, _ geo: BoardGeometry, _ now: CFTimeInterval) {
        let n = s.size, side = geo.side, cell = geo.cell, pad = geo.pad, R = geo.radius
        if let wood = BoardArt.shared.wood { ctx.draw(Image(uiImage: wood), in: CGRect(x: 0, y: 0, width: side, height: side)) }

        // Grid, star points and coordinates.
        let a = pad, b = pad + CGFloat(n - 1) * cell
        var grid = Path()
        for i in 0..<n {
            let p = pad + CGFloat(i) * cell
            grid.move(to: CGPoint(x: a, y: p)); grid.addLine(to: CGPoint(x: b, y: p))
            grid.move(to: CGPoint(x: p, y: a)); grid.addLine(to: CGPoint(x: p, y: b))
        }
        let ink = Color(red: 45 / 255, green: 26 / 255, blue: 8 / 255)
        ctx.stroke(grid, with: .color(ink.opacity(0.74)), lineWidth: max(0.7, cell * 0.034))
        ctx.stroke(Path(CGRect(x: a, y: a, width: b - a, height: b - a)), with: .color(ink.opacity(0.74)), lineWidth: max(1.4, cell * 0.08))
        for (sx, sy) in Rules.starPoints(n) {
            let p = geo.point(sx, sy), r = cell * 0.12
            ctx.fill(Path(ellipseIn: CGRect(x: p.x - r, y: p.y - r, width: 2 * r, height: 2 * r)), with: .color(Color(red: 40 / 255, green: 22 / 255, blue: 6 / 255).opacity(0.9)))
        }
        let labelColor = Color(red: 70 / 255, green: 40 / 255, blue: 10 / 255).opacity(0.62)
        let font = Font.system(size: max(8, cell * 0.36), weight: .semibold, design: .rounded)
        for i in 0..<n {
            let p = pad + CGFloat(i) * cell
            let col = ctx.resolve(Text(String(Rules.columns[i])).font(font).foregroundStyle(labelColor))
            let row = ctx.resolve(Text("\(n - i)").font(font).foregroundStyle(labelColor))
            ctx.draw(col, at: CGPoint(x: p, y: pad * 0.42)); ctx.draw(col, at: CGPoint(x: p, y: side - pad * 0.42))
            ctx.draw(row, at: CGPoint(x: pad * 0.42, y: p)); ctx.draw(row, at: CGPoint(x: side - pad * 0.42, y: p))
        }

        let scoring = s.phase == .scoring || (s.phase == .done && s.result?.reason == "score")
        let dead = Set(s.dead)
        let score = scoring ? session.rules?.score(dead: dead) : nil
        let aiming = session.myTurn ? session.selection : nil
        let refused = session.selectionRefusal != nil

        // Crosshair through the point being aimed at.
        if let sel = aiming {
            let p = geo.point(sel.x, sel.y)
            var hair = Path()
            hair.move(to: CGPoint(x: a, y: p.y)); hair.addLine(to: CGPoint(x: b, y: p.y))
            hair.move(to: CGPoint(x: p.x, y: a)); hair.addLine(to: CGPoint(x: p.x, y: b))
            ctx.stroke(hair, with: .color(refused ? Color(red: 200 / 255, green: 50 / 255, blue: 30 / 255).opacity(0.55) : Color(red: 40 / 255, green: 90 / 255, blue: 200 / 255).opacity(0.45)),
                       lineWidth: max(1, cell * 0.06))
        }

        // Territory.
        if let score {
            for i in 0..<(n * n) where (s.board[i] == 0 || dead.contains(i)) && score.owner[i] != 0 {
                let p = geo.point(i), h = cell * 0.17
                let r = Path(CGRect(x: p.x - h, y: p.y - h, width: 2 * h, height: 2 * h))
                ctx.fill(r, with: .color(score.owner[i] == 1 ? Color(red: 15 / 255, green: 10 / 255, blue: 5 / 255).opacity(0.85) : Color(red: 1, green: 252 / 255, blue: 240 / 255).opacity(0.95)))
                ctx.stroke(r, with: .color(ink.opacity(0.5)), lineWidth: 1)
            }
        }

        // Stones (a new one drops in; dead ones are faded and crossed).
        var placing: [Int: GameSession.Anim] = [:]
        for an in session.anims where an.kind == .place { placing[an.index] = an }
        for i in 0..<(n * n) {
            let c = s.board[i]
            guard c != 0 else { continue }
            let p = geo.point(i)
            if let an = placing[i] {
                let e = ease((now - an.start) / an.duration)
                drawStone(ctx, c, p, geo, scale: 1 + 0.28 * (1 - e), alpha: 0.35 + 0.65 * e)
            } else if dead.contains(i) {
                drawStone(ctx, c, p, geo, scale: 0.92, alpha: 0.38)
                cross(ctx, p, cell * 0.14, c == 1 ? .white.opacity(0.7) : .black.opacity(0.6), 1.6)
            } else {
                drawStone(ctx, c, p, geo)
            }
        }

        // Captured stones lift away and fade.
        for an in session.anims where an.kind == .capture && now >= an.start {
            let e = ease((now - an.start) / an.duration), p = geo.point(an.index)
            drawStone(ctx, an.color, CGPoint(x: p.x, y: p.y - e * cell * 0.25), geo, scale: 1 - 0.25 * e, alpha: 1 - e)
        }

        // The last move.
        if let lm = s.lastMove, !lm.pass, let x = lm.x, let y = lm.y, s.board[y * n + x] != 0 {
            let p = geo.point(x, y), r = R * 0.46
            ctx.stroke(Path(ellipseIn: CGRect(x: p.x - r, y: p.y - r, width: 2 * r, height: 2 * r)),
                       with: .color(lm.color == 1 ? Color(red: 240 / 255, green: 190 / 255, blue: 100 / 255).opacity(0.95) : Color(red: 190 / 255, green: 100 / 255, blue: 20 / 255).opacity(0.95)),
                       lineWidth: max(1.6, cell * 0.09))
        }

        // The ko point.
        if s.phase == .play, s.ko >= 0, s.ko < s.board.count, s.board[s.ko] == 0 {
            let p = geo.point(s.ko), h = cell * 0.2
            ctx.stroke(Path(CGRect(x: p.x - h, y: p.y - h, width: 2 * h, height: 2 * h)),
                       with: .color(Color(red: 190 / 255, green: 40 / 255, blue: 20 / 255).opacity(0.9)),
                       style: StrokeStyle(lineWidth: max(1.6, cell * 0.09), dash: [cell * 0.14, cell * 0.1]))
        }

        // The ghost stone, breathing; a red ✕ if it can't go there.
        if let sel = aiming {
            let p = geo.point(sel.x, sel.y), pulse = calm ? 1 : 0.5 + 0.5 * sin(now / 0.22)
            drawStone(ctx, session.me, p, geo, scale: session.lifting ? 1.14 : 1, alpha: refused ? 0.4 : 0.55 + 0.15 * pulse)
            if refused { cross(ctx, p, cell * 0.2, Color(red: 210 / 255, green: 45 / 255, blue: 25 / 255).opacity(0.95), max(2, cell * 0.12)) }
        }

        // A refused point pulses.
        for an in session.anims where an.kind == .pulse {
            let e = (now - an.start) / an.duration
            guard e >= 0, e <= 1 else { continue }
            let p = geo.point(an.index), r = R * (0.6 + e * 0.9)
            ctx.stroke(Path(ellipseIn: CGRect(x: p.x - r, y: p.y - r, width: 2 * r, height: 2 * r)),
                       with: .color(Color(red: 215 / 255, green: 50 / 255, blue: 30 / 255).opacity(1 - e)), lineWidth: max(2, cell * 0.12))
        }
    }

    private func accessibilityText(_ s: GameState) -> String {
        var t = "\(s.size) by \(s.size) board, move \(s.moveNumber)."
        if let lm = s.lastMove, let x = lm.x, let y = lm.y, !lm.pass { t += " Last move \(lm.color == 1 ? "Black" : "White") at \(Rules.coord(s.size, x, y))." }
        if let sel = session.selection { t += " Aiming at \(Rules.coord(s.size, sel.x, sel.y))." }
        return t
    }
}
