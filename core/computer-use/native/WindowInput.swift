import AppKit
import ApplicationServices
import Carbon
import ScreenCaptureKit
import Vision

// Require a structured shell prompt and a separate, observed insertion point.
let shellPromptPattern = #"^(?:[\w.-]+@[\w.-]+(?::|\s+)[^#$%]*|(?:bash|zsh|sh)-[0-9.]+)[#$%]"#
func promptPrefix(_ line:String)->Range<String.Index>? {
    line.range(of:shellPromptPattern,options:.regularExpression)
}
func isEmptyPrompt(_ line:String)->Bool {
    guard let prefix=promptPrefix(line) else{return false}
    return line[prefix.upperBound...].allSatisfy{$0==" "}
}
@available(macOS 14.0, *)
struct WindowFrame {
    let image: CGImage
    let bounds: CGRect

    static func capture(_ window: NativeWindow, detail:Bool=false) async throws -> WindowFrame {
        if CommandLine.arguments.contains("--host-capture") {
            reply(["hostCapture":true,"owner":window.owner,"detail":detail] as [String:Any])
            guard let line=readLine(),let r=(try? JSONSerialization.jsonObject(with:Data(line.utf8))) as? [String:Any],
                  let base64=r["png"] as? String,let data=Data(base64Encoded:base64),
                  let image=NSBitmapImageRep(data:data)?.cgImage,
                  let x=r["x"] as? CGFloat,let y=r["y"] as? CGFloat,let w=r["width"] as? CGFloat,let h=r["height"] as? CGFloat,
                  w>0,h>0 else {throw NSError(domain:"hostCapture",code:1)}
            return WindowFrame(image:image,bounds:CGRect(x:x,y:y,width:w,height:h))
        }
        let content=try await SCShareableContent.excludingDesktopWindows(true,onScreenWindowsOnly:true)
        guard let selected=content.windows.first(where: {
            $0.windowID==window.id && $0.owningApplication?.processID==window.owner && $0.title==window.name
        }),selected.frame.width>0,selected.frame.height>0 else {throw NSError(domain:"window",code:1)}
        let bounds=selected.frame, scale=detail ? min(CGFloat(2),3000/max(bounds.width,bounds.height)) : min(1,1000/max(bounds.width,bounds.height))
        let config=SCStreamConfiguration()
        config.width=max(1,Int(bounds.width*scale));config.height=max(1,Int(bounds.height*scale))
        config.showsCursor=false;config.ignoreShadowsSingleWindow=true
        let image=try await SCScreenshotManager.captureImage(contentFilter:SCContentFilter(desktopIndependentWindow:selected),configuration:config)
        return WindowFrame(image:image,bounds:bounds)
    }

