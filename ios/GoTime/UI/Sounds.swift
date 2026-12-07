import AVFoundation

/// The web app's sounds, made the same way: a stone's clack is a short band-passed noise burst over a falling
/// thump; a refusal is a low buzz; a message or pass is a rising blip. Ambient, so the silent switch mutes them
/// and music keeps playing.
@MainActor
final class Sounds {
    static let shared = Sounds()

    private let engine = AVAudioEngine()
    private var players: [AVAudioPlayerNode] = []
    private var next = 0
    private let format: AVAudioFormat
    private let rate: Double = 44_100
    private var started = false

    var on: Bool {
        get { Prefs.sound }
        set { Prefs.sound = newValue }
    }

    private init() {
        format = AVAudioFormat(standardFormatWithSampleRate: rate, channels: 1)!
        for _ in 0..<6 {
            let p = AVAudioPlayerNode()
            engine.attach(p)
            engine.connect(p, to: engine.mainMixerNode, format: format)
            players.append(p)
        }
        engine.mainMixerNode.outputVolume = 0.9
    }

    private func start() -> Bool {
        if started && engine.isRunning { return true }
        do {
            try AVAudioSession.sharedInstance().setCategory(.ambient, options: [.mixWithOthers])
            try AVAudioSession.sharedInstance().setActive(true)
            try engine.start()
            for p in players { p.play() }
            started = true
        } catch {
            started = false
        }
        return started
    }

    private func play(_ samples: [Float], delay: Double = 0) {
        guard on, start(), let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(samples.count)) else { return }
        buffer.frameLength = AVAudioFrameCount(samples.count)
        samples.withUnsafeBufferPointer { src in buffer.floatChannelData![0].update(from: src.baseAddress!, count: samples.count) }
        let p = players[next]
        next = (next + 1) % players.count
        if delay > 0 {
            Task { @MainActor in
                try? await Task.sleep(for: .seconds(delay))
                p.scheduleBuffer(buffer, completionHandler: nil)
            }
        } else {
            p.scheduleBuffer(buffer, completionHandler: nil)
        }
    }

    /// A stone landing. Captured stones clack quieter and at a few pitches, one after another.
    func clack(strength: Double = 1, pitch: Double = 1, delay: Double = 0) {
        let n = Int(rate * 0.15)
        var out = [Float](repeating: 0, count: n)
        // Band-passed noise: a biquad at 2300 Hz × pitch, Q 0.8, over 50 ms of noise decaying as (1 − t)³.
        let f0 = 2300 * pitch, q = 0.8
        let w = 2 * Double.pi * f0 / rate, alpha = sin(w) / (2 * q)
        let b0 = alpha, b2 = -alpha, a0 = 1 + alpha, a1 = -2 * cos(w), a2 = 1 - alpha
        var x1 = 0.0, x2 = 0.0, y1 = 0.0, y2 = 0.0
        let noiseLen = Int(rate * 0.05)
        for i in 0..<n {
            let x = i < noiseLen ? Double.random(in: -1...1) * pow(1 - Double(i) / Double(noiseLen), 3) : 0
            let y = (b0 * x + b2 * x2 - a1 * y1 - a2 * y2) / a0
            x2 = x1; x1 = x; y2 = y1; y1 = y
            out[i] = Float(y * 0.6 * strength)
        }
        // The thump: a sine falling from 230 to 90 Hz × pitch, fading out over 130 ms.
        var phase = 0.0
        for i in 0..<n {
            let t = Double(i) / rate
            guard t < 0.14 else { break }
            let f = 230 * pitch * pow(90.0 / 230.0, min(t / 0.07, 1))
            phase += 2 * Double.pi * f / rate
            let g = 0.5 * strength * pow(0.002, min(t / 0.13, 1))
            out[i] += Float(sin(phase) * g)
        }
        play(out, delay: delay)
    }

    /// A refusal.
    func buzz() {
        let n = Int(rate * 0.2)
        var out = [Float](repeating: 0, count: n)
        var phase = 0.0
        for i in 0..<n {
            let t = Double(i) / rate
            let f = 130 - 40 * min(t / 0.16, 1)
            phase += f / rate
            let square: Double = phase.truncatingRemainder(dividingBy: 1) < 0.5 ? 1 : -1
            out[i] = Float(square * 0.12 * pow(0.008, min(t / 0.18, 1)))
        }
        play(out)
    }

    /// A message, or a pass.
    func blip() {
        let n = Int(rate * 0.18)
        var out = [Float](repeating: 0, count: n)
        var phase = 0.0
        for i in 0..<n {
            let t = Double(i) / rate
            let f = 760 * pow(1180.0 / 760.0, min(t / 0.08, 1))
            phase += 2 * Double.pi * f / rate
            out[i] = Float(sin(phase) * 0.12 * pow(0.008, min(t / 0.16, 1)))
        }
        play(out)
    }
}
