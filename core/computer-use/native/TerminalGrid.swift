import Foundation
import CoreGraphics
import Vision

// Lossless reader for the supported 16-pixel monospace cell. Other rasterizations
// fall back to Vision. Each template is one glyph, independent of its column or value.
struct TerminalGrid {
    let pixels:[UInt8]
    let width:Int
    let height:Int
    private static let pitch=16, lineHeight=36, glyphHeight=32
    private static let templates:[(Character,[UInt16])] = glyphData.split(separator:"\n").map { entry in
        let bytes=Array(Data(base64Encoded:String(entry.dropFirst(2)))!)
        return (entry.first!,stride(from:0,to:bytes.count,by:2).map {UInt16(bytes[$0]) | UInt16(bytes[$0+1])<<8})
    }

    init?(_ image:CGImage){
        width=image.width;height=image.height
        guard let ctx=CGContext(data:nil,width:width,height:height,bitsPerComponent:8,bytesPerRow:width,
                                space:CGColorSpaceCreateDeviceGray(),bitmapInfo:CGImageAlphaInfo.none.rawValue) else{return nil}
        ctx.draw(image,in:CGRect(x:0,y:0,width:width,height:height))
        guard let data=ctx.data else{return nil}
        pixels=Array(UnsafeBufferPointer(start:data.assumingMemoryBound(to:UInt8.self),count:width*height))
    }

    private func cell(_ x:Int,_ y:Int)->[UInt16]{
        (0..<Self.glyphHeight).map { j in
            var bits:UInt16=0
            for i in 0..<Self.pitch where pixels[(y+j)*width+x+i]>=115 {bits |= 1<<i}
            return bits
        }
    }
    private func difference(_ lhs:[UInt16],_ rhs:[UInt16])->Int {
        zip(lhs,rhs).reduce(0){$0+($1.0 ^ $1.1).nonzeroBitCount}
    }
    private func character(_ mask:[UInt16])->Character?{
        if mask.allSatisfy({$0==0}){return " "}
        // An ambiguous shape or a partly occluded glyph invalidates the row.
        var best=Int.max,second=Int.max,winner:Character?
        for (ch,sample) in Self.templates {
            let score=difference(mask,sample)
            if score<best {second=best;best=score;winner=ch} else {second=min(second,score)}
        }
        return best<=10 && second-best>=5 ? winner : nil
    }

    func rows(header:CGRect,prompt:CGRect)->[String]?{
        let left=Int(header.minX*CGFloat(width)),top=Int((1-header.maxY)*CGFloat(height))
        guard let first=Self.templates.first(where:{$0.0=="F"}) else{return nil}
        var origin:(Int,Int)?,distance=Int.max
        for y in max(0,top-16)...max(0,top+6) where y+Self.glyphHeight<=height {
            for x in max(0,left-12)...max(0,left+20) where x+Self.pitch<=width {
                let score=difference(cell(x,y),first.1)
                if score<distance {distance=score;origin=(x,y)}
            }
        }
        guard distance<=10,let (x,y)=origin else{return nil}
        let promptY=(1-prompt.midY)*CGFloat(height)
        let count=Int(((promptY-CGFloat(y+Self.glyphHeight/2))/CGFloat(Self.lineHeight)).rounded())-1
        guard count>0,count<=100,y+count*Self.lineHeight+Self.glyphHeight<=height else{return nil}
        var rows=[String]()
        for index in 0...count {
            var words=[String](),word=""
            for col in stride(from:x,through:width-Self.pitch,by:Self.pitch){
                guard let ch=character(cell(col,y+index*Self.lineHeight)) else{return nil}
                if ch==" " {
                    if !word.isEmpty {words.append(word);word=""}
                    if words.count==(index==0 ? 7 : 6){break}
                } else {word.append(ch)}
            }
            if !word.isEmpty {words.append(word)}
            let row=words.joined(separator:" ")
            if index==0 {
                guard row=="Filesystem Size Used Avail Use% Mounted on" else{return nil}
            } else {
                guard words.count==6,row.range(of:diskRowPattern,options:.regularExpression) != nil else{return nil}
                rows.append(row)
            }
        }
        return rows
    }
}

