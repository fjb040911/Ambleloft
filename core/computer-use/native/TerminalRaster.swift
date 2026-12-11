import AppKit
import Vision

// A per-frame consensus for fixed-pitch text. No fonts, labels or calibration
// survive the observation. Proportional/unreliable layouts use the ordinary OCR path.
fileprivate struct InkShape:Hashable {
    let width:Int
    let height:Int
    let baselineOffset:Int
    let pixels:Data
}

private struct InkLine {
    let band:Range<Int>
    let cells:[InkShape?]
}

private func spans(_ limit:Int,_ occupied:(Int)->Bool)->[Range<Int>] {
    var start:Int?,result=[Range<Int>]()
    for i in 0...limit {
        if i<limit && occupied(i) {
            if start==nil {start=i}
        } else if let left=start {
            result.append(left..<i)
            start=nil
        }
    }
    return result
}

private struct TerminalRaster {
    let width:Int
    let height:Int
    let ink:[UInt8]

    init?(_ image:CGImage) {
        let w=image.width,h=image.height
        guard w>32,h>16,w<=6000,h<=4000 else{return nil}
        var bytes=[UInt8](repeating:0,count:w*h)
        let drawn=bytes.withUnsafeMutableBytes { raw -> Bool in
            guard let ctx=CGContext(data:raw.baseAddress,width:w,height:h,bitsPerComponent:8,bytesPerRow:w,
                  space:CGColorSpaceCreateDeviceGray(),bitmapInfo:CGImageAlphaInfo.none.rawValue) else{return false}
            ctx.draw(image,in:CGRect(x:0,y:0,width:w,height:h));return true
        }
        guard drawn else{return nil}
        var histogram=[Int](repeating:0,count:256)
        for byte in bytes {histogram[Int(byte)]+=1}
        guard let background=histogram.indices.max(by:{histogram[$0]<histogram[$1]}) else{return nil}
        width=w;height=h;ink=bytes.map{abs(Int($0)-background)>70 ? 1:0}
    }

    func layout()->(pitch:Int,phase:Int,bands:[Range<Int>])? {
        let bands=spans(height){y in ink[(y*width)..<((y+1)*width)].contains(1)}
        let text=bands.filter{(3...80).contains($0.count)}
        var histogram=[Int](repeating:0,count:65),columns=[Int](repeating:0,count:width)
        for band in text {
            var counts=[Int](repeating:0,count:width)
            for y in band {for x in 0..<width where ink[y*width+x]>0 {counts[x]+=1;columns[x]+=1}}
            var previous:Int?
            for block in spans(width,{counts[$0]>0}) {
                let center=(block.lowerBound+block.upperBound)/2
                if let previous,(5..<histogram.count).contains(center-previous){histogram[center-previous]+=1}
                previous=center
            }
        }
        guard let pitch=histogram.indices.max(by:{histogram[$0]<histogram[$1]}),histogram[pitch]>=24 else{return nil}
        var cuts=[Int](repeating:0,count:pitch)
        for (x,count) in columns.enumerated(){cuts[x%pitch]+=count}
        guard let phase=cuts.indices.min(by:{cuts[$0]<cuts[$1]}),
              cuts[phase]*4<(cuts.max() ?? 0) else{return nil}
        // Overlays in another column can join several baselines into one ink band.
        // Recover the row spacing from repeated clean bands. Preserve unusual bands
        // rather than silently losing their rows.
        var heights=[Int:Int]()
        for (a,b) in zip(text,text.dropFirst()) {
            let step=b.lowerBound-a.lowerBound
            if step>a.count,step<pitch*4 {heights[step,default:0]+=1}
        }
        guard let step=heights.keys.max(by:{heights[$0]!<heights[$1]!}),heights[step]!>=4 else{return nil}
        var starts=[Int:Int]()
        for b in text where b.count<step {starts[b.lowerBound%step,default:0]+=1}
        guard let top=starts.keys.sorted().max(by:{starts[$0]!<starts[$1]!}) else{return nil}
        let offset=(top+step-max(1,(step-pitch)/6))%step
        let slots=stride(from:offset-step,to:height,by:step).map{max(0,$0)..<min(height,$0+step)}
        let occupied=bands.flatMap{band -> [Range<Int>] in
            if band.count<=step+2{return [band]}
            return slots.compactMap{slot in
                let intersection=slot.clamped(to:band)
                return intersection.isEmpty ? nil:intersection
            }
        }
        return (pitch,phase,occupied)
    }

