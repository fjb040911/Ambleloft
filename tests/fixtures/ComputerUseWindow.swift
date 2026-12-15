// Test-only AppKit window. Emit event types, never key contents.
import AppKit
func record(_ s:String){print(s);fflush(stdout)}
final class QAWindow:NSWindow {
    override func sendEvent(_ e:NSEvent) {
        switch e.type {
        case .leftMouseDown,.leftMouseUp,.leftMouseDragged,.rightMouseDown,.rightMouseUp:
            record("mouse \(e.type.rawValue)")
            return
        case .mouseMoved: record("move")
        case .keyDown,.keyUp:
            if e.keyCode==121 {record(e.type == .keyDown ? "pageDown" : "released")}
        default: break
        }
        super.sendEvent(e)
    }
}
let app=NSApplication.shared
app.setActivationPolicy(.regular)
let w=QAWindow(contentRect:NSRect(x:0,y:0,width:450,height:250),styleMask:[.titled,.closable],backing:.buffered,defer:false)
w.title=CommandLine.arguments[1]
w.center()
w.acceptsMouseMovedEvents=true
let text=NSTextField(frame:NSRect(x:20,y:20,width:208,height:35))
text.placeholderString="Test"
w.contentView!.addSubview(text)
let line=NSTextView(frame:NSRect(x:242,y:25,width:180,height:20))
line.font=NSFont.monospacedSystemFont(ofSize:14,weight:.regular)
line.string="— Text 'Example' 42"
w.contentView!.addSubview(line)
w.makeKeyAndOrderFront(nil)
app.activate(ignoringOtherApps:true)
w.makeFirstResponder(text)
// Controlled focus changes between observation and dispatch. Never send
// input to a window outside this test process.
let overlay=NSWindow(contentRect:NSRect(x:0,y:0,width:300,height:120),
                     styleMask:[.titled],backing:.buffered,defer:false)
overlay.title=w.title+" secondary"
overlay.isReleasedWhenClosed=false
let commands=FileHandle.standardInput
commands.readabilityHandler={ handle in
    let bytes=handle.availableData
    if bytes.isEmpty { handle.readabilityHandler=nil; return }
    DispatchQueue.main.async {
        for code in bytes {
            switch code {
            case 1: overlay.makeKeyAndOrderFront(nil)
            case 2: w.beginSheet(overlay)
            case 3:
                if overlay.sheetParent != nil { w.endSheet(overlay) }
                overlay.orderOut(nil)
                w.makeKeyAndOrderFront(nil)
            default: continue
            }
            DispatchQueue.main.asyncAfter(deadline:.now()+0.45){
                if code==1 && overlay.isKeyWindow {record("other focused")}
                if code==2 && w.attachedSheet==overlay {record("sheet visible")}
                if code==3 && w.attachedSheet==nil && w.isKeyWindow {record("original focused")}
            }
        }
    }
}
let box=NSScrollView(frame:NSRect(x:15,y:75,width:410,height:160))
let document=NSView(frame:NSRect(x:0,y:0,width:405,height:2400))
box.documentView=document
box.hasVerticalScroller=true
box.autohidesScrollers=false;box.scrollerStyle = .legacy;document.setAccessibilityElement(true);document.setAccessibilityRole(.group);document.setAccessibilityLabel("Document")
w.contentView!.addSubview(box)
box.contentView.scroll(to:NSPoint(x:0,y:1400))
box.reflectScrolledClipView(box.contentView)
var last=box.contentView.bounds.minY
let tracking=NSTrackingArea(rect:document.bounds,options:[.activeAlways,.mouseMoved,.mouseEnteredAndExited],owner:document,userInfo:nil)
document.addTrackingArea(tracking)
Timer.scheduledTimer(withTimeInterval:0.05,repeats:true){_ in
 if box.contentView.bounds.minY != last{last=box.contentView.bounds.minY;record("scroll \(last)")}
}
DispatchQueue.main.asyncAfter(deadline:.now()+0.5){record("ready \(w.windowNumber)")}
Timer.scheduledTimer(withTimeInterval:0.25,repeats:true){_ in if text.stringValue=="Sample"{record("inputVerified");text.stringValue=""}}
Timer.scheduledTimer(withTimeInterval:80,repeats:false){_ in app.terminate(nil)}
app.run()