    // A canvas terminal may expose only its AX window. Recognize the final shell
    // prompt in the approved image, then compare the same line in a fresh capture.
    // The line is transient and is never returned to the host or the audit log.
    func terminalPrompt() throws -> (line:String, x:CGFloat, y:CGFloat, caret:CGFloat)? {
        let request=VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.usesLanguageCorrection=false
        request.minimumTextHeight=0.008
        try VNImageRequestHandler(cgImage:image).perform([request])
        let observations=request.results ?? []
        guard let bottom=observations.map({$0.boundingBox.midY}).min() else{return nil}
        let row=observations.filter{abs($0.boundingBox.midY-bottom)<$0.boundingBox.height*0.5}
            .sorted{$0.boundingBox.minX<$1.boundingBox.minX}
        guard let first=row.first,first.boundingBox.minX<0.06 else{return nil}
        let line=row.compactMap{$0.topCandidates(1).first?.string}.joined(separator:" ")
        guard promptPrefix(line) != nil else{return nil}
        guard let last=row.last,let caret=terminalCaret(after:last.boundingBox) else{return nil}
        // Render only source pixels before the measured cursor, with blank padding.
        // Masking the outline in place leaves antialiased pixels that resemble a pipe.
        let stripe=CGRect(x:0,y:caret.minY-2,width:CGFloat(image.width),height:caret.height+4)
        guard let strip=image.cropping(to:stripe),
              let ctx=CGContext(data:nil,width:(Int(caret.maxX)+12)*3,height:strip.height*3,bitsPerComponent:8,
                  bytesPerRow:0,space:CGColorSpaceCreateDeviceRGB(),bitmapInfo:CGImageAlphaInfo.noneSkipLast.rawValue),
              let background=NSBitmapImageRep(cgImage:strip).colorAt(x:min(Int(caret.maxX)+3,strip.width-1),y:strip.height/2)?.usingColorSpace(.sRGB) else{return nil}
        ctx.scaleBy(x:3,y:3)
        ctx.draw(strip,in:CGRect(x:0,y:0,width:strip.width,height:strip.height))
        ctx.interpolationQuality = .none
        ctx.setFillColor(red:background.redComponent,green:background.greenComponent,blue:background.blueComponent,alpha:1)
        let raster=NSBitmapImageRep(cgImage:strip)
        var left=Int(caret.minX)
        // Drop one antialiasing column only if it contains background or a faint
        // cursor tint. Preserve high-contrast ink, including colored punctuation.
        if left>0 {
            let edge=raster.colorAt(x:left,y:raster.pixelsHigh/2)?.usingColorSpace(.sRGB)
            var tinted=0
            let fringe=(0..<raster.pixelsHigh).allSatisfy { y in
                guard let c=raster.colorAt(x:left-1,y:y)?.usingColorSpace(.sRGB) else{return false}
                let distance=max(abs(c.redComponent-background.redComponent),abs(c.greenComponent-background.greenComponent),
                                 abs(c.blueComponent-background.blueComponent))
                if distance<0.10{return true}
                guard let edge else{return false}
                let hueDistance=abs(c.hueComponent-edge.hueComponent)
                guard y>=1,y<raster.pixelsHigh-1,c.saturationComponent>0.20,
                      min(hueDistance,1-hueDistance)<0.06 else{return false}
                tinted+=1;return true
            }
            if fringe && (tinted==0 || CGFloat(tinted)>=caret.height*0.7){left-=1}
        }
        ctx.fill(CGRect(x:left,y:0,width:strip.width-left,height:strip.height))
        guard let cleaned=ctx.makeImage() else{return nil}
        let second=VNRecognizeTextRequest()
        second.recognitionLevel = .accurate
        second.usesLanguageCorrection=false
        try VNImageRequestHandler(cgImage:cleaned).perform([second])
        let words=(second.results ?? []).sorted{$0.boundingBox.minX<$1.boundingBox.minX}
        guard !words.isEmpty else{return nil}
        // Vision bounding boxes include padding. Check the original pixels to
        // exclude a cursor in the middle of a command, independent of that padding.
        let tail=CGRect(x:caret.maxX+1,y:caret.minY,width:CGFloat(image.width)-caret.maxX-1,height:caret.height)
        guard tail.width>0,let trailing=image.cropping(to:tail) else{return nil}
        let pixels=NSBitmapImageRep(cgImage:trailing)
        guard let background=pixels.colorAt(x:pixels.pixelsWide-1,y:0)?.usingColorSpace(.sRGB) else{return nil}
        for y in 0..<pixels.pixelsHigh {
            for x in 0..<pixels.pixelsWide {
                guard let pixel=pixels.colorAt(x:x,y:y)?.usingColorSpace(.sRGB),
                      abs(pixel.redComponent-background.redComponent)<0.08,
                      abs(pixel.greenComponent-background.greenComponent)<0.08,
                      abs(pixel.blueComponent-background.blueComponent)<0.08 else{return nil}
            }
        }
        let cleanLine=words.compactMap{$0.topCandidates(1).first?.string}.joined(separator:" ")
        if isEmptyPrompt(cleanLine) {
            // Vision may omit a standalone punctuation token after the prompt.
            // Test for a separated trailing glyph before accepting an empty line.
            func ink(_ x:Int,_ y:Int)->Bool {
                guard let c=raster.colorAt(x:x,y:y)?.usingColorSpace(.sRGB) else{return false}
                return max(abs(c.redComponent-background.redComponent),abs(c.greenComponent-background.greenComponent),
                           abs(c.blueComponent-background.blueComponent))>0.25
            }
            let rows=0..<raster.pixelsHigh
            func occupied(_ x:Int)->Bool {rows.contains{ink(x,$0)}}
            var end=left-1
            while end>=0 && !occupied(end){end-=1}
            guard end>=0 else{return nil}
            var start=end
            while start>0 && occupied(start-1){start-=1}
            var previous=start-1
            while previous>=0 && !occupied(previous){previous-=1}
            // An unrecognized token must not be interpreted as an empty command.
            guard CGFloat(start-previous-1)<caret.width else{return nil}
        }
        return (cleanLine,first.boundingBox.minX,first.boundingBox.midY,caret.minX)
    }

    private func terminalCaret(after box:CGRect)->CGRect? {
        let width=CGFloat(image.width),height=CGFloat(image.height),h=max(4,box.height*height)
        let area=CGRect(x:box.maxX*width-h,y:(1-box.maxY)*height-h*0.5,
                        width:h*2.5,height:h*2).integral.intersection(CGRect(x:0,y:0,width:width,height:height))
        guard let crop=image.cropping(to:area) else{return nil}
        let bitmap=NSBitmapImageRep(cgImage:crop)
        func colored(_ x:Int,_ y:Int)->Bool {
            guard let c=bitmap.colorAt(x:x,y:y)?.usingColorSpace(.sRGB) else{return false}
            let rgb=[c.redComponent,c.greenComponent,c.blueComponent]
            return rgb.max()! - rgb.min()! > 0.18
        }
        // Require two full-height colored edges joined by top and bottom edges.
        // A colored text stroke or the shape of a single bracket is insufficient.
        let w=bitmap.pixelsWide,n=bitmap.pixelsHigh
        for x in 0..<w {
            let ys=(0..<n).filter{colored(x,$0)}
            guard let top=ys.first,let bottom=ys.last,CGFloat(ys.count)>=h*0.75,
                  ys.count==bottom-top+1 else{continue}
            var right=x
            while right+1<w,colored(right+1,top+1) || colored(right+1,top){right+=1}
            guard right-x>=4,bottom-top>=5,CGFloat(right-x)<h,
                  (top+1..<bottom).allSatisfy({colored(right,$0)||colored(right-1,$0)}),
                  (x+1..<right).allSatisfy({colored($0,bottom)||colored($0,bottom-1)}) else{continue}
            // An inverted glyph under a filled cursor, or ink inside a hollow one,
            // makes this cell ambiguous. Do not erase it.
            guard let bg=bitmap.colorAt(x:min(right+2,w-1),y:(top+bottom)/2)?.usingColorSpace(.sRGB) else{return nil}
            var light=0,dark=0
            for col in (x+2)..<(right-1) {
                for r in (top+2)..<(bottom-1) {
                    if colored(col,r){light+=1;continue}
                    guard let c=bitmap.colorAt(x:col,y:r)?.usingColorSpace(.sRGB),
                          abs(c.redComponent-bg.redComponent)<0.09,
                          abs(c.greenComponent-bg.greenComponent)<0.09,
                          abs(c.blueComponent-bg.blueComponent)<0.09 else{return nil}
                    dark+=1
                }
            }
            guard light==0 || dark==0 else{return nil}
            return CGRect(x:Int(area.minX)+x,y:Int(area.minY)+top,width:right-x+1,height:bottom-top+1)
        }
        return nil
    }

