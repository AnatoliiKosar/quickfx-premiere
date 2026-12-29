import Cocoa
import Carbon
import Network
import Foundation
import ApplicationServices

// MARK: - Protocol Models

struct HotkeySpec: Codable {
    let id: String
    let keyCode: UInt32
    let modifiers: UInt32 // Carbon modifier flags: cmdKey=256, shiftKey=512, optionKey=2048, controlKey=4096
    let label: String?
}

struct SyncRequest: Codable {
    let hotkeys: [HotkeySpec]?
}

struct PauseRequest: Codable {
    let paused: Bool?
}

struct TriggerRequest: Codable {
    let id: String
}

struct PressRequest: Codable {
    let keyCode: UInt32
    let modifiers: UInt32?
}

struct JsonResponse: Codable {
    let ok: Bool
    let type: String
    let id: String?
    let active: Bool
    let count: Int
    let accessibility: Bool
    let needsAccessibility: Bool?
    let message: String?
    let version: String
}

struct HotkeyListItem: Codable {
    let id: String
    let label: String
    let triggerUrl: String
}

struct HotkeyListResponse: Codable {
    let ok: Bool
    let version: String
    let active: Bool
    let accessibility: Bool
    let hotkeys: [HotkeyListItem]
}

// MARK: - Carbon HotKey Manager + HTTP/1.1 Long-Poll + Stream Deck + Merlin Bridge

final class PremiereHotkeyBridge {
    static let shared = PremiereHotkeyBridge()

    private let port: UInt16 = 49271
    private var listener: NWListener?
    private let netQueue = DispatchQueue(label: "com.quickfx.helper.http")

    private var specs: [HotkeySpec] = []
    private var registeredRefs: [UInt32: EventHotKeyRef] = [:]
    private var idByNumericId: [UInt32: String] = [:]
    private var eventHandlerRef: EventHandlerRef?

    private var isPremiereFrontmost: Bool = false
    private var isPaused: Bool = false
    private var lastClientSeen: Date = .distantPast
    private var idleTimer: Timer?

    private var pendingTriggers: [(id: String, time: Date)] = []
    private var pollWaiters: [(conn: NWConnection, timer: DispatchSourceTimer)] = []

    private let signature: OSType = 0x51465831 // 'QFX1'
    private let versionStr = "2.0.0"

    func start() {
        installCarbonHandler()
        observeFrontmostApp()
        startIdleWatchdog()
        startHttpServer()
    }

    private func isPremiereApp(_ app: NSRunningApplication?) -> Bool {
        guard let app = app else { return false }
        let bundleId = (app.bundleIdentifier ?? "").lowercased()
        let name = (app.localizedName ?? "").lowercased()
        return bundleId.contains("premierepro") || name.contains("premiere pro")
    }

    private func hasAccessibilityPermission() -> Bool {
        return AXIsProcessTrusted()
    }

