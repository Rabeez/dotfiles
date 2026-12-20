import AppKit
import UniformTypeIdentifiers

// Only identifiers from the portable association policy are passed by dotbackup.
let ws = NSWorkspace.shared
let args = Array(CommandLine.arguments.dropFirst())
func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(1)
}
func bundleID(_ url: URL?) -> String? { url.flatMap(Bundle.init(url:))?.bundleIdentifier }
func type(_ identifier: String) -> UTType {
    guard let type = UTType(identifier) else { fail("Unrecognized content type: \(identifier)") }
    return type
}

func scheme(_ identifier: String) -> String? {
    identifier.hasPrefix("scheme:") ? String(identifier.dropFirst(7)) : nil
}
func handler(_ identifier: String) -> String? {
    if let s = scheme(identifier) {
        let target: String
        switch s {
        case "mailto": target = "mailto:recovery@example.invalid"
        case "magnet": target = "magnet:?xt=urn:btih:0000000000000000000000000000000000000000"
        default: target = "\(s)://example.invalid"
        }
        return bundleID(ws.urlForApplication(toOpen: URL(string: target)!))
    }
    return bundleID(ws.urlForApplication(toOpen: type(identifier)))
}

guard let op = args.first, args.count > 1 else { fail("Missing file handler operation") }
if op == "backup" {
    var handlers: [String: String] = [:]
    for identifier in args.dropFirst() {
        if scheme(identifier) == nil && UTType(identifier) == nil { continue }
        guard let id = handler(identifier) else { continue }
        handlers[identifier] = id
    }
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.sortedKeys, .prettyPrinted]
    FileHandle.standardOutput.write(try encoder.encode(handlers))
} else if op == "restore", args.count % 2 == 1 {
    var plan: [(String, URL, String)] = []
    for i in stride(from: 1, to: args.count, by: 2) {
        let id = args[i + 1]
        guard let app = ws.urlForApplication(withBundleIdentifier: id), bundleID(app) == id else {
            fail("Handler \(id) is not installed and registered; no associations changed")
        }
        if scheme(args[i]) == nil { _ = type(args[i]) }
        plan.append((args[i], app, id))
    }
    for (identifier, app, id) in plan {
        if handler(identifier) == id { continue }
        var finished = false
        var failed = false
        let completion: (Error?) -> Void = { error in
            failed = error != nil
            finished = true
        }
        if let s = scheme(identifier) {
            ws.setDefaultApplication(at: app, toOpenURLsWithScheme: s, completion: completion)
        } else {
            ws.setDefaultApplication(at: app, toOpen: type(identifier), completion: completion)
        }
        let deadline = Date().addingTimeInterval(10)
        while !finished && Date() < deadline {
            RunLoop.main.run(until: Date().addingTimeInterval(0.05))
        }
        guard finished, !failed, handler(identifier) == id else {
            fail("Could not verify \(identifier); preceding associations may have changed; retry restore")
        }
    }
} else { fail("Invalid file handler operation") }
