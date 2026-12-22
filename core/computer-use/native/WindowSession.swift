import Vision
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
            guard let axTitle=Self.attribute(win,kAXTitleAttribute) as? String,
                  (axTitle==title || [" – "," — "," - "].contains(where:{axTitle.hasPrefix(title+$0)})),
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
        if action=="openItem" {return supportsOpen(el) && AXUIElementPerformAction(el,"AXOpen" as CFString) == .success}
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
    static func menuLabel(_ s:String)->String {
        let plain=s.precomposedStringWithCompatibilityMapping
            .replacingOccurrences(of:#"\s*\([A-Za-z]\)\s*$"#,with:"",options:.regularExpression)
            .trimmingCharacters(in:CharacterSet.whitespacesAndNewlines.union(CharacterSet(charactersIn:".…")))
        return (plain.applyingTransform(StringTransform("Traditional-Simplified"),reverse:false) ?? plain).lowercased()
    }
    // Match the visible label inside a menu control, and keep its AX identity
    // for the second hit test immediately before the guarded point dispatch.
    func customMenu(at point:CGPoint, label:String)->AXUIElement? {
        guard !label.isEmpty, pointChecks(point).values.allSatisfy({$0=="target"}) else{return nil}
        var hit:AXUIElement?
        guard AXUIElementCopyElementAtPosition(AXUIElementCreateSystemWide(),Float(point.x),Float(point.y),&hit) == .success,
              var node=hit,let win=Self.attribute(node,kAXWindowAttribute),CFEqual(win,ax) else{return nil}
        var matched=false
        for _ in 0..<6 {
            let role=Self.attribute(node,kAXRoleAttribute) as? String ?? ""
            guard ["AXGroup","AXStaticText","AXMenuItem","AXMenuBarItem","AXButton","AXMenu"].contains(role) else{return nil}
            let children=Self.attribute(node,kAXChildrenAttribute) as? [AXUIElement] ?? []
            let texts=([node]+children.filter{Self.attribute($0,kAXRoleAttribute) as? String=="AXStaticText"}).flatMap{ el in
                [kAXTitleAttribute,kAXValueAttribute].compactMap{Self.attribute(el,$0) as? String}.map(Self.menuLabel).filter{!$0.isEmpty}
            }
            if texts.contains(label){matched=true}
            let classes=Self.attribute(node,"AXDOMClassList") as? [String] ?? []
            let tokens=Set(classes.flatMap{$0.lowercased().components(separatedBy:CharacterSet.alphanumerics.inverted)})
            let menuRole=["AXMenuItem","AXMenuBarItem"].contains(role)
            let menuControl=tokens.contains("menu") && !tokens.isDisjoint(with:["btn","button","item","entry"])
            if matched && (menuRole || menuControl) {return node}
            guard let p=Self.attribute(node,kAXParentAttribute),CFGetTypeID(p)==AXUIElementGetTypeID() else{return nil}
            node=p as! AXUIElement
        }
        return nil
    }
    // AXOpen describes the default open operation. AXPress on an arbitrary
    // button cannot establish that its default action is navigation.
    static func supportsOpen(_ el: AXUIElement) -> Bool {
        var names: CFArray?
        guard AXUIElementCopyActionNames(el, &names) == .success else { return false }
        return (names as? [String])?.contains("AXOpen") == true
    }
    // Many outline rows carry their label in a single static-text descendant.
    static func rowLabel(_ row:AXUIElement)->String? {
        var nodes=(attribute(row,kAXChildrenAttribute) as? [AXUIElement]) ?? []
        var labels=Set<String>(), index=0
        while index<nodes.count && nodes.count<=24 {
            let node=nodes[index]; index+=1
            if attribute(node,kAXRoleAttribute) as? String==kAXStaticTextRole,
               let text=attribute(node,kAXValueAttribute) as? String,!text.isEmpty,text.count<=160 {labels.insert(text)}
            nodes += (attribute(node,kAXChildrenAttribute) as? [AXUIElement]) ?? []
        }
        return nodes.count<=24 && labels.count==1 ? labels.first : nil
    }
    // A toolbar radio group whose entire set names views is a presentation selector.
    static func viewSegment(_ el:AXUIElement, explicitPage:Bool=false)->Bool {
        guard let group=attribute(el,kAXParentAttribute),CFGetTypeID(group)==AXUIElementGetTypeID() else{return false}
        let parent=group as! AXUIElement
        guard attribute(parent,kAXRoleAttribute) as? String==kAXRadioGroupRole,
              let children=attribute(parent,kAXChildrenAttribute) as? [AXUIElement],children.count>=2,
              children.allSatisfy({child in
                  let text=(attribute(child,kAXDescriptionAttribute) as? String) ?? (attribute(child,kAXTitleAttribute) as? String) ?? ""
                  if explicitPage {
                      return !text.isEmpty && attribute(child,kAXRoleAttribute) as? String==kAXRadioButtonRole &&
                          attribute(child,kAXSubroleAttribute) as? String=="AXSegment" &&
                          attribute(child,kAXValueAttribute) is NSNumber
                  }
                  return attribute(child,kAXSubroleAttribute) as? String=="AXSegment" &&
                      (text.hasSuffix("视图") || text.lowercased().hasSuffix(" view"))
              }) else{return false}
        if explicitPage && children.filter({(attribute($0,kAXValueAttribute) as? NSNumber)?.boolValue==true}).count != 1 {return false}
        var ancestor=parent
        for _ in 0..<5 {
            if attribute(ancestor,kAXRoleAttribute) as? String==kAXToolbarRole{return true}
            guard let next=attribute(ancestor,kAXParentAttribute),CFGetTypeID(next)==AXUIElementGetTypeID() else{break}
            ancestor=next as! AXUIElement
        }
        return false
    }
    func searchScope(_ el:AXUIElement)->Bool {
        guard let p=Self.attribute(el,kAXParentAttribute),CFGetTypeID(p)==AXUIElementGetTypeID() else{return false}
        let group=p as! AXUIElement
        guard Self.attribute(group,kAXRoleAttribute) as? String==kAXRadioGroupRole,
              let parent=Self.attribute(group,kAXParentAttribute),CFEqual(parent,ax),
              let children=Self.attribute(group,kAXChildrenAttribute) as? [AXUIElement],children.count>=2,
              children.allSatisfy({Self.attribute($0,kAXSubroleAttribute) as? String=="AXToggle" &&
                Self.attribute($0,kAXRoleAttribute) as? String==kAXRadioButtonRole &&
                Self.attribute($0,kAXValueAttribute) is NSNumber}) else{return false}
        return children.filter{(Self.attribute($0,kAXValueAttribute) as? NSNumber)?.boolValue==true}.count==1
    }
    // Only expose the menu of a visible popup button under this window.
    func popupChoice(_ el:AXUIElement)->Bool {
        guard let menu=Self.attribute(el,kAXParentAttribute),CFGetTypeID(menu)==AXUIElementGetTypeID(),
              Self.attribute(menu as! AXUIElement,kAXRoleAttribute) as? String==kAXMenuRole,
              let button=Self.attribute(menu as! AXUIElement,kAXParentAttribute),CFGetTypeID(button)==AXUIElementGetTypeID(),
              Self.attribute(button as! AXUIElement,kAXRoleAttribute) as? String==kAXPopUpButtonRole,
              let window=Self.attribute(button as! AXUIElement,kAXWindowAttribute),CFEqual(window,ax),
              let visible=Self.attribute(menu as! AXUIElement,kAXVisibleChildrenAttribute) as? [AXUIElement]
        else{return false}
        return visible.contains{CFEqual($0,el)}
    }
    // Only consider a selected toolbar child that identifies the current pane.
    func paneState(_ el:AXUIElement)->Int? {
        guard let parent=Self.attribute(el,kAXParentAttribute),CFGetTypeID(parent)==AXUIElementGetTypeID() else{return nil}
        let toolbar=parent as! AXUIElement
        guard Self.attribute(toolbar,kAXRoleAttribute) as? String==kAXToolbarRole,
              let selected=Self.attribute(toolbar,kAXSelectedChildrenAttribute) as? [AXUIElement],selected.count==1,
              Self.attribute(selected[0],kAXTitleAttribute) as? String==name,
              let children=Self.attribute(toolbar,kAXChildrenAttribute) as? [AXUIElement],children.count>=2,
              children.allSatisfy({Self.attribute($0,kAXRoleAttribute) as? String==kAXButtonRole}),
              children.contains(where:{CFEqual($0,selected[0])}) else{return nil}
        return CFEqual(el,selected[0]) ? 1 : 0
    }
    func controls(reading:Bool=false,root:AXUIElement?=nil) -> [Control] {
        var result=[Control](), queue=[root ?? ax], visited=0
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
                if reading, let label, [kAXRowRole, kAXCellRole, "AXListItem"].contains(role), Self.supportsOpen(el) {
                    result.append(Control(element:el,role:role,label:label,original:nil,navigation:"openItem"))
                } else if reading,let label,let action=Self.navigation(el) {
                    result.append(Control(element:el,role:role,label:label,original:nil,navigation:action))
                } else if reading,role==kAXRadioButtonRole,(subrole=="AXTabButton" || (subrole=="AXSegment" && Self.viewSegment(el))),let label,
                   Self.attribute(el,kAXValueAttribute) is NSNumber {
                    result.append(Control(element:el,role:role,label:label,original:nil,checked:(Self.attribute(el,kAXValueAttribute) as? NSNumber)?.intValue,tab:true,selectable:true))
                } else if reading,role==kAXRadioButtonRole,subrole=="AXSegment",let label,Self.viewSegment(el,explicitPage:true) {
                    result.append(Control(element:el,role:role,label:label,original:nil,checked:(Self.attribute(el,kAXValueAttribute) as? NSNumber)?.intValue,tab:true))
                } else if reading,role==kAXRadioButtonRole,subrole=="AXToggle",let label,searchScope(el) {
                    result.append(Control(element:el,role:role,label:label,original:nil,checked:(Self.attribute(el,kAXValueAttribute) as? NSNumber)?.intValue,tab:true))
                } else if reading,role==kAXRowRole,let label=label ?? Self.rowLabel(el),
                   AXUIElementIsAttributeSettable(el,kAXSelectedAttribute as CFString,&canSelect) == .success,canSelect.boolValue {
                    result.append(Control(element:el,role:role,label:label,original:nil,checked:(Self.attribute(el,kAXSelectedAttribute) as? NSNumber)?.intValue,selectable:true))
                } else if reading,role==kAXMenuItemRole,enabled,let label,popupChoice(el) {
                    result.append(Control(element:el,role:role,label:label,original:nil))
                } else if role==kAXCheckBoxRole, enabled, let label,
                   let state=Self.attribute(el,kAXValueAttribute) as? NSNumber {
                    result.append(Control(element:el,role:role,label:label,original:nil,checked:state.intValue))
                } else if role==kAXButtonRole, enabled, let label {
                    let state=reading ? paneState(el) : nil
                    result.append(Control(element:el,role:role,label:label,original:nil,checked:state,tab:state != nil))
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
    // Corroborate punctuation only. Never disclose an AX line based on
    // proximity alone, or supply text to targeting and input verification.
    func checkedLine(_ text:String, at point:CGPoint, controls:[Control])->String? {
        guard text.utf16.count <= 160, text.filter({$0.isLetter || $0.isNumber}).count >= 3,
              pointChecks(point).values.allSatisfy({$0=="target"}) else {return nil}
        var hit:AXUIElement?
        guard AXUIElementCopyElementAtPosition(AXUIElementCreateSystemWide(),Float(point.x),Float(point.y),&hit) == .success,
              let leaf=hit, let c=controls.first(where:{$0.role==kAXTextAreaRole && CFEqual($0.element,leaf)}),
              Self.attribute(leaf,kAXSubroleAttribute) as? String != kAXSecureTextFieldSubrole,
              let original=c.original,original.utf16.count<=100000,
              Self.attribute(leaf,kAXValueAttribute) as? String==original else{return nil}
        func query(_ key:String,_ param:CFTypeRef)->CFTypeRef? {
            var out:CFTypeRef?
            guard AXUIElementCopyParameterizedAttributeValue(leaf,key as CFString,param,&out) == .success else{return nil}
            return out
        }
        let content=original as NSString
        func range(_ attr:CFTypeRef?)->NSRange? {
            var r=CFRange()
            guard let attr,CFGetTypeID(attr)==AXValueGetTypeID(),
                  AXValueGetValue(attr as! AXValue,.cfRange,&r),r.location>=0,r.length>0,
                  r.location<=content.length,r.length<=content.length-r.location else{return nil}
            return NSRange(location:r.location,length:r.length)
        }
        var p=point
        guard let pos=AXValueCreate(.cgPoint,&p),
              let index=range(query(kAXRangeForPositionParameterizedAttribute,pos)),
              let number=query(kAXLineForIndexParameterizedAttribute,NSNumber(value:index.location)) as? NSNumber,
              let line=range(query(kAXRangeForLineParameterizedAttribute,number)),
              let shown=range(Self.attribute(leaf,kAXVisibleCharacterRangeAttribute)),
              NSLocationInRange(index.location,line),NSIntersectionRange(line,shown)==line,
              line.length<=162 else{return nil}
        let actual=content.substring(with:line).trimmingCharacters(in:.newlines)
        guard actual.count==text.count else{return nil}
        let families=["-‐‑‒–—−","'‘’","\"“”"]
        for (a,b) in zip(actual,text) where a != b {
            guard families.contains(where:{$0.contains(a) && $0.contains(b)}) else{return nil}
        }
        return actual
    }
}
// Some editors expose a focused layout container and text ranges but no
// writable AXValue. Never infer an insertion point from the title alone.
extension NativeWindow {
    func editorCanvas(_ focus:AXUIElement, empty:Bool)->Bool {
        guard !IsSecureEventInputEnabled(),let current=selectedFocus,CFEqual(current,focus),
              let role=Self.attribute(focus,kAXRoleAttribute) as? String,
              [kAXGroupRole,kAXSplitGroupRole].contains(role),
              Self.attribute(ax,kAXSubroleAttribute) as? String==kAXStandardWindowSubrole,
              Self.attribute(ax,kAXDocumentAttribute)==nil,
              let rect=box(focus),let win=box(ax),rect.width>=win.width*0.5,rect.height>=win.height*0.4,
              win.contains(CGPoint(x:rect.midX,y:rect.midY)),
              let children=Self.attribute(ax,kAXChildrenAttribute) as? [AXUIElement],
              !children.contains(where:{Self.attribute($0,kAXRoleAttribute) as? String == kAXSheetRole})
              else{return false}
        for key in [kAXSelectedTextRangeAttribute,kAXVisibleCharacterRangeAttribute] {
            var range=CFRange()
            guard let raw=Self.attribute(focus,key),CFGetTypeID(raw)==AXValueGetTypeID(),
                  AXValueGetValue(raw as! AXValue,.cfRange,&range),
                  !empty || (range.location==0 && range.length==0) else{return false}
        }
        return true
    }
}
@available(macOS 14.0, *)
extension WindowFrame {
    func documentLines(in region:CGRect) throws -> [String] {
        guard let crop=image.cropping(to:region.integral) else{return []}
        let request=VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.recognitionLanguages=["zh-Hans","en-US"]
        try VNImageRequestHandler(cgImage:crop).perform([request])
        return (request.results ?? []).compactMap{$0.topCandidates(1).first?.string}
    }
    func readDocument(in rect:CGRect) throws -> [[String]] {
        // A thin editor border can change Vision's segmentation. Keep each
        // pass intact, with no spelling or punctuation substitutions.
        let bounds=rect.integral
        guard bounds.height>4 else{return []}
        return try [CGFloat(0),2].flatMap { inset in
            try documentPass(in:CGRect(x:bounds.minX,y:bounds.minY+inset,
                width:bounds.width,height:bounds.height-inset))
        }
    }
    private func documentPass(in rect:CGRect) throws -> [[String]] {
        guard let area=image.cropping(to:rect.integral) else{return []}
        let request=VNRecognizeTextRequest()
        request.recognitionLanguages=["zh-Hans","en-US"]
        try VNImageRequestHandler(cgImage:area).perform([request])
        let observations=request.results ?? []
        let initial=observations.compactMap{$0.topCandidates(1).first?.string}
        guard !initial.isEmpty,initial.count<=120 else{return []}
        // Re-observe the entire detected text block. Derive bounds from
        // Vision only. Neither the draft nor its spelling biases OCR.
        let w=CGFloat(area.width),h=CGFloat(area.height)
        let boxes=observations.map{$0.boundingBox}
        let block=boxes.reduce(CGRect.null){$0.union($1)}
        let heights=boxes.map{$0.height*h}.sorted()
        let line=max(4,heights[heights.count/2])
        let pixels=CGRect(x:block.minX*w,y:(1-block.maxY)*h,width:block.width*w,height:block.height*h)
        var readings=[initial]
        for margin:CGFloat in [1.5,3] {
            let roi=pixels.insetBy(dx:-line*margin,dy:-line*margin).integral
            guard let crop=area.cropping(to:roi),
                  let gray=CGContext(data:nil,width:crop.width,height:crop.height,bitsPerComponent:8,bytesPerRow:0,space:CGColorSpaceCreateDeviceGray(),bitmapInfo:0) else{continue}
            gray.draw(crop,in:CGRect(x:0,y:0,width:crop.width,height:crop.height))
            guard let frame=gray.makeImage() else{continue}
            try VNImageRequestHandler(cgImage:frame).perform([request])
            readings.append((request.results ?? []).compactMap{$0.topCandidates(1).first?.string})
        }
        return readings
    }
    func zeroWordCount() throws -> Bool {
        let w=CGFloat(image.width),h=CGFloat(image.height)
        let labels=try documentLines(in:CGRect(x:0,y:h*0.94,width:w*0.55,height:h*0.06))
        let fields=labels.flatMap{$0.components(separatedBy:CharacterSet(charactersIn:"|｜"))}
        return fields.contains{field in
            field.replacingOccurrences(of:" ",with:"").range(of:#"^(?:字数[:：]?0|0(?:字|words?))$"#,
                options:[.regularExpression,.caseInsensitive]) != nil
        }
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
        guard let app=NSRunningApplication(processIdentifier:window.owner) else{reply(["raised":false]);return}
        func focused()->Bool {
            guard app.isActive,let active=NativeWindow.attribute(window.appElement,kAXFocusedWindowAttribute),
                  CFEqual(active,window.ax) else{return false}
            return window.stillSelected(host)
        }
        if focused(){reply(["raised":true]);return}
        _=app.activate(options:[.activateIgnoringOtherApps])
        _=AXUIElementPerformAction(window.ax,kAXRaiseAction as CFString)
        for _ in 0..<20 {
            if focused(){reply(["raised":true]);return}
            try? await Task.sleep(nanoseconds:50_000_000)
        }
        reply(["raised":false]);return
    }
    let reading=request=="observe-read" || request=="observe-detail" || request=="observe-draft"
    guard request=="observe" || reading else {return}
    func physicalInput()->[UInt32] {
        [CGEventType.keyDown,.leftMouseDown,.rightMouseDown,.otherMouseDown,.scrollWheel].map {
            CGEventSource.counterForEventType(.hidSystemState,eventType:$0)
        }
    }
    let initialInput=physicalInput()
    let controls=window.controls(reading:reading)
    let elements=controls.enumerated().map { index,control -> [String:Any] in
        var descriptor:[String:Any]=["id":String(index+1),"action":control.action,"role":control.role,"label":control.label]
        if control.role==kAXRowRole,control.selectable,
           let parent=NativeWindow.attribute(control.element,kAXParentAttribute),CFGetTypeID(parent)==AXUIElementGetTypeID(),
           let visible=NativeWindow.attribute(parent as! AXUIElement,kAXVisibleRowsAttribute) as? [AXUIElement] {
            descriptor["visibleRow"]=visible.contains{CFEqual($0,control.element)}
        }
        if reading,control.action=="fill",NativeWindow.attribute(control.element,kAXSubroleAttribute) as? String==kAXSearchFieldSubrole {
            descriptor["searchField"]=true
        }
        if reading,control.action=="fill" {
            descriptor["empty"]=control.original?.isEmpty==true
        }
        if reading,control.role==kAXPopUpButtonRole,
           let value=NativeWindow.attribute(control.element,kAXValueAttribute) as? String,
           !value.isEmpty,value.count<=160 {
            descriptor["selectedValue"]=value
        }
        if control.tab && !control.selectable {
            descriptor[window.searchScope(control.element) ? "scopeChoice" : "toolbarSegment"]=true
        }
        if let checked=control.checked { descriptor["checkedState"]=checked }
        return descriptor
    }
    func documentField(_ control:NativeWindow.Control)->Bool {
        guard control.role==kAXTextAreaRole,control.original=="",
              let rect=window.box(control.element),let win=window.box(window.ax),
              rect.width>=win.width*0.4,rect.height>=win.height*0.35,win.contains(CGPoint(x:rect.midX,y:rect.midY)),
              NativeWindow.attribute(window.ax,kAXDocumentAttribute)==nil,
              let focus=NativeWindow.attribute(window.appElement,kAXFocusedUIElementAttribute),
              CFEqual(focus,control.element),NativeWindow.attribute(control.element,kAXValueAttribute) as? String=="" else{return false}
        return true
    }
    var observed:[String:Any]=["elements":elements,"headings":[window.name]]
    if reading,let i=controls.firstIndex(where:documentField) {
        observed["document"]=["id":String(i+1)]
    }
    reply(observed)
    var nextReadingText:AXUIElement?,nextListRow:AXUIElement?
    var prefActions=[String:() async throws -> Bool]()
    var screenshot:CGImage?, bounds=CGRect.zero, focus:AXUIElement?
    var documentCanvas=false
    var capturedCanvas=false
    var command=readLine()
    if command=="capture" {
        guard #available(macOS 14.0,*),window.stillSelected(host) else { reply(["error":"unavailable"]);return }
        do {
            let frame=try await WindowFrame.capture(window)
            let image=frame.image
            screenshot=image;bounds=frame.bounds;focus=window.selectedFocus
            capturedCanvas = focus == nil && window.isCanvasTerminal && (try? frame.terminalPrompt()) != nil
            guard window.stillSelected(host),let png=NSBitmapImageRep(cgImage:image).representation(using:.png,properties:[:]) else {
                reply(["error":"unavailable"]);return
            }
            var visibleTitles=[String]()
            let targets=reading ? window.preferenceTargets(frame,visibleTitles:&visibleTitles):[]
            for (index,target) in targets.enumerated() {
                prefActions[String(index)] = {
                    guard window.stillSelected(host),NSRunningApplication(processIdentifier:window.owner)?.isActive==true else{return false}
                    let fresh=try await WindowFrame.capture(window)
                    var currentTitles=[String]()
                    let current=window.preferenceTargets(fresh,visibleTitles:&currentTitles)
                    guard targets.filter({$0.kind=="notice"}).map({$0.label})==current.filter({$0.kind=="notice"}).map({$0.label}),fresh.bounds==frame.bounds,
                          current.contains(where:{CFEqual($0.element,target.element) && CFEqual($0.hitElement,target.hitElement) && $0.label==target.label && $0.kind==target.kind && $0.state==target.state && $0.point==target.point}),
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
            var capture:[String:Any]=["png":png.base64EncodedString(),"preferences":descriptors,"rows":rows,"visibleDialogTitles":visibleTitles]
            capture["bounds"]=["x":bounds.minX,"y":bounds.minY,"width":bounds.width,"height":bounds.height]
            capture["navigationKeys"]=focus != nil && !capturedCanvas && window.terminalInputFocus == nil && !window.isCanvasTerminal
            var anchors=[String:[String:Int]]()
            for (index,c) in controls.enumerated() where reading {
                guard let rect=window.box(c.element),!rect.isEmpty,bounds.contains(rect) else{continue}
                anchors[String(index+1)]=["x":Int((rect.midX-bounds.minX)*CGFloat(image.width)/bounds.width),
                                          "y":Int((rect.midY-bounds.minY)*CGFloat(image.height)/bounds.height)]
            }
            capture["anchors"]=anchors
            if request=="observe-draft",let focus,window.editorCanvas(focus,empty:true) {
                let tabs=Set(controls.filter{$0.role==kAXButtonRole}.map{$0.label.lowercased()})
                let toolbar:Set<String>=["开始","插入","页面布局","布局","引用","审阅","视图","home","insert","page layout","layout","references","review","view"]
                if tabs.intersection(toolbar).count>=3,let detail=try? await WindowFrame.capture(window,detail:true),
                   detail.bounds==bounds,(try? detail.zeroWordCount())==true {
                    documentCanvas=true
                    capture["documentCanvas"]=true
                }
            }
            if window.queryFocusValid {
                if let ax=window.terminalAX(){capture["terminalReady"]=isEmptyPrompt(ax.line)}
                else if let detail=try? await WindowFrame.capture(window,detail:true),
                        let row=try? detail.terminalPrompt(){capture["terminalReady"]=isEmptyPrompt(row.line)}
            }
            if request=="observe-detail" || request=="observe-draft"{capture["pane"]=window.readingPane(frame,rows,next:&nextReadingText)}
            reply(capture)
        } catch { let e=error as NSError; reply(["error":"capture","domain":e.domain,"code":e.code]);return }
        command=readLine()
    }
    if reading,let line=command,
       let q=(try? JSONSerialization.jsonObject(with:Data(line.utf8))) as? [String:Any],
       q["action"] as? String=="checkText",let image=screenshot,
       let words=q["words"] as? [[String:Any]],words.count<=8,window.stillSelected(host) {
        let labels=words.map { word -> String in
            guard let label=word["label"] as? String,let x=word["x"] as? Int,let y=word["y"] as? Int,
                  x>=0,x<image.width,y>=0,y<image.height else{return ""}
            let point=CGPoint(x:bounds.minX+(CGFloat(x)+0.5)*bounds.width/CGFloat(image.width),
                              y:bounds.minY+(CGFloat(y)+0.5)*bounds.height/CGFloat(image.height))
            return window.checkedLine(label,at:point,controls:controls) ?? ""
        }
        reply(["labels":window.stillSelected(host) && physicalInput()==initialInput ? labels:[]])
        command=readLine()
    }
    // Nominate visible menu destinations for observation. Dispatch still uses
    // classifyNavigation and its independent, fresh hit and identity checks.
    if #available(macOS 14.0,*),reading,let line=command,
       let q=(try? JSONSerialization.jsonObject(with:Data(line.utf8))) as? [String:Any],
       q["action"] as? String=="menuEvidence",let image=screenshot,let task=q["task"] as? String,window.stillSelected(host) {
        reply(["menus":window.visibleMenus(matching:task,bounds:bounds,image:image)])
        command=readLine()
    }
    // Inspect the retained screenshot and the AX leaf at the same coordinates.
    // Never pass the expected spelling to Vision or read neighbouring applications.
    var namedItems=[String:(AXUIElement,String)]()
    var detailImage:CGImage?
    var detailWords:[VNRecognizedTextObservation]=[]
    while reading,let line=command,let q=(try? JSONSerialization.jsonObject(with:Data(line.utf8))) as? [String:String],
          q["action"]=="inspectLabel",let image=screenshot,window.stillSelected(host),
          let x=Int(q["x"] ?? ""),let y=Int(q["y"] ?? ""),let w=Int(q["width"] ?? ""),let h=Int(q["height"] ?? "") {
        var labels=[String](),crop="",controlID=""
        let point=CGPoint(x:bounds.minX+(CGFloat(x)+0.5)*bounds.width/CGFloat(image.width),
                          y:bounds.minY+(CGFloat(y)+0.5)*bounds.height/CGFloat(image.height))
        var hit:AXUIElement?
        var role="",ancestry=[String](),secure=true
        if AXUIElementCopyElementAtPosition(AXUIElementCreateSystemWide(),Float(point.x),Float(point.y),&hit) == .success,
           let leaf=hit,(CFEqual(leaf,window.ax) || NativeWindow.attribute(leaf,kAXWindowAttribute).map({CFEqual($0,window.ax)})==true),
           NativeWindow.attribute(leaf,kAXSubroleAttribute) as? String != kAXSecureTextFieldSubrole {
            secure=false
            role=NativeWindow.attribute(leaf,kAXRoleAttribute) as? String ?? ""
            var ancestor=leaf
            for _ in 0..<8 {
                for key in [kAXRoleAttribute,kAXRoleDescriptionAttribute] {
                    if let description=NativeWindow.attribute(ancestor,key) as? String,!ancestry.contains(description) {
                        ancestry.append(String(description.prefix(60)))
                    }
                }
                guard let parent=NativeWindow.attribute(ancestor,kAXParentAttribute),CFGetTypeID(parent)==AXUIElementGetTypeID(),!CFEqual(ancestor,window.ax) else{break}
                ancestor=parent as! AXUIElement
            }
            if let index=controls.firstIndex(where:{CFEqual($0.element,leaf)}) {controlID=String(index+1)}
            // A hit on row text often returns a passive child of the semantic row.
            if controlID.isEmpty {
                var node=leaf
                for _ in 0..<8 {
                    guard [kAXStaticTextRole,kAXGroupRole,kAXImageRole].contains(NativeWindow.attribute(node,kAXRoleAttribute) as? String ?? ""),
                          let parent=NativeWindow.attribute(node,kAXParentAttribute),CFGetTypeID(parent)==AXUIElementGetTypeID() else {break}
                    node=parent as! AXUIElement
                    if let index=controls.firstIndex(where:{CFEqual($0.element,node)}) {
                        if ["select","openItem"].contains(controls[index].action) {controlID=String(index+1)}
                        break
                    }
                }
            }
            for key in [kAXTitleAttribute,kAXDescriptionAttribute,kAXValueAttribute] {
                if let text=NativeWindow.attribute(leaf,key) as? String,text.count<=160 {labels.append(text)}
            }
        }
        if #available(macOS 14.0,*),detailImage==nil,let fresh=try? await WindowFrame.capture(window,detail:true),fresh.bounds==bounds {
            detailImage=fresh.image
            let full=VNRecognizeTextRequest()
            if q["language"]=="zh"{full.recognitionLanguages=["zh-Hans","en-US"]}
            full.recognitionLevel = .accurate
            full.usesLanguageCorrection=false
            if (try? VNImageRequestHandler(cgImage:fresh.image,options:[:]).perform([full])) != nil {detailWords=full.results ?? []}
        }
        let source=detailImage ?? image
        let sx=CGFloat(source.width)/CGFloat(image.width),sy=CGFloat(source.height)/CGFloat(image.height)
        let rect=CGRect(x:CGFloat(x-w/2-4)*sx,y:CGFloat(y-h/2-3)*sy,width:CGFloat(w+8)*sx,height:CGFloat(h+6)*sy)
        if detailImage != nil,w>0,h>0,w<2000,h<300,let patch=source.cropping(to:rect),
           let ctx=CGContext(data:nil,width:patch.width*3,height:patch.height*3,bitsPerComponent:8,bytesPerRow:0,
                             space:CGColorSpaceCreateDeviceRGB(),bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue) {
            ctx.interpolationQuality = .high
            ctx.draw(patch,in:CGRect(x:0,y:0,width:ctx.width,height:ctx.height))
            if let scaled=ctx.makeImage(){
                let request=VNRecognizeTextRequest()
                if q["language"]=="zh"{request.recognitionLanguages=["zh-Hans","en-US"]}
                request.recognitionLevel = .accurate
                request.usesLanguageCorrection=false
                if (try? VNImageRequestHandler(cgImage:scaled,options:[:]).perform([request])) != nil,
                   request.results?.count==1 {crop=request.results?.first?.topCandidates(1).first?.string ?? ""}
            }
        }
        let center=CGPoint(x:(CGFloat(x)+0.5)/CGFloat(image.width),y:1-(CGFloat(y)+0.5)/CGFloat(image.height))
        let exact=detailWords.filter{$0.topCandidates(1).first?.string==crop}
        let unique = !crop.isEmpty && exact.count==1 && exact[0].boundingBox.contains(center)
        let hits=window.pointChecks(point)
        let visualOnly = !secure && ["AXWindow","AXGroup","AXWebArea","AXStaticText","AXScrollArea","AXUnknown"].contains(role)
        let localMatch = !crop.isEmpty && exact.filter{$0.boundingBox.contains(center)}.count==1
        if localMatch,!secure,hits.values.allSatisfy({$0=="target"}) {
            for attempt in 0..<3 {
                if let item=window.namedCollectionItem(crop,at:point) {
                    namedItems["\(x),\(y)"]=(item,crop);break
                }
                if attempt==0 {
                    // Electron can expose only the window until an accessibility client requests its tree.
                    _=AXUIElementSetAttributeValue(window.appElement,"AXManualAccessibility" as CFString,kCFBooleanTrue)
                }
                if attempt<2 {try? await Task.sleep(nanoseconds:150_000_000)}
                guard window.stillSelected(host),window.pointChecks(point).values.allSatisfy({$0=="target"}) else{break}
            }
        }
        reply(["collectionItem":namedItems["\(x),\(y)"] != nil,"role":role,"ancestry":ancestry,"localMatch":localMatch,"hits":hits,"uniqueDetailLabel":unique,"visualOnly":visualOnly,"labels":labels,"crop":crop,"listText":window.listText(at:point) != nil,"controlID":controlID] as [String:Any])
        command=readLine()
    }
    var pointNavigation:(AXUIElement,String)?,navPoint=CGPoint.zero,menuLabel=""
    if reading,let line=command,let q=(try? JSONSerialization.jsonObject(with:Data(line.utf8))) as? [String:String],
       q["action"]=="classifyNavigation",let image=screenshot,let x=Int(q["x"] ?? ""),let y=Int(q["y"] ?? ""),
       x>=0,y>=0,x<image.width,y<image.height,window.stillSelected(host) {
        navPoint=CGPoint(x:bounds.minX+(CGFloat(x)+0.5)*bounds.width/CGFloat(image.width),
                         y:bounds.minY+(CGFloat(y)+0.5)*bounds.height/CGFloat(image.height))
        pointNavigation=window.navigationTarget(at:navPoint)
        let requested=NativeWindow.menuLabel(q["destination"] ?? "")
        let observed=NativeWindow.menuLabel(q["observedLabel"] ?? "")
        menuLabel=observed==requested || (["设置","偏好设置","settings","preferences","options"].contains(observed) && requested.hasSuffix(observed)) ? observed : ""
        if pointNavigation==nil, let menu=window.customMenu(at:navPoint,label:menuLabel){pointNavigation=(menu,"menuDestination")}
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
    if op["watchInput"]=="true",initialInput != physicalInput(){
        reply(["applied":false,"reason":"takeover"]);return
    }
    // Return only from this host's focused approval UI. Never displace a third app.
    if op["returnFromApproval"]=="true",NSWorkspace.shared.frontmostApplication?.processIdentifier==host {
        guard let app=NSRunningApplication(processIdentifier:window.owner),app.activate(options:[]),
              AXUIElementPerformAction(window.ax,kAXRaiseAction as CFString) == .success else{reply(["applied":false,"reason":"focus"]);return}
        for _ in 0..<25 {
            if app.isActive{break}
            guard NSWorkspace.shared.frontmostApplication?.processIdentifier==host else{break}
            try? await Task.sleep(nanoseconds:20_000_000)
        }
        guard app.isActive,window.stillSelected(host) else{reply(["applied":false,"reason":"focus"]);return}
    }
    if op["action"]=="writeDocument",op["id"]=="0" {
        guard #available(macOS 14.0,*),documentCanvas,let focus,
              let value=op["value"],!value.isEmpty,value.utf16.count<=2000,
              value.unicodeScalars.allSatisfy({$0=="\n" || !CharacterSet.controlCharacters.contains($0)}),
              let fresh=try? await WindowFrame.capture(window,detail:true),fresh.bounds==bounds,
              (try? fresh.zeroWordCount())==true,window.editorCanvas(focus,empty:true),
              window.stillSelected(host),initialInput==physicalInput() else{reply(["applied":false,"reason":"focus"]);return}
        func ready()->Bool {
            NSRunningApplication(processIdentifier:window.owner)?.isActive==true &&
                CGEventSource.flagsState(.hidSystemState).intersection([.maskControl,.maskCommand,.maskAlternate]).isEmpty &&
                initialInput==physicalInput() && window.editorCanvas(focus,empty:false)
        }
        var started=false
        for scalar in value.unicodeScalars {
            guard ready(),window.stillSelected(host) else{reply(started ? ["error":"unknown"] : ["reason":"focus"]);return}
            let units=Array(String(scalar).utf16)
            for down in [true,false] {
                guard let event=CGEvent(keyboardEventSource:nil,virtualKey:scalar=="\n" ? 36:0,keyDown:down)
                    else{reply(["error":"unknown"]);return}
                event.flags=[]
                if scalar != "\n"{event.keyboardSetUnicodeString(stringLength:units.count,unicodeString:units)}
                event.postToPid(window.owner)
                started=true
            }
            try? await Task.sleep(nanoseconds:12_000_000)
        }
        try? await Task.sleep(nanoseconds:350_000_000)
        guard ready(),window.stillSelected(host),let area=window.box(focus),
              let after=try? await WindowFrame.capture(window,detail:true),after.bounds==bounds else{reply(["error":"unknown"]);return}
        let sx=CGFloat(after.image.width)/bounds.width,sy=CGFloat(after.image.height)/bounds.height
        let rect=CGRect(x:(area.minX-bounds.minX)*sx,y:(area.minY-bounds.minY)*sy,width:area.width*sx,height:area.height*sy)
        let readings=(try? after.readDocument(in:rect)) ?? []
        guard ready(),window.stillSelected(host) else{reply(["error":"unknown"]);return}
        reply(["applied":true,"readings":readings] as [String:Any]);return
    }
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
    if op["action"]=="openCollectionItem" {
        guard #available(macOS 14.0,*),let image=screenshot,let x=Int(op["x"] ?? ""),let y=Int(op["y"] ?? ""),
              let (item,label)=namedItems["\(x),\(y)"] else {reply(["applied":false]);return}
        let point=CGPoint(x:bounds.minX+(CGFloat(x)+0.5)*bounds.width/CGFloat(image.width),
                          y:bounds.minY+(CGFloat(y)+0.5)*bounds.height/CGFloat(image.height))
        guard let live=window.namedCollectionItem(label,at:point),CFEqual(item,live) else {reply(["applied":false]);return}
        do {
            op["action"]="doublePoint"
            let applied=try await window.dispatch(op,host:host,frame:WindowFrame(image:image,bounds:bounds),focus:nil,capturedCanvas:false)
            reply(["applied":applied])
        } catch {reply(["error":"unknown"])}
        return
    }
    if op["action"]=="preference" {
        guard let perform=prefActions[op["id"] ?? ""] else{reply(["applied":false]);return}
        do {reply(["applied":try await perform()])} catch {reply(["error":"unknown"])}
        return
    }
    if listScroll || op["action"]=="readPageDown"{op["action"]="scrollDown"}
    if op["action"]=="performNavigation" {
        if let (previous,kind)=pointNavigation,kind=="menuDestination",#available(macOS 14.0,*),let image=screenshot {
            guard let live=window.customMenu(at:navPoint,label:menuLabel),CFEqual(previous,live),
                  NSRunningApplication(processIdentifier:window.owner)?.isActive==true else{reply(["applied":false]);return}
            var click=op;click["action"]="point"
            do{reply(["applied":try await window.dispatch(click,host:host,frame:WindowFrame(image:image,bounds:bounds),focus:nil,capturedCanvas:false)])}
            catch{reply(["error":"unknown"])}
            return
        }
        guard let (el,action)=pointNavigation,let (live,kind)=window.navigationTarget(at:navPoint),
              CFEqual(el,live),action==kind,NSRunningApplication(processIdentifier:window.owner)?.isActive==true else{reply(["applied":false]);return}
        reply(["applied":NativeWindow.performNavigation(el,action)]);return
    }
    if op["action"]=="selectListText" && (listText==nil || op["x"] != listX || op["y"] != listY){reply(["applied":false]);return}
    if ["selectListText","point","doublePoint","hoverPoint","rightPoint","dragPoint","pressKey","scrollDown","scrollUp","typeText","typeQuery","enter","verifyExisting"].contains(op["action"]) {
        guard #available(macOS 14.0,*),let image=screenshot else {reply(["applied":false]);return}
        let frame=WindowFrame(image:image,bounds:bounds)
        // Enter is only accepted as a continuation of this helper's verified typing request.
        guard op["action"] != "enter" else{reply(["applied":false]);return}
        var hit=[String:String]()
        do {
            let query=op["action"]=="typeQuery"
            let inputEpoch=CGEventSource.counterForEventType(.hidSystemState,eventType:.keyDown)
            let probeFrame = query ? try await WindowFrame.capture(window,detail:true) : frame
            let axBefore=query ? window.terminalAX() : nil
            let needsPrompt=query || capturedCanvas || window.terminalInputFocus != nil
            let visualBefore=needsPrompt && axBefore == nil ? try probeFrame.terminalPrompt() : nil
            if query {
                guard probeFrame.bounds==bounds,window.queryFocusValid,let originalFocus=focus,let liveFocus=window.selectedFocus,CFEqual(originalFocus,liveFocus),
                      isEmptyPrompt(axBefore?.line ?? visualBefore?.line ?? "")
                else {reply(["applied":false]);return}
                guard inputEpoch==CGEventSource.counterForEventType(.hidSystemState,eventType:.keyDown) else{reply(["applied":false]);return}
                op["action"]="typeText"
            }
            let existing=op["action"]=="verifyExisting"
            let applied=existing ? true : try await window.dispatch(op,host:host,frame:frame,focus:focus,capturedCanvas:query ? false : capturedCanvas,listText:listText,recordHit:{hit=$0})
            guard applied,existing || op["action"]=="typeText",let expected=op["value"],!expected.isEmpty,expected.utf16.count<=256,!expected.unicodeScalars.contains(where:{CharacterSet.controlCharacters.contains($0)}) else{
                reply(["applied":applied,"hitChecks":hit] as [String:Any]);return
            }
            let textFocus=window.selectedFocus
            let terminal=query || capturedCanvas || (window.terminalInputFocus != nil && visualBefore != nil)
            let prompt=terminal ? visualBefore : nil
            let epoch=CGEventSource.counterForEventType(.hidSystemState,eventType:.keyDown)
            var verifiedImage:(WindowFrame,CGFloat)?
            func matches(allowHost:Bool=false) async throws -> Bool {
                let front=NSWorkspace.shared.frontmostApplication?.processIdentifier
                guard window.stillSelected(host),!IsSecureEventInputEnabled(),
                      (front==window.owner || (allowHost && front==host)),
                      CGEventSource.counterForEventType(.hidSystemState,eventType:.keyDown)==epoch else{return false}
                if let axBefore {
                    guard let original=textFocus,let current=window.selectedFocus,CFEqual(original,current),
                          let live=window.terminalAX() else{return false}
                    return live.line.utf8.elementsEqual((axBefore.line+expected).utf8)
                }
                if terminal {
                    guard let prompt,existing || isEmptyPrompt(prompt.line),
                          (query ? window.queryFocusValid : window.terminalInputFocus != nil || window.isCanvasTerminal) else{return false}
                    let fresh=try await WindowFrame.capture(window,detail:query)
                    guard fresh.bounds==bounds,let row=try fresh.terminalPrompt(),
                          abs(row.y-prompt.y)<0.005,
                          existing ? abs(row.caret-prompt.caret)<1 : row.caret>prompt.caret,
                          let separator=promptPrefix(row.line)
                    else{return false}
                    if let textFocus {
                        guard let current=(query ? window.selectedFocus : window.terminalInputFocus),CFEqual(textFocus,current) else{return false}
                    }
                    // The prompt's spacer may be joined to the prompt by OCR.
                    // Compare the entire remaining command, never a substring of history.
                    if query {
                        guard let original=promptPrefix(prompt.line),
                              prompt.line[original]==row.line[separator] else{return false}
                    }
                    let command=row.line[separator.upperBound...]
                    if existing {
                        guard let original=promptPrefix(prompt.line) else{return false}
                        let originalCommand=prompt.line[original.upperBound...]
                        guard originalCommand.utf8.elementsEqual(expected.utf8) ||
                              originalCommand.utf8.elementsEqual((" "+expected).utf8) else{return false}
                    }
                    guard !expected.hasPrefix(" "),!expected.hasSuffix(" "),!expected.contains("  ") else{return false}
                    let exact=command.utf8.elementsEqual(expected.utf8) || command.utf8.elementsEqual((" "+expected).utf8)
                    if query && exact {verifiedImage=(fresh,row.caret)}
                    return exact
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
                capturedCanvas:terminal && !query,returnGuard:{try await verifyWhileSettling(allowHost:false)})
            guard sent,query else{reply(["applied":sent]);return}
            var readback:QueryReadback?
            var output:[String:Any]=["complete":false,"lines":[]]
            for wait in [150,350,650] {
                try await Task.sleep(nanoseconds:UInt64(wait)*1_000_000)
                guard window.stillSelected(host),window.queryFocusValid else{break}
                let prefix=axBefore?.line ?? prompt?.line ?? ""
                let rows:[String]?,source:String
                if let ax=window.terminalAX(){
                    rows=queryRows(ax.visible.components(separatedBy:.newlines),command:expected,prompt:prefix)
                    source="accessibility"
                } else {
                    guard let frame=try? await WindowFrame.capture(window,detail:true),frame.bounds==bounds,
                          let last=try? frame.terminalPrompt(),isEmptyPrompt(last.line),
                          let primary=try? terminalLines(frame.image),
                          let alternate=try? alternativeTerminalLines(frame.image) else{continue}
                    rows=ocrQueryRows(primary,alternate,command:expected,prompt:prefix,last:last.line)
                    source="windowOCR"
                    if rows==nil,last.line==prefix,let (input,caret)=verifiedImage {
                        readback=try? QueryReadback(input:input,caret:caret,returned:frame)
                        if let evidence=try? await terminalScrollback(window:window,host:host,frame:frame,
                                input:input,caret:caret,promptY:last.y){output=evidence}
                        break
                    }
                }
                if let rows {
                    output=["complete":true,"lines":rows,"source":source];break
                }
            }
            reply(["applied":true,"output":output,"readOnly":true] as [String:Any])
            // Keep this exact native window and verified input frame alive for inspection.
            // The continuation accepts observation and vertical scrolling only.
            while let request=readLine(),["observe","up","down"].contains(request) {
                func active()->Bool {
                    guard window.stillSelected(host),window.queryFocusValid,
                          let original=textFocus,let live=window.selectedFocus else{return false}
                    return CFEqual(original,live)
                }
                guard active() else{reply(["blocked":"目标窗口或焦点已改变，只能在原窗口恢复后重新观察"]);continue}
                if request != "observe" {
                    let viewport=try await WindowFrame.capture(window)
                    guard active(),viewport.bounds==bounds else{reply(["blocked":"窗口布局已改变，请重新观察"]);continue}
                    let op=["action":request=="up" ? "scrollUp":"scrollDown",
                            "x":String(viewport.image.width/2),"y":String(viewport.image.height/2)]
                    guard (try? await window.dispatch(op,host:host,frame:viewport,focus:nil,capturedCanvas:false))==true else{
                        reply(["blocked":"滚动落点未通过核对，请重新观察"]);continue
                    }
                    try await Task.sleep(nanoseconds:250_000_000)
                }
                guard active() else{reply(["blocked":"焦点已改变，请重新观察"]);continue}
                var receipt:[String:Any]=[:]
                if let ax=window.terminalAX() {
                    let lines=ax.visible.components(separatedBy:.newlines)
                    receipt["viewport"]=lines
                    if let verified=queryRows(lines,command:expected,prompt:axBefore?.line ?? ""){
                        receipt["output"]=["complete":true,"lines":verified,"source":"accessibility"] as [String:Any]
                    }
                } else {
                    let fresh=try await WindowFrame.capture(window,detail:true)
                    guard fresh.bounds==bounds else{reply(["blocked":"窗口布局已改变，请重新观察"]);continue}
                    if let (input,_)=verifiedImage,let verified=try? retainedOutput(input:input,output:fresh,command:expected){
                        receipt["output"]=verified
                    } else if let joined=try? readback?.observe(fresh.image){receipt["output"]=joined}
                    receipt["viewport"]=try terminalLines(fresh.image)
                }
                if active(){reply(receipt)}else{reply(["blocked":"目标窗口已改变，请重新观察"])}
            }
        } catch let failure as PointFailure {reply(["applied":false,"reason":failure.rawValue,"hitChecks":hit] as [String:Any])} catch {reply(["error":"unknown"])}
        return
    }
    guard let index=Int(op["id"] ?? ""),index>0,index<=controls.count,window.stillSelected(host) else { reply(["applied":false]);return }
    let control=controls[index-1]
    if op["action"]=="writeDocument" {
        guard reading,let value=op["value"],!value.isEmpty,value.utf16.count<=2000,
              documentField(control),NSRunningApplication(processIdentifier:window.owner)?.isActive==true,
              let focused=NativeWindow.attribute(window.appElement,kAXFocusedWindowAttribute),CFEqual(focused,window.ax),
              initialInput==physicalInput() else{reply(["applied":false,"reason":"focus"]);return}
        guard AXUIElementSetAttributeValue(control.element,kAXValueAttribute as CFString,value as CFString) == .success,
              let actual=NativeWindow.attribute(control.element,kAXValueAttribute) as? String,
              actual.utf8.elementsEqual(value.utf8),window.stillSelected(host) else{reply(["error":"unknown"]);return}
        reply(["applied":true,"verified":true]);return
    }
    guard op["action"]==control.action,window.controls(reading:reading).contains(where:{ $0.matches(control) }) else { reply(["applied":false]);return }
    guard NSRunningApplication(processIdentifier:window.owner)?.isActive==true,
          let focused=NativeWindow.attribute(window.appElement,kAXFocusedWindowAttribute),CFEqual(focused,window.ax) else { reply(["applied":false,"reason":"focus"]);return }
    // A type chooser can be an untitled, non-key dialog above the key document.
    // Retain only a single new AX dialog from this exact press in the focused app.
    if op["followDialog"]=="true",control.action=="click" {
        func dialogs()->[AXUIElement] {
            (NativeWindow.attribute(window.appElement,kAXWindowsAttribute) as? [AXUIElement] ?? []).filter{
                NativeWindow.attribute($0,kAXSubroleAttribute) as? String==kAXDialogSubrole
            }
        }
        let before=dialogs()
        guard AXUIElementPerformAction(control.element,kAXPressAction as CFString) == .success else{reply(["error":"unknown"]);return}
        for _ in 0..<12 {
            try? await Task.sleep(nanoseconds:50_000_000)
            guard window.stillSelected(host) else{break}
            let added=dialogs().filter{candidate in !before.contains{CFEqual($0,candidate)}}
            guard added.count==1 else{continue}
            let dialog=added[0]
            func active()->Bool {
                guard NSRunningApplication(processIdentifier:window.owner)?.isActive==true,window.stillSelected(host),
                      let focused=NativeWindow.attribute(window.appElement,kAXFocusedWindowAttribute),
                      CFEqual(focused,window.ax) || CFEqual(focused,dialog) else{return false}
                let current=dialogs().filter{candidate in !before.contains{CFEqual($0,candidate)}}
                return current.count==1 && CFEqual(current[0],dialog)
            }
            guard active() else{break}
            var choices=window.controls(root:dialog)
            func describe(){reply(["applied":true,"dialog":choices.enumerated().map{["id":String($0.offset+1),"role":$0.element.role,"label":$0.element.label]}] as [String:Any])}
            describe()
            while let line=readLine(),active() {
                if line=="observe-dialog"{choices=window.controls(root:dialog);describe();continue}
                guard let pick=(try? JSONSerialization.jsonObject(with:Data(line.utf8))) as? [String:String],
                      pick["action"]=="dialogClick",let index=Int(pick["id"] ?? ""),choices.indices.contains(index-1) else{break}
                let choice=choices[index-1]
                guard choice.role==kAXButtonRole,choice.action=="click",
                      window.controls(root:dialog).contains(where:{$0.matches(choice)}),active() else{break}
                let result=AXUIElementPerformAction(choice.element,kAXPressAction as CFString)
                if result == .success {reply(["applied":true])} else {reply(["error":"unknown"])}
                return
            }
            reply(["error":"dialogChanged"]);return
        }
        reply(["applied":true]);return
    }
    if let action=control.navigation {
        guard NSRunningApplication(processIdentifier:window.owner)?.isActive==true,
              let active=NativeWindow.attribute(window.appElement,kAXFocusedWindowAttribute),CFEqual(active,window.ax)
        else {reply(["applied":false]);return}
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
    if let checked=control.checked, !control.selectable {
        guard let after=NativeWindow.attribute(control.element,kAXValueAttribute) as? NSNumber,
              after.intValue != checked else { reply(["error":"unknown"]);return }
    }
    reply(["applied":true])
}
