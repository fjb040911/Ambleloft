import AppKit
let dir=URL(fileURLWithPath:CommandLine.arguments[1])
let app=NSApplication.shared
app.setActivationPolicy(.regular)
final class Receiver:NSObject, NSTextFieldDelegate {
    var partial=false, count=0
    func controlTextDidChange(_ obj:Notification){if partial,let field=obj.object as? NSTextField,field.stringValue.count>2{field.stringValue=String(field.stringValue.prefix(2))}}
    @objc func toggle(_ button:NSButton){try? Data("clicked".utf8).write(to:dir.appendingPathComponent("clicked"))}
    @objc func entered(_ field:NSTextField){count += 1;try? Data(String(count).utf8).write(to:dir.appendingPathComponent("count"));try? Data(field.stringValue.utf8).write(to:dir.appendingPathComponent("entered"))}
}
let receiver=Receiver(), name="窗口输入验收"
let window=NSWindow(contentRect:NSRect(x:100,y:150,width:400,height:240),styleMask:[.titled,.closable],backing:.buffered,defer:false)
let button=NSButton(title:"核对",target:receiver,action:#selector(Receiver.toggle))
button.frame=NSRect(x:20,y:130,width:100,height:36)
let field=NSTextField(frame:NSRect(x:20,y:40,width:260,height:32))
field.delegate=receiver;field.target=receiver;field.action=#selector(Receiver.entered)
window.contentView!.addSubview(button);window.contentView!.addSubview(field)
window.title=name;window.makeKeyAndOrderFront(nil);app.activate(ignoringOtherApps:true)
func coords(_ view:NSView)->[Int]{
    let r=view.convert(view.bounds,to:nil)
    return [Int(r.midX),Int(window.frame.height-r.midY)]
}
let info:[String:Any]=["id":window.windowNumber,"name":name,"button":coords(button),"field":coords(field)]
try JSONSerialization.data(withJSONObject:info).write(to:dir.appendingPathComponent("window.json"))
let sibling=NSWindow(contentRect:NSRect(x:180,y:180,width:220,height:120),styleMask:[.titled],backing:.buffered,defer:false)
sibling.title="其他窗口"
let timer=Timer.scheduledTimer(withTimeInterval:0.05,repeats:true){ _ in
    let delay=dir.appendingPathComponent("delay-focus")
    if FileManager.default.fileExists(atPath:delay.path) {
        try? FileManager.default.removeItem(at:delay)
        sibling.makeKeyAndOrderFront(nil)
        try? Data("ok".utf8).write(to:dir.appendingPathComponent("focus-away"))
        DispatchQueue.main.asyncAfter(deadline:.now()+0.65){
            window.makeKeyAndOrderFront(nil);window.makeFirstResponder(field)
            try? Data(field.stringValue.utf8).write(to:dir.appendingPathComponent("focus-returned"))
        }
    }
    for name in ["partial","manual","reset","reset2"] {
        let marker=dir.appendingPathComponent(name)
        if FileManager.default.fileExists(atPath:marker.path) {
            try? FileManager.default.removeItem(at:marker)
            if name=="manual" {field.currentEditor()?.doCommand(by:#selector(NSResponder.insertNewline(_:)))}
            receiver.partial=name=="partial";field.stringValue="";window.makeFirstResponder(field)
            try? Data("ok".utf8).write(to:dir.appendingPathComponent(name+"-done"))
        }
    }
    let marker=dir.appendingPathComponent("switch")
    if FileManager.default.fileExists(atPath:marker.path) {
        try? FileManager.default.removeItem(at:marker)
        sibling.makeKeyAndOrderFront(nil)
        try? Data("ready".utf8).write(to:dir.appendingPathComponent("switched"))
    }
}
app.run()