    func line(_ band:Range<Int>,_ pitch:Int,_ phase:Int)->InkLine {
        func belongs(_ x:Int,_ y:Int)->Bool {
            guard ink[y*width+x]>0 else{return false}
            if x>0,(x-phase)%pitch==0,ink[y*width+x-1]>0 {
                let lo=max(band.lowerBound,y-1),hi=min(band.upperBound-1,y+1)
                if !(lo...hi).contains(where:{ink[$0*width+x+1]>0}) {return false}
            }
            return true
        }
        var rects=[(Int,Int,Int,Int)?](),bottoms=[Int:Int]()
        for x in stride(from:phase,through:width-pitch,by:pitch) {
            var l=pitch,r = -1,t=band.upperBound,b = -1
            for y in band {for dx in 0..<pitch where belongs(x+dx,y) {
                l=min(l,dx);r=max(r,dx);t=min(t,y);b=max(b,y)
            }}
            // Overhang from the preceding cell can touch one boundary column.
            if r<0 || (r==0 && x>0 && (t...b).allSatisfy({ink[$0*width+x]==0 || ink[$0*width+x-1]>0})) {
                rects.append(nil)
            } else {
                rects.append((x+l,x+r,t,b));bottoms[b,default:0]+=1
            }
        }
        let baseline=bottoms.keys.sorted().max(by:{bottoms[$0]!<bottoms[$1]!}) ?? band.upperBound
        let cells:[InkShape?]=rects.map{rect in
            guard let (l,r,t,b)=rect else{return nil}
            var pattern=Data()
            for y in t...b {for x in l...r {pattern.append(belongs(x,y) ? 1:0)}}
            return InkShape(width:r-l+1,height:b-t+1,baselineOffset:(b-t+1)*2<pitch ? b-baseline:0,pixels:pattern)
        }
        return InkLine(band:band,cells:cells)
    }
}

struct TerminalPage {
    let lines:[String]
    fileprivate let labels:[InkShape:Character]
    fileprivate let cells:[[InkShape?]]
    fileprivate let pitch:Int
    fileprivate let phase:Int
    // The grid describes only observed ink. Ambiguous cells retain a visible marker.
    static func read(_ image:CGImage)throws->TerminalPage? {
        guard let raster=TerminalRaster(image),let (pitch,phase,bands)=raster.layout() else{return nil}
        let rows=bands.map{raster.line($0,pitch,phase)}
        var votes=[InkShape:[Character:Int]]()
        for level in [VNRequestTextRecognitionLevel.fast,.accurate] {
            let request=VNRecognizeTextRequest()
            request.recognitionLevel=level;request.recognitionLanguages=["en-US"]
            request.usesLanguageCorrection=false;request.minimumTextHeight=0.003
            try VNImageRequestHandler(cgImage:image).perform([request])
            for observation in request.results ?? [] {
                guard let label=observation.topCandidates(1).first?.string else{continue}
                let glyphs=label.filter{!$0.isWhitespace},box=observation.boundingBox
                let y=Int((1-box.midY)*CGFloat(image.height))
                guard let row=rows.first(where:{$0.band.contains(y)}) else{continue}
                let left=box.minX*CGFloat(image.width)-0.2*CGFloat(pitch)
                let right=box.maxX*CGFloat(image.width)+0.2*CGFloat(pitch)
                let shapes=row.cells.enumerated().compactMap{i,cell -> InkShape? in
                    let center=CGFloat(phase)+CGFloat(pitch)*(CGFloat(i)+0.5)
                    return center>=left && center<=right ? cell:nil
                }
                guard !shapes.isEmpty,shapes.count==glyphs.count else{continue}
                for (shape,letter) in zip(shapes,glyphs){votes[shape,default:[:]][letter,default:0]+=1}
            }
        }
        let labels=votes.mapValues{counts -> Character in
            let ranked=counts.sorted{$0.value>$1.value}
            guard let first=ranked.first,first.value>=2,
                  ranked.count==1 || first.value>=2*ranked[1].value else{return "�"}
            return first.key
        }
        let lines=rows.map{row in
            let text=String(row.cells.map{cell -> Character in
                guard let cell else{return " "}
                return labels[cell] ?? "�"
            })
            return text.split(separator:" ").joined(separator:" ")
        }
        return TerminalPage(lines:lines,labels:labels,cells:rows.map(\.cells),
                            pitch:pitch,phase:phase)
    }
}

@available(macOS 14.0,*)
extension TerminalPage {
    // Independently verified pre-Return pixels, cropped before the caret. Match
    // every cell and require empty space after the echo on the submitted line.
    fileprivate func echoAnchor(caret:CGFloat)->[InkShape?]? {
        guard let row=cells.last else{return nil}
        let end=min(row.count,Int((caret-CGFloat(phase))/CGFloat(pitch)+0.5))
        guard end>0 else{return nil}
        var anchor=Array(row[..<end])
        while anchor.last.map({$0==nil})==true{anchor.removeLast()}
        return anchor.isEmpty ? nil:anchor
    }

