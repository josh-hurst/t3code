// Smoke-test window: a titled window that never takes focus. Each display refresh it draws the wall
// clock as 40 black/white blocks (32 bits + checksum) over moving content inside a 960x443 pt
// "viewport". Commands on stdin, one per line: "magenta on|off", "resize <width> <height>".
// Prints {"pid":..,"window":..,"viewport":{x,y,width,height}} (points, window top-left) on start and resize.
import AppKit
import QuartzCore

let viewportWidth: CGFloat = 960, viewportHeight: CGFloat = 443, viewportTop: CGFloat = 30
let block: CGFloat = 20, blockX: CGFloat = 8, blockY: CGFloat = 8

func wallMs() -> Double {
  var ts = timespec()
  clock_gettime(CLOCK_REALTIME, &ts)
  return Double(ts.tv_sec) * 1000 + Double(ts.tv_nsec) / 1e6
}

func encodeBits(_ value: UInt32) -> [Bool] {
  var bits = (0..<32).map { (value >> UInt32($0)) & 1 == 1 }
  let check = UInt8(truncatingIfNeeded: value) ^ UInt8(truncatingIfNeeded: value >> 8) ^ UInt8(truncatingIfNeeded: value >> 16)
    ^ UInt8(truncatingIfNeeded: value >> 24) ^ 0xA5
  bits += (0..<8).map { (check >> UInt8($0)) & 1 == 1 }
  return bits
}

final class TestView: NSView {
  var link: CADisplayLink?
  var magenta = false
  let start = CACurrentMediaTime()
  override var isFlipped: Bool { true }
  var viewportX: CGFloat { ((bounds.width - viewportWidth) / 2).rounded() }

  override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    guard window != nil, link == nil else { return }
    let link = displayLink(target: self, selector: #selector(tick))
    link.preferredFrameRateRange = CAFrameRateRange(minimum: 60, maximum: 120, preferred: 120)
    link.add(to: .main, forMode: .common)
    self.link = link
  }

  @objc func tick() { needsDisplay = true }

  override func draw(_ dirtyRect: NSRect) {
    let ctx = NSGraphicsContext.current!.cgContext
    ctx.setFillColor(NSColor(calibratedWhite: 0.25, alpha: 1).cgColor)
    ctx.fill(bounds)
    ctx.saveGState()
    ctx.translateBy(x: viewportX, y: viewportTop)
    ctx.clip(to: CGRect(x: 0, y: 0, width: viewportWidth, height: viewportHeight))
    if magenta {
      ctx.setFillColor(CGColor(srgbRed: 1, green: 0, blue: 1, alpha: 1))
      ctx.fill(CGRect(x: 0, y: 0, width: viewportWidth, height: viewportHeight))
      ctx.restoreGState()
      return
    }
    let t = CACurrentMediaTime() - start
    for i in 0..<24 {
      let x = CGFloat((Double(i) * 60 + t * 180).truncatingRemainder(dividingBy: 1440)) - 240
      ctx.setFillColor(NSColor(hue: CGFloat(i) / 24, saturation: 0.6, brightness: 0.8, alpha: 1).cgColor)
      ctx.fill(CGRect(x: x, y: 40, width: 60, height: viewportHeight - 40))
    }
    for i in 0..<12 {
      let phase = Double(i) * 0.7
      let x = (sin(t * 1.3 + phase) * 0.45 + 0.5) * Double(viewportWidth - 60)
      let y = 50 + abs(sin(t * 2.1 + phase * 1.7)) * Double(viewportHeight - 120)
      ctx.setFillColor(NSColor(hue: CGFloat(i) / 12, saturation: 0.9, brightness: 1, alpha: 1).cgColor)
      ctx.fillEllipse(in: CGRect(x: x, y: y, width: 60, height: 60))
    }
    ctx.setFillColor(NSColor(calibratedWhite: 0.5, alpha: 1).cgColor)
    ctx.fill(CGRect(x: 0, y: 0, width: viewportWidth, height: 36))
    for (i, bit) in encodeBits(UInt32(UInt64(wallMs()) & 0xffff_ffff)).enumerated() {
      ctx.setFillColor(bit ? NSColor.white.cgColor : NSColor.black.cgColor)
      ctx.fill(CGRect(x: blockX + block * CGFloat(i), y: blockY, width: block, height: block))
    }
    ctx.restoreGState()
  }
}

final class Delegate: NSObject, NSApplicationDelegate {
  var window: NSWindow!
  let view = TestView(frame: CGRect(x: 0, y: 0, width: 1000, height: 503))

  func applicationDidFinishLaunching(_ notification: Notification) {
    window = NSWindow(
      contentRect: CGRect(x: 60, y: 60, width: 1000, height: 503), styleMask: [.titled], backing: .buffered, defer: false)
    window.title = "t3-studio-stream-test"
    window.contentView = view
    window.isReleasedWhenClosed = false
    window.orderFrontRegardless()
    report()
    Thread.detachNewThread {
      while let line = readLine() {
        let parts = line.split(separator: " ").map(String.init)
        DispatchQueue.main.async { self.command(parts) }
      }
      exit(0)
    }
  }

  func command(_ parts: [String]) {
    switch parts.first {
    case "magenta":
      view.magenta = parts.count > 1 && parts[1] == "on"
      view.needsDisplay = true
      view.displayIfNeeded()
      print("{\"magenta\":\(view.magenta)}")
    case "resize":
      guard parts.count == 3, let w = Double(parts[1]), let h = Double(parts[2]) else { return }
      window.setContentSize(CGSize(width: w, height: h))
      view.needsDisplay = true
      report()
    default:
      break
    }
    fflush(stdout)
  }

  /// Viewport in the window's capture coordinates: points from the top-left of its frame. Taken from
  /// the window's own geometry, since the window server's bounds lag right after it opens.
  func report() {
    let inWindow = view.convert(CGRect(x: view.viewportX, y: viewportTop, width: viewportWidth, height: viewportHeight), to: nil)
    print(
      "{\"pid\":\(getpid()),\"window\":\(window.windowNumber),\"viewport\":{\"x\":\(inWindow.minX),\"y\":\(window.frame.height - inWindow.maxY),\"width\":\(inWindow.width),\"height\":\(inWindow.height)}}"
    )
    fflush(stdout)
  }
}

setvbuf(stdout, nil, _IOLBF, 0)
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let delegate = Delegate()
app.delegate = delegate
app.run()