    private func observeFrontmostApp() {
        isPremiereFrontmost = isPremiereApp(NSWorkspace.shared.frontmostApplication)
        NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.didActivateApplicationNotification,
            object: nil,
            queue: .main
        ) { [weak self] note in
            guard let self = self else { return }
            let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication
            let active = self.isPremiereApp(app)
            if active != self.isPremiereFrontmost {
                self.isPremiereFrontmost = active
                self.reconcileRegistrations()
            }
        }
    }

    private func startIdleWatchdog() {
        idleTimer = Timer.scheduledTimer(withTimeInterval: 10.0, repeats: true) { [weak self] _ in
            guard let self = self else { return }
            if !self.registeredRefs.isEmpty && Date().timeIntervalSince(self.lastClientSeen) > 40.0 {
                self.unregisterAll()
            }
        }
    }

    private func installCarbonHandler() {
        var eventType = EventTypeSpec(
            eventClass: OSType(kEventClassKeyboard),
            eventKind: UInt32(kEventHotKeyPressed)
        )

        let callback: EventHandlerUPP = { _, eventRef, _ -> OSStatus in
            guard let eventRef = eventRef else { return OSStatus(eventNotHandledErr) }
            var hotKeyID = EventHotKeyID()
            let status = GetEventParameter(
                eventRef,
                EventParamName(kEventParamDirectObject),
                EventParamType(typeEventHotKeyID),
                nil,
                MemoryLayout<EventHotKeyID>.size,
                nil,
                &hotKeyID
            )
            if status == noErr {
                DispatchQueue.main.async {
                    PremiereHotkeyBridge.shared.handleHotKeyPressed(numericId: hotKeyID.id)
                }
            }
            return noErr
        }

        InstallEventHandler(
            GetApplicationEventTarget(),
            callback,
            1,
            &eventType,
            nil,
            &eventHandlerRef
        )
    }

    private func handleHotKeyPressed(numericId: UInt32) {
        assert(Thread.isMainThread)
        guard isPremiereFrontmost && !isPaused else { return }
        guard let targetId = idByNumericId[numericId] else { return }
        dispatchTrigger(targetId: targetId)
    }

    private func dispatchTrigger(targetId: String) {
        assert(Thread.isMainThread)
        if !pollWaiters.isEmpty {
            let waiters = pollWaiters
            pollWaiters.removeAll()
            let payload = makeStatus(type: "trigger", id: targetId)
            for waiter in waiters {
                waiter.timer.cancel()
                sendHttpJson(payload, on: waiter.conn)
            }
        } else {
            pendingTriggers.append((id: targetId, time: Date()))
            if pendingTriggers.count > 10 {
                pendingTriggers.removeFirst(pendingTriggers.count - 10)
            }
        }
    }

    private func sendNativeKeystroke(keyCode: UInt32, carbonModifiers: UInt32) -> (ok: Bool, needsAccessibility: Bool, message: String) {
        guard hasAccessibilityPermission() else {
            return (
                false,
                true,
                "Enable macOS Accessibility for QuickFXHelper in System Settings > Privacy & Security > Accessibility to use Merlin native Premiere keystrokes."
            )
        }

        // Convert Carbon modifier flags -> CGEventFlags
        var flags: CGEventFlags = []
        if (carbonModifiers & 256) != 0 { flags.insert(.maskCommand) }
        if (carbonModifiers & 512) != 0 { flags.insert(.maskShift) }
        if (carbonModifiers & 2048) != 0 { flags.insert(.maskAlternate) }
        if (carbonModifiers & 4096) != 0 { flags.insert(.maskControl) }

        // Temporarily unregister QuickFX hotkeys so synthetic keystroke never loops back into QuickFX
        let wasRegistered = !registeredRefs.isEmpty
        if wasRegistered { unregisterAll() }

        let src = CGEventSource(stateID: .hidSystemState)
        if let down = CGEvent(keyboardEventSource: src, virtualKey: CGKeyCode(keyCode), keyDown: true),
           let up = CGEvent(keyboardEventSource: src, virtualKey: CGKeyCode(keyCode), keyDown: false) {
            down.flags = flags
            up.flags = flags
            down.post(tap: .cghidEventTap)
            up.post(tap: .cghidEventTap)
        }

        if wasRegistered {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.06) { [weak self] in
                self?.reconcileRegistrations()
            }
        }

        return (true, false, "Sent keystroke to Premiere Pro.")
    }

    private func unregisterAll() {
        for (_, ref) in registeredRefs {
            UnregisterEventHotKey(ref)
        }
        registeredRefs.removeAll()
        idByNumericId.removeAll()
    }

    private func reconcileRegistrations() {
        assert(Thread.isMainThread)
        unregisterAll()

        guard isPremiereFrontmost && !isPaused else { return }

        var nextNumericId: UInt32 = 1
        for spec in specs {
            var ref: EventHotKeyRef?
            let hotKeyID = EventHotKeyID(signature: signature, id: nextNumericId)
            let status = RegisterEventHotKey(
                spec.keyCode,
                spec.modifiers,
                hotKeyID,
                GetApplicationEventTarget(),
                0,
                &ref
            )
            if status == noErr, let validRef = ref {
                registeredRefs[nextNumericId] = validRef
                idByNumericId[nextNumericId] = spec.id
                nextNumericId += 1
            } else {
                fputs("[QuickFXHelper] Could not register hotkey \(spec.label ?? spec.id) (status \(status))\n", stderr)
            }
        }
    }

    private func makeStatus(ok: Bool = true, type: String = "status", id: String? = nil, needsAccessibility: Bool? = nil, message: String? = nil) -> JsonResponse {
        return JsonResponse(
            ok: ok,
            type: type,
            id: id,
            active: isPremiereFrontmost && !isPaused,
            count: specs.count,
            accessibility: hasAccessibilityPermission(),
            needsAccessibility: needsAccessibility,
            message: message,
            version: versionStr
        )
    }

    // MARK: - Loopback HTTP/1.1 Server

    private func startHttpServer() {
        let params = NWParameters.tcp
        params.allowLocalEndpointReuse = true

        guard let nwPort = NWEndpoint.Port(rawValue: port) else {
            fputs("[QuickFXHelper] Invalid port\n", stderr)
            exit(1)
        }
        params.requiredLocalEndpoint = NWEndpoint.hostPort(host: .ipv4(.loopback), port: nwPort)

        do {
            let listener = try NWListener(using: params)
            self.listener = listener

            listener.stateUpdateHandler = { state in
                switch state {
                case .ready:
                    print("[QuickFXHelper] v\(self.versionStr) HTTP + Stream Deck + Merlin bridge listening on http://127.0.0.1:\(self.port)")
                    fflush(stdout)
                case .failed(let err):
                    fputs("[QuickFXHelper] Listener failed: \(err)\n", stderr)
                    exit(1)
                default:
                    break
                }
            }

            listener.newConnectionHandler = { [weak self] conn in
                self?.handleConnection(conn)
            }

            listener.start(queue: netQueue)
        } catch {
            fputs("[QuickFXHelper] Failed to start listener: \(error)\n", stderr)
            exit(1)
        }
    }

    private func handleConnection(_ conn: NWConnection) {
        conn.start(queue: netQueue)
        readHttpRequest(conn: conn, buffer: Data())
    }

    private func readHttpRequest(conn: NWConnection, buffer: Data) {
        conn.receive(minimumIncompleteLength: 1, maximumLength: 65536) { [weak self] data, _, isComplete, error in
            guard let self = self else { return }
            if error != nil {
                conn.cancel()
                return
            }

            var buf = buffer
            if let d = data { buf.append(d) }

            let sep = Data("\r\n\r\n".utf8)
            if let headerRange = buf.range(of: sep) {
                let headerData = buf.subdata(in: 0..<headerRange.lowerBound)
                let bodyStart = headerRange.upperBound
                let headerStr = String(data: headerData, encoding: .utf8) ?? ""
                let lines = headerStr.components(separatedBy: "\r\n")
                let reqLine = lines.first ?? ""
                let parts = reqLine.split(separator: " ")
                let method = parts.count >= 1 ? String(parts[0]) : "GET"
                let path = parts.count >= 2 ? String(parts[1]) : "/"

                var contentLength = 0
                for line in lines.dropFirst() {
                    let lower = line.lowercased()
                    if lower.hasPrefix("content-length:") {
                        let val = line.dropFirst("content-length:".count).trimmingCharacters(in: .whitespaces)
                        contentLength = Int(val) ?? 0
                    }
                }

                let currentBodyLen = buf.count - bodyStart
                if currentBodyLen < contentLength && !isComplete {
                    self.readHttpRequest(conn: conn, buffer: buf)
                    return
                }

                let bodyData = currentBodyLen > 0
                    ? buf.subdata(in: bodyStart..<min(buf.count, bodyStart + max(contentLength, currentBodyLen)))
                    : Data()

                DispatchQueue.main.async {
                    self.routeHttp(method: method, path: path, body: bodyData, conn: conn)
                }
                return
            }

            if isComplete {
                conn.cancel()
            } else {
                self.readHttpRequest(conn: conn, buffer: buf)
            }
        }
    }

    private func routeHttp(method: String, path: String, body: Data, conn: NWConnection) {
        assert(Thread.isMainThread)

        if method == "OPTIONS" {
            sendHttpRaw(status: "204 No Content", body: Data(), on: conn)
            return
        }

        let cleanPath = path.split(separator: "?").first.map(String.init) ?? path

        // Stream Deck / Raycast / Shortcuts external trigger: GET or POST /trigger/<id>
        if cleanPath.hasPrefix("/trigger/") {
            let rawId = String(cleanPath.dropFirst("/trigger/".count))
            let decodedId = rawId.removingPercentEncoding ?? rawId
            if !decodedId.isEmpty {
                dispatchTrigger(targetId: decodedId)
                sendHttpJson(makeStatus(ok: true, type: "triggered", id: decodedId, message: "Triggered \(decodedId)"), on: conn)
                return
            }
        }

        if method == "POST" && cleanPath == "/trigger" {
            if let req = try? JSONDecoder().decode(TriggerRequest.self, from: body), !req.id.isEmpty {
                dispatchTrigger(targetId: req.id)
                sendHttpJson(makeStatus(ok: true, type: "triggered", id: req.id, message: "Triggered \(req.id)"), on: conn)
                return
            }
            sendHttpJson(makeStatus(ok: false, type: "error", message: "Missing trigger id"), on: conn)
            return
        }

        // List all registered hotkeys + Stream Deck trigger URLs
        if method == "GET" && cleanPath == "/hotkeys" {
            let items = specs.map { s in
                let enc = s.id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? s.id
                return HotkeyListItem(
                    id: s.id,
                    label: s.label ?? s.id,
                    triggerUrl: "http://127.0.0.1:\(port)/trigger/\(enc)"
                )
            }
            let resp = HotkeyListResponse(
                ok: true,
                version: versionStr,
                active: isPremiereFrontmost && !isPaused,
                accessibility: hasAccessibilityPermission(),
                hotkeys: items
            )
            sendHttpEncodable(resp, on: conn)
            return
        }

        // Merlin: send native keystroke to Premiere Pro
        if method == "POST" && cleanPath == "/press" {
            if let req = try? JSONDecoder().decode(PressRequest.self, from: body) {
                let res = sendNativeKeystroke(keyCode: req.keyCode, carbonModifiers: req.modifiers ?? 0)
                sendHttpJson(
                    makeStatus(
                        ok: res.ok,
                        type: "press",
                        needsAccessibility: res.needsAccessibility,
                        message: res.message
                    ),
                    on: conn
                )
                return
            }
            sendHttpJson(makeStatus(ok: false, type: "error", message: "Invalid /press payload"), on: conn)
            return
        }

        // Core UXP plugin heartbeat endpoints
        lastClientSeen = Date()

        switch (method, cleanPath) {
        case ("GET", "/status"):
            if registeredRefs.isEmpty && !specs.isEmpty && isPremiereFrontmost && !isPaused {
                reconcileRegistrations()
            }
            sendHttpJson(makeStatus(type: "status"), on: conn)

        case ("POST", "/sync"):
            if let req = try? JSONDecoder().decode(SyncRequest.self, from: body) {
                specs = req.hotkeys ?? []
                reconcileRegistrations()
            }
            sendHttpJson(makeStatus(type: "status"), on: conn)

        case ("POST", "/pause"):
            if let req = try? JSONDecoder().decode(PauseRequest.self, from: body) {
                isPaused = req.paused ?? false
                reconcileRegistrations()
            }
            sendHttpJson(makeStatus(type: "status"), on: conn)

        case ("GET", "/poll"):
            if registeredRefs.isEmpty && !specs.isEmpty && isPremiereFrontmost && !isPaused {
                reconcileRegistrations()
            }

            let now = Date()
            pendingTriggers.removeAll { now.timeIntervalSince($0.time) > 2.5 }

            if let next = pendingTriggers.first {
                pendingTriggers.removeFirst()
                sendHttpJson(makeStatus(type: "trigger", id: next.id), on: conn)
                return
            }

            let timer = DispatchSource.makeTimerSource(queue: .main)
            timer.schedule(deadline: .now() + 18.0)
            timer.setEventHandler { [weak self] in
                guard let self = self else { return }
                self.pollWaiters.removeAll { $0.conn === conn }
                self.sendHttpJson(self.makeStatus(type: "noop"), on: conn)
            }
            pollWaiters.append((conn: conn, timer: timer))
            timer.resume()

        default:
            sendHttpRaw(status: "404 Not Found", body: Data("{\"ok\":false}".utf8), on: conn)
        }
    }

    private func sendHttpJson(_ payload: JsonResponse, on conn: NWConnection) {
        sendHttpEncodable(payload, on: conn)
    }

    private func sendHttpEncodable<T: Encodable>(_ payload: T, on conn: NWConnection) {
        let data = (try? JSONEncoder().encode(payload)) ?? Data("{\"ok\":false}".utf8)
        sendHttpRaw(status: "200 OK", body: data, on: conn)
    }

    private func sendHttpRaw(status: String, body: Data, on conn: NWConnection) {
        let header =
            "HTTP/1.1 \(status)\r\n" +
            "Content-Type: application/json\r\n" +
            "Content-Length: \(body.count)\r\n" +
            "Access-Control-Allow-Origin: *\r\n" +
            "Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n" +
            "Access-Control-Allow-Headers: Content-Type\r\n" +
            "Connection: close\r\n\r\n"
        var full = Data(header.utf8)
        full.append(body)

        netQueue.async {
            conn.send(content: full, completion: .contentProcessed { _ in
                conn.cancel()
            })
        }
    }
}

// MARK: - App Main

let app = NSApplication.shared
app.setActivationPolicy(.prohibited)

PremiereHotkeyBridge.shared.start()
app.run()
