import AppKit
import ApplicationServices
import Vision

// Inspect the signed target's rendered controls. A text match alone never grants a click.
@available(macOS 14.0, *)
struct PreferenceTarget {
    let element:AXUIElement
    let hitElement:AXUIElement
    let panel:AXUIElement?
    let kind:String
    let label:String
    let point:CGPoint
    let state:Bool?
    let family:String?
    var panelTitle:String?=nil
    func descriptor(_ id:Int)->[String:Any] {
        var d:[String:Any]=["id":String(id),"label":label,"kind":kind]
        if let state {d["selected"]=state}
        if let panelTitle {d["panel"]=panelTitle}
        if let family {d["family"]=family}
        return d
    }
}

@available(macOS 14.0, *)
extension NativeWindow {
    private func semanticTokens(_ el:AXUIElement)->Set<String> {
        let classes=Self.attribute(el,"AXDOMClassList") as? [String] ?? []
        let role=Self.attribute(el,kAXRoleAttribute) as? String ?? ""
        return Set(([role]+classes).flatMap{$0.lowercased().components(separatedBy:CharacterSet.alphanumerics.inverted)})
    }
    private func prefRect(_ el:AXUIElement)->CGRect? {
        var p=CGPoint.zero,s=CGSize.zero
        guard let a=Self.attribute(el,kAXPositionAttribute),let b=Self.attribute(el,kAXSizeAttribute),
              CFGetTypeID(a)==AXValueGetTypeID(),CFGetTypeID(b)==AXValueGetTypeID(),
              AXValueGetValue(a as! AXValue,.cgPoint,&p),AXValueGetValue(b as! AXValue,.cgSize,&s),
              s.width>0,s.height>0 else{return nil}
        return CGRect(origin:p,size:s)
    }
    func visibleMenus(matching task:String,bounds:CGRect,image:CGImage)->[[String:Any]] {
        var visited=0,menus=[[String:Any]]()
        func walk(_ el:AXUIElement,_ depth:Int) {
            guard visited<6500,depth<45,menus.count<24 else{return};visited+=1
            if Self.attribute(el,kAXSubroleAttribute) as? String==kAXSecureTextFieldSubrole{return}
            let role=Self.attribute(el,kAXRoleAttribute) as? String ?? ""
            if [kAXStaticTextRole,kAXMenuItemRole,kAXMenuBarItemRole].contains(role) {
                let names=[kAXValueAttribute,kAXTitleAttribute].compactMap{Self.attribute(el,$0) as? String}
                for raw in names where raw.count<=64 {
                    let label=Self.menuLabel(raw)
                    guard label.count>=2,task.localizedCaseInsensitiveContains(label),let box=prefRect(el) else{continue}
                    let samples=[0.5,0.8,0.2,0.92].map{CGPoint(x:box.midX,y:box.minY+box.height*$0)}
                    guard let point=samples.first(where:{bounds.contains($0) && customMenu(at:$0,label:label) != nil}) else{continue}
                    let x=Int((point.x-bounds.minX)*CGFloat(image.width)/bounds.width)
                    let y=Int((point.y-bounds.minY)*CGFloat(image.height)/bounds.height)
                    if !menus.contains(where:{$0["x"] as? Int==x && $0["y"] as? Int==y}){
                        menus.append(["x":x,"y":y,"label":label])
                    }
                    break
                }
            }
            for child in (Self.attribute(el,kAXChildrenAttribute) as? [AXUIElement] ?? []).prefix(800){walk(child,depth+1)}
        }
        walk(ax,0)
        return menus
    }
    func preferenceTargets(_ frame:WindowFrame, visibleTitles:inout [String])->[PreferenceTarget] {
        var visited=0
        var modalText=[(AXUIElement,AXUIElement,String,CGPoint)](),dismissals=[PreferenceTarget]()
        func walk(_ el:AXUIElement,_ panel:AXUIElement?,_ depth:Int) {
            guard visited<6500,depth<45 else{return};visited+=1
            let role=Self.attribute(el,kAXRoleAttribute) as? String ?? ""
            if Self.attribute(el,kAXSubroleAttribute) as? String==kAXSecureTextFieldSubrole{return}
            let tokens=semanticTokens(el)
            let dialog=tokens.contains("dialog") || ["AXSheet","AXDialog"].contains(role) ? el:panel
            if let dialog,let box=prefRect(el),frame.bounds.contains(CGPoint(x:box.midX,y:box.midY)) {
                let center=CGPoint(x:box.midX,y:box.midY)
                if role==kAXStaticTextRole,let value=Self.attribute(el,kAXValueAttribute) as? String,!value.isEmpty {
                    modalText.append((dialog,el,String(value.prefix(500)),center))
                    if value.count<=120,visibleTitles.count<8,!visibleTitles.contains(value),
                       let parent=Self.attribute(el,kAXParentAttribute),CFGetTypeID(parent)==AXUIElementGetTypeID(),
                       !semanticTokens(parent as! AXUIElement).isDisjoint(with:["header","title","heading"]),
                       pointChecks(center).values.allSatisfy({$0=="target"}) {
                        var hit:AXUIElement?
                        if AXUIElementCopyElementAtPosition(AXUIElementCreateSystemWide(),Float(center.x),Float(center.y),&hit) == .success,
                           let hit,CFEqual(hit,el) || CFEqual(hit,parent) {visibleTitles.append(value)}
                    }
                }
                let name=(Self.attribute(el,kAXTitleAttribute) as? String ?? Self.attribute(el,kAXDescriptionAttribute) as? String ?? "").lowercased()
                let namedClose=role==kAXButtonRole && ["close","dismiss","关闭","關閉"].contains(name)
                let headerClose=tokens.contains("header") && tokens.contains("close") && role==kAXGroupRole && name.isEmpty
                if namedClose || headerClose,let bounds=prefRect(dialog),bounds.contains(center),
                   center.y-bounds.minY<56,box.width<=80,box.height<=48 {
                    dismissals.append(PreferenceTarget(element:el,hitElement:el,panel:dialog,kind:"dismiss",label:"关闭提示",point:center,state:nil,family:nil))
                }
            }
            if let children=Self.attribute(el,kAXChildrenAttribute) as? [AXUIElement] {for c in children.prefix(800){walk(c,dialog,depth+1)}}
        }
        walk(ax,nil,0)
        let warnings=["warning","error","alert","警告","错误","錯誤","提醒"]
        if let warning=modalText.first(where:{warnings.contains($0.2.lowercased())}) {
            let lines=modalText.filter{CFEqual($0.0,warning.0)}
            let message=lines.map{$0.2}.prefix(8).joined(separator:" ").prefix(1500)
            let notice=PreferenceTarget(element:warning.1,hitElement:warning.1,panel:warning.0,kind:"notice",label:String(message),point:warning.3,state:nil,family:nil)
            let close=dismissals.filter{CFEqual($0.panel,warning.0) && hitsPreference($0,frame)}
            return close.count==1 ? [notice,close[0]]:[notice]
        }
        return []
    }
    func hitsPreference(_ item:PreferenceTarget,_ frame:WindowFrame)->Bool {
        var hit:AXUIElement?
        guard pointChecks(item.point).values.allSatisfy({$0=="target"}),
              AXUIElementCopyElementAtPosition(AXUIElementCreateSystemWide(),Float(item.point.x),Float(item.point.y),&hit) == .success,
              var node=hit else{return false}
        for _ in 0..<4 {
            if CFEqual(node,item.hitElement){return true}
            guard let role=Self.attribute(node,kAXRoleAttribute) as? String,[kAXStaticTextRole,kAXGroupRole,kAXImageRole].contains(role),
                  let p=Self.attribute(node,kAXParentAttribute),CFGetTypeID(p)==AXUIElementGetTypeID() else{return false}
            node=p as! AXUIElement
        }
        return false
    }
}
