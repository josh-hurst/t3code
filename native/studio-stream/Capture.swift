import CoreGraphics
import CoreMedia
import CoreVideo
import Foundation
import ScreenCaptureKit
import VideoToolbox

struct EncodedFrame {
  let isKey: Bool
  let payload: Data
  let avcC: Data?
  let displayTime: UInt64
  let encodeMs: Double
}

struct WindowTarget {
  let bundleId: String
  let pid: pid_t?
  let title: String?

  /// Bundle identifiers compare without case: Studio's is "com.Roblox.RobloxStudio", the player's all lower case.
  func owns(_ bundleIdentifier: String?) -> Bool {
    bundleIdentifier?.caseInsensitiveCompare(bundleId) == .orderedSame
  }
}

final class Encoder: @unchecked Sendable {
  let session: VTCompressionSession
  let width: Int
  let height: Int

  init(width: Int, height: Int, fps: Int, bitrate: Int) throws {
    let specification: [CFString: Any] = [
      kVTVideoEncoderSpecification_EnableLowLatencyRateControl: true,
      kVTVideoEncoderSpecification_RequireHardwareAcceleratedVideoEncoder: true,
    ]
    var created: VTCompressionSession?
    let status = VTCompressionSessionCreate(
      allocator: nil, width: Int32(width), height: Int32(height), codecType: kCMVideoCodecType_H264,
      encoderSpecification: specification as CFDictionary, imageBufferAttributes: nil, compressedDataAllocator: nil,
      outputCallback: nil, refcon: nil, compressionSessionOut: &created)
    guard status == noErr, let created else {
      throw NSError(domain: "VTCompressionSessionCreate", code: Int(status))
    }
    session = created
    self.width = width
    self.height = height
    let properties: [CFString: Any] = [
      kVTCompressionPropertyKey_RealTime: true,
      kVTCompressionPropertyKey_AllowFrameReordering: false,
      kVTCompressionPropertyKey_ProfileLevel: kVTProfileLevel_H264_ConstrainedHigh_AutoLevel,
      kVTCompressionPropertyKey_AverageBitRate: bitrate,
      kVTCompressionPropertyKey_ExpectedFrameRate: fps,
      kVTCompressionPropertyKey_MaxKeyFrameInterval: 100_000,
      kVTCompressionPropertyKey_MaxKeyFrameIntervalDuration: 3600,
      kVTCompressionPropertyKey_ColorPrimaries: kCVImageBufferColorPrimaries_ITU_R_709_2,
      kVTCompressionPropertyKey_TransferFunction: kCVImageBufferTransferFunction_ITU_R_709_2,
      kVTCompressionPropertyKey_YCbCrMatrix: kCVImageBufferYCbCrMatrix_ITU_R_709_2,
    ]
    for (key, value) in properties {
      let result = VTSessionSetProperty(created, key: key, value: value as CFTypeRef)
      if result != noErr { Output.log("encoder property \(key) failed: \(result)") }
    }
    VTCompressionSessionPrepareToEncodeFrames(created)
  }

  deinit {
    VTCompressionSessionInvalidate(session)
  }

  func setBitrate(_ bitrate: Int) {
    VTSessionSetProperty(session, key: kVTCompressionPropertyKey_AverageBitRate, value: bitrate as CFNumber)
  }

  func encode(
    _ pixelBuffer: CVPixelBuffer, pts: CMTime, displayTime: UInt64, forceKey: Bool,
    output: @escaping (EncodedFrame) -> Void
  ) {
    let started = mach_absolute_time()
    let options = forceKey ? [kVTEncodeFrameOptionKey_ForceKeyFrame: true] as CFDictionary : nil
    VTCompressionSessionEncodeFrame(
      session, imageBuffer: pixelBuffer, presentationTimeStamp: pts, duration: .invalid,
      frameProperties: options, infoFlagsOut: nil
    ) { status, _, sampleBuffer in
      guard status == noErr, let sampleBuffer, let block = sampleBuffer.dataBuffer else {
        if status != noErr { Output.log("encode failed: \(status)") }
        return
      }
      let attachments = CMSampleBufferGetSampleAttachmentsArray(sampleBuffer, createIfNecessary: false) as? [[CFString: Any]]
      let isKey = !(attachments?.first?[kCMSampleAttachmentKey_NotSync] as? Bool ?? false)
      var avcC: Data?
      if isKey, let format = sampleBuffer.formatDescription,
        let atoms = CMFormatDescriptionGetExtension(
          format, extensionKey: kCMFormatDescriptionExtension_SampleDescriptionExtensionAtoms) as? [String: Any]
      {
        avcC = atoms["avcC"] as? Data
      }
      let length = CMBlockBufferGetDataLength(block)
      var payload = Data(count: length)
      payload.withUnsafeMutableBytes { bytes in
        _ = CMBlockBufferCopyDataBytes(block, atOffset: 0, dataLength: length, destination: bytes.baseAddress!)
      }
      output(
        EncodedFrame(
          isKey: isKey, payload: payload, avcC: avcC, displayTime: displayTime,
          encodeMs: machMs(mach_absolute_time() &- started)))
    }
  }
}

