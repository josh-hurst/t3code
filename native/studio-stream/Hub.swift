import AppKit
import Foundation
import IOKit.pwr_mgt
import ScreenCaptureKit

final class Viewer {
  let socket: WSConnection
  var seq: UInt32 = 0
  var acked: UInt32 = 0
  var written: UInt32 = 0
  var acks = false
  var waitingKey = true
  var skipping = false
  var configSent: Data?

  init(socket: WSConnection) { self.socket = socket }

  /// Frames sent but not yet decoded. Viewers that never ack are measured by what the socket has
  /// written instead, which keeps the send queue bounded without requiring acks.
  var lag: UInt32 { seq &- (acks ? acked : written) }
}

private struct FrameStats {
  var frames = 0
  var keys = 0
  var bytes: [Double] = []
  var encodeMs: [Double] = []
  var ageMs: [Double] = []
  var since = uptime()

  static func summary(_ values: [Double], _ digits: Int = 1) -> String {
    guard !values.isEmpty else { return "n=0" }
    let sorted = values.sorted()
    func at(_ q: Double) -> Double { sorted[min(sorted.count - 1, Int(Double(sorted.count - 1) * q))] }
    let format = "%.\(digits)f"
    return "median \(String(format: format, at(0.5))) p95 \(String(format: format, at(0.95))) max \(String(format: format, sorted.last!))"
  }
}

final class Hub: @unchecked Sendable {
  private static let maxLag: UInt32 = 15
  private static let resumeLag: UInt32 = 4
  private static let minBitrate = 1_500_000

  private let options: Options
  private let target: WindowTarget
  private let queue = DispatchQueue(label: "t3.studio-stream.hub", qos: .userInteractive)
  private let server: WSServer
  private let capture = Capture()
  private var timer: DispatchSourceTimer?
  private var ticks = 0

  private var viewers: [Viewer] = []
  private var studio: WSConnection?
  private var studioReady = false

  private var window: SCWindow?
  private var windowScale: CGFloat = 2
  private var windowSize = CGSize.zero
  private var resolving = false
  private var reportedMissingWindow = false

  private var crop: CGRect?
  private var encodedWidth = 0
  private var encodedHeight = 0
  private var videoReady = false
  private var calibrating = false
  private var calibration = 0
  private var attempt = 0
  private var awaitingShown = false

  private var capturing = false
  private var bitrate: Int
  private var lastBitrateChange = uptime()
  private var powerAssertion: IOPMAssertionID?
  private var lastState = ""
  private var stats = FrameStats()
  private var shuttingDown = false

  // Main-thread only.
  private var previousApp: NSRunningApplication?

  init(options: Options) {
    self.options = options
    target = WindowTarget(bundleId: options.bundleId, pid: options.pid, title: options.windowTitle)
    bitrate = options.bitrate
    server = WSServer(queue: queue)
  }

  func start() {
    capture.fps = options.fps
    capture.onFrame = { [weak self] frame in self?.queue.async { self?.deliver(frame) } }
    capture.onStop = { [weak self] error in self?.queue.async { self?.captureStopped(error) } }
    server.route = { [weak self] request in self?.route(request) ?? .respond(status: 503, body: "") }
    server.onReady = { port in Output.event("{\"event\":\"ready\",\"port\":\(port)}") }
    server.onFailed = { error in
      Output.error("Could not listen on 127.0.0.1: \(error)")
      exit(1)
    }
    queue.async { [self] in
      do {
        try server.start(port: options.port)
      } catch {
        Output.error("Could not listen on 127.0.0.1: \(error)")
        exit(1)
      }
      resolveWindow()
      let timer = DispatchSource.makeTimerSource(queue: queue)
      timer.schedule(deadline: .now() + 0.5, repeating: 0.5)
      timer.setEventHandler { [weak self] in self?.tick() }
      timer.resume()
      self.timer = timer
    }
  }

