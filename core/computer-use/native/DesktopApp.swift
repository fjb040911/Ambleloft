import AppKit
import Foundation
import Vision

// Resolve local application names without reading any of their windows.
func resolveDesktopApp(_ name:String) -> [String:Any]? {
    let fm=FileManager.default
    let applicationDirectories=["/Applications","/System/Applications",NSHomeDirectory()+"/Applications"]
    let roots=applicationDirectories.flatMap{[$0,$0+"/Utilities"]}
    var matches=[[String:Any]]()
    for root in roots {
        for entry in (try? fm.contentsOfDirectory(atPath:root)) ?? [] where entry.hasSuffix(".app") {
            let url=URL(fileURLWithPath:root).appendingPathComponent(entry).resolvingSymlinksInPath()
            guard let bundle=Bundle(url:url),let id=bundle.bundleIdentifier else{continue}
            var names=[entry.replacingOccurrences(of:".app",with:""),id]
            func add(_ info:[String:Any]?) {
                for key in ["CFBundleName","CFBundleDisplayName"] {if let n=info?[key] as? String,!n.isEmpty {names.append(n)}}
            }
            names.append((fm.displayName(atPath:url.path) as NSString).deletingPathExtension)
            add(bundle.infoDictionary);add(bundle.localizedInfoDictionary)
            for lang in bundle.localizations {
                if let path=bundle.path(forResource:"InfoPlist",ofType:"strings",inDirectory:nil,forLocalization:lang){
                    add(NSDictionary(contentsOfFile:path) as? [String:Any])
                }
            }
            func normalized(_ s:String)->String {
                s.precomposedStringWithCompatibilityMapping.lowercased().components(separatedBy:CharacterSet.whitespacesAndNewlines.union(CharacterSet(charactersIn:"()"))).joined()
            }
            if !normalized(name).isEmpty,names.contains(where:{normalized($0)==normalized(name)}){

                matches.append(["id":id,"path":url.path,"names":Array(Set(names)).sorted()])
            }
        }
    }
    return matches.count==1 ? matches[0] : nil
}

func appWindows(_ path:String, restoreMinimized:Bool) -> [String:Any] {
    let pids=Set(NSWorkspace.shared.runningApplications.filter{$0.bundleURL?.resolvingSymlinksInPath().path==path}.map{$0.processIdentifier})
    let list=CGWindowListCopyWindowInfo([.optionOnScreenOnly,.excludeDesktopElements],kCGNullWindowID) as? [[String:Any]] ?? []
    let windows:[[String:Any]]=list.compactMap { row in
        guard let pid=row[kCGWindowOwnerPID as String] as? pid_t,pids.contains(pid),
              row[kCGWindowLayer as String] as? Int==0,let id=row[kCGWindowNumber as String] as? Int,
              let title=row[kCGWindowName as String] as? String,!title.isEmpty else{return nil}
        var result:[String:Any]=["id":id,"pid":pid,"name":title,"foreground":false]
        if let focused=NativeWindow.attribute(AXUIElementCreateApplication(pid),kAXFocusedWindowAttribute),
           let window=NativeWindow(CGWindowID(id),host:getpid(),expected:title),CFEqual(focused,window.ax){
            result["focused"]=true
            result["foreground"]=NSWorkspace.shared.frontmostApplication?.processIdentifier==pid
            if let children=NativeWindow.attribute(window.ax,kAXChildrenAttribute) as? [AXUIElement] {
                result["hasSheet"]=children.contains{NativeWindow.attribute($0,kAXRoleAttribute) as? String==kAXSheetRole}
            }
        }
        return result
    }
    if !windows.isEmpty {return ["windows":windows]}
    var reason = pids.isEmpty ? "notRunning" : "noVisibleWindow"
    if !CGPreflightScreenCaptureAccess() {reason="screenPermission"}
    else if !AXIsProcessTrusted() {reason="accessibilityPermission"}
    else if restoreMinimized, pids.count==1, let pid=pids.first,
            NSWorkspace.shared.frontmostApplication?.processIdentifier==pid {
        let application=AXUIElementCreateApplication(pid)
        var value:CFTypeRef?
        if AXUIElementCopyAttributeValue(application,kAXWindowsAttribute as CFString,&value) == .success,
           let candidates=value as? [AXUIElement], candidates.count==1,
           let window=candidates.first {
            var minimized:CFTypeRef?
            if AXUIElementCopyAttributeValue(window,kAXMinimizedAttribute as CFString,&minimized) == .success,
               (minimized as? NSNumber)?.boolValue == true,
               AXUIElementSetAttributeValue(window,kAXMinimizedAttribute as CFString,kCFBooleanFalse) == .success {
                reason="restoringMinimized"
            }
        }
    }
    return ["windows":windows,"reason":reason]
}

func windowWords(_ data:Data) throws -> [[String:Any]] {
    guard let image=NSBitmapImageRep(data:data)?.cgImage else{return []}
    let request=VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.recognitionLanguages=["zh-Hans","en-US"]
    try VNImageRequestHandler(cgImage:image).perform([request])
    let raster=NSBitmapImageRep(cgImage:image)
    // A small isolated colour dot beside a text line is visible context (e.g. a status
    // marker). Expose its shape, never infer application-specific read/unread state.
    func hasMarker(_ rect:CGRect)->Bool {
        let left=Int(rect.minX),mid=Int(rect.midY),h=max(5,Int(rect.height))
        let x0=max(0,left-2*h),x1=min(image.width,left+h),y0=max(0,mid-h),y1=min(image.height,mid+h+1)
        guard x1>x0,y1>y0 else{return false}
        var pixels=Set<Int>()
        for y in y0..<y1 {for x in x0..<x1 {
            guard let c=raster.colorAt(x:x,y:y)?.usingColorSpace(.sRGB) else{continue}
            let hi=max(c.redComponent,c.greenComponent,c.blueComponent),lo=min(c.redComponent,c.greenComponent,c.blueComponent)
            if hi-lo>0.45 && hi>0.55 {pixels.insert(y*image.width+x)}
        }}
        while let seed=pixels.first {
            var queue=[seed],i=0,l=seed%image.width,r=l,t=seed/image.width,b=t
            pixels.remove(seed)
            while i<queue.count {
                let v=queue[i];i+=1
                l=min(l,v%image.width);r=max(r,v%image.width);t=min(t,v/image.width);b=max(b,v/image.width)
                for n in [v-1,v+1,v-image.width,v+image.width] where pixels.remove(n) != nil {queue.append(n)}
            }
            let w=r-l+1,height=b-t+1
            if l>x0,r<x1-1,t>y0,b<y1-1,w>=3,height>=3,w<=h,height<=h,
               abs(w-height)<=max(1,h/5),queue.count*2>=w*height{return true}
        }
        return false
    }
    return (request.results ?? []).prefix(240).compactMap { box in
        guard let label=box.topCandidates(1).first?.string,!label.isEmpty else{return nil}
        let rect=CGRect(x:box.boundingBox.minX*CGFloat(image.width),y:(1-box.boundingBox.maxY)*CGFloat(image.height),
                        width:box.boundingBox.width*CGFloat(image.width),height:box.boundingBox.height*CGFloat(image.height))
        var item:[String:Any]=["label":String(label.prefix(500)),"x":Int(rect.midX),"y":Int(rect.midY),"width":Int(ceil(rect.width)),"height":Int(ceil(rect.height))]
        if hasMarker(rect){item["marker"]="colored dot on left"}
        return item
    }
}