/// SCStream lifecycle plus encoding. Stream operations run one at a time on the main actor;
/// sample handling and encoder state live on `queue`.
final class Capture: NSObject, SCStreamOutput, SCStreamDelegate, @unchecked Sendable {
  let queue = DispatchQueue(label: "t3.studio-stream.capture", qos: .userInteractive)
  var onFrame: ((EncodedFrame) -> Void)?
  var onStop: ((Error) -> Void)?
  var fps = 60

  private var chain: Task<Void, Never>?
  private var stream: SCStream?

  private var encoder: Encoder?
  private var bitrate = 8_000_000
  private var gate = false
  private var forceKey = true
  private var lastPixelBuffer: CVPixelBuffer?
  private var lastPTS = CMTime.invalid
  private var lastDisplayTime: UInt64 = 0
  private var lastStatus: SCFrameStatus?

  func start(window: SCWindow, crop: CGRect, width: Int, height: Int, bitrate: Int) {
    let configuration = makeConfiguration(crop: crop, width: width, height: height)
    enqueue { [self] in
      await stopStream()
      queue.sync {
        self.bitrate = bitrate
        encoder = nil
        lastPixelBuffer = nil
        forceKey = true
      }
      let stream = SCStream(filter: SCContentFilter(desktopIndependentWindow: window), configuration: configuration, delegate: self)
      do {
        try stream.addStreamOutput(self, type: .screen, sampleHandlerQueue: queue)
        try await stream.startCapture()
        self.stream = stream
        Output.log("capture started \(width)x\(height) from \(Int(crop.width))x\(Int(crop.height)) pt")
      } catch {
        onStop?(error)
      }
    }
  }

  func update(crop: CGRect, width: Int, height: Int) {
    let configuration = makeConfiguration(crop: crop, width: width, height: height)
    enqueue { [self] in
      guard let stream else { return }
      do { try await stream.updateConfiguration(configuration) } catch { Output.log("capture update failed: \(error)") }
    }
  }

  func stop() {
    enqueue { [self] in
      await stopStream()
      queue.sync {
        encoder = nil
        lastPixelBuffer = nil
      }
    }
  }

  func setGate(_ open: Bool) {
    queue.async { [self] in
      if open, !gate { forceKey = true }
      gate = open
      if !open { lastPixelBuffer = nil }
    }
  }

  func setBitrate(_ value: Int) {
    queue.async { [self] in
      bitrate = value
      encoder?.setBitrate(value)
    }
  }

  /// Re-encodes the last captured frame as a key frame so a joining or recovering viewer does not
  /// wait for the next capture (window capture can go quiet on static content).
  func requestKey() {
    queue.async { [self] in
      guard gate, let pixelBuffer = lastPixelBuffer, let encoder,
        CVPixelBufferGetWidth(pixelBuffer) == encoder.width, CVPixelBufferGetHeight(pixelBuffer) == encoder.height
      else {
        forceKey = true
        return
      }
      let pts = CMTimeAdd(lastPTS, CMTime(value: 1, timescale: 1000))
      lastPTS = pts
      encoder.encode(pixelBuffer, pts: pts, displayTime: lastDisplayTime, forceKey: true) { [weak self] in self?.onFrame?($0) }
    }
  }