    func patch(_ x:Int,_ y:Int)->Data? {
        let crop=CGRect(x:x-12,y:y-12,width:25,height:25).intersection(CGRect(x:0,y:0,width:image.width,height:image.height))
        guard let piece=image.cropping(to:crop) else{return nil}
        let stride=piece.width*4
        guard let ctx=CGContext(data:nil,width:piece.width,height:piece.height,bitsPerComponent:8,bytesPerRow:stride,
                                space:CGColorSpaceCreateDeviceRGB(),bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue) else{return nil}
        ctx.draw(piece,in:CGRect(x:0,y:0,width:piece.width,height:piece.height))
        guard let bytes=ctx.data else{return nil}
        return Data(bytes:bytes,count:stride*piece.height)
    }
}

extension NativeWindow {
    var appElement: AXUIElement { AXUIElementCreateApplication(owner) }
    var selectedFocus: AXUIElement? {
        guard let focused=Self.attribute(appElement,kAXFocusedWindowAttribute),CFEqual(focused,ax),
              let value=Self.attribute(appElement,kAXFocusedUIElementAttribute),CFGetTypeID(value)==AXUIElementGetTypeID() else{return nil}
        let element=value as! AXUIElement
        guard CFEqual(element,ax) || Self.attribute(element,kAXWindowAttribute).map({CFEqual($0,ax)})==true,
              Self.attribute(element,kAXSubroleAttribute) as? String != kAXSecureTextFieldSubrole else{return nil}
        return element
    }
    // Use the visual input path only for an actual no-value response from the
    // selected standard window. AX errors, secure controls and dialogs fail closed.
    var isCanvasTerminal:Bool {
        guard let focused=Self.attribute(appElement,kAXFocusedWindowAttribute),CFEqual(focused,ax),
              Self.attribute(ax,kAXSubroleAttribute) as? String == kAXStandardWindowSubrole,
              let children=Self.attribute(ax,kAXChildrenAttribute) as? [AXUIElement],
              !children.contains(where:{Self.attribute($0,kAXRoleAttribute) as? String == kAXSheetRole}),
              !IsSecureEventInputEnabled() else{return false}
        var value:CFTypeRef?
        return AXUIElementCopyAttributeValue(appElement,kAXFocusedUIElementAttribute as CFString,&value) == .noValue
    }

    // Some accessibility trees expose a semantic terminal input field.
    // selectedFocus already validates the AX window and excludes secure fields.
    var terminalInputFocus:AXUIElement? {
        guard let element=selectedFocus,
              Self.attribute(element,kAXRoleAttribute) as? String == kAXTextFieldRole,
              Self.attribute(element,kAXDescriptionAttribute) as? String == "Terminal input" else{return nil}
        return element
    }

    var queryFocusValid:Bool {
        guard !IsSecureEventInputEnabled(),NSRunningApplication(processIdentifier:owner)?.isActive==true,
              let focus=selectedFocus,let role=Self.attribute(focus,kAXRoleAttribute) as? String else{return false}
        return CFEqual(focus,ax) || role==kAXTextAreaRole || terminalInputFocus != nil
    }

    // Read the focused insertion line only. Reject a selection, a caret in history
    // or a caret inside existing input. The visible range limits disclosed output.
    func terminalAX() -> (line:String,visible:String)? {
        guard queryFocusValid,let focus=selectedFocus,
              Self.attribute(focus,kAXRoleAttribute) as? String == kAXTextAreaRole,
              let value=Self.attribute(focus,kAXValueAttribute) as? String else{return nil}
        let text=value as NSString
        func range(_ key:String)->NSRange? {
            guard let attr=Self.attribute(focus,key),CFGetTypeID(attr)==AXValueGetTypeID() else{return nil}
            var r=CFRange()
            guard AXValueGetValue(attr as! AXValue,.cfRange,&r),r.location>=0,r.length>=0,
                  r.location<=text.length,r.length<=text.length-r.location else{return nil}
            return NSRange(location:r.location,length:r.length)
        }
        guard let caret=range(kAXSelectedTextRangeAttribute),caret.length==0,
              let visible=range(kAXVisibleCharacterRangeAttribute),caret.location>=visible.location,
              caret.location<=NSMaxRange(visible),text.substring(from:caret.location).allSatisfy({$0.isNewline}) else{return nil}
        let shown=text.substring(with:NSRange(location:visible.location,length:caret.location-visible.location))
        let line=shown.components(separatedBy:.newlines).last ?? ""
        guard promptPrefix(line) != nil else{return nil}
        return (line,shown)
    }

    func box(_ el:AXUIElement)->CGRect? {
        var p=CGPoint.zero,s=CGSize.zero
        guard let a=Self.attribute(el,kAXPositionAttribute),let b=Self.attribute(el,kAXSizeAttribute),
              CFGetTypeID(a)==AXValueGetTypeID(),CFGetTypeID(b)==AXValueGetTypeID(),
              AXValueGetValue(a as! AXValue,.cgPoint,&p),AXValueGetValue(b as! AXValue,.cgSize,&s) else{return nil}
        return CGRect(origin:p,size:s)
    }

