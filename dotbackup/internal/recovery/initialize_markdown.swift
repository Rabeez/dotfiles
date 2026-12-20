import AppKit

let id = "sh.pluk.md-preview"
let workspace = NSWorkspace.shared
func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(1)
}
func wait(_ seconds: TimeInterval, _ ready: () -> Bool) -> Bool {
    let deadline = Date().addingTimeInterval(seconds)
    while !ready() && Date() < deadline {
        RunLoop.main.run(until: Date().addingTimeInterval(0.05))
    }
    return ready()
}
guard NSRunningApplication.runningApplications(withBundleIdentifier: id).isEmpty,
      let url = workspace.urlForApplication(withBundleIdentifier: id),
      Bundle(url: url)?.bundleIdentifier == id else {
    fail("Markdown Preview must be installed and not running")
}
let config = NSWorkspace.OpenConfiguration()
config.activates = false
config.hides = true
config.createsNewApplicationInstance = true
var app: NSRunningApplication?
var finished = false
workspace.openApplication(at: url, configuration: config) { launched, _ in
    app = launched
    finished = true
}
guard wait(12, { finished }), let app, app.bundleIdentifier == id else {
    fail("Could not initialize Markdown Preview in this desktop session")
}
let parents = CommandLine.arguments.dropFirst()
let initialized = wait(12, {
    app.isFinishedLaunching && parents.allSatisfy {
        var directory: ObjCBool = false
        return FileManager.default.fileExists(atPath: $0, isDirectory: &directory) && directory.boolValue
    }
})
if !app.isTerminated {
    guard app.terminate(), wait(10, { app.isTerminated }) else {
        fail("The instance started by restore did not quit; settings were not changed")
    }
}
guard initialized else { fail("Markdown Preview did not initialize its preference directories") }
