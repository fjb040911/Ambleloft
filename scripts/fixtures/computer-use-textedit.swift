import AppKit
import ApplicationServices

let args=CommandLine.arguments
let document=URL(fileURLWithPath:args[2]).standardizedFileURL
if args[1]=="open" {
    let config=NSWorkspace.OpenConfiguration()
    config.createsNewApplicationInstance=true
    config.addsToRecentItems=false
    config.arguments=["-ApplePersistenceIgnoreState","YES"]
    NSWorkspace.shared.open([document],withApplicationAt:URL(fileURLWithPath:"/System/Applications/TextEdit.app"),configuration:config) { app,error in
        guard let pid=app?.processIdentifier,error==nil else { exit(1) }
        print(pid);exit(0)
    }
    RunLoop.main.run()
} else {
    guard let pid=Int32(args[3]),NSRunningApplication(processIdentifier:pid)?.bundleIdentifier=="com.apple.TextEdit" else { exit(2) }
    func attr(_ el:AXUIElement,_ name:String)->CFTypeRef? {
        var value:CFTypeRef?
        return AXUIElementCopyAttributeValue(el,name as CFString,&value) == .success ? value : nil
    }
    let windows=attr(AXUIElementCreateApplication(pid),kAXWindowsAttribute) as? [AXUIElement] ?? []
    for window in windows {
        guard let uri=attr(window,kAXDocumentAttribute) as? String,
              let url=URL(string:uri),url.standardizedFileURL.resolvingSymlinksInPath()==document.resolvingSymlinksInPath() else {continue}
        var elements=[window]
        while let el=elements.popLast() {
            if attr(el,kAXRoleAttribute) as? String == kAXTextAreaRole,let text=attr(el,kAXValueAttribute) as? String {
                if args[1]=="manual-edit" {
                    guard AXUIElementSetAttributeValue(el,kAXValueAttribute as CFString,"人工修改" as CFString) == .success else { exit(4) }
                } else { FileHandle.standardOutput.write(Data(text.utf8)) }
                exit(0)
            }
            elements.append(contentsOf:attr(el,kAXChildrenAttribute) as? [AXUIElement] ?? [])
        }
    }
    exit(3)
}