    // Virtual lists may have spacer groups or offscreen recycled rows. Only
    // return visible, nonoverlapping siblings stacked on the same vertical axis.
    @available(macOS 14.0, *)
    func visibleListRows(_ frame:WindowFrame)->[[String:Int]] {
        var unused:AXUIElement?
        return visibleListRows(frame,next:&unused)
    }
    @available(macOS 14.0, *)
    func visibleListRows(_ frame:WindowFrame,next:inout AXUIElement?)->[[String:Int]] {
        var result=[[String:Int]](),visited=0
        func walk(_ el:AXUIElement,_ list:CGRect?) {
            guard visited<1500,result.count<80 else{return}
            visited+=1
            let role=Self.attribute(el,kAXRoleAttribute) as? String
            let clip=role==kAXListRole ? box(el)?.intersection(frame.bounds):list
            guard let children=Self.attribute(el,kAXChildrenAttribute) as? [AXUIElement] else{return}
            if let clip,children.count>=3 {
                let groups=children.prefix(120).compactMap { child -> CGRect? in
                    guard Self.attribute(child,kAXRoleAttribute) as? String==kAXGroupRole,let r=box(child),
                          r.height>=32,r.width>2*r.height,r.height<clip.height/2,clip.contains(r.insetBy(dx:1,dy:1)) else{return nil}
                    return r
                }.sorted{$0.minY<$1.minY}
                if groups.count>=3,let first=groups.first,
                   groups.allSatisfy({abs($0.minX-first.minX)<2 && abs($0.width-first.width)<2}),
                   zip(groups,groups.dropFirst()).allSatisfy({$0.maxY<=$1.minY+1}) {
                    let sx=CGFloat(frame.image.width)/frame.bounds.width,sy=CGFloat(frame.image.height)/frame.bounds.height
                    if result.isEmpty,let last=groups.last,let i=children.firstIndex(where:{box($0)==last}),i+1<children.count {
                        let child=children[i+1]
                        if Self.attribute(child,kAXRoleAttribute) as? String==kAXGroupRole,
                           let b=box(child),abs(b.minX-last.minX)<2,abs(b.width-last.width)<2,b.minY>=last.maxY-2 {
                            next=child
                        }
                    }
                    for r in groups {result.append(["x":Int((r.minX-frame.bounds.minX)*sx),"y":Int((r.minY-frame.bounds.minY)*sy),"w":Int(r.width*sx),"h":Int(r.height*sy)])}
                    return
                }
            }
            for child in children.prefix(180){walk(child,clip)}
        }
        walk(ax,nil);return result
    }

    // Locate the detail surface alongside the selected list. Keep clipped AX text
    // private; only its geometry is used to corroborate the end of the viewport.
    @available(macOS 14.0, *)
    func readingPane(_ frame:WindowFrame,_ rows:[[String:Int]],next:inout AXUIElement?)->[String:Any]? {
        guard let row=rows.first,let rx=row["x"],let rw=row["w"] else{return nil}
        let sx=CGFloat(frame.image.width)/frame.bounds.width,sy=CGFloat(frame.image.height)/frame.bounds.height
        let left=frame.bounds.minX+CGFloat(rx)/sx,right=left+CGFloat(rw)/sx
        var pane:AXUIElement?,area:CGRect = .zero,visited=0
        func find(_ el:AXUIElement,_ depth:Int){
            guard depth<45,visited<3500 else{return};visited+=1
            if let rect=box(el),rect.width>frame.bounds.width*0.25,rect.height>frame.bounds.height*0.5,
               rect.width*rect.height>area.width*area.height,frame.bounds.contains(rect.insetBy(dx:1,dy:1)),
               (abs(rect.minX-right)<22 || abs(rect.maxX-left)<22),
               [kAXGroupRole,kAXScrollAreaRole,"AXWebArea"].contains(Self.attribute(el,kAXRoleAttribute) as? String ?? "") {
                pane=el;area=rect
            }
            if let cs=Self.attribute(el,kAXChildrenAttribute) as? [AXUIElement]{for c in cs.prefix(200){find(c,depth+1)}}
        }
        find(ax,0)
        guard let pane else{return nil}
        var tail:CGRect?,textCount=0,scanned=0,truncated=false
        var below=[AXUIElement](),visibleCount=0
        func scan(_ el:AXUIElement,_ depth:Int){
            guard scanned<6000,depth<60 else{truncated=true;return};scanned+=1
            if Self.attribute(el,kAXRoleAttribute) as? String==kAXStaticTextRole,
               let r=box(el),r.width>0,let value=Self.attribute(el,kAXValueAttribute) as? String,
               !value.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty {tail=r;textCount+=1
                if r.height>=8 && area.contains(r.insetBy(dx:1,dy:0)){visibleCount+=1}
                if r.minY>=area.maxY-2 && r.minX>=area.minX && r.minX<area.maxX && below.count<16{below.append(el)}}
            if let cs=Self.attribute(el,kAXChildrenAttribute) as? [AXUIElement]{for c in cs{scan(c,depth+1)}}
        }
        scan(pane,0)
        guard textCount>1,let tail else{return nil}
        if !below.isEmpty {
            let candidate=below[min(below.count-1,min(5,visibleCount/4))]
            var actions:CFArray?
            if AXUIElementCopyActionNames(candidate,&actions) == .success,(actions as? [String] ?? []).contains("AXScrollToVisible"){next=candidate}
        }
        return ["x":Int((area.minX-frame.bounds.minX)*sx),"y":Int((area.minY-frame.bounds.minY)*sy),
                "w":Int(area.width*sx),"h":Int(area.height*sy),"axTailVisible":!truncated && tail.height>=8 && area.contains(tail.insetBy(dx:1,dy:0))]
    }