  func shutdown(code: Int32) {
    queue.async { [self] in
      guard !shuttingDown else { return }
      shuttingDown = true
      capture.setGate(false)
      capture.stop()
      holdDisplayAwake(false)
      for viewer in viewers { viewer.socket.close(code: 1001) }
      studio?.close(code: 1001)
      restoreActivation { exit(code) }
      DispatchQueue.main.asyncAfter(deadline: .now() + 1) { exit(code) }
    }
  }

  // MARK: Routing

  private func route(_ request: HTTPRequest) -> Route {
    guard !shuttingDown else { return .respond(status: 503, body: "") }
    guard tokenMatches(request.query["token"]) else {
      return .respond(status: 401, body: "{\"error\":\"unauthorized\"}")
    }
    switch request.path {
    case "/health": return .respond(status: 200, body: "{\"ok\":true}")
    case "/viewer": return .upgrade { [weak self] socket in self?.viewerOpened(socket) }
    case "/studio": return .upgrade { [weak self] socket in self?.studioOpened(socket) }
    default: return .respond(status: 404, body: "{\"error\":\"not found\"}")
    }
  }

  private func tokenMatches(_ candidate: String?) -> Bool {
    let expected = Array(options.token.utf8), given = Array((candidate ?? "").utf8)
    var difference = UInt8(expected.count == given.count ? 0 : 1)
    for (index, byte) in expected.enumerated() { difference |= byte ^ (index < given.count ? given[index] : 0) }
    return difference == 0
  }

  // MARK: Viewers

  private func viewerOpened(_ socket: WSConnection) {
    let viewer = Viewer(socket: socket)
    viewers.append(viewer)
    socket.onText = { [weak self, weak viewer] text in
      guard let self, let viewer else { return }
      self.viewerMessage(viewer, text)
    }
    socket.onClose = { [weak self, weak viewer] in
      guard let self, let viewer else { return }
      self.viewerClosed(viewer)
    }
    socket.sendText(stateMessage())
    Output.event("{\"event\":\"viewers\",\"count\":\(viewers.count)}")
    if viewers.count == 1 { startCapturing() } else { capture.requestKey() }
  }

  private func viewerClosed(_ viewer: Viewer) {
    viewers.removeAll { $0 === viewer }
    // Its fingers and keys never lift by themselves: without this the character keeps running.
    studio?.sendText("{\"t\":\"release\"}")
    Output.event("{\"event\":\"viewers\",\"count\":\(viewers.count)}")
    if viewers.isEmpty, capturing { stopCapturing() }
  }

