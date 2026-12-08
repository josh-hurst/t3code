// t3-studio-stream --token <hex> [--port 0] [--window-title <substring>] [--fps 60]
//                  [--max-width 1280] [--bitrate 8000000] [--activate] [--verbose]
// Captures the Roblox Studio window, serves it as H.264 on 127.0.0.1 /viewer, and relays input to /studio.
// --bundle-id and --pid select another app's window, and --allow-locked skips the locked-screen
// refusal (both used by test/smoke.mjs).
import AppKit
import CoreGraphics
import Foundation

struct UsageError: Error, CustomStringConvertible {
  let description: String
}

struct Options {
  var token = ""
  var port: UInt16 = 0
  var windowTitle: String?
  var fps = 60
  var maxWidth = 1280
  var bitrate = 8_000_000
  var activate = false
  var verbose = false
  var allowLocked = false
  var bundleId = "com.Roblox.RobloxStudio"
  var pid: pid_t?

  static func parse(_ args: [String]) throws -> Options {
    var options = Options()
    var index = 0
    func value() throws -> String {
      index += 1
      guard index < args.count else { throw UsageError(description: "missing value for \(args[index - 1])") }
      return args[index]
    }
    func int(_ range: ClosedRange<Int>) throws -> Int {
      let name = args[index]
      guard let parsed = Int(try value()), range.contains(parsed) else {
        throw UsageError(description: "\(name) must be a number in \(range)")
      }
      return parsed
    }
    while index < args.count {
      switch args[index] {
      case "--token": options.token = try value()
      case "--port": options.port = UInt16(try int(0...65535))
      case "--window-title": options.windowTitle = try value()
      case "--fps": options.fps = try int(1...240)
      case "--max-width": options.maxWidth = try int(16...8192)
      case "--bitrate": options.bitrate = try int(100_000...200_000_000)
      case "--activate": options.activate = true
      case "--verbose": options.verbose = true
      case "--allow-locked": options.allowLocked = true
      case "--bundle-id": options.bundleId = try value()
      case "--pid": options.pid = pid_t(try int(1...Int(Int32.max)))
      default: throw UsageError(description: "unknown argument \(args[index])")
      }
      index += 1
    }
    guard !options.token.isEmpty else { throw UsageError(description: "--token is required") }
    return options
  }
}

enum Output {
  private static let lock = NSLock()

  static func event(_ line: String) {
    lock.lock()
    defer { lock.unlock() }
    fputs(line + "\n", stdout)
    fflush(stdout)
  }

  static func error(_ message: String) {
    event("{\"event\":\"error\",\"message\":\(jsonString(message))}")
    log("error: \(message)")
  }

  static func log(_ message: String) {
    fputs("t3-studio-stream: \(message)\n", stderr)
  }
}

func jsonString(_ value: String) -> String {
  guard let data = try? JSONSerialization.data(withJSONObject: value, options: [.fragmentsAllowed]) else {
    return "\"\""
  }
  return String(decoding: data, as: UTF8.self)
}

func json(_ object: [String: Any]) -> String {
  guard let data = try? JSONSerialization.data(withJSONObject: object) else { return "{}" }
  return String(decoding: data, as: UTF8.self)
}

private let machTimebase: Double = {
  var info = mach_timebase_info_data_t()
  mach_timebase_info(&info)
  return Double(info.numer) / Double(info.denom)
}()

func machMs(_ ticks: UInt64) -> Double { Double(ticks) * machTimebase / 1e6 }

func uptime() -> Double { ProcessInfo.processInfo.systemUptime }

@main
enum StudioStream {
  nonisolated(unsafe) static var signalSources: [DispatchSourceSignal] = []

  static func main() {
    setvbuf(stdout, nil, _IOLBF, 0)
    signal(SIGPIPE, SIG_IGN)
    let options: Options
    do {
      options = try Options.parse(Array(CommandLine.arguments.dropFirst()))
    } catch {
      Output.error("\(error)")
      exit(2)
    }
    // SCContentFilter asserts (CGS_REQUIRE_INIT) unless AppKit is initialised first.
    NSApplication.shared.setActivationPolicy(.prohibited)
    guard CGPreflightScreenCaptureAccess() else {
      Output.error(
        "Screen Recording permission is not granted. Allow T3 Code in System Settings > Privacy & Security > Screen & System Audio Recording, then try again.",
      )
      exit(3)
    }
    // ScreenCaptureKit delivers no frames while the session is locked, with no error to act on.
    let session = CGSessionCopyCurrentDictionary() as? [String: Any]
    if !options.allowLocked, session?["CGSSessionScreenIsLocked"] as? Bool == true {
      Output.error("The Mac is locked. Unlock it, then start the playtest again.")
      exit(4)
    }

    let hub = Hub(options: options)
    for sig in [SIGTERM, SIGINT] {
      signal(sig, SIG_IGN)
      let source = DispatchSource.makeSignalSource(signal: sig, queue: .main)
      source.setEventHandler { hub.shutdown(code: 0) }
      source.resume()
      signalSources.append(source)
    }
    Thread.detachNewThread {
      var buffer = [UInt8](repeating: 0, count: 4096)
      while true {
        let count = read(0, &buffer, buffer.count)
        if count > 0 || (count < 0 && errno == EINTR) { continue }
        break
      }
      hub.shutdown(code: 0)
    }
    hub.start()
    RunLoop.main.run()
  }
}
