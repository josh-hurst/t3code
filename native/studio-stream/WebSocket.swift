import CryptoKit
import Foundation
import Network

struct HTTPRequest {
  let method: String
  let path: String
  let query: [String: String]
  let headers: [String: String]
}

enum Route {
  case respond(status: Int, body: String)
  case upgrade((WSConnection) -> Void)
}

final class WSServer: @unchecked Sendable {
  let queue: DispatchQueue
  var route: ((HTTPRequest) -> Route)?
  var onReady: ((UInt16) -> Void)?
  var onFailed: ((Error) -> Void)?
  private var listener: NWListener?

  init(queue: DispatchQueue) { self.queue = queue }

  func start(port: UInt16) throws {
    let tcp = NWProtocolTCP.Options()
    tcp.noDelay = true
    let parameters = NWParameters(tls: nil, tcp: tcp)
    parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: NWEndpoint.Port(rawValue: port) ?? .any)
    let listener = try NWListener(using: parameters)
    listener.stateUpdateHandler = { [weak self, weak listener] state in
      switch state {
      case .ready: if let port = listener?.port?.rawValue { self?.onReady?(port) }
      case .failed(let error): self?.onFailed?(error)
      default: break
      }
    }
    listener.newConnectionHandler = { [weak self] connection in
      guard let self else { return connection.cancel() }
      WSConnection(connection: connection, queue: self.queue) { [weak self] request in
        self?.route?(request) ?? .respond(status: 503, body: "")
      }.start()
    }
    self.listener = listener
    listener.start(queue: queue)
  }
}

/// One accepted TCP connection: reads the HTTP request, then either answers it or speaks RFC 6455.
final class WSConnection: @unchecked Sendable {
  var onText: ((String) -> Void)?
  var onClose: (() -> Void)?

  private let connection: NWConnection
  private let queue: DispatchQueue
  private let router: (HTTPRequest) -> Route
  private var buffer: [UInt8] = []
  private var upgraded = false
  private var closing = false
  private var finished = false
  private var fragments: [UInt8] = []
  private var fragmentOpcode: UInt8 = 0
  private static let maxHead = 16 * 1024
  private static let maxMessage = 1 << 20

  init(connection: NWConnection, queue: DispatchQueue, router: @escaping (HTTPRequest) -> Route) {
    self.connection = connection
    self.queue = queue
    self.router = router
  }

  func start() {
    connection.stateUpdateHandler = { [self] state in
      switch state {
      case .failed, .cancelled: finish()
      default: break
      }
    }
    connection.start(queue: queue)
    receive()
  }

  func sendText(_ text: String) {
    send(opcode: 0x1, Data(text.utf8))
  }

  func sendBinary(_ head: Data, _ payload: Data, completion: (() -> Void)? = nil) {
    send(opcode: 0x2, head, payload, completion: completion)
  }

  func close(code: UInt16 = 1000) {
    guard upgraded, !closing, !finished else { return finish() }
    closing = true
    var payload = Data()
    payload.append(UInt8(code >> 8))
    payload.append(UInt8(code & 0xff))
    connection.send(content: frame(opcode: 0x8, [payload]), completion: .contentProcessed { [self] _ in finish() })
  }

  private func receive() {
    connection.receive(minimumIncompleteLength: 1, maximumLength: 1 << 16) { [self] data, _, isComplete, error in
      if let data, !data.isEmpty {
        buffer.append(contentsOf: data)
        if upgraded { parseFrames() } else { parseHead() }
      }
      if isComplete || error != nil { return finish() }
      if !finished { receive() }
    }
  }

  private func finish() {
    guard !finished else { return }
    finished = true
    connection.cancel()
    let callback = onClose
    onClose = nil
    onText = nil
    callback?()
  }

  private func send(opcode: UInt8, _ parts: Data..., completion: (() -> Void)? = nil) {
    guard upgraded, !closing, !finished else { return }
    connection.send(
      content: frame(opcode: opcode, parts),
      completion: .contentProcessed { [weak self] error in
        if error != nil { self?.finish() } else { completion?() }
      })
  }

  private func frame(opcode: UInt8, _ parts: [Data]) -> Data {
    let length = parts.reduce(0) { $0 + $1.count }
    var data = Data(capacity: length + 10)
    data.append(0x80 | opcode)
    if length < 126 {
      data.append(UInt8(length))
    } else if length <= 0xffff {
      data.append(126)
      data.append(UInt8(length >> 8))
      data.append(UInt8(length & 0xff))
    } else {
      data.append(127)
      for shift in stride(from: 56, through: 0, by: -8) { data.append(UInt8((UInt64(length) >> UInt64(shift)) & 0xff)) }
    }
    for part in parts { data.append(part) }
    return data
  }