  private func viewerMessage(_ viewer: Viewer, _ text: String) {
    guard let object = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any],
      let type = object["t"] as? String
    else { return }
    switch type {
    case "t", "k":
      studio?.sendText(text)
    case "ack":
      guard let seq = (object["seq"] as? NSNumber)?.uint32Value else { return }
      viewer.acks = true
      if seq <= viewer.seq, seq > viewer.acked { viewer.acked = seq }
      maybeResume(viewer)
    case "kf":
      viewer.waitingKey = true
      if !viewer.skipping { capture.requestKey() }
    case "ping":
      viewer.socket.sendText(json(["t": "pong", "id": object["id"] ?? NSNull()]))
    default:
      break
    }
  }

  private func deliver(_ frame: EncodedFrame) {
    guard capturing, !shuttingDown else { return }
    let now = mach_absolute_time()
    let ageMs = now > frame.displayTime ? machMs(now - frame.displayTime) : 0
    let age = UInt16(clamping: Int(ageMs.rounded()))
    if options.verbose {
      stats.frames += 1
      if frame.isKey { stats.keys += 1 }
      stats.bytes.append(Double(frame.payload.count))
      stats.encodeMs.append(frame.encodeMs)
      stats.ageMs.append(ageMs)
    }
    for viewer in viewers {
      if viewer.skipping || (viewer.waitingKey && !frame.isKey) { continue }
      if viewer.lag > Self.maxLag {
        viewer.skipping = true
        viewer.waitingKey = true
        backOff()
        continue
      }
      if frame.isKey {
        guard let avcC = frame.avcC else { continue }
        if viewer.configSent != avcC {
          viewer.socket.sendBinary(header(1, 0, 0), avcC)
          viewer.configSent = avcC
        }
        viewer.waitingKey = false
      }
      viewer.seq &+= 1
      let seq = viewer.seq
      viewer.socket.sendBinary(header(frame.isKey ? 2 : 3, seq, age), frame.payload) { [weak self, weak viewer] in
        guard let self, let viewer else { return }
        if seq > viewer.written { viewer.written = seq }
        if !viewer.acks { self.maybeResume(viewer) }
      }
    }
  }

  private func header(_ tag: UInt8, _ seq: UInt32, _ age: UInt16) -> Data {
    Data([tag, UInt8(seq >> 24), UInt8((seq >> 16) & 0xff), UInt8((seq >> 8) & 0xff), UInt8(seq & 0xff), UInt8(age >> 8), UInt8(age & 0xff)])
  }

  private func maybeResume(_ viewer: Viewer) {
    guard viewer.skipping, viewer.lag <= Self.resumeLag else { return }
    viewer.skipping = false
    viewer.waitingKey = true
    capture.requestKey()
    Output.log("viewer caught up at seq \(viewer.seq); sending a key frame")
  }

  private func backOff() {
    let lowered = max(Self.minBitrate, bitrate * 7 / 10)
    lastBitrateChange = uptime()
    guard lowered != bitrate else { return }
    bitrate = lowered
    capture.setBitrate(bitrate)
    Output.log("viewer fell behind; bitrate lowered to \(bitrate)")
  }

  private func stateMessage() -> String {
    "{\"t\":\"state\",\"studio\":\(studio != nil),\"width\":\(encodedWidth),\"height\":\(encodedHeight),\"fps\":\(options.fps)}"
  }

  private func broadcastState() {
    let state = stateMessage()
    guard state != lastState else { return }
    lastState = state
    for viewer in viewers { viewer.socket.sendText(state) }
  }

  // MARK: Studio payload

  private func studioOpened(_ socket: WSConnection) {
    if let old = studio {
      old.onClose = nil
      old.onText = nil
      old.close()
    } else {
      Output.event("{\"event\":\"studio\",\"connected\":true}")
    }
    studio = socket
    studioReady = false
    socket.onText = { [weak self, weak socket] text in
      guard let self, let socket, socket === self.studio else { return }
      self.studioMessage(text)
    }
    socket.onClose = { [weak self, weak socket] in
      guard let self, let socket, socket === self.studio else { return }
      self.studioClosed()
    }
    broadcastState()
  }

  private func studioClosed() {
    studio = nil
    studioReady = false
    Output.event("{\"event\":\"studio\",\"connected\":false}")
    if calibrating {
      calibrating = false
      awaitingShown = false
      if !videoReady, window != nil {
        setCrop(wholeWindow, source: "whole-window")
        videoReady = true
      }
      updateGate()
    }
    broadcastState()
  }

  private func studioMessage(_ text: String) {
    guard let object = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any],
      let type = object["t"] as? String
    else { return }
    switch type {
    case "hello":
      studioReady = true
      if window == nil { resolveWindow() } else { startCalibration() }
    case "resized":
      startCalibration()
    case "calib":
      if object["shown"] as? Bool == true { calibrationShown() }
    default:
      break
    }
  }

  private func sendStudio(_ object: [String: Any]) {
    studio?.sendText(json(object))
  }

  // MARK: Window and crop

  private var wholeWindow: CGRect { CGRect(origin: .zero, size: windowSize) }

  private func resolveWindow() {
    guard !resolving, window == nil, !shuttingDown else { return }
    resolving = true
    let target = target
    Task { @MainActor [weak self] in
      var found: (SCWindow, CGFloat)?
      do { found = try await Capture.findWindow(target, id: nil) } catch { Output.log("window lookup failed: \(error)") }
      self?.queue.async { self?.windowResolved(found) }
    }
  }

  private func windowResolved(_ found: (SCWindow, CGFloat)?) {
    resolving = false
    guard !shuttingDown else { return }
    guard let resolved = found?.0, let scale = found?.1 else {
      if !reportedMissingWindow {
        reportedMissingWindow = true
        Output.error("Roblox Studio window not found")
      }
      if capturing || studio != nil {
        queue.asyncAfter(deadline: .now() + 1) { [weak self] in self?.resolveWindow() }
      }
      return
    }
    reportedMissingWindow = false
    window = resolved
    windowScale = scale
    windowSize = resolved.frame.size
    crop = nil
    videoReady = false
    Output.log("window \(resolved.windowID) \"\(resolved.title ?? "")\" \(Int(windowSize.width))x\(Int(windowSize.height)) pt @\(scale)x")
    if capturing { startStream() }
    if studioReady {
      startCalibration()
    } else if capturing {
      scheduleFallback()
    }
    updateGate()
  }

  private func windowLost() {
    Output.log("window went away; looking for it again")
    window = nil
    crop = nil
    videoReady = false
    if calibrating {
      calibrating = false
      awaitingShown = false
      sendStudio(["t": "calib", "show": false])
    }
    updateGate()
    if capturing { capture.stop() }
    queue.asyncAfter(deadline: .now() + 0.5) { [weak self] in
      guard let self, self.capturing || self.studio != nil else { return }
      self.resolveWindow()
    }
  }

  private func pollWindow() {
    guard let window else { return }
    guard let list = CGWindowListCopyWindowInfo([.optionIncludingWindow], CGWindowID(window.windowID)) as? [[String: Any]],
      let bounds = list.first?[kCGWindowBounds as String] as? NSDictionary,
      let rect = CGRect(dictionaryRepresentation: bounds)
    else { return windowLost() }
    guard abs(rect.width - windowSize.width) >= 1 || abs(rect.height - windowSize.height) >= 1 else { return }
    windowSize = rect.size
    Output.log("window resized to \(Int(rect.width))x\(Int(rect.height)) pt")
    if studioReady {
      startCalibration()
    } else if videoReady {
      setCrop(wholeWindow, source: "whole-window")
    }
  }

  private func setCrop(_ rect: CGRect, source: String) {
    crop = rect
    let pixelWidth = rect.width * windowScale, pixelHeight = rect.height * windowScale
    let scale = min(1, Double(options.maxWidth) / max(pixelWidth, pixelHeight))
    func even(_ value: Double) -> Int { max(2, Int((value * scale).rounded()) & ~1) }
    encodedWidth = even(pixelWidth)
    encodedHeight = even(pixelHeight)
    let r = { (v: CGFloat) in (v * 100).rounded() / 100 }
    Output.log(
      "crop {\"source\":\"\(source)\",\"x\":\(r(rect.minX)),\"y\":\(r(rect.minY)),\"width\":\(r(rect.width)),\"height\":\(r(rect.height)),\"encodedWidth\":\(encodedWidth),\"encodedHeight\":\(encodedHeight)}")
    if capturing, window != nil { capture.update(crop: rect, width: encodedWidth, height: encodedHeight) }
    broadcastState()
  }

  private func scheduleFallback() {
    queue.asyncAfter(deadline: .now() + 2) { [weak self] in
      guard let self, self.capturing, !self.videoReady, !self.calibrating, self.window != nil else { return }
      Output.log("no Studio payload calibrated within 2 s; streaming the whole window")
      self.setCrop(self.wholeWindow, source: "whole-window")
      self.videoReady = true
      self.updateGate()
    }
  }

  // MARK: Calibration

  private func startCalibration() {
    guard studio != nil, studioReady, window != nil else { return }
    calibration += 1
    attempt = 0
    calibrating = true
    updateGate()
    calibrationAttempt()
  }

  private func calibrationAttempt() {
    let generation = calibration, current = attempt
    awaitingShown = true
    sendStudio(["t": "calib", "show": true])
    queue.asyncAfter(deadline: .now() + 2) { [weak self] in
      guard let self, self.calibrating, self.calibration == generation, self.attempt == current else { return }
      self.calibrationFailed("no magenta within 2 s")
    }
  }

  private func calibrationShown() {
    guard calibrating, awaitingShown, let id = window?.windowID else { return }
    awaitingShown = false
    let generation = calibration, current = attempt, target = target
    Task { @MainActor [weak self] in
      var rect: CGRect?
      var scale: CGFloat = 2
      do {
        if let found = try await Capture.findWindow(target, id: id), found.0.windowID == id {
          let (image, imageScale) = try await Capture.still(found.0)
          scale = imageScale == 0 ? found.1 : imageScale
          rect = await Task.detached { Capture.magentaBounds(image) }.value
        }
      } catch {
        Output.log("calibration still failed: \(error)")
      }
      let points = rect.map { CGRect(x: $0.minX / scale, y: $0.minY / scale, width: $0.width / scale, height: $0.height / scale) }
      self?.queue.async {
        guard let self, self.calibrating, self.calibration == generation, self.attempt == current else { return }
        if let points {
          self.windowScale = scale
          self.calibrationSucceeded(points)
        } else {
          self.calibrationFailed("no magenta in the window")
        }
      }
    }
  }

  private func calibrationFailed(_ reason: String) {
    attempt += 1
    Output.log("calibration attempt \(attempt) failed: \(reason)")
    if attempt <= 3 { return calibrationAttempt() }
    calibrating = false
    awaitingShown = false
    sendStudio(["t": "calib", "show": false])
    Output.error("Calibration found no magenta game area in the Studio window; streaming the whole window")
    setCrop(wholeWindow, source: "whole-window")
    videoReady = true
    updateGate()
  }

  private func calibrationSucceeded(_ rect: CGRect) {
    calibrating = false
    awaitingShown = false
    sendStudio(["t": "calib", "show": false])
    setCrop(rect, source: "calibration")
    videoReady = true
    // Give the payload a couple of rendered frames to hide the overlay before video resumes.
    queue.asyncAfter(deadline: .now() + 0.1) { [weak self] in self?.updateGate() }
  }

  // MARK: Capture lifecycle

  private func updateGate() {
    capture.setGate(capturing && videoReady && !calibrating && window != nil)
  }

  private func startCapturing() {
    capturing = true
    holdDisplayAwake(true)
    activateStudio()
    if window == nil {
      resolveWindow()
    } else {
      startStream()
      if !videoReady, !calibrating { scheduleFallback() }
    }
    updateGate()
  }

  private func stopCapturing() {
    capturing = false
    updateGate()
    capture.stop()
    holdDisplayAwake(false)
    restoreActivation(nil)
  }

  private func startStream() {
    guard capturing, let window else { return }
    let rect = crop ?? wholeWindow
    if crop == nil { setCrop(rect, source: "initial") }
    capture.start(window: window, crop: rect, width: encodedWidth, height: encodedHeight, bitrate: bitrate)
  }

  private func captureStopped(_ error: Error) {
    Output.log("capture stopped: \(error)")
    if (error as? SCStreamError)?.code == .userDeclined {
      let message = "Screen Recording permission was denied"
      for viewer in viewers {
        viewer.socket.sendText(json(["t": "error", "message": message]))
        viewer.socket.close(code: 1011)
      }
      Output.error(message)
      shutdown(code: 3)
      return
    }
    guard capturing, window != nil else { return }
    windowLost()
  }

  private func tick() {
    ticks += 1
    pollWindow()
    guard ticks % 2 == 0 else { return }
    if capturing, bitrate < options.bitrate, uptime() - lastBitrateChange >= 5 {
      bitrate = min(options.bitrate, bitrate * 11 / 10)
      lastBitrateChange = uptime()
      capture.setBitrate(bitrate)
      Output.log("bitrate raised to \(bitrate)")
    }
    if options.verbose, uptime() - stats.since >= 5 {
      if capturing, stats.frames > 0 {
        let seconds = uptime() - stats.since
        Output.log(
          "stats {\"fps\":\(String(format: "%.1f", Double(stats.frames) / seconds)),\"keys\":\(stats.keys),\"bytes\":\"\(FrameStats.summary(stats.bytes, 0))\",\"encodeMs\":\"\(FrameStats.summary(stats.encodeMs, 2))\",\"ageMs\":\"\(FrameStats.summary(stats.ageMs))\",\"bitrate\":\(bitrate)}")
      }
      stats = FrameStats()
    }
  }

  private func holdDisplayAwake(_ on: Bool) {
    if on, powerAssertion == nil {
      var id = IOPMAssertionID(0)
      let result = IOPMAssertionCreateWithName(
        kIOPMAssertionTypePreventUserIdleDisplaySleep as CFString, IOPMAssertionLevel(kIOPMAssertionLevelOn),
        "T3 Code is streaming Roblox Studio" as CFString, &id)
      if result == kIOReturnSuccess { powerAssertion = id } else { Output.log("display sleep assertion failed: \(result)") }
      // The assertion keeps an awake display awake; this wakes one that already slept.
      var activity = IOPMAssertionID(0)
      if IOPMAssertionDeclareUserActivity("T3 Code is streaming Roblox Studio" as CFString, kIOPMUserActiveLocal, &activity)
        == kIOReturnSuccess
      {
        IOPMAssertionRelease(activity)
      }
    } else if !on, let id = powerAssertion {
      IOPMAssertionRelease(id)
      powerAssertion = nil
    }
  }

  // MARK: Activation (--activate)

  private func targetApp() -> NSRunningApplication? {
    if let pid = options.pid { return NSRunningApplication(processIdentifier: pid) }
    return NSWorkspace.shared.runningApplications.first { target.owns($0.bundleIdentifier) }
  }

  private func activateStudio() {
    guard options.activate else { return }
    DispatchQueue.main.async { [self] in
      guard let studioApp = targetApp() else { return }
      let front = NSWorkspace.shared.frontmostApplication
      guard front?.processIdentifier != studioApp.processIdentifier else { return }
      previousApp = front
      Self.bringToFront(studioApp, then: nil)
    }
  }

  private func restoreActivation(_ done: (() -> Void)?) {
    DispatchQueue.main.async { [self] in
      guard let previous = previousApp, !previous.isTerminated else {
        done?()
        return
      }
      previousApp = nil
      guard NSWorkspace.shared.frontmostApplication?.processIdentifier == targetApp()?.processIdentifier else {
        done?()
        return
      }
      Self.bringToFront(previous, then: done)
    }
  }

  /// A background process's `activate()` is only a request under cooperative activation (macOS 14+),
  /// so fall back to LaunchServices when it did not take.
  private static func bringToFront(_ app: NSRunningApplication, then done: (() -> Void)?) {
    app.activate()
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) {
      guard NSWorkspace.shared.frontmostApplication?.processIdentifier != app.processIdentifier, let url = app.bundleURL else {
        done?()
        return
      }
      let configuration = NSWorkspace.OpenConfiguration()
      configuration.activates = true
      configuration.addsToRecentItems = false
      NSWorkspace.shared.openApplication(at: url, configuration: configuration) { _, _ in
        DispatchQueue.main.async { done?() }
      }
    }
  }
}
