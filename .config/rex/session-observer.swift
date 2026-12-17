import AppKit
import ApplicationServices

// Rex exposes the exact selected session through AppleScript, but not a Lua
// selection event. AX notifications are only wakeups; never infer IDs from titles.
private let bundle = "com.superlogical.rex"
private let home = FileManager.default.homeDirectoryForCurrentUser
private let rex = home.appendingPathComponent(
    "Library/Application Support/com.superlogical.rex/RexServer/Versions/Current/Rex Server.app/Contents/MacOS/rex"
)
private let script = home.appendingPathComponent(".config/rex/session-recency-events.lua").path

private func report(_ message: String) {
    FileHandle.standardError.write(Data((message + "\n").utf8))
}

private func request(_ arguments: [String]) throws -> Process {
    let child = Process()
    child.executableURL = rex
    child.arguments = ["--autostart=false", "--timeout=2s", "do", script] + arguments
    child.standardOutput = FileHandle.nullDevice
    try child.run()
    return child
}

private final class Observer {
    private var pid: pid_t?
    private var ax: AXObserver?
    private var events: Process?
    private var lastSelection: String?
    private var axWarning = false
    private var scriptWarning = false
    private let writes = DispatchQueue(label: "rex.session-recency.observations")
    private let selection = NSAppleScript(source: "tell application id \"com.superlogical.rex\" to get id of current session")!

    func refresh() {
        let running = NSRunningApplication.runningApplications(withBundleIdentifier: bundle).first
        let nextPID = running?.isFinishedLaunching == true ? running?.processIdentifier : nil
        if pid != nextPID {
            if let ax { CFRunLoopRemoveSource(CFRunLoopGetMain(), AXObserverGetRunLoopSource(ax), .defaultMode) }
            if let events, events.isRunning { events.terminate() }
            ax = nil
            events = nil
            lastSelection = nil
            pid = nextPID
        }
        guard let pid else { return }
        if events?.isRunning != true {
            do { events = try request(["--all"]) }
            catch { report("Rex session close listener: \(error)") }
        }
        guard ax == nil else { return }
        guard AXIsProcessTrusted() else {
            if !axWarning { report("Allow Accessibility for rex-session-observer to record sidebar selections.") }
            axWarning = true
            return
        }
        var observer: AXObserver?
        guard AXObserverCreate(pid, { _, _, _, context in
            guard let context else { return }
            Unmanaged<Observer>.fromOpaque(context).takeUnretainedValue().observe()
        }, &observer) == .success, let observer else { return }
        let app = AXUIElementCreateApplication(pid)
        let notifications = [kAXTitleChangedNotification, kAXFocusedUIElementChangedNotification,
                             kAXFocusedWindowChangedNotification, kAXMainWindowChangedNotification]
        let context = Unmanaged.passUnretained(self).toOpaque()
        var registered = false
        for name in notifications {
            if AXObserverAddNotification(observer, app, name as CFString, context) == .success {
                registered = true
            }
        }
        guard registered else { return }
        ax = observer
        CFRunLoopAddSource(CFRunLoopGetMain(), AXObserverGetRunLoopSource(observer), .defaultMode)
        observe()
    }

    private func observe() {
        // A process can exit between the AX callback and the Apple event. Don't
        // deliberately launch Rex just to read history.
        guard let pid, NSRunningApplication(processIdentifier: pid)?.isTerminated == false else { return }
        var error: NSDictionary?
        let fullID = selection.executeAndReturnError(&error).stringValue
        guard let fullID, let slash = fullID.firstIndex(of: "/"),
              UUID(uuidString: String(fullID[..<slash])) != nil else {
            if let error, !scriptWarning { report("Rex current session: \(error)"); scriptWarning = true }
            return
        }
        let id = String(fullID[fullID.index(after: slash)...])
        guard id.hasPrefix("session:"), UUID(uuidString: String(id.dropFirst(8))) != nil,
              id != lastSelection else { return }
        lastSelection = id
        let timestamp = Date().timeIntervalSince1970
        writes.async { [weak self] in
            do {
                let child = try request(["selected=\(id)", "at=\(timestamp)"])
                child.waitUntilExit()
                if child.terminationStatus == 0 { return }
            } catch {
                report("Rex session observation: \(error)")
            }
            DispatchQueue.main.async { [weak self] in
                if self?.lastSelection == id { self?.lastSelection = nil }
            }
        }
    }
}

private let observer = Observer()
observer.refresh()
// Get an immediate attach on app launch; periodically reconnect if the app or
// Rex server restarted. Selection tracking itself is notification-driven.
let nc = NSWorkspace.shared.notificationCenter
let launched = nc.addObserver(forName: NSWorkspace.didLaunchApplicationNotification, object: nil, queue: .main) { _ in observer.refresh() }
let terminated = nc.addObserver(forName: NSWorkspace.didTerminateApplicationNotification, object: nil, queue: .main) { _ in observer.refresh() }
let retry = Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { _ in observer.refresh() }
RunLoop.main.run()
