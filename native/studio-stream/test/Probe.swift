// Viewer probe: connects to the helper's /viewer socket, decodes with VTDecompressionSession, acks every
// 4 frames like a real viewer, and (unless --no-ts) reads TestWindow's timestamp blocks from each decoded
// frame to measure drawn -> decoded latency. Prints one JSON summary line.
// Usage: probe --url ws://127.0.0.1:P/viewer?token=T [--frames 600] [--warmup 60] [--no-ts] [--timeout 40]
import CoreMedia
import Foundation
import VideoToolbox

func arg(_ name: String) -> String? {
  let a = CommandLine.arguments
  guard let i = a.firstIndex(of: name), i + 1 < a.count else { return nil }
  return a[i + 1]
}

let url = URL(string: arg("--url")!)!
let target = Int(arg("--frames") ?? "600")!
let warmup = Int(arg("--warmup") ?? "60")!
let useTs = !CommandLine.arguments.contains("--no-ts")
let timeout = Double(arg("--timeout") ?? "40")!

func wallMs() -> Double {
  var ts = timespec()
  clock_gettime(CLOCK_REALTIME, &ts)
  return Double(ts.tv_sec) * 1000 + Double(ts.tv_nsec) / 1e6
}

/// Reads TestWindow's timestamp from a 420v buffer that shows exactly its 960x443 viewport.
func readTimestamp(_ pb: CVPixelBuffer) -> Double? {
  CVPixelBufferLockBaseAddress(pb, .readOnly)
  defer { CVPixelBufferUnlockBaseAddress(pb, .readOnly) }
  let base = CVPixelBufferGetBaseAddressOfPlane(pb, 0)!.assumingMemoryBound(to: UInt8.self)
  let stride = CVPixelBufferGetBytesPerRowOfPlane(pb, 0)
  let w = CVPixelBufferGetWidthOfPlane(pb, 0), h = CVPixelBufferGetHeightOfPlane(pb, 0)
  var value: UInt64 = 0, check: UInt8 = 0
  for i in 0..<40 {
    let cx = Int((8 + 20 * Double(i) + 10) / 960 * Double(w)), cy = Int((8 + 10) / 443 * Double(h))
    var sum = 0
    for dy in -1...1 {
      for dx in -1...1 {
        let y = min(max(cy + dy, 0), h - 1), x = min(max(cx + dx, 0), w - 1)
        sum += (Int(base[y * stride + x]) - 16) * 255 / 219
      }
    }
    let bit = sum / 9 > 128
    if i < 32 { if bit { value |= 1 << UInt64(i) } } else if bit { check |= 1 << UInt8(i - 32) }
  }
  let x = UInt32(value)
  let want = UInt8(truncatingIfNeeded: x) ^ UInt8(truncatingIfNeeded: x >> 8) ^ UInt8(truncatingIfNeeded: x >> 16) ^ UInt8(truncatingIfNeeded: x >> 24) ^ 0xA5
  guard want == check else { return nil }
  let now = UInt64(wallMs())
  let lag = UInt32(truncatingIfNeeded: now) &- x
  guard lag < 20_000 else { return nil }
  return Double(now - UInt64(lag))
}

func summary(_ values: [Double]) -> [String: Any] {
  guard !values.isEmpty else { return ["n": 0] }
  let s = values.sorted()
  func at(_ q: Double) -> Double { (s[min(s.count - 1, Int(Double(s.count - 1) * q))] * 100).rounded() / 100 }
  return ["n": s.count, "median": at(0.5), "p95": at(0.95), "max": at(1)]
}

final class Probe: @unchecked Sendable {
  let q = DispatchQueue(label: "probe", qos: .userInteractive)
  var task: URLSessionWebSocketTask!
  var session: VTDecompressionSession?
  var format: CMVideoFormatDescription?
  var waitingKey = true
  var decoded = 0, unreadable = 0, seqGaps = 0, configs = 0, keys = 0
  var lastSeq: UInt32 = 0
  var e2e: [Double] = [], ages: [Double] = [], bytes: [Double] = [], keyBytes: [Double] = []
  var first = 0.0, last = 0.0
  var width = 0, height = 0
  var done = false

  func start() {
    task = URLSession(configuration: .ephemeral).webSocketTask(with: url)
    task.maximumMessageSize = 16 << 20
    task.resume()
    receive()
  }

  func receive() {
    task.receive { [self] result in
      switch result {
      case .failure(let error): q.async { self.finish("socket: \(error)") }
      case .success(.data(let data)): q.async { self.handle(data) }; receive()
      default: receive()
      }
    }
  }