    fileprivate func joined(above:TerminalPage)->TerminalPage? {
        guard above.pitch==pitch,above.phase==phase else{return nil}
        // Titles and toolbars do not scroll. Accept only a unique translation
        // with at least three distinct identical terminal rows in a sequence.
        let keys=cells.map(\.hashValue),upper=above.cells.map(\.hashValue)
        var shifts=Set<Int>()
        for lo in keys.indices where lo+2<keys.count {
            for hi in upper.indices where hi>lo && hi+2<upper.count && keys[lo]==upper[hi] {
                if Set(keys[lo...lo+2]).count==3 && cells[lo...lo+2].elementsEqual(above.cells[hi...hi+2]){
                    shifts.insert(hi-lo)
                }
            }
        }
        guard shifts.count==1,let shift=shifts.first else{return nil}
        // Splice at the longest matching span, beyond any partially clipped top row.
        var start=0,count=0,bestStart=0,bestCount=0
        for i in 0..<min(cells.count,upper.count-shift) {
            if cells[i]==above.cells[i+shift] {
                if count==0{start=i};count+=1
                if count>bestCount{bestStart=start;bestCount=count}
            } else {count=0}
        }
        guard bestCount>=3 else{return nil}
        let split=shift+bestStart
        let shared=labels.merging(above.labels){left,right in
            if left=="�"{return right}
            if right=="�" || left==right{return left}
            return "�"
        }
        let shapes=Array(above.cells[..<split])+Array(cells[bestStart...])
        let texts=shapes.map{row in
            String(row.map{cell -> Character in cell.map{shared[$0] ?? "�"} ?? " "}).split(separator:" ").joined(separator:" ")
        }
        return TerminalPage(lines:texts,labels:shared,cells:shapes,pitch:pitch,phase:phase)
    }

    fileprivate func result(after anchor:[InkShape?])->[String:Any]? {
        guard cells.count>=2,let start=cells.dropLast().lastIndex(where:{row in
            row.starts(with:anchor) && row.dropFirst(anchor.count).allSatisfy{$0==nil}
        }) else{return nil}
        let rows=Array(lines[(start+1)..<(lines.count-1)])
        guard !rows.contains(where:{promptPrefix($0) != nil}) else{return nil}
        let uncertain=rows.indices.filter{rows[$0].contains("�")}.map{$0+1}
        return ["complete":uncertain.isEmpty,"extentVerified":true,"source":"windowOCR","lines":rows,"uncertainRows":uncertain]
    }
}

// Read scrollback only after Enter, and only in the same active window. A fresh
// capture and mouse/AX hit test precede each scroll. Never replay the input.
@available(macOS 14.0,*)
@MainActor func terminalScrollback(window:NativeWindow,host:pid_t,frame:WindowFrame,
                                   input:WindowFrame,caret:CGFloat,promptY:CGFloat) async throws -> [String:Any]? {
    guard input.bounds==frame.bounds,let reference=try TerminalPage.read(input.image),
          let anchor=reference.echoAnchor(caret:caret),var page=try TerminalPage.read(frame.image),
          reference.pitch==page.pitch,reference.phase==page.phase else{return nil}
    let keys=CGEventSource.counterForEventType(.hidSystemState,eventType:.keyDown)
    let clicks=CGEventSource.counterForEventType(.hidSystemState,eventType:.leftMouseDown)
    func active()->Bool {
        window.queryFocusValid && window.stillSelected(host) &&
        CGEventSource.counterForEventType(.hidSystemState,eventType:.keyDown)==keys &&
        CGEventSource.counterForEventType(.hidSystemState,eventType:.leftMouseDown)==clicks
    }
    func scroll(_ action:String) async throws ->Bool {
        guard active() else{return false}
        let screen=try await WindowFrame.capture(window)
        guard screen.bounds==frame.bounds,active() else{return false}
        let x=min(screen.image.width-1,max(1,Int(caret/CGFloat(input.image.width)*CGFloat(screen.image.width))))
        let y=min(screen.image.height-1,max(1,Int((1-promptY)*CGFloat(screen.image.height)*0.55)))
        let moved=try await window.dispatch(["action":action,"x":String(x),"y":String(y)],host:host,
                        frame:screen,focus:nil,capturedCanvas:false)
        try await Task.sleep(nanoseconds:220_000_000)
        return moved
    }
    var moves=0,result=page.result(after:anchor)
    while active(),result==nil,moves<6 {
        guard (try? await scroll("scrollUp"))==true else{break}
        moves+=1
        guard active(),let fresh=try? await WindowFrame.capture(window,detail:true),fresh.bounds==frame.bounds,
              let upper=try? TerminalPage.read(fresh.image),let merged=page.joined(above:upper) else{break}
        page=merged;result=page.result(after:anchor)
    }
    for _ in 0..<moves {if (try? await scroll("scrollDown")) != true {break}}
    if result==nil,active(){
        result=try await readExpandedTerminal(window:window,frame:frame,reference:reference,anchor:anchor,bottom:page,active:active)
    }
    return active() ? result:nil
}

