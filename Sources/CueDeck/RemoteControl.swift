import Foundation
import Network

/// Remote control over TCP, made for Bitfocus Companion (the module is in
/// `companion-module/` of the repository), but any TCP client works, e.g.
/// `nc <mac> 4710`.
///
/// Protocol: plain text lines ending in "\n" (a trailing "\r" is ignored,
/// commands are not case sensitive).
/// - Client → CueDeck: `GO` (same as Space), `STOP` (stop all with fade, same
///   as Esc), `PAUSE` (pause / resume all, same as P), `PREV` / `NEXT` (move the selection to the previous / next cue
///   that waits for GO, nothing plays),
///   `STATE` (send the state now).
/// - CueDeck → client: `STATE {json}` right after connecting and whenever
///   it changes, `ERROR <text>` for an unknown command.
///   JSON keys: `number` (1-based position of the selected cue, 0 = none),
///   `name`, `previous`, `next` (names, "" = none), `playing` (names of the
///   playing cues, comma separated), `paused` (true while cues are paused and
///   none plays), `count` (cues in the list).
@MainActor
final class RemoteControl: ObservableObject {
    static let defaultPort = 4710

    enum Status: Equatable {
        case off, listening, failed(String)
    }

    @Published var enabled: Bool { didSet { settingsChanged() } }
    @Published var port: Int { didSet { settingsChanged() } }
    @Published private(set) var status: Status = .off
    @Published private(set) var clientCount = 0

    /// Runs a command ("GO", "STOP", "PAUSE", "PREV", "NEXT"). Set by the engine.
    var onCommand: (@MainActor (String) -> Void)?

    private enum Keys {
        static let enabled = "remote.enabled", port = "remote.port"
    }

    private final class Client {
        let connection: NWConnection
        var buffer = ""
        init(_ connection: NWConnection) { self.connection = connection }
    }

    private var listener: NWListener?
    private var clients: [Client] = []
    private var restartWork: DispatchWorkItem?
    /// The last state line sent ("STATE {...}").
    private var stateLine = "STATE {}"

    init() {
        let d = UserDefaults.standard
        enabled = d.bool(forKey: Keys.enabled)
        port = d.object(forKey: Keys.port) as? Int ?? Self.defaultPort
        start()
    }

    // MARK: Engine interface

    /// The engine calls this regularly; only changes go out.
    func update(state json: String) {
        let line = "STATE " + json
        guard line != stateLine else { return }
        stateLine = line
        for c in clients { send(line, to: c) }
    }

    func shutdown() {
        restartWork?.cancel()
        stop()
    }

    // MARK: Listener

    private func settingsChanged() {
        let d = UserDefaults.standard
        d.set(enabled, forKey: Keys.enabled)
        d.set(port, forKey: Keys.port)
        // Wait until typing stops before opening another port.
        restartWork?.cancel()
        let work = DispatchWorkItem { [weak self] in self?.start() }
        restartWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.8, execute: work)
    }

    private func stop() {
        listener?.cancel()
        listener = nil
        for c in clients { c.connection.cancel() }
        clients = []
        clientCount = 0
    }

    private func start() {
        stop()
        guard enabled else { status = .off; return }
        guard (1...65535).contains(port), let p = NWEndpoint.Port(rawValue: UInt16(port)) else {
            status = .failed("Invalid port"); return
        }
        let parameters = NWParameters.tcp
        parameters.allowLocalEndpointReuse = true
        let l: NWListener
        do {
            l = try NWListener(using: parameters, on: p)
        } catch {
            status = .failed(error.localizedDescription); return
        }
        listener = l
        l.stateUpdateHandler = { [weak self, weak l] state in
            DispatchQueue.main.async {
                guard let self, let l, l === self.listener else { return }
                switch state {
                case .ready:
                    self.status = .listening
                case .failed(let error), .waiting(let error):
                    self.status = .failed(error.localizedDescription)
                    // Port taken (e.g. a second CueDeck): try again later.
                    self.restartWork?.cancel()
                    let work = DispatchWorkItem { [weak self] in self?.start() }
                    self.restartWork = work
                    DispatchQueue.main.asyncAfter(deadline: .now() + 5, execute: work)
                default:
                    break
                }
            }
        }
        l.newConnectionHandler = { [weak self, weak l] connection in
            DispatchQueue.main.async {
                guard let self, let l, l === self.listener else { connection.cancel(); return }
                self.accept(connection)
            }
        }
        l.start(queue: .main)
    }

    // MARK: Clients

    private func accept(_ connection: NWConnection) {
        let client = Client(connection)
        clients.append(client)
        clientCount = clients.count
        connection.stateUpdateHandler = { [weak self, weak client] state in
            DispatchQueue.main.async {
                guard let self, let client else { return }
                switch state {
                case .ready:
                    self.send(self.stateLine, to: client)
                case .failed, .cancelled:
                    self.drop(client)
                default:
                    break
                }
            }
        }
        connection.start(queue: .main)
        receive(client)
    }

    private func drop(_ client: Client) {
        client.connection.cancel()
        clients.removeAll { $0 === client }
        clientCount = clients.count
    }

    private func receive(_ client: Client) {
        client.connection.receive(minimumIncompleteLength: 1, maximumLength: 4096) { [weak self, weak client] data, _, isComplete, error in
            DispatchQueue.main.async {
                guard let self, let client, self.clients.contains(where: { $0 === client }) else { return }
                if let data, !data.isEmpty { self.handle(String(decoding: data, as: UTF8.self), from: client) }
                if isComplete || error != nil {
                    self.drop(client)
                } else {
                    self.receive(client)
                }
            }
        }
    }

    private func handle(_ text: String, from client: Client) {
        client.buffer += text
        while let range = client.buffer.range(of: "\n") {
            let line = client.buffer[..<range.lowerBound].trimmingCharacters(in: .whitespacesAndNewlines)
            client.buffer.removeSubrange(..<range.upperBound)
            let command = line.uppercased()
            switch command {
            case "":
                break
            case "GO", "STOP", "PAUSE", "PREV", "NEXT":
                onCommand?(command)
            case "STATE":
                send(stateLine, to: client)
            default:
                send("ERROR unknown command: \(line)", to: client)
            }
        }
        if client.buffer.count > 10_000 { client.buffer = "" }
    }

    private func send(_ line: String, to client: Client) {
        client.connection.send(content: Data((line + "\n").utf8), completion: .contentProcessed { _ in })
    }
}