// Individual monochrome glyph masks sampled from the approved Termius capture.
private let glyphData="""
%:AAAAAAAAAAAAAAAAAAA4APxA/uDG8cdxxznGHc4M/gB8AAB8YP5w5zjDHMMeww7nBv4AfgAAAAAAAAAAAAAAAA==
.:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAPAB8AHwAfAAwAAAAAAAAAAAAAAAA==
/:AAAAAAAAAAAAAAAAADgAOAAYABwAHAAOAA4ADgAHAAcAA4ADgAPAAcABwAHgAOAAYABwAHAAOAA4ADgAGAAAAA==
0:AAAAAAAAAAAAAAAAAACAAeAP8B94PDg4HHAccBxwnHPcc5xznHEccBxwHDg4OHg88B/gDwAAAAAAAAAAAAAAAA==
1:AAAAAAAAAAAAAAAAAAAAAMAD8APwAwADAAMAAwADAAMAAwADAAMAAwADAAMAA4AH/H/8fwAAAAAAAAAAAAAAAA==
2:AAAAAAAAAAAAAAAAAACAAfAP/B8cHAg4ADgAOAA4ABwAHAAOAAeAB8AD4AHwAHgA/H/8fwAAAAAAAAAAAAAAAA==
3:AAAAAAAAAAAAAAAAAACAAfAP/B8cPAg4ADgAOAAcwA/gB8AfADwAOABwAHAMeD48/B/wDwAAAAAAAAAAAAAAAA==
4:AAAAAAAAAAAAAAAAAAAAAAAeAB8AH4AfwB3gHfAccBw4HBwcHhz+//7/ABwAHAAcABwAHAAAAAAAAAAAAAAAAA==
5:AAAAAAAAAAAAAAAAAAAAAPg/+D84ADgAOAA4APgD+B/4PxA4AHgAcABwAHAMeD48/B/wDwAAAAAAAAAAAAAAAA==
6:AAAAAAAAAAAAAAAAAAAAB8A/8H/wMDgAOAAcABwA3B/8P3x4PHAccBxwHHA4cHg48D/gDwAAAAAAAAAAAAAAAA==
7:AAAAAAAAAAAAAAAAAAAAAPx//H8AeAA4ABwADgAOAAcAB4ADgAOAA4ADwAHAAcABwAHAAQAAAAAAAAAAAAAAAA==
8:AAAAAAAAAAAAAAAAAACAA+Af8B84ODg4ODA4OHg48B/gD/AfODwceAxwDHAccDx4+D/wHwAAAAAAAAAAAAAAAA==
9:AAAAAAAAAAAAAAAAAACAAfAP+B88PBw4HDgMcBxwHHg8fvh/8HMAcAA4ADgAPBwf/A/4BwAAAAAAAAAAAAAAAA==
A:AAAAAAAAAAAAAAAAAACAA8ADwAfAB+AG4A7gDnAMcBxwHDgc+D/4P/w/HHAccA7wDuAO4AAAAAAAAAAAAAAAAA==
F:AAAAAAAAAAAAAAAAAADwf/h/+H84ADgAOAA4ADgA+D/4P/g/OAA4ADgAOAA4ADgAOAA4AAAAAAAAAAAAAAAAAA==
G:AAAAAAAAAAAAAAAAAADAH+A/8H94MDwAHAAeAB4ADgAOfg5+Dn4ecBxwPHA4cPh48H/gHwAAAAAAAAAAAAAAAA==
K:AAAAAAAAAAAAAAAAAAAY8BxwHDgcPBweHA+cB5wD/Af8B/wOfA48HBw8HDgceBxwHPAc4AAAAAAAAAAAAAAAAA==
M:AAAAAAAAAAAAAAAAAAAccDx4PHg8eHx8fHx8fPx+/H7cdtx33HOcc5xzHHAccBxwHHAccAAAAAAAAAAAAAAAAA==
S:AAAAAAAAAAAAAAAAAADgD/A/+H84MDgAOAB4APgA8AfgHwA/AHwAeABwAHAccHx8+D/wHwAAAAAAAAAAAAAAAA==
U:AAAAAAAAAAAAAAAAAAAccBxwHHAccBxwHHAccBxwHHAccBxwHHAccBxwHHA8OHg+8B/gDwAAAAAAAAAAAAAAAA==
a:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA4A/4P3g8CDgAcAB/8H/4cTxwHHAceDx++H/wcwAAAAAAAAAAAAAAAA==
b:AAAAAAAAAAAAAAAAHAAcABwAHAAcABwA3B/8P/w8PHAccBxwHHAccBxwHHAceHw8/B/cDwAAAAAAAAAAAAAAAA==
c:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAwB/gf/h5eCA8ABwAHAAcABwAPAB4IPhw8H/AHwAAAAAAAAAAAAAAAA==
d:AAAAAAAAAAAAAAAAAHAAcABwAHAAcABw4Hfwf3h8PHgccB5wHnAOcBxwHHAceHx++H/wdwAAAAAAAAAAAAAAAA==
e:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA4A/wP3g4PHAccBxw/H/8fxwAHAA8AHgw8H/gHwAAAAAAAAAAAAAAAA==
f:AAAAAAAAAAAAAAA8AP+A/4ADgAOAAcAB+H/4f8ADwAHAAcABwAHAAcABwAHAAcABwAHAAQAAAAAAAAAAAAAAAA==
h:AAAAAAAAAAAAAAAAHAAcABwAHAAcABwAnB/cP/x8PHAccBxwHHAccBxwHHAccBxwHHAccAAAAAAAAAAAAAAAAA==
i:AAAAAAAAAAAAAAAAAA8ADwAPAAIAAAAA/Af8BwAHAAYABgAGAAYABgAGAAYABgAGAAYABgAAAAAAAAAAAAAAAA==
k:AAAAAAAAAAAAAAAAOAA4ADgAOAA4ADgAOHA4eDg8OB44D7gH+Af4D3geOBw4ODh4OPA44AAAAAAAAAAAAAAAAA==
l:AAAAAAAAAAAAAAAA/AP8A4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4ADgAOAA4BHgH8AfwAAAAAAAAAAAAAAAA==
m:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/n3+f/73nuOO447jjuOO447jjuOO447jjuOO4wAAAAAAAAAAAAAAAA==
n:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAnB/cP/x8PHAccBxwHHAccBxwHHAccBxwHHAccAAAAAAAAAAAAAAAAA==
o:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA4A/wH3g8PHgccBxwDnAOcB5wHHA8eHg88B/gDwAAAAAAAAAAAAAAAA==
p:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA3B/8P/w8PHAccBxwHHAccBxwHHAceHw8/B/cDxwAHAAcABwAHAAcAA==
r:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAMH4wf/Bn8AHwAHAAcABwAHAAcABwAHAAcABwAAAAAAAAAAAAAAAAAA==
s:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA8B/4Pzg4OAA4APgB8A/APwB8AHAIcDx4/D/wHwAAAAAAAAAAAAAAAA==
t:AAAAAAAAAAAAAAAAAAAAAMAAwADAAMAA/H/8f+AB4ADgAOAA4ADgAOAAwAHAAcBDgH+AfwAAAAAAAAAAAAAAAA==
u:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAHDAcMBwwHDAcMBwwHDAcMBwwHDgcPDw++DfwMwAAAAAAAAAAAAAAAA==
v:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADuAccBxwHDg4ODg4cBxwHGAO4A7gDsAHwAeAAwAAAAAAAAAAAAAAAA==
y:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADuAccBxwPDA4ODg4cBxwHOAM4A7AD8AHgAeAA4ADwAPAAfwAfAA8AA==
z:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA+H/4fwA8ABwADgAPgAfAA+AB8AB4ADwA/H/8fwAAAAAAAAAAAAAAAA==
"""