  private func respond(status: Int, body: String, extraHeaders: String = "") {
    let reason = [200: "OK", 400: "Bad Request", 401: "Unauthorized", 404: "Not Found", 431: "Request Header Fields Too Large", 503: "Service Unavailable"][status] ?? "Error"
    let bodyData = Data(body.utf8)
    let head = "HTTP/1.1 \(status) \(reason)\r\nContent-Type: application/json\r\nContent-Length: \(bodyData.count)\r\nCache-Control: no-store\r\nConnection: close\r\n\(extraHeaders)\r\n"
    closing = true
    connection.send(content: Data(head.utf8) + bodyData, completion: .contentProcessed { [self] _ in finish() })
  }

  private func parseHead() {
    guard !closing else { return }
    let terminator: [UInt8] = [13, 10, 13, 10]
    guard let end = buffer.firstRange(of: terminator)?.lowerBound else {
      if buffer.count > Self.maxHead { respond(status: 431, body: "") }
      return
    }
    let head = String(decoding: buffer[..<end], as: UTF8.self)
    buffer.removeFirst(end + terminator.count)
    let lines = head.components(separatedBy: "\r\n")
    let parts = lines[0].split(separator: " ")
    guard parts.count >= 2 else { return respond(status: 400, body: "") }
    let target = String(parts[1])
    let pathEnd = target.firstIndex(of: "?") ?? target.endIndex
    var query: [String: String] = [:]
    if pathEnd < target.endIndex {
      for pair in target[target.index(after: pathEnd)...].split(separator: "&") {
        let kv = pair.split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false)
        let key = String(kv[0]).removingPercentEncoding ?? String(kv[0])
        let value = kv.count > 1 ? (String(kv[1]).removingPercentEncoding ?? String(kv[1])) : ""
        query[key] = value
      }
    }
    var headers: [String: String] = [:]
    for line in lines.dropFirst() {
      guard let colon = line.firstIndex(of: ":") else { continue }
      headers[line[..<colon].trimmingCharacters(in: .whitespaces).lowercased()] =
        line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
    }
    let request = HTTPRequest(method: String(parts[0]), path: String(target[..<pathEnd]), query: query, headers: headers)
    switch router(request) {
    case .respond(let status, let body):
      respond(status: status, body: body)
    case .upgrade(let onOpen):
      guard request.method == "GET",
        headers["upgrade"]?.lowercased().contains("websocket") == true,
        let key = headers["sec-websocket-key"]
      else { return respond(status: 400, body: "{\"error\":\"expected a WebSocket upgrade\"}") }
      let digest = Insecure.SHA1.hash(data: Data((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").utf8))
      let accept = Data(digest).base64EncodedString()
      let response = "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: \(accept)\r\n\r\n"
      connection.send(content: Data(response.utf8), completion: .contentProcessed { _ in })
      upgraded = true
      onOpen(self)
      parseFrames()
    }
  }

  private func parseFrames() {
    while !finished, !closing, buffer.count >= 2 {
      let first = buffer[0], second = buffer[1]
      let fin = first & 0x80 != 0
      let opcode = first & 0x0f
      let masked = second & 0x80 != 0
      var length = Int(second & 0x7f)
      var offset = 2
      if length == 126 {
        guard buffer.count >= 4 else { return }
        length = Int(buffer[2]) << 8 | Int(buffer[3])
        offset = 4
      } else if length == 127 {
        guard buffer.count >= 10 else { return }
        var value: UInt64 = 0
        for byte in buffer[2..<10] { value = value << 8 | UInt64(byte) }
        guard value <= UInt64(Self.maxMessage) else { return close(code: 1009) }
        length = Int(value)
        offset = 10
      }
      guard length <= Self.maxMessage else { return close(code: 1009) }
      let maskOffset = offset
      if masked { offset += 4 }
      guard buffer.count >= offset + length else { return }
      var payload = Array(buffer[offset..<offset + length])
      if masked {
        let mask = buffer[maskOffset..<maskOffset + 4].map { $0 }
        for i in payload.indices { payload[i] ^= mask[i & 3] }
      }
      buffer.removeFirst(offset + length)
      handleFrame(opcode: opcode, fin: fin, payload: payload)
    }
  }

  private func handleFrame(opcode: UInt8, fin: Bool, payload: [UInt8]) {
    switch opcode {
    case 0x0, 0x1, 0x2:
      if opcode != 0 {
        fragmentOpcode = opcode
        fragments = payload
      } else {
        fragments.append(contentsOf: payload)
      }
      guard fragments.count <= Self.maxMessage else { return close(code: 1009) }
      guard fin else { return }
      if fragmentOpcode == 0x1 { onText?(String(decoding: fragments, as: UTF8.self)) }
      fragments = []
    case 0x8:
      close(code: payload.count >= 2 ? UInt16(payload[0]) << 8 | UInt16(payload[1]) : 1000)
    case 0x9:
      send(opcode: 0xA, Data(payload))
    default:
      break
    }
  }
}