    // Some virtualized lists expose repeated AXGroup rows rather than AXRow.
    // Recognize only a static text leaf, through passive groups, inside an AXList.
    func listText(at point:CGPoint) -> AXUIElement? {
        var hit:AXUIElement?
        guard AXUIElementCopyElementAtPosition(AXUIElementCreateSystemWide(),Float(point.x),Float(point.y),&hit) == .success,
              let leaf=hit, Self.attribute(leaf,kAXRoleAttribute) as? String == kAXStaticTextRole,
              let win=Self.attribute(leaf,kAXWindowAttribute),CFEqual(win,ax) else{return nil}
        func size(_ element:AXUIElement)->CGSize? {
            guard let a=Self.attribute(element,kAXSizeAttribute),CFGetTypeID(a)==AXValueGetTypeID() else{return nil}
            var s=CGSize.zero
            return AXValueGetValue(a as! AXValue,.cgSize,&s) ? s:nil
        }
        var node=leaf, repeated=false
        for _ in 0..<24 {
            let role=Self.attribute(node,kAXRoleAttribute) as? String
            if role==kAXListRole{return repeated ? leaf:nil}
            guard role==kAXGroupRole || CFEqual(node,leaf) else{return nil}
            var names:CFArray?
            guard AXUIElementCopyActionNames(node,&names) == .success,
                  let actions=names as? [String],actions.allSatisfy({["AXShowMenu","AXScrollToVisible"].contains($0)}),
                  let parent=Self.attribute(node,kAXParentAttribute),CFGetTypeID(parent)==AXUIElementGetTypeID() else{return nil}
            let next=parent as! AXUIElement
            if !repeated,role==kAXGroupRole,let dimensions=size(node),dimensions.width>dimensions.height*2,
               dimensions.height>=32,let children=Self.attribute(next,kAXChildrenAttribute) as? [AXUIElement] {
                var peers=0
                for peer in children.prefix(80) where Self.attribute(peer,kAXRoleAttribute) as? String==kAXGroupRole {
                    if let s=size(peer),abs(s.width-dimensions.width)<2,abs(s.height-dimensions.height)<2 {peers+=1}
                    if peers>=3 {repeated=true;break}
                }
            }
            node=next
        }
        return nil
    }

    // Some card collections expose their items as draggable buttons. Bind the
    // click to the item's exact name leaf, away from accessory buttons.
    func namedCollectionItem(_ name:String,at point:CGPoint)->AXUIElement? {
        guard !name.isEmpty else{return nil}
        func itemRole(_ element:AXUIElement)->Bool {
            let role=Self.attribute(element,kAXRoleAttribute) as? String
            return role==kAXRowRole || role=="AXListItem" ||
                (role==kAXButtonRole && Self.attribute(element,kAXRoleDescriptionAttribute) as? String=="draggable")
        }
        func hasPeer(_ item:AXUIElement)->Bool {
            guard let p=Self.attribute(item,kAXParentAttribute),CFGetTypeID(p)==AXUIElementGetTypeID() else{return false}
            let parent=p as! AXUIElement
            let peers=Self.attribute(parent,kAXChildrenAttribute) as? [AXUIElement] ?? []
            if peers.contains(where:{!CFEqual($0,item) && itemRole($0)}) {return true}
            guard peers.count==1,Self.attribute(parent,kAXRoleAttribute) as? String==kAXGroupRole,
                  let g=Self.attribute(parent,kAXParentAttribute),CFGetTypeID(g)==AXUIElementGetTypeID(),
                  let wrappers=Self.attribute(g as! AXUIElement,kAXChildrenAttribute) as? [AXUIElement] else{return false}
            return wrappers.prefix(128).contains { wrapper in
                guard !CFEqual(wrapper,parent),Self.attribute(wrapper,kAXRoleAttribute) as? String==kAXGroupRole,
                      let children=Self.attribute(wrapper,kAXChildrenAttribute) as? [AXUIElement],children.count==1 else{return false}
                return itemRole(children[0])
            }
        }
        var queue=[ax],i=0,found:AXUIElement?
        while i<queue.count && i<1000 {
            let node=queue[i];i+=1
            if itemRole(node),let rect=box(node),rect.contains(point),
               let title=Self.attribute(node,kAXTitleAttribute) as? String,
               title==name || title.hasPrefix(name+" "),
               hasPeer(node) {
                var path=[node],j=0,matched=false
                while j<path.count && j<120 {
                    let leaf=path[j];j+=1
                    guard let bounds=box(leaf),bounds.contains(point) else{continue}
                    let role=Self.attribute(leaf,kAXRoleAttribute) as? String
                    guard CFEqual(leaf,node) || role==kAXStaticTextRole || role==kAXGroupRole else{continue}
                    if !CFEqual(leaf,node),[kAXValueAttribute,kAXDescriptionAttribute,kAXTitleAttribute].contains(where:{Self.attribute(leaf,$0) as? String==name}) {matched=true}
                    path.append(contentsOf:(Self.attribute(leaf,kAXChildrenAttribute) as? [AXUIElement] ?? []).prefix(120))
                }
                if matched {
                    guard found==nil else{return nil}
                    found=node
                }
            }
            if queue.count<1000 {queue.append(contentsOf:(Self.attribute(node,kAXChildrenAttribute) as? [AXUIElement] ?? []).prefix(1000-queue.count))}
        }
        return queue.count<1000 ? found:nil
    }