  func handle(_ d: Data) {
    guard !done, d.count >= 7 else { return }
    let tag = d[d.startIndex]
    let seq = d.subdata(in: d.startIndex + 1..<d.startIndex + 5).reduce(UInt32(0)) { $0 << 8 | UInt32($1) }
    let age = d.subdata(in: d.startIndex + 5..<d.startIndex + 7).reduce(UInt16(0)) { $0 << 8 | UInt16($1) }
    let payload = d.subdata(in: d.startIndex + 7..<d.endIndex)
    if tag == 1 { configs += 1; return configure(payload) }
    if lastSeq != 0, seq != lastSeq &+ 1 { seqGaps += 1 }
    lastSeq = seq
    if tag == 2 { keys += 1 }
    guard let session, let format else { return }
    if waitingKey { if tag != 2 { return }; waitingKey = false }
    let measuring = decoded >= warmup
    if measuring {
      ages.append(Double(age))
      if tag == 2 { keyBytes.append(Double(payload.count)) } else { bytes.append(Double(payload.count)) }
    }
    var block: CMBlockBuffer?
    let memory = UnsafeMutableRawPointer.allocate(byteCount: payload.count, alignment: 16)
    payload.copyBytes(to: memory.assumingMemoryBound(to: UInt8.self), count: payload.count)
    CMBlockBufferCreateWithMemoryBlock(
      allocator: nil, memoryBlock: memory, blockLength: payload.count, blockAllocator: kCFAllocatorMalloc,
      customBlockSource: nil, offsetToData: 0, dataLength: payload.count, flags: 0, blockBufferOut: &block)
    var sample: CMSampleBuffer?
    var size = payload.count
    CMSampleBufferCreateReady(
      allocator: nil, dataBuffer: block, formatDescription: format, sampleCount: 1, sampleTimingEntryCount: 0,
      sampleTimingArray: nil, sampleSizeEntryCount: 1, sampleSizeArray: &size, sampleBufferOut: &sample)
    VTDecompressionSessionDecodeFrame(session, sampleBuffer: sample!, flags: [._1xRealTimePlayback], infoFlagsOut: nil) {
      [self] status, _, image, _, _ in
      let now = wallMs()
      guard status == noErr, let image else { return }
      let drawn = useTs ? readTimestamp(image) : nil
      q.async { [self] in
        decoded += 1
        if decoded % 4 == 0 { task.send(.string("{\"t\":\"ack\",\"seq\":\(seq)}")) { _ in } }
        guard decoded > warmup else { return }
        if first == 0 { first = now }
        last = now
        if useTs { if let drawn { e2e.append(now - drawn) } else { unreadable += 1 } }
        if decoded - warmup >= target { finish(nil) }
      }
    }
  }

  func configure(_ avcC: Data) {
    let b = [UInt8](avcC)
    let nalLength = Int(b[4] & 3) + 1
    var i = 6
    var sets: [[UInt8]] = []
    for _ in 0..<Int(b[5] & 0x1f) { let l = Int(b[i]) << 8 | Int(b[i + 1]); sets.append(Array(b[i + 2..<i + 2 + l])); i += 2 + l }
    let pps = Int(b[i]); i += 1
    for _ in 0..<pps { let l = Int(b[i]) << 8 | Int(b[i + 1]); sets.append(Array(b[i + 2..<i + 2 + l])); i += 2 + l }
    let pointers = sets.map { s -> UnsafePointer<UInt8> in
      let p = UnsafeMutablePointer<UInt8>.allocate(capacity: s.count)
      p.initialize(from: s, count: s.count)
      return UnsafePointer(p)
    }
    var fd: CMVideoFormatDescription?
    CMVideoFormatDescriptionCreateFromH264ParameterSets(
      allocator: nil, parameterSetCount: sets.count, parameterSetPointers: pointers, parameterSetSizes: sets.map { $0.count },
      nalUnitHeaderLength: Int32(nalLength), formatDescriptionOut: &fd)
    guard let fd else { return }
    if let session { VTDecompressionSessionInvalidate(session) }
    let dims = CMVideoFormatDescriptionGetDimensions(fd)
    width = Int(dims.width)
    height = Int(dims.height)
    let attributes: [CFString: Any] = [kCVPixelBufferPixelFormatTypeKey: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange]
    var created: VTDecompressionSession?
    VTDecompressionSessionCreate(
      allocator: nil, formatDescription: fd, decoderSpecification: nil, imageBufferAttributes: attributes as CFDictionary,
      outputCallback: nil, decompressionSessionOut: &created)
    if let created { VTSessionSetProperty(created, key: kVTDecompressionPropertyKey_RealTime, value: kCFBooleanTrue) }
    format = fd
    session = created
    waitingKey = true
  }

  func finish(_ error: String?) {
    guard !done else { return }
    done = true
    let seconds = (last - first) / 1000
    let measured = max(decoded - warmup, 0)
    let fps: Double = seconds > 0 ? (Double(measured - 1) / seconds * 10).rounded() / 10 : 0
    let totalBytes: Double = bytes.reduce(0, +) + keyBytes.reduce(0, +)
    let mbps: Double = seconds > 0 ? (totalBytes * 8 / seconds / 1e6 * 100).rounded() / 100 : 0
    var result: [String: Any] = ["frames": measured, "fps": fps, "width": width, "height": height]
    result["configs"] = configs
    result["keys"] = keys
    result["seqGaps"] = seqGaps
    result["ageMs"] = summary(ages)
    result["bytes"] = summary(bytes)
    result["keyBytes"] = keyBytes
    result["mbps"] = mbps
    if useTs { result["e2eMs"] = summary(e2e); result["unreadable"] = unreadable }
    if let error { result["error"] = error }
    let data = try! JSONSerialization.data(withJSONObject: result, options: [.sortedKeys])
    print(String(decoding: data, as: UTF8.self))
    fflush(stdout)
    task.cancel(with: .normalClosure, reason: nil)
    exit(error == nil ? 0 : 1)
  }
}

setvbuf(stdout, nil, _IOLBF, 0)
let probe = Probe()
probe.start()
DispatchQueue.global().asyncAfter(deadline: .now() + timeout) { probe.q.async { probe.finish("timeout") } }
dispatchMain()
