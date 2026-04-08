import Cocoa
import ApplicationServices

/// macOS Accessibility API screen capture.
/// Captures full text content from the frontmost window.
struct ScreenCapture {

    struct Snapshot {
        let app: String
        let title: String
        let url: String
        let texts: [String]

        var content: String { texts.joined(separator: "\n") }
        var isEmpty: Bool { texts.isEmpty || content.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    }

    /// Configurable max AX tree nodes to traverse (prevent runaway on complex apps).
    static var maxNodes: Int = 2000

    /// App names to skip entirely.
    static var appBlacklist: Set<String> = []

    /// Apps that only record title, not full content.
    static var titleOnlyApps: Set<String> = []

    /// Capture the current frontmost window's content via AX API.
    static func capture() -> Snapshot {
        let opts: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
        guard let list = CGWindowListCopyWindowInfo(opts, kCGNullWindowID) as? [[String: Any]] else {
            return Snapshot(app: "", title: "", url: "", texts: [])
        }

        var frontPID: pid_t = 0
        var frontApp = ""

        for w in list {
            guard let layer = w["kCGWindowLayer"] as? Int, layer == 0,
                  let owner = w["kCGWindowOwnerName"] as? String,
                  let pid = w["kCGWindowOwnerPID"] as? pid_t else { continue }
            // Skip self
            if pid == ProcessInfo.processInfo.processIdentifier { continue }
            frontPID = pid
            frontApp = owner
            break
        }

        if frontPID == 0 {
            return Snapshot(app: "", title: "", url: "", texts: [])
        }

        // Check blacklist
        if appBlacklist.contains(frontApp) {
            return Snapshot(app: frontApp, title: "[blocked]", url: "", texts: [])
        }

        let appRef = AXUIElementCreateApplication(frontPID)

        var window: AXUIElement?
        if let fw = getAX(appRef, kAXFocusedWindowAttribute) {
            window = (fw as! AXUIElement)
        } else if let ws = getAX(appRef, kAXWindowsAttribute) as? [AXUIElement], !ws.isEmpty {
            window = ws[0]
        }

        guard let win = window else {
            return Snapshot(app: frontApp, title: "", url: "", texts: [])
        }

        let title = (getAX(win, kAXTitleAttribute) as? String) ?? ""
        let url = findURL(win) ?? ""

        // Title-only mode: skip content extraction
        if titleOnlyApps.contains(frontApp) {
            return Snapshot(app: frontApp, title: title, url: url, texts: [])
        }

        var nodeCount = 0
        let allTexts = extractText(win, nodeCount: &nodeCount)
        var seen = Set<String>()
        let unique = allTexts.filter { seen.insert($0).inserted }

        return Snapshot(app: frontApp, title: title, url: url, texts: unique)
    }

    // MARK: - AX Helpers

    private static func getAX(_ el: AXUIElement, _ attr: String) -> AnyObject? {
        var val: AnyObject?
        return AXUIElementCopyAttributeValue(el, attr as CFString, &val) == .success ? val : nil
    }

    private static func extractText(_ el: AXUIElement, depth: Int = 0, maxDepth: Int = 20, nodeCount: inout Int) -> [String] {
        if depth > maxDepth { return [] }
        if nodeCount >= maxNodes { return [] }
        nodeCount += 1

        var texts: [String] = []
        let role = getAX(el, kAXRoleAttribute) as? String ?? ""

        // Skip sensitive and noisy elements
        if role == "AXSecureTextField" { return [] }
        if role == "AXRadioButton" { return [] }
        if role == "AXTabGroup" { return [] }

        for attr in [kAXValueAttribute, kAXTitleAttribute, kAXDescriptionAttribute] {
            if let val = getAX(el, attr) as? String {
                let trimmed = val.trimmingCharacters(in: .whitespaces)
                if !trimmed.isEmpty {
                    texts.append(trimmed)
                }
            }
        }

        if let children = getAX(el, kAXChildrenAttribute) as? [AXUIElement] {
            for child in children {
                if nodeCount >= maxNodes { break }
                texts += extractText(child, depth: depth + 1, maxDepth: maxDepth, nodeCount: &nodeCount)
            }
        }
        return texts
    }

    /// Find URL bar value in Chrome/Arc/Safari.
    private static func findURL(_ el: AXUIElement, depth: Int = 0, maxDepth: Int = 10) -> String? {
        if depth > maxDepth { return nil }
        let role = getAX(el, kAXRoleAttribute) as? String ?? ""
        let desc = getAX(el, kAXDescriptionAttribute) as? String ?? ""
        let identifier = getAX(el, "AXIdentifier") as? String ?? ""

        if role == "AXTextField" || role == "AXComboBox" {
            let lower = (desc + " " + identifier).lowercased()
            if lower.contains("address") || lower.contains("url") || lower.contains("地址") || lower.contains("搜索") {
                if let val = getAX(el, kAXValueAttribute) as? String, !val.isEmpty {
                    return val
                }
            }
        }

        if let children = getAX(el, kAXChildrenAttribute) as? [AXUIElement] {
            for child in children {
                if let url = findURL(child, depth: depth + 1, maxDepth: maxDepth) {
                    return url
                }
            }
        }
        return nil
    }
}
