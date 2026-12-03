// Send input only to the isolated Electron test window. Native Open dialogs belong
// to its PID even when another copy of the application has the same display name.
import Cocoa
import ApplicationServices

enum InputError: Error { case file, sheet, openButton, clipboard }
let pid = pid_t(CommandLine.arguments[1])!
let action = CommandLine.arguments[2]
let path = CommandLine.arguments[3]
let app = AXUIElementCreateApplication(pid)

func attribute(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
    var value: CFTypeRef?
    return AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success ? value : nil
}
func children(_ element: AXUIElement) -> [AXUIElement] {
    attribute(element, "AXChildren") as? [AXUIElement] ?? []
}
func sheet() -> AXUIElement? {
    let windows = attribute(app, "AXWindows") as? [AXUIElement] ?? []
    return windows.flatMap(children).first { attribute($0, "AXRole") as? String == "AXSheet" }
}
func pasteImage() throws {
    let data = try Data(contentsOf: URL(fileURLWithPath: path))
    let board = NSPasteboard.general
    let saved = (board.pasteboardItems ?? []).map { item in
        item.types.compactMap { type in item.data(forType: type).map { (type, $0) } }
    }
    board.clearContents()
    let item = NSPasteboardItem()
    item.setData(data, forType: .png)
    let written = board.writeObjects([item])
    let change = board.changeCount
    defer {
        if board.changeCount == change {
            board.clearContents()
            let items = saved.map { pairs in
                let item = NSPasteboardItem()
                for (type, bytes) in pairs { item.setData(bytes, forType: type) }
                return item
            }
            if !items.isEmpty { board.writeObjects(items) }
        }
    }
    guard written else { throw InputError.clipboard }
    print("ready")
    fflush(stdout)
    _ = readLine() // The renderer confirms its paste before we restore the clipboard.
}
func find(_ element: AXUIElement, depth: Int = 0, matching: (AXUIElement) -> Bool) -> AXUIElement? {
    if matching(element) { return element }
    if depth < 13 {
        for child in children(element).reversed() {
            if let found = find(child, depth: depth + 1, matching: matching) { return found }
        }
    }
    return nil
}
func enterAttachment() throws {
    if action == "paste" { try pasteImage(); return }
    for _ in 0..<60 {
        if sheet() != nil { break }
        usleep(100000)
    }
    guard let panel = sheet() else { throw InputError.sheet }
    let name = URL(fileURLWithPath: path).lastPathComponent
    if action == "file" {
        guard let file = find(panel, matching: { attribute($0, "AXValue") as? String == name })
        else { throw InputError.file }
        // The remote accessibility element can disappear during AXOpen as the sheet closes.
        // The caller checks the resulting filename in the composer.
        _ = AXUIElementPerformAction(file, "AXOpen" as CFString)
    } else {
        let titles = ["打开", "Open", "选择", "Choose"]
        guard let button = find(panel, matching: {
            attribute($0, "AXRole") as? String == "AXButton" && titles.contains(attribute($0, "AXTitle") as? String ?? "")
        }) else { throw InputError.openButton }
        _ = AXUIElementPerformAction(button, "AXPress" as CFString)
    }
}
do { try enterAttachment() } catch { fputs("Desktop attachment input failed: \(error)\n", stderr); exit(1) }
