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
    private func radioState(_ rect:CGRect,_ frame:WindowFrame,_ raster:NSBitmapImageRep)->Bool? {
        let scale=CGFloat(frame.image.width)/frame.bounds.width
        let cx=Int((rect.midX-frame.bounds.minX)*scale),cy=Int((rect.midY-frame.bounds.minY)*CGFloat(frame.image.height)/frame.bounds.height)
        let radius=Int(rect.width*scale/2)
        guard (3...14).contains(radius) else{return nil}
        func rgb(_ x:Int,_ y:Int)->NSColor? {
            guard x>=0,y>=0,x<raster.pixelsWide,y<raster.pixelsHigh else{return nil}
            return raster.colorAt(x:x,y:y)?.usingColorSpace(.sRGB)
        }
        guard let bg=rgb(cx-radius-3,cy) else{return nil}
        func ink(_ x:Int,_ y:Int)->CGFloat {
            guard let p=rgb(x,y) else{return 0}
            return max(abs(p.redComponent-bg.redComponent),abs(p.greenComponent-bg.greenComponent),abs(p.blueComponent-bg.blueComponent))
        }
        var best:CGFloat=0,center:CGPoint?
        for y in cy-6...cy+6 {for x in cx-3...cx+3 {for r in max(2,radius-1)...radius+1 {
            var ring:CGFloat=0,weakest:CGFloat=1
            for k in 0..<12 {
                let a=Double(k)*Double.pi/6
                let intensity=ink(x+Int((Double(r)*cos(a)).rounded()),y+Int((Double(r)*sin(a)).rounded()))
                ring+=intensity;weakest=min(weakest,intensity)
            }
            if weakest>0.023,ring>best {best=ring;center=CGPoint(x:x,y:y)}
        }}}
        guard best>0.48,let c=center else{return nil}
        let value=ink(Int(c.x),Int(c.y))
        if value<0.025{return false}
        return value>0.22 ? true:nil
    }
    func preferenceTargets(_ frame:WindowFrame)->[PreferenceTarget] {
        let settings=#"^(?:(?:工程|项目|应用|显示|系统|通用|外观|用户|全局|视图)?(?:设置|偏好设置|首选项)|(?:(?:project|application|app|display|general|user|global|view) )?(?:settings|preferences))$"#
        let pairs=[["单行显示","多行显示"],["single line","multi line"],["single-line","multi-line"],["紧凑","宽松"],["compact","comfortable"],["浅色","深色"],["light","dark"]]
        var result=[PreferenceTarget](),headers=[(AXUIElement,String)](),visited=0
        var modalText=[(AXUIElement,AXUIElement,String,CGPoint)](),dismissals=[PreferenceTarget]()
        let raster=NSBitmapImageRep(cgImage:frame.image)
        func walk(_ el:AXUIElement,_ inMenu:Bool,_ panel:AXUIElement?,_ depth:Int) {
            guard visited<6500,depth<45 else{return};visited+=1
            let role=Self.attribute(el,kAXRoleAttribute) as? String ?? ""
            if role==kAXSecureTextFieldSubrole{return}
            let tokens=semanticTokens(el)
            let dialog=tokens.contains("dialog") || role=="AXSheet" ? el:panel
            if let dialog,let box=prefRect(el),frame.bounds.contains(CGPoint(x:box.midX,y:box.midY)) {
                let center=CGPoint(x:box.midX,y:box.midY)
                if role==kAXStaticTextRole,let value=Self.attribute(el,kAXValueAttribute) as? String,!value.isEmpty {
                    modalText.append((dialog,el,String(value.prefix(500)),center))
                }
                let name=(Self.attribute(el,kAXTitleAttribute) as? String ?? Self.attribute(el,kAXDescriptionAttribute) as? String ?? "").lowercased()
                let namedClose=role==kAXButtonRole && ["close","dismiss","关闭","關閉"].contains(name)
                let headerClose=tokens.contains("header") && tokens.contains("close") && role==kAXGroupRole && name.isEmpty
                if namedClose || headerClose,let bounds=prefRect(dialog),bounds.contains(center),
                   center.y-bounds.minY<56,box.width<=80,box.height<=48 {
                    dismissals.append(PreferenceTarget(element:el,hitElement:el,panel:dialog,kind:"dismiss",label:"关闭提示",point:center,state:nil,family:nil))
                }
            }
            let menu=inMenu || !tokens.isDisjoint(with:["menu","menubar","axmenu","axmenubar","axmenuitem","axmenubaritem"])
            if [kAXStaticTextRole,kAXButtonRole,kAXRadioButtonRole,kAXMenuItemRole,kAXMenuBarItemRole].contains(role),
               let raw=[kAXTitleAttribute,kAXDescriptionAttribute,kAXValueAttribute].compactMap({Self.attribute(el,$0) as? String}).first(where:{!$0.isEmpty && $0.count<80}),
               let rect=prefRect(el),frame.bounds.contains(CGPoint(x:rect.midX,y:rect.midY)) {
                let label=raw.precomposedStringWithCompatibilityMapping.trimmingCharacters(in:.whitespacesAndNewlines)
                let canonical=label.lowercased().replacingOccurrences(of:#"(?:\s*\([a-z0-9]\))?[.。…\s]*$"#,with:"",options:.regularExpression)
                var kind:String?,state:Bool?,family:String?
                if canonical.range(of:settings,options:.regularExpression) != nil {
                    if let dialog,role==kAXStaticTextRole {headers.append((dialog,label))}
                    else if menu {kind="menu"}
                } else if dialog != nil,role==kAXRadioButtonRole,let choices=pairs.first(where:{$0.contains(canonical)}) {
                    family=choices.joined(separator:" / ");kind="choice"
                    if let v=Self.attribute(el,kAXValueAttribute) as? NSNumber,[0,1].contains(v.intValue){state=v.boolValue}
                    else {state=radioState(rect,frame,raster)}
                } else if dialog != nil,role==kAXButtonRole,["ok","确认","确定","完成","done"].contains(canonical) {kind="commit"}
                if let kind {
                    var hit=el,hitBox=rect
                    if kind=="choice",let parent=Self.attribute(el,kAXParentAttribute),CFGetTypeID(parent)==AXUIElementGetTypeID(),
                       let peers=Self.attribute(parent as! AXUIElement,kAXChildrenAttribute) as? [AXUIElement],
                       peers.filter({Self.attribute($0,kAXRoleAttribute) as? String==kAXRadioButtonRole}).count==1 {
                        let labels=peers.filter{Self.attribute($0,kAXRoleAttribute) as? String==kAXStaticTextRole && Self.attribute($0,kAXValueAttribute) as? String==label}
                        if labels.count==1,let box=prefRect(labels[0]),abs(box.midY-rect.midY)<rect.height {
                            hit=labels[0];hitBox=box
                        }
                    }
                    result.append(PreferenceTarget(element:el,hitElement:hit,panel:dialog,kind:kind,label:label,point:CGPoint(x:hitBox.midX,y:hitBox.midY),state:state,family:family))
                }
            }
            if let children=Self.attribute(el,kAXChildrenAttribute) as? [AXUIElement] {for c in children.prefix(800){walk(c,menu,dialog,depth+1)}}
        }
        walk(ax,false,nil,0)
        let warnings=["warning","error","alert","警告","错误","錯誤","提醒"]
        if let warning=modalText.first(where:{warnings.contains($0.2.lowercased())}) {
            let lines=modalText.filter{CFEqual($0.0,warning.0)}
            let message=lines.map{$0.2}.prefix(8).joined(separator:" ").prefix(1500)
            let notice=PreferenceTarget(element:warning.1,hitElement:warning.1,panel:warning.0,kind:"notice",label:String(message),point:warning.3,state:nil,family:nil)
            let close=dismissals.filter{CFEqual($0.panel,warning.0) && hitsPreference($0,frame)}
            return close.count==1 ? [notice,close[0]]:[notice]
        }
        if headers.isEmpty{return result.filter{$0.kind=="menu"}}
        guard let (dialog,title)=headers.first,headers.allSatisfy({CFEqual($0.0,dialog) && $0.1==title}) else{return []}
        let inside=result.filter{item in
            var node=item.element
            for _ in 0..<24 {
                if CFEqual(node,dialog){return true}
                guard let p=Self.attribute(node,kAXParentAttribute),CFGetTypeID(p)==AXUIElementGetTypeID() else{break}
                node=p as! AXUIElement
            }
            return false
        }
        return inside.filter{ item in
            if item.kind=="commit"{return true}
            let peers=inside.filter{$0.kind=="choice" && $0.family==item.family}
            return peers.count==2 && peers[0].label != peers[1].label && peers.filter{$0.state==true}.count==1 && peers.filter{$0.state==false}.count==1
        }.map{var item=$0;item.panelTitle=title;return item}
    }
    // Some apps paint an internal menu over their document canvas. Quartz can
    // route the point to this window while AX still reports the underlying image.
    private func menuTextVisible(_ target:PreferenceTarget,_ frame:WindowFrame)->Bool {
        guard target.kind=="menu",let rect=prefRect(target.element) else{return false}
        let sx=CGFloat(frame.image.width)/frame.bounds.width,sy=CGFloat(frame.image.height)/frame.bounds.height
        let region=CGRect(x:(rect.minX-frame.bounds.minX)*sx-5,y:(rect.minY-frame.bounds.minY)*sy-6,width:rect.width*sx+10,height:rect.height*sy+12).integral
        guard let crop=frame.image.cropping(to:region) else{return false}
        func normalized(_ text:String)->String {
            (text.applyingTransform(StringTransform("Traditional-Simplified"),reverse:false) ?? text).precomposedStringWithCompatibilityMapping.lowercased()
                .trimmingCharacters(in:CharacterSet.whitespacesAndNewlines.union(CharacterSet(charactersIn:"…。.")))
        }
        let request=VNRecognizeTextRequest()
        request.recognitionLanguages=["zh-Hans","en-US"];request.recognitionLevel = .accurate
        do{try VNImageRequestHandler(cgImage:crop).perform([request])}catch{return false}
        return request.results?.contains{normalized($0.topCandidates(1).first?.string ?? "")==normalized(target.label)}==true
    }
    func hitsPreference(_ item:PreferenceTarget,_ frame:WindowFrame)->Bool {
        var hit:AXUIElement?
        guard pointChecks(item.point).values.allSatisfy({$0=="target"}),
              AXUIElementCopyElementAtPosition(AXUIElementCreateSystemWide(),Float(item.point.x),Float(item.point.y),&hit) == .success,
              var node=hit else{return false}
        if Self.attribute(node,kAXRoleAttribute) as? String==kAXImageRole,
           let win=Self.attribute(node,kAXWindowAttribute),CFEqual(win,ax),menuTextVisible(item,frame){return true}
        for _ in 0..<4 {
            if CFEqual(node,item.hitElement){return true}
            guard let role=Self.attribute(node,kAXRoleAttribute) as? String,[kAXStaticTextRole,kAXGroupRole,kAXImageRole].contains(role),
                  let p=Self.attribute(node,kAXParentAttribute),CFGetTypeID(p)==AXUIElementGetTypeID() else{return false}
            node=p as! AXUIElement
        }
        return false
    }
}
