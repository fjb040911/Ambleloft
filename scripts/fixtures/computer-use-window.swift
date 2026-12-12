import AppKit
import Foundation

// A separate process owns both the button and the receipt used by desktop acceptance.
class Fixture: NSObject {
    @objc func toggle(_ sender: NSButton) {
        try? Data((sender.state == .on ? "on" : "off").utf8).write(to:URL(fileURLWithPath:CommandLine.arguments[2]+".checkbox"))
    }
    @objc func register(_ sender: NSButton) {
        sender.title="已登记"
        try? Data("registered".utf8).write(to:URL(fileURLWithPath:CommandLine.arguments[2]))
    }
}
let app=NSApplication.shared
app.setActivationPolicy(.regular)
let window=NSWindow(contentRect:NSRect(x:160,y:160,width:420,height:200),styleMask:[.titled,.closable],backing:.buffered,defer:false)
window.title=CommandLine.arguments[1]
final class ColorView: NSView {
    let color: NSColor
    init(_ color: NSColor) { self.color=color; super.init(frame:.zero) }
    required init?(coder:NSCoder) { return nil }
    override func draw(_ dirtyRect:NSRect) { color.setFill(); dirtyRect.fill() }
}
window.contentView=ColorView(.green)
let target=Fixture()
let button=NSButton(title:"登记办公事项",target:target,action:#selector(Fixture.register(_:)))
button.frame=NSRect(x:60,y:60,width:200,height:40)
window.contentView?.addSubview(button)
let checkbox=NSButton(checkboxWithTitle:"已复核",target:target,action:#selector(Fixture.toggle(_:)))
checkbox.frame=NSRect(x:60,y:115,width:140,height:30)
window.contentView?.addSubview(checkbox)
window.backgroundColor=NSColor(srgbRed:0,green:1,blue:0,alpha:1)
let secure=NSSecureTextField(frame:NSRect(x:60,y:15,width:130,height:24))
secure.setAccessibilityLabel("Excluded password field")
window.contentView?.addSubview(secure)
window.makeKeyAndOrderFront(nil)
let neighbor=NSWindow(contentRect:NSRect(x:440,y:180,width:200,height:120),styleMask:[.titled],backing:.buffered,defer:false)
neighbor.title="Unselected companion"
neighbor.backgroundColor=NSColor(srgbRed:1,green:0,blue:1,alpha:1)
neighbor.contentView=ColorView(.magenta)
neighbor.order(.above,relativeTo:window.windowNumber)
app.activate(ignoringOtherApps:true)
FileHandle.standardOutput.write(Data("\(window.windowNumber)\n".utf8))
app.run()