  func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
    guard type == .screen,
      let attachments = CMSampleBufferGetSampleAttachmentsArray(sampleBuffer, createIfNecessary: false) as? [[String: Any]],
      let rawStatus = attachments.first?[SCStreamFrameInfo.status.rawValue] as? Int,
      let status = SCFrameStatus(rawValue: rawStatus)
    else { return }
    if status != lastStatus, status != .idle {
      if status == .suspended { Output.log("capture suspended (display asleep or screen locked?)") }
      if lastStatus == .suspended { Output.log("capture resumed") }
      lastStatus = status
    }
    guard gate, status == .complete, let pixelBuffer = sampleBuffer.imageBuffer else { return }
    let width = CVPixelBufferGetWidth(pixelBuffer), height = CVPixelBufferGetHeight(pixelBuffer)
    if encoder?.width != width || encoder?.height != height {
      do {
        encoder = try Encoder(width: width, height: height, fps: fps, bitrate: bitrate)
        forceKey = true
        Output.log("encoder \(width)x\(height) @\(fps) \(bitrate) bit/s")
      } catch {
        encoder = nil
        Output.error("Could not start the hardware H.264 encoder (\(error))")
        return
      }
    }
    guard let encoder else { return }
    let displayTime = attachments.first?[SCStreamFrameInfo.displayTime.rawValue] as? UInt64 ?? mach_absolute_time()
    var pts = sampleBuffer.presentationTimeStamp
    if lastPTS.isValid, CMTimeCompare(pts, lastPTS) <= 0 { pts = CMTimeAdd(lastPTS, CMTime(value: 1, timescale: 10_000)) }
    lastPixelBuffer = pixelBuffer
    lastPTS = pts
    lastDisplayTime = displayTime
    encoder.encode(pixelBuffer, pts: pts, displayTime: displayTime, forceKey: forceKey) { [weak self] in self?.onFrame?($0) }
    forceKey = false
  }

  func stream(_ stream: SCStream, didStopWithError error: Error) {
    onStop?(error)
  }

  private func enqueue(_ operation: @escaping @MainActor () async -> Void) {
    let previous = chain
    chain = Task { @MainActor in
      await previous?.value
      await operation()
    }
  }

  @MainActor private func stopStream() async {
    guard let stream else { return }
    self.stream = nil
    try? await stream.stopCapture()
  }

  private func makeConfiguration(crop: CGRect, width: Int, height: Int) -> SCStreamConfiguration {
    let configuration = SCStreamConfiguration()
    configuration.sourceRect = crop
    configuration.width = width
    configuration.height = height
    configuration.scalesToFit = true
    configuration.preservesAspectRatio = false
    configuration.minimumFrameInterval = CMTime(value: 1, timescale: CMTimeScale(fps))
    configuration.queueDepth = 3
    configuration.pixelFormat = kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange
    configuration.colorMatrix = CGDisplayStream.yCbCrMatrix_ITU_R_709_2
    configuration.colorSpaceName = CGColorSpace.sRGB
    configuration.showsCursor = false
    configuration.capturesAudio = false
    return configuration
  }

  @MainActor static func findWindow(_ target: WindowTarget, id: CGWindowID?) async throws -> (SCWindow, CGFloat)? {
    let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: false)
    let candidates = content.windows.filter { window in
      guard let app = window.owningApplication else { return false }
      let owned = target.pid.map { app.processID == $0 } ?? target.owns(app.bundleIdentifier)
      return owned && window.windowLayer == 0 && window.frame.width >= 100 && window.frame.height >= 100
    }
    let area = { (a: SCWindow, b: SCWindow) in a.frame.width * a.frame.height < b.frame.width * b.frame.height }
    let titled = target.title.flatMap { title in candidates.filter { ($0.title ?? "").contains(title) }.max(by: area) }
    let byId = id.flatMap { id in candidates.first { $0.windowID == id } }
    guard let window = byId ?? titled ?? candidates.max(by: area) else { return nil }
    return (window, CGFloat(SCContentFilter(desktopIndependentWindow: window).pointPixelScale))
  }

  @MainActor static func still(_ window: SCWindow) async throws -> (CGImage, CGFloat) {
    let filter = SCContentFilter(desktopIndependentWindow: window)
    let scale = CGFloat(filter.pointPixelScale)
    let configuration = SCStreamConfiguration()
    configuration.width = Int((filter.contentRect.width * scale).rounded())
    configuration.height = Int((filter.contentRect.height * scale).rounded())
    configuration.pixelFormat = kCVPixelFormatType_32BGRA
    configuration.colorSpaceName = CGColorSpace.sRGB
    configuration.showsCursor = false
    let image = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: configuration)
    return (image, scale)
  }

  /// Bounding box (pixels, top-left origin) of the solid magenta overlay. Rows and columns count only
  /// when they hold a sizeable share of magenta, so stray magenta UI pixels and rounded corners do not move it.
  static func magentaBounds(_ image: CGImage) -> CGRect? {
    let width = image.width, height = image.height
    guard width > 0, height > 0, let space = CGColorSpace(name: CGColorSpace.sRGB) else { return nil }
    var pixels = [UInt8](repeating: 0, count: width * height * 4)
    var rows = [Int](repeating: 0, count: height)
    var columns = [Int](repeating: 0, count: width)
    let drawn: Bool = pixels.withUnsafeMutableBytes { bytes in
      guard let context = CGContext(
        data: bytes.baseAddress, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
        space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
      else { return false }
      context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
      return true
    }
    guard drawn else { return nil }
    pixels.withUnsafeBufferPointer { p in
      for y in 0..<height {
        var count = 0
        let row = y * width * 4
        for x in 0..<width {
          let i = row + x * 4
          if p[i] >= 180, p[i + 1] <= 90, p[i + 2] >= 180 {
            count += 1
            columns[x] += 1
          }
        }
        rows[y] = count
      }
    }
    func span(_ counts: [Int]) -> ClosedRange<Int>? {
      guard let peak = counts.max(), peak >= 16 else { return nil }
      let threshold = max(8, peak * 3 / 10)
      guard let first = counts.firstIndex(where: { $0 >= threshold }),
        let last = counts.lastIndex(where: { $0 >= threshold }), last - first >= 15
      else { return nil }
      return first...last
    }
    guard let ys = span(rows), let xs = span(columns) else { return nil }
    return CGRect(
      x: xs.lowerBound, y: ys.lowerBound, width: xs.upperBound - xs.lowerBound + 1, height: ys.upperBound - ys.lowerBound + 1)
  }
}
