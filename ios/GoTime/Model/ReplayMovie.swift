import AVFoundation
import UIKit

/// Writes a replay to an H.264 movie (1080×1350) for the share sheet. Each beat is one frame held for its time.
enum ReplayMovie {
    struct Failed: Error { var reason: String }

    /// `frames[i]` is the picture for `script.beats[i]`. Returns the movie's file URL.
    static func write(frames: [UIImage], script: ReplayScript, title: String,
                      progress: @escaping @Sendable (Double) -> Void = { _ in }) async throws -> URL {
        let size = ReplayArt.size
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("\(title).mp4")
        try? FileManager.default.removeItem(at: url)
        let writer = try AVAssetWriter(outputURL: url, fileType: .mp4)
        let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
            AVVideoCodecKey: AVVideoCodecType.h264,
            AVVideoWidthKey: Int(size.width),
            AVVideoHeightKey: Int(size.height),
            AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: 6_000_000, AVVideoMaxKeyFrameIntervalKey: 30],
        ])
        input.expectsMediaDataInRealTime = false
        let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
            kCVPixelBufferWidthKey as String: Int(size.width),
            kCVPixelBufferHeightKey as String: Int(size.height),
        ])
        guard writer.canAdd(input) else { throw Failed(reason: "can't add video") }
        writer.add(input)
        guard writer.startWriting() else { throw writer.error ?? Failed(reason: "can't start") }
        writer.startSession(atSourceTime: .zero)

        let scale: CMTimeScale = 600
        var t: Double = 0
        for (i, beat) in script.beats.enumerated() {
            while !input.isReadyForMoreMediaData { try await Task.sleep(for: .milliseconds(5)) }
            guard let pool = adaptor.pixelBufferPool, let buffer = pixelBuffer(frames[i], pool: pool) else { throw Failed(reason: "no buffer") }
            adaptor.append(buffer, withPresentationTime: CMTime(seconds: t, preferredTimescale: scale))
            t += beat.seconds
            progress(Double(i + 1) / Double(script.beats.count))
        }
        input.markAsFinished()
        writer.endSession(atSourceTime: CMTime(seconds: t, preferredTimescale: scale))
        await writer.finishWriting()
        guard writer.status == .completed else { throw writer.error ?? Failed(reason: "didn't finish") }
        return url
    }

    private static func pixelBuffer(_ image: UIImage, pool: CVPixelBufferPool) -> CVPixelBuffer? {
        var out: CVPixelBuffer?
        CVPixelBufferPoolCreatePixelBuffer(nil, pool, &out)
        guard let buffer = out, let cg = image.cgImage else { return nil }
        CVPixelBufferLockBaseAddress(buffer, [])
        defer { CVPixelBufferUnlockBaseAddress(buffer, []) }
        guard let ctx = CGContext(data: CVPixelBufferGetBaseAddress(buffer), width: CVPixelBufferGetWidth(buffer), height: CVPixelBufferGetHeight(buffer),
                                  bitsPerComponent: 8, bytesPerRow: CVPixelBufferGetBytesPerRow(buffer), space: CGColorSpaceCreateDeviceRGB(),
                                  bitmapInfo: CGImageAlphaInfo.noneSkipFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue) else { return nil }
        ctx.draw(cg, in: CGRect(x: 0, y: 0, width: CVPixelBufferGetWidth(buffer), height: CVPixelBufferGetHeight(buffer)))
        return buffer
    }
}