    // Prefer the scroll bar belonging to the hit scroll area. A failed AX
    // dispatch is never followed by a wheel event for the same operation.
    func scrollAction(at point:CGPoint,down:Bool)->(AXUIElement,()->Bool)? {
        var hit:AXUIElement?
        guard AXUIElementCopyElementAtPosition(appElement,Float(point.x),Float(point.y),&hit) == .success else{return nil}
        for _ in 0..<16 {
            guard let element=hit,!CFEqual(element,ax),let window=Self.attribute(element,kAXWindowAttribute),CFEqual(window,ax) else{return nil}
            if Self.attribute(element,kAXRoleAttribute) as? String == kAXScrollAreaRole {
                guard let raw=Self.attribute(element,kAXVerticalScrollBarAttribute),CFGetTypeID(raw)==AXUIElementGetTypeID() else{return nil}
                let bar=raw as! AXUIElement
                guard Self.attribute(bar,kAXRoleAttribute) as? String==kAXScrollBarRole,
                      let ownerWindow=Self.attribute(bar,kAXWindowAttribute),CFEqual(ownerWindow,ax) else{return nil}
                var names:CFArray?
                guard AXUIElementCopyActionNames(bar,&names) == .success,let actions=names as? [String] else{return nil}
                for action in down ? ["AXIncrementPage","AXIncrement"] : ["AXDecrementPage","AXDecrement"] {
                    if actions.contains(action){
                        return (bar,{AXUIElementPerformAction(bar,action as CFString) == .success})
                    }
                }
                // Some AppKit scrollers expose only a normalized, writable
                // value. Bound the step by the visible fraction of the document.
                var writable=DarwinBoolean(false)
                guard AXUIElementIsAttributeSettable(bar,kAXValueAttribute as CFString,&writable) == .success,writable.boolValue,
                      let old=(Self.attribute(bar,kAXValueAttribute) as? NSNumber)?.doubleValue,(0...1).contains(old),
                      let area=box(element),area.contains(point),area.height>0,
                      let children=Self.attribute(element,kAXContentsAttribute) as? [AXUIElement],
                      children.count==1,let document=box(children[0]),document.height>area.height else{return nil}
                let range=document.height-area.height
                let minValue=Self.attribute(bar,kAXMinValueAttribute) as? NSNumber
                let maxValue=Self.attribute(bar,kAXMaxValueAttribute) as? NSNumber
                // AppKit can omit both limits. In that case confirm the
                // normalized position independently against the document.
                guard (minValue?.doubleValue==0 && maxValue?.doubleValue==1) ||
                    (minValue==nil && maxValue==nil && abs(area.minY-document.minY-old*range)<=4) else{return nil}
                let step=min(0.1,0.55*area.height/range)
                let value=max(0,min(1,old+(down ? step : -step)))
                guard value != old else{return nil}
                return (bar,{
                    guard (Self.attribute(bar,kAXValueAttribute) as? NSNumber)?.doubleValue==old else{return false}
                    return AXUIElementSetAttributeValue(bar,kAXValueAttribute as CFString,NSNumber(value:value)) == .success
                })
            }
            guard let parent=Self.attribute(element,kAXParentAttribute),CFGetTypeID(parent)==AXUIElementGetTypeID() else{return nil}
            hit=(parent as! AXUIElement)
        }
        return nil
    }

    func pointChecks(_ point:CGPoint)->[String:String] {
        var hit:AXUIElement?
        let result=AXUIElementCopyElementAtPosition(AXUIElementCreateSystemWide(),Float(point.x),Float(point.y),&hit)
        var axHit="unavailable"
        if result == .success,let hit {
            if CFEqual(hit,ax) {axHit="target"}
            else if let window=Self.attribute(hit,kAXWindowAttribute) {axHit=CFEqual(window,ax) ? "target":"other"}
        }
        // AX and Quartz use a top-left origin. AppKit uses the primary screen's bottom-left.
        // windowNumber(at:) asks which window would actually receive mouseDown, including
        // event handling across panels which are present in the compositor but ignore input.
        var mouseHit="unavailable"
        if let primary=NSScreen.screens.first {
            let position=NSPoint(x:point.x,y:primary.frame.maxY-point.y)
            let number=NSWindow.windowNumber(at:position,belowWindowWithWindowNumber:0)
            if number>0 {mouseHit=number==Int(id) ? "target":"other"}
        }
        return ["mouseWindow":mouseHit,"accessibilityWindow":axHit]
    }

