// Only invoked by the opt-in Electron desktop control smoke test.
import AppKit

let args = CommandLine.arguments
guard args.count == 3, let pid = pid_t(args[1]), pid == getppid(),
      AXIsProcessTrusted() else { exit(2) }

func value(_ el: AXUIElement, _ key: String) -> CFTypeRef? {
    var output: CFTypeRef?
    AXUIElementCopyAttributeValue(el, key as CFString, &output)
    return output
}
func children(_ el: AXUIElement) -> [AXUIElement] {
    value(el, kAXChildrenAttribute) as? [AXUIElement] ?? []
}

let own = AXUIElementCreateApplication(pid)
switch args[2] {
case "stop":
    // Only synthesize the registered shortcut when the QA owner is frontmost.
    guard NSWorkspace.shared.frontmostApplication?.processIdentifier == pid else { exit(3) }
    let combo: CGEventFlags = [.maskCommand, .maskShift]
    let sequence: [(CGKeyCode, Bool, CGEventFlags)] = [
        (55, true, .maskCommand), (56, true, combo),
        (111, true, combo), (111, false, combo),
        (56, false, .maskCommand), (55, false, [])
    ]
    let source = CGEventSource(stateID: .hidSystemState)
    let keys = sequence.compactMap { code, down, flags -> CGEvent? in
        guard let key = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: down) else { return nil }
        key.flags = flags
        // The native function row supplies this flag. Without it Electron receives F12 locally.
        if code == 111 { key.flags.insert(.maskSecondaryFn) }
        return key
    }
    guard keys.count == sequence.count else { exit(4) }
    for key in keys {
        key.post(tap: .cghidEventTap)
        Thread.sleep(forTimeInterval: 0.04)
    }
case "暂停操控", "继续操控", "停止操控":
    guard let menu = value(own, "AXExtrasMenuBar"), CFGetTypeID(menu) == AXUIElementGetTypeID() else { exit(5) }
    let items = children(menu as! AXUIElement)
    guard items.count == 1, let item = items.first else { exit(6) }
    // A menu press can block until the menu is dismissed.
    AXUIElementSetMessagingTimeout(item, 0.25)
    let rc = AXUIElementPerformAction(item, kAXPressAction as CFString)
    guard rc == .success || rc == .cannotComplete else { exit(7) }
    for _ in 0..<20 {
        let choices = children(item).flatMap(children).filter {
            (value($0, kAXTitleAttribute) as? String) == args[2]
        }
        if choices.count == 1 {
            guard AXUIElementPerformAction(choices[0], kAXPressAction as CFString) == .success else { exit(8) }
            exit(0)
        }
        Thread.sleep(forTimeInterval: 0.05)
    }
    exit(9)
default: exit(10)
}