@available(macOS 14.0,*)
@MainActor private func readExpandedTerminal(window:NativeWindow,frame:WindowFrame,reference:TerminalPage,
                                            anchor:[InkShape?],bottom:TerminalPage,active:()->Bool) async throws -> [String:Any]? {
    // Some canvas views ignore window-directed wheel events. Grow only vertically
    // within the current display; keep the same columns and restore the original size.
    let bounds=frame.bounds
    guard active(),let main=NSScreen.screens.first,
          let screen=NSScreen.screens.map({s in
              CGRect(x:s.visibleFrame.minX,y:main.frame.maxY-s.visibleFrame.maxY,
                     width:s.visibleFrame.width,height:s.visibleFrame.height)
          }).first(where:{$0.contains(bounds)}),
          let actual=window.box(window.ax),actual.equalTo(bounds) else{return nil}
    var settable=DarwinBoolean(false)
    guard AXUIElementIsAttributeSettable(window.ax,kAXSizeAttribute as CFString,&settable) == .success,settable.boolValue else{return nil}
    var size=CGSize(width:bounds.width,height:min(floor(screen.maxY-bounds.minY)-2,bounds.height+ceil(bounds.height*0.35)))
    guard size.height-bounds.height>=48 else{return nil}
    guard let target=AXValueCreate(.cgSize,&size),active(),
          AXUIElementSetAttributeValue(window.ax,kAXSizeAttribute as CFString,target) == .success else{return nil}
    // The window manager may round the requested height to a character row.
    guard let applied=window.box(window.ax),applied.origin==bounds.origin,applied.width==bounds.width,
          applied.height>bounds.height,applied.height<=size.height+2 else{return nil}
    defer {
        if active(),window.box(window.ax)?.equalTo(applied)==true {
            var old=bounds.size
            if let value=AXValueCreate(.cgSize,&old){AXUIElementSetAttributeValue(window.ax,kAXSizeAttribute as CFString,value)}
        }
    }
    for wait in [250,400] {
        try await Task.sleep(nanoseconds:UInt64(wait)*1_000_000)
        guard active(),let fresh=try? await WindowFrame.capture(window,detail:true),
              fresh.bounds.equalTo(applied) else{return nil}
        guard let page=try? TerminalPage.read(fresh.image),page.pitch==reference.pitch,page.phase==reference.phase else{continue}
        if let last=try? fresh.terminalPrompt(),isEmptyPrompt(last.line),let result=page.result(after:anchor){return result}
        if let result=bottom.joined(above:page)?.result(after:anchor){return result}
    }
    return nil
}

@available(macOS 14.0,*)
func retainedOutput(input:WindowFrame,output:WindowFrame,command:String)throws->[String:Any]? {
    guard let before=try input.terminalPrompt(),let prefix=promptPrefix(before.line),
          before.line[prefix.upperBound...].trimmingCharacters(in:.whitespaces)==command,
          let after=try output.terminalPrompt(),after.line==String(before.line[prefix]),
          let reference=try TerminalPage.read(input.image),let anchor=reference.echoAnchor(caret:before.caret),
          let page=try TerminalPage.read(output.image),page.pitch==reference.pitch,page.phase==reference.phase else{return nil}
    return page.result(after:anchor)
}

// A retained suffix must contain the same returned prompt as the verified input.
// Only a unique overlap can attach a newly observed earlier viewport to it.
@available(macOS 14.0,*)
struct QueryReadback {
    fileprivate let anchor:[InkShape?]
    fileprivate var bottom:TerminalPage
    init?(input:WindowFrame,caret:CGFloat,returned:WindowFrame)throws {
        guard let reference=try TerminalPage.read(input.image),let anchor=reference.echoAnchor(caret:caret),
              let bottom=try TerminalPage.read(returned.image),reference.pitch==bottom.pitch,reference.phase==bottom.phase else{return nil}
        self.anchor=anchor;self.bottom=bottom
    }
    mutating func observe(_ image:CGImage)throws->[String:Any]? {
        guard let next=try TerminalPage.read(image),let merged=bottom.joined(above:next) else{return nil}
        bottom=merged
        return merged.result(after:anchor)
    }
}