    // Input goes to this process only. Also check the focused window on every dispatch.
    @available(macOS 14.0, *)
    @MainActor func dispatch(_ op:[String:String], host:pid_t, frame:WindowFrame, focus:AXUIElement?, capturedCanvas:Bool, returnGuard:(() async throws -> Bool)? = nil, listText:AXUIElement? = nil, recordHit:(([String:String])->Void)? = nil) async throws -> Bool {
        let scroll=op["action"]=="scrollDown" || op["action"]=="scrollUp"
        let mouse=scroll || ["selectListText","point","doublePoint","rightPoint","hoverPoint","dragPoint"].contains(op["action"])
        let navigation=op["action"]=="pressKey"
        let codes:[String:CGKeyCode]=["find":3,"tab":48,"pageUp":116,"pageDown":121,"up":126,"down":125,"left":123,"right":124]
        if navigation && (codes[op["key"] ?? ""] == nil || capturedCanvas || isCanvasTerminal || terminalInputFocus != nil || focus == nil){return false}
        if mouse {
            guard let target=NSRunningApplication(processIdentifier:owner),stillSelected(host) else{throw PointFailure.window}
            func ready()->Bool{
                guard target.isActive,let focused=Self.attribute(appElement,kAXFocusedWindowAttribute) else{return false}
                return CFEqual(focused,ax)
            }
            if !ready(){
                // Only return from our own approval UI. A user switching elsewhere takes precedence.
                guard NSWorkspace.shared.frontmostApplication?.processIdentifier==host,
                      target.activate(options:[]),
                      AXUIElementPerformAction(ax,kAXRaiseAction as CFString) == .success else{throw PointFailure.focus}
                for _ in 0..<30 {
                    if ready(){break}
                    let front=NSWorkspace.shared.frontmostApplication?.processIdentifier
                    guard front==host || front==owner,stillSelected(host) else{throw PointFailure.focus}
                    try await Task.sleep(nanoseconds:20_000_000)
                }
                guard ready() else{throw PointFailure.focus}
            }
        }
        guard stillSelected(host),let app=NSRunningApplication(processIdentifier:owner),
              let focused=Self.attribute(appElement,kAXFocusedWindowAttribute),CFEqual(focused,ax) else{return false}
        let text=op["value"] ?? ""
        let canvas = !mouse && capturedCanvas && (isCanvasTerminal || terminalInputFocus != nil)
        var point=CGPoint.zero,route=[CGPoint]()
        if mouse {
            guard let x=Int(op["x"] ?? ""),let y=Int(op["y"] ?? ""),x>=0,y>=0,x<frame.image.width,y<frame.image.height else{return false}
            let fresh=try await WindowFrame.capture(self)
            guard fresh.bounds==frame.bounds,let patch=frame.patch(x,y),patch==fresh.patch(x,y) else{throw PointFailure.pixels}
            point=CGPoint(x:frame.bounds.minX+(CGFloat(x)+0.5)*frame.bounds.width/CGFloat(frame.image.width),
                          y:frame.bounds.minY+(CGFloat(y)+0.5)*frame.bounds.height/CGFloat(frame.image.height))
            if op["action"]=="dragPoint" {
                guard let u=Int(op["x2"] ?? ""),let v=Int(op["y2"] ?? ""),u>=0,v>=0,u<frame.image.width,v<frame.image.height,
                      let patch2=frame.patch(u,v),patch2==fresh.patch(u,v) else{throw PointFailure.pixels}
                for step in 1...20 {
                    let dx=CGFloat(x)+CGFloat(u-x)*CGFloat(step)/20+0.5
                    let dy=CGFloat(y)+CGFloat(v-y)*CGFloat(step)/20+0.5
                    let p=CGPoint(x:frame.bounds.minX+dx*frame.bounds.width/CGFloat(frame.image.width),
                                  y:frame.bounds.minY+dy*frame.bounds.height/CGFloat(frame.image.height))
                    let hit=pointChecks(p)
                    guard hit["mouseWindow"]=="target",hit["accessibilityWindow"]=="target" else{throw PointFailure.mouseHit}
                    route.append(p)
                }
            }
        } else {
            guard navigation || op["action"]=="enter" || (op["action"]=="typeText" && !text.isEmpty && text.utf16.count<=256 &&
                !text.unicodeScalars.contains(where:{CharacterSet.controlCharacters.union(.newlines).contains($0)})),
                !IsSecureEventInputEnabled(),canvas || focus != nil else{return false}
        }
        // Do not steal a different application's active operation.
        let front=NSWorkspace.shared.frontmostApplication?.processIdentifier
        guard front==host || front==owner, app.activate(options:[]) else{return false}
        for _ in 0..<30 {if app.isActive {break};try await Task.sleep(nanoseconds:20_000_000)}
        if canvas && op["action"] != "enter" {
            guard let before=try frame.terminalPrompt() else{return false}
            let fresh=try await WindowFrame.capture(self)
            guard fresh.bounds==frame.bounds,let after=try fresh.terminalPrompt(),
                  before.line==after.line,isEmptyPrompt(after.line),abs(before.x-after.x)<0.005,abs(before.y-after.y)<0.005 else{return false}
        }
        // Capture the identity once. A later focus change must stop this operation.
        let activatedInput = canvas ? terminalInputFocus : nil
        var lastHit=[String:String]()
        func valid()->Bool{
            guard app.isActive,stillSelected(host),let w=Self.attribute(appElement,kAXFocusedWindowAttribute),CFEqual(w,ax) else{return false}
            if mouse {
                lastHit=pointChecks(point);recordHit?(lastHit)
                return lastHit["mouseWindow"]=="target" && lastHit["accessibilityWindow"]=="target"
            }
            if canvas {
                if let activatedInput {
                    guard !IsSecureEventInputEnabled(),let current=terminalInputFocus else{return false}
                    return CFEqual(activatedInput,current)
                }
                return isCanvasTerminal
            }
            guard !IsSecureEventInputEnabled(),let focus,let current=selectedFocus else{return false}
            return CFEqual(focus,current)
        }
        // Only wait while the same authorized window is active. Polling never posts input.
        for _ in 0..<10 {
            if valid(){break}
            guard app.isActive,stillSelected(host),!IsSecureEventInputEnabled() else{return false}
            if let focus,let current=selectedFocus,!CFEqual(focus,current){return false}
            try await Task.sleep(nanoseconds:40_000_000)
        }
        guard valid() else{if mouse {if lastHit.isEmpty {throw PointFailure.focus};throw lastHit["mouseWindow"]=="target" ? PointFailure.axHit : PointFailure.mouseHit};return false}
        if op["action"]=="selectListText" {
            guard let expected=listText,let current=self.listText(at:point),CFEqual(expected,current) else{throw PointFailure.axHit}
            lastHit["listItem"]="staticTextInRepeatedListRow";recordHit?(lastHit)
        }
        if op["action"]=="enter" {
            guard let returnGuard,try await returnGuard(),valid() else{return false}
        }
        var sent=false
        func post(_ event:CGEvent?)throws{
            guard let event,valid() else{throw NSError(domain:"input",code:sent ? 2:1)}
            event.flags=[];event.postToPid(owner);sent=true
        }
        typealias SetWindowLocation = @convention(c) (CGEvent, CGPoint) -> Void
        if scroll {
            if let (bar,action)=scrollAction(at:point,down:op["action"]=="scrollDown"){
                guard valid(),let win=Self.attribute(bar,kAXWindowAttribute),CFEqual(win,ax) else{return false}
                return action()
            }
            guard let symbol=dlsym(UnsafeMutableRawPointer(bitPattern:-2),"CGEventSetWindowLocation") else{throw PointFailure.unavailable}
            let delta=Int32(min(400,max(40,frame.bounds.height*0.45)))
            let event=CGEvent(scrollWheelEvent2Source:CGEventSource(stateID:.hidSystemState),units:.pixel,wheelCount:1,
                              wheel1:op["action"]=="scrollDown" ? -delta : delta,wheel2:0,wheel3:0)
            event?.location=point
            event?.setIntegerValueField(.mouseEventWindowUnderMousePointer,value:Int64(id))
            event?.setIntegerValueField(.mouseEventWindowUnderMousePointerThatCanHandleThisEvent,value:Int64(id))
            if let event {unsafeBitCast(symbol,to:SetWindowLocation.self)(event,CGPoint(x:point.x-frame.bounds.minX,y:point.y-frame.bounds.minY))}
            try post(event)
        } else if mouse {
            // PID-targeted delivery needs both screen and window-local coordinates.
            // Resolve the optional CoreGraphics symbol at runtime; never fall back to global clicks.
            guard let symbol=dlsym(UnsafeMutableRawPointer(bitPattern:-2),"CGEventSetWindowLocation") else{throw PointFailure.unavailable}
            let setLocation=unsafeBitCast(symbol,to:SetWindowLocation.self)
            let count=op["action"]=="doublePoint" ? 2:1
            for index in 1...count {
                var events:[NSEvent.EventType]=[.leftMouseDown,.leftMouseUp]
                if op["action"]=="rightPoint"{events=[.rightMouseDown,.rightMouseUp]}
                if op["action"]=="hoverPoint"{events=[.mouseMoved]}
                if !route.isEmpty{events.insert(contentsOf:Array(repeating:.leftMouseDragged,count:route.count),at:1)}
                var held=false
                defer {
                    if held,let event=CGEvent(mouseEventSource:nil,mouseType:.leftMouseUp,mouseCursorPosition:point,mouseButton:.left){
                        event.setIntegerValueField(.mouseEventWindowUnderMousePointer,value:Int64(id))
                        event.postToPid(owner)
                    }
                }
                for kind in events {
                    if kind == .leftMouseDragged {point=route.removeFirst()}
                    let location=NSPoint(x:point.x-frame.bounds.minX,y:frame.bounds.maxY-point.y)
                    let event=kind == .mouseMoved ?
                        CGEvent(mouseEventSource:CGEventSource(stateID:.hidSystemState),mouseType:.mouseMoved,mouseCursorPosition:point,mouseButton:.left) :
                        NSEvent.mouseEvent(with:kind,location:location,modifierFlags:[],
                        timestamp:ProcessInfo.processInfo.systemUptime,windowNumber:Int(id),context:nil,
                        eventNumber:0,clickCount:index,pressure:kind == .leftMouseDown ? 1:0)?.cgEvent
                    event?.location=point
                    event?.setIntegerValueField(.mouseEventWindowUnderMousePointer,value:Int64(id))
                    event?.setIntegerValueField(.mouseEventWindowUnderMousePointerThatCanHandleThisEvent,value:Int64(id))
                    if let event {setLocation(event,CGPoint(x:point.x-frame.bounds.minX,y:point.y-frame.bounds.minY))}
                    try post(event)
                    if !route.isEmpty && kind == .leftMouseDown{held=true}
                    if kind == .leftMouseUp{held=false}
                    if kind == .leftMouseDragged{try await Task.sleep(nanoseconds:10_000_000)}
                }
            }
        } else if navigation,let code=codes[op["key"] ?? ""] {
            let flags:NSEvent.ModifierFlags=op["key"]=="find" ? .command : []
            let characters:[CGKeyCode:String]=[3:"f",48:"\t",116:"\u{F72C}",121:"\u{F72D}",126:"\u{F700}",125:"\u{F701}",123:"\u{F702}",124:"\u{F703}"]
            guard let chars=characters[code] else{return false}
            func keyEvent(_ kind:NSEvent.EventType)->CGEvent? {
                NSEvent.keyEvent(with:kind,location:.zero,modifierFlags:flags,timestamp:ProcessInfo.processInfo.systemUptime,
                    windowNumber:Int(id),context:nil,characters:chars,charactersIgnoringModifiers:chars,isARepeat:false,keyCode:code)?.cgEvent
            }
            guard let down=keyEvent(.keyDown),let up=keyEvent(.keyUp),valid() else{return false}
            down.postToPid(owner);up.postToPid(owner)
        } else if op["action"]=="enter" {
            for down in [true,false]{try post(CGEvent(keyboardEventSource:nil,virtualKey:36,keyDown:down))}
        } else {
            for scalar in text.unicodeScalars {
                let units=Array(String(scalar).utf16)
                for down in [true,false] {
                    let event=CGEvent(keyboardEventSource:nil,virtualKey:0,keyDown:down)
                    event?.keyboardSetUnicodeString(stringLength:units.count,unicodeString:units)
                    try post(event)
                }
            }
        }
        // The helper exits after replying. Give asynchronous PID-targeted
        // events a delivery window; only the caller's readback proves a change.
        if navigation || scroll || op["action"]=="hoverPoint" {
            try await Task.sleep(nanoseconds:80_000_000)
        }
        return true
    }
}

enum PointFailure:String,Error {case window, focus, pixels, axHit, mouseHit, unavailable}
