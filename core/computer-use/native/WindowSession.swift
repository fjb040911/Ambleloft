import Carbon
import AppKit
import ApplicationServices
import Foundation
import ScreenCaptureKit

// One helper holds the actual AX references from one observation until approval.
struct NativeWindow {
    let id: CGWindowID
    let owner: pid_t
    let ax: AXUIElement
    let name: String

    static func attribute(_ el: AXUIElement, _ key: String) -> CFTypeRef? {
        var value: CFTypeRef?
        guard AXUIElementCopyAttributeValue(el, key as CFString, &value) == .success else { return nil }
        return value
    }
    static func info(_ id: CGWindowID) -> [String: Any]? {
        (CGWindowListCopyWindowInfo(.optionIncludingWindow, id) as? [[String: Any]])?.first
    }
    init?(_ id: CGWindowID, host: pid_t, expected: String) {
        guard AXIsProcessTrusted(), CGPreflightScreenCaptureAccess(),
              let info = Self.info(id), let pid = info[kCGWindowOwnerPID as String] as? pid_t, pid != host,
              let title = info[kCGWindowName as String] as? String, !title.isEmpty, title == expected else { return nil }
        let app = AXUIElementCreateApplication(pid)
        AXUIElementSetMessagingTimeout(app, 0.6)
        guard let windows = Self.attribute(app, kAXWindowsAttribute) as? [AXUIElement] else { return nil }
        guard let bounds=info[kCGWindowBounds as String] as? [String:CGFloat],
              let x=bounds["X"],let y=bounds["Y"],let width=bounds["Width"],let height=bounds["Height"] else { return nil }
        let matches = windows.filter { win in
            guard Self.attribute(win,kAXTitleAttribute) as? String == title,
                  let pos=Self.attribute(win,kAXPositionAttribute),let size=Self.attribute(win,kAXSizeAttribute),
                  CFGetTypeID(pos)==AXValueGetTypeID(),CFGetTypeID(size)==AXValueGetTypeID() else { return false }
            var p=CGPoint.zero,s=CGSize.zero
            return AXValueGetValue(pos as! AXValue,.cgPoint,&p) && AXValueGetValue(size as! AXValue,.cgSize,&s) &&
                abs(p.x-x)<2 && abs(p.y-y)<2 && abs(s.width-width)<2 && abs(s.height-height)<2
        }
        guard matches.count == 1 else { return nil }
        self.id=id; owner=pid; ax=matches[0]; name=title
    }
    func stillSelected(_ host: pid_t) -> Bool {
        guard let current=NativeWindow(id,host:host,expected:name) else { return false }
        return current.owner==owner && CFEqual(current.ax,ax)
    }
    struct Control {
        let element: AXUIElement
        let role: String
        let label: String
        let original: String?
        var checked: Int? = nil
        var navigation:String?=nil
        var tab=false
        var selectable=false
        var action: String { navigation ?? (selectable ? "select" : original == nil ? "click" : "fill") }
        func matches(_ previous: Control) -> Bool {
            guard CFEqual(element,previous.element), role==previous.role, label==previous.label, checked==previous.checked,navigation==previous.navigation,tab==previous.tab,selectable==previous.selectable else { return false }
            switch (original,previous.original) {
            case (nil,nil): return true
            case let (current?,old?): return current.utf8.elementsEqual(old.utf8)
            default: return false
            }
        }
    }
    static func navigation(_ el:AXUIElement)->String? {
        var writable=DarwinBoolean(false)
        if attribute(el,kAXExpandedAttribute) is NSNumber,
           AXUIElementIsAttributeSettable(el,kAXExpandedAttribute as CFString,&writable) == .success,writable.boolValue { return "expand" }
        if let role=attribute(el,kAXRoleAttribute) as? String,[kAXPopUpButtonRole,kAXMenuButtonRole].contains(role) {
            var names:CFArray?
            if AXUIElementCopyActionNames(el,&names) == .success,(names as? [String])?.contains(kAXShowMenuAction)==true { return "showMenu" }
        }
        return nil
    }
    static func performNavigation(_ el:AXUIElement,_ action:String)->Bool {
        if action=="showMenu" {return AXUIElementPerformAction(el,kAXShowMenuAction as CFString) == .success}
        guard action=="expand" else{return false}
        if (attribute(el,kAXExpandedAttribute) as? NSNumber)?.boolValue==true{return true}
        return AXUIElementSetAttributeValue(el,kAXExpandedAttribute as CFString,kCFBooleanTrue) == .success &&
            (attribute(el,kAXExpandedAttribute) as? NSNumber)?.boolValue==true
    }
    func navigationTarget(at point:CGPoint)->(AXUIElement,String)? {
        guard pointChecks(point).values.allSatisfy({$0=="target"}) else{return nil}
        var hit:AXUIElement?
        guard AXUIElementCopyElementAtPosition(AXUIElementCreateSystemWide(),Float(point.x),Float(point.y),&hit) == .success,
              var node=hit,let window=Self.attribute(node,kAXWindowAttribute),CFEqual(window,ax) else{return nil}
        for _ in 0..<6 {
            if let action=Self.navigation(node){return (node,action)}
            guard let role=Self.attribute(node,kAXRoleAttribute) as? String,[kAXStaticTextRole,kAXGroupRole,kAXImageRole].contains(role),
                  let p=Self.attribute(node,kAXParentAttribute),CFGetTypeID(p)==AXUIElementGetTypeID() else{break}
            node=p as! AXUIElement
        }
        return nil
    }
    func controls(reading:Bool=false) -> [Control] {
        var result=[Control](), queue=[ax], visited=0
        while visited < queue.count && visited < 400 && result.count < 50 {
            let el=queue[visited]; visited += 1
            var pid:pid_t=0
            guard AXUIElementGetPid(el,&pid) == .success, pid==owner else {continue}
            let subrole=Self.attribute(el,kAXSubroleAttribute) as? String
            if subrole==kAXSecureTextFieldSubrole { continue }
            var enabledValue:CFTypeRef?
            let enabledStatus=AXUIElementCopyAttributeValue(el,kAXEnabledAttribute as CFString,&enabledValue)
            let enabled=enabledValue as? Bool == true
            if enabledStatus == .success && !enabled { continue }
            if let role=Self.attribute(el,kAXRoleAttribute) as? String {
                let label=[kAXTitleAttribute,kAXDescriptionAttribute,kAXPlaceholderValueAttribute]
                    .compactMap { Self.attribute(el,$0) as? String }.first { !$0.isEmpty && $0.count<=160 }
                var canSelect=DarwinBoolean(false)
                if reading,let label,let action=Self.navigation(el) {
                    result.append(Control(element:el,role:role,label:label,original:nil,navigation:action))
                } else if reading,role==kAXRadioButtonRole,subrole=="AXTabButton",let label,
                   Self.attribute(el,kAXValueAttribute) is NSNumber {
                    result.append(Control(element:el,role:role,label:label,original:nil,tab:true,selectable:true))
                } else if reading,role==kAXRowRole,let label,
                   AXUIElementIsAttributeSettable(el,kAXSelectedAttribute as CFString,&canSelect) == .success,canSelect.boolValue {
                    result.append(Control(element:el,role:role,label:label,original:nil,selectable:true))
                } else if role==kAXCheckBoxRole, enabled, let label,
                   let state=Self.attribute(el,kAXValueAttribute) as? NSNumber {
                    result.append(Control(element:el,role:role,label:label,original:nil,checked:state.intValue))
                } else if role==kAXButtonRole, enabled, let label {
                    result.append(Control(element:el,role:role,label:label,original:nil))
                } else if [kAXTextFieldRole,kAXTextAreaRole].contains(role), enabled || enabledStatus == .attributeUnsupported, subrole==nil || subrole=="AXStandardTextField" || subrole==kAXSearchFieldSubrole {
                    var writable=DarwinBoolean(false)
                    if AXUIElementIsAttributeSettable(el,kAXValueAttribute as CFString,&writable) == .success, writable.boolValue,
                       let original=Self.attribute(el,kAXValueAttribute) as? String {
                        result.append(Control(element:el,role:role,label:label ?? (role==kAXTextAreaRole ? "文本区域" : "文本框"),original:original))
                    }
                }
            }
            if queue.count<400, let children=Self.attribute(el,kAXChildrenAttribute) as? [AXUIElement] {
                queue.append(contentsOf:children.prefix(400-queue.count))
            }
        }
        return result
    }
}
func reply(_ object: Any) {
    guard let data=try? JSONSerialization.data(withJSONObject:object) else { exit(2) }
    FileHandle.standardOutput.write(data);FileHandle.standardOutput.write(Data([10]))
}
@MainActor func nativeSession(_ id: CGWindowID, host: pid_t) async {
    guard let first=readLine(), let expected=(try? JSONSerialization.jsonObject(with:Data(first.utf8),options:.fragmentsAllowed)) as? String,
          let window=NativeWindow(id,host:host,expected:expected) else { reply(["error":"unavailable"]);return }
    var info=proc_bsdinfo()
    let size=Int32(MemoryLayout<proc_bsdinfo>.size)
    guard proc_pidinfo(window.owner, PROC_PIDTBSDINFO, 0, &info, size)==size else {reply(["error":"unavailable"]);return}
    reply(["identity":"\(window.owner)/\(info.pbi_start_tvsec).\(info.pbi_start_tvusec)"])
    let request=readLine()
    guard window.stillSelected(host) else { return }
    if request=="raise" {
        guard let app=NSRunningApplication(processIdentifier:window.owner),app.activate(options:[.activateIgnoringOtherApps]),
              AXUIElementPerformAction(window.ax,kAXRaiseAction as CFString) == .success else { reply(["raised":false]);return }
        for _ in 0..<20 {
            if app.isActive, let focused=NativeWindow.attribute(AXUIElementCreateApplication(window.owner),kAXFocusedWindowAttribute),
               CFEqual(focused,window.ax),window.stillSelected(host) { reply(["raised":true]);return }
            try? await Task.sleep(nanoseconds:50_000_000)
        }
        reply(["raised":false]);return
    }
    let preferences=request=="observe-prefs"
    let reading=request=="observe-read" || request=="observe-detail" || preferences
    guard request=="observe" || reading else {return}
    let controls=window.controls(reading:reading)
    let elements=controls.enumerated().map { index,control -> [String:Any] in
        var descriptor:[String:Any]=["id":String(index+1),"action":control.action,"role":control.role,"label":control.label]
        if let checked=control.checked { descriptor["checkedState"]=checked }
        return descriptor
    }
    reply(["elements":elements,"headings":[window.name]] as [String:Any])
    var nextReadingText:AXUIElement?,nextListRow:AXUIElement?
    var prefActions=[String:() async throws -> Bool]()
    var screenshot:CGImage?, bounds=CGRect.zero, focus:AXUIElement?
    var capturedCanvas=false
    var command=readLine()
    if command=="capture" {
        guard #available(macOS 14.0,*),window.stillSelected(host) else { reply(["error":"unavailable"]);return }
        do {
            let frame=try await WindowFrame.capture(window)
            let image=frame.image
            screenshot=image;bounds=frame.bounds;focus=window.selectedFocus
            capturedCanvas = focus == nil && window.isCanvasTerminal
            guard window.stillSelected(host),let png=NSBitmapImageRep(cgImage:image).representation(using:.png,properties:[:]) else {
                reply(["error":"unavailable"]);return
            }
            let targets=reading ? window.preferenceTargets(frame).filter{preferences || ["notice","dismiss"].contains($0.kind)}:[]
            for (index,target) in targets.enumerated() {
                prefActions[String(index)] = {
                    guard window.stillSelected(host),NSRunningApplication(processIdentifier:window.owner)?.isActive==true else{return false}
                    let fresh=try await WindowFrame.capture(window)
                    let current=window.preferenceTargets(fresh)
                    let choices=targets.filter{$0.kind=="choice"}
                    guard targets.filter({$0.kind=="notice"}).map({$0.label})==current.filter({$0.kind=="notice"}).map({$0.label}),fresh.bounds==frame.bounds,choices.allSatisfy({original in
                        current.contains{CFEqual($0.element,original.element) && $0.state==original.state}
                    }),current.contains(where:{CFEqual($0.element,target.element) && CFEqual($0.hitElement,target.hitElement) && $0.label==target.label && $0.kind==target.kind && $0.state==target.state && $0.point==target.point}),
                          window.hitsPreference(target,fresh) else{return false}
                    let x=Int((target.point.x-frame.bounds.minX)*CGFloat(image.width)/frame.bounds.width)
                    let y=Int((target.point.y-frame.bounds.minY)*CGFloat(image.height)/frame.bounds.height)
                    return try await window.dispatch(["action":"point","x":String(x),"y":String(y)],host:host,frame:frame,focus:nil,capturedCanvas:false)
                }
            }
            let descriptors=targets.enumerated().map{index,target -> [String:Any] in
                var d=target.descriptor(index)
                if let match=controls.firstIndex(where:{CFEqual($0.element,target.element)}) {d["controlId"]=String(match+1)}
                d["x"]=Int((target.point.x-frame.bounds.minX)*CGFloat(image.width)/frame.bounds.width)
                d["y"]=Int((target.point.y-frame.bounds.minY)*CGFloat(image.height)/frame.bounds.height)
                return d
            }
            let rows=reading ? window.visibleListRows(frame,next:&nextListRow):[]
            var capture:[String:Any]=["png":png.base64EncodedString(),"preferences":descriptors,"rows":rows]
            if request=="observe-detail"{capture["pane"]=window.readingPane(frame,rows,next:&nextReadingText)}
            reply(capture)
        } catch { reply(["error":"unavailable"]);return }
        command=readLine()
    }
    var pointNavigation:(AXUIElement,String)?,navPoint=CGPoint.zero
    if reading,let line=command,let q=(try? JSONSerialization.jsonObject(with:Data(line.utf8))) as? [String:String],
       q["action"]=="classifyNavigation",let image=screenshot,let x=Int(q["x"] ?? ""),let y=Int(q["y"] ?? ""),
       x>=0,y>=0,x<image.width,y<image.height,window.stillSelected(host) {
        navPoint=CGPoint(x:bounds.minX+(CGFloat(x)+0.5)*bounds.width/CGFloat(image.width),
                         y:bounds.minY+(CGFloat(y)+0.5)*bounds.height/CGFloat(image.height))
        pointNavigation=window.navigationTarget(at:navPoint)
        reply(["navigation":pointNavigation?.1 ?? ""])
        command=readLine()
    }
    var listText:AXUIElement?,listX:String?,listY:String?
    while reading,let line=command,let query=(try? JSONSerialization.jsonObject(with:Data(line.utf8))) as? [String:String],
       query["action"]=="classifyListText",let image=screenshot,let x=Int(query["x"] ?? ""),let y=Int(query["y"] ?? ""),
       x>=0,y>=0,x<image.width,y<image.height,window.stillSelected(host) {
        let point=CGPoint(x:bounds.minX+(CGFloat(x)+0.5)*bounds.width/CGFloat(image.width),
                          y:bounds.minY+(CGFloat(y)+0.5)*bounds.height/CGFloat(image.height))
        listText=window.listText(at:point);listX=query["x"];listY=query["y"]
        reply(["listText":listText != nil])
        command=readLine()
    }
    guard let line=command,var op=(try? JSONSerialization.jsonObject(with:Data(line.utf8))) as? [String:String],
          window.stillSelected(host) else { reply(["applied":false]);return }
    let listScroll=op["action"]=="listPageDown"
    if listScroll || op["action"]=="readPageDown",let next=listScroll ? nextListRow:nextReadingText {
        guard #available(macOS 14.0,*),NSRunningApplication(processIdentifier:window.owner)?.isActive==true,
              let focused=NativeWindow.attribute(window.appElement,kAXFocusedWindowAttribute),CFEqual(focused,window.ax),
              let fresh=try? await WindowFrame.capture(window),bounds==fresh.bounds else{reply(["applied":false]);return}
        var live:AXUIElement?
        if listScroll{_=window.visibleListRows(fresh,next:&live)}else{_=window.readingPane(fresh,window.visibleListRows(fresh),next:&live)}
        guard let live,CFEqual(next,live),let win=NativeWindow.attribute(live,kAXWindowAttribute),CFEqual(win,window.ax),
              window.stillSelected(host) else{reply(["applied":false]);return}
        reply(["applied":AXUIElementPerformAction(live,"AXScrollToVisible" as CFString) == .success])
        return
    }
    if op["action"]=="preference" {
        guard let perform=prefActions[op["id"] ?? ""] else{reply(["applied":false]);return}
        do {reply(["applied":try await perform()])} catch {reply(["error":"unknown"])}
        return
    }
    if listScroll || op["action"]=="readPageDown"{op["action"]="scrollDown"}
    if op["action"]=="performNavigation" {
        guard let (el,action)=pointNavigation,let (live,kind)=window.navigationTarget(at:navPoint),
              CFEqual(el,live),action==kind,NSRunningApplication(processIdentifier:window.owner)?.isActive==true else{reply(["applied":false]);return}
        reply(["applied":NativeWindow.performNavigation(el,action)]);return
    }
    if op["action"]=="selectListText" && (listText==nil || op["x"] != listX || op["y"] != listY){reply(["applied":false]);return}
    if ["selectListText","point","doublePoint","scrollDown","scrollUp","typeText","enter","verifyExisting"].contains(op["action"]) {
        guard #available(macOS 14.0,*),let image=screenshot else {reply(["applied":false]);return}
        let frame=WindowFrame(image:image,bounds:bounds)
        // Enter is only accepted as a continuation of this helper's verified typing request.
        guard op["action"] != "enter" else{reply(["applied":false]);return}
        var hit=[String:String]()
        do {
            let existing=op["action"]=="verifyExisting"
            let applied=existing ? true : try await window.dispatch(op,host:host,frame:frame,focus:focus,capturedCanvas:capturedCanvas,listText:listText,recordHit:{hit=$0})
            guard applied,existing || op["action"]=="typeText",let expected=op["value"],!expected.isEmpty,expected.utf16.count<=256,!expected.unicodeScalars.contains(where:{CharacterSet.controlCharacters.contains($0)}) else{
                reply(["applied":applied,"hitChecks":hit] as [String:Any]);return
            }
            let textFocus=window.selectedFocus
            let terminal=capturedCanvas || (NSRunningApplication(processIdentifier:window.owner)?.bundleIdentifier=="com.termius-dmg.mac" && window.terminalInputFocus != nil)
            let prompt=terminal ? try frame.terminalPrompt() : nil
            let epoch=CGEventSource.counterForEventType(.hidSystemState,eventType:.keyDown)
            func matches(allowHost:Bool=false) async throws -> Bool {
                let front=NSWorkspace.shared.frontmostApplication?.processIdentifier
                guard window.stillSelected(host),!IsSecureEventInputEnabled(),
                      (front==window.owner || (allowHost && front==host)),
                      CGEventSource.counterForEventType(.hidSystemState,eventType:.keyDown)==epoch else{return false}
                if terminal {
                    guard let prompt,existing || prompt.line.last=="#" || prompt.line.last=="$",
                          window.terminalInputFocus != nil || window.isCanvasTerminal else{return false}
                    let fresh=try await WindowFrame.capture(window)
                    guard fresh.bounds==bounds,let row=try fresh.terminalPrompt(),
                          abs(row.y-prompt.y)<0.005,
                          existing ? abs(row.caret-prompt.caret)<1 : row.caret>prompt.caret,
                          let separator=row.line.range(of:#"^[\w.-]+@[\w.-]+:[^#$]*[#$]"#,options:.regularExpression)
                    else{return false}
                    if let textFocus {
                        guard let current=window.terminalInputFocus,CFEqual(textFocus,current) else{return false}
                    }
                    // The prompt's spacer may be joined to the prompt by OCR.
                    // Compare the entire remaining command, never a substring of history.
                    let command=row.line[separator.upperBound...]
                    if existing {
                        guard let original=prompt.line.range(of:#"^[\w.-]+@[\w.-]+:[^#$]*[#$]"#,options:.regularExpression) else{return false}
                        let originalCommand=prompt.line[original.upperBound...]
                        guard originalCommand.utf8.elementsEqual(expected.utf8) ||
                              originalCommand.utf8.elementsEqual((" "+expected).utf8) else{return false}
                    }
                    guard !expected.hasPrefix(" "),!expected.hasSuffix(" "),!expected.contains("  ") else{return false}
                    return command.utf8.elementsEqual(expected.utf8) ||
                        command.utf8.elementsEqual((" "+expected).utf8)
                }
                guard let textFocus,let current=window.selectedFocus,CFEqual(textFocus,current),
                      let value=NativeWindow.attribute(current,kAXValueAttribute) as? String else{return false}
                return value.utf8.elementsEqual(expected.utf8)
            }
            func verifyWhileSettling(allowHost:Bool) async throws -> Bool {
                for _ in 0..<8 {
                    if try await matches(allowHost:allowHost){return true}
                    try await Task.sleep(nanoseconds:60_000_000)
                }
                return false
            }
            let verified=try await verifyWhileSettling(allowHost:existing)
            reply(["applied":true,"verified":verified])
            guard verified,readLine()=="confirmed-return" else{return}
            let sent=try await window.dispatch(["action":"enter"],host:host,frame:frame,focus:textFocus,
                capturedCanvas:terminal,returnGuard:{try await verifyWhileSettling(allowHost:false)})
            reply(["applied":sent])
        } catch let failure as PointFailure {reply(["applied":false,"reason":failure.rawValue,"hitChecks":hit] as [String:Any])} catch {reply(["error":"unknown"])}
        return
    }
    guard let index=Int(op["id"] ?? ""),index>0,index<=controls.count,window.stillSelected(host) else { reply(["applied":false]);return }
    let control=controls[index-1]
    guard op["action"]==control.action,window.controls(reading:reading).contains(where:{ $0.matches(control) }) else { reply(["applied":false]);return }
    if let action=control.navigation {
        guard NativeWindow.performNavigation(control.element,action) else{reply(["error":"unknown"]);return}
    } else if control.tab {
        if (NativeWindow.attribute(control.element,kAXValueAttribute) as? NSNumber)?.boolValue != true {
            guard AXUIElementPerformAction(control.element,kAXPressAction as CFString) == .success else {reply(["error":"unknown"]);return}
        }
        // AXPress acknowledges dispatch. Some apps replace the tab or leave AXValue
        // unchanged. The caller takes a new observation to verify the destination.
        reply(["applied":true]);return
    } else if control.action=="select" {
        guard AXUIElementSetAttributeValue(control.element,kAXSelectedAttribute as CFString,kCFBooleanTrue) == .success,
              NativeWindow.attribute(control.element,kAXSelectedAttribute) as? Bool == true else{reply(["error":"unknown"]);return}
    } else if control.action=="fill" {
        guard let value=op["value"],value.utf16.count<=2000 else { reply(["applied":false]);return }
        guard AXUIElementSetAttributeValue(control.element,kAXValueAttribute as CFString,value as CFString) == .success,
              let actual=NativeWindow.attribute(control.element,kAXValueAttribute) as? String, actual.utf8.elementsEqual(value.utf8) else { reply(["error":"unknown"]);return }
    } else if AXUIElementPerformAction(control.element,kAXPressAction as CFString) != .success {
        reply(["error":"unknown"]);return
    }
    if let checked=control.checked {
        guard let after=NativeWindow.attribute(control.element,kAXValueAttribute) as? NSNumber,
              after.intValue != checked else { reply(["error":"unknown"]);return }
    }
    reply(["applied":true])
}
