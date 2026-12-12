import AppKit

// Rasterize real monospace glyphs and an independent cursor cell for Vision.
@main struct TerminalCursorRegression {
    @MainActor static func main() throws {
        guard #available(macOS 14,*) else {return}
        // Optional SCK frames allow replaying the exact empty and populated rows.
        for pair in stride(from:1,to:CommandLine.arguments.count,by:2) {
            guard pair+1<CommandLine.arguments.count,
                  let bitmap=NSBitmapImageRep(data:try Data(contentsOf:URL(fileURLWithPath:CommandLine.arguments[pair]))),let image=bitmap.cgImage else{exit(2)}
            let frame=WindowFrame(image:image,bounds:CGRect(x:0,y:0,width:image.width,height:image.height))
            let row=try frame.terminalPrompt()?.line ?? ""
            guard let end=row.firstIndex(of:"#"),
                  row[row.index(after:end)...].trimmingCharacters(in:.whitespaces)==CommandLine.arguments[pair+1] else{
                print("FAIL saved frame",row);exit(1)
            }
            print("PASS saved terminal input",String(reflecting:CommandLine.arguments[pair+1]))
        }
        for command in ["","df -h","|","]","echo ok|","echo ok]","echo ok]]","echo ok|]"] {
            let size=NSSize(width:940,height:340)
            let bitmap=NSBitmapImageRep(bitmapDataPlanes:nil,pixelsWide:940,pixelsHigh:340,bitsPerSample:8,
                samplesPerPixel:4,hasAlpha:true,isPlanar:false,colorSpaceName:.deviceRGB,bytesPerRow:0,bitsPerPixel:0)!
            NSGraphicsContext.saveGraphicsState()
            NSGraphicsContext.current=NSGraphicsContext(bitmapImageRep:bitmap)
            NSColor.black.setFill();NSRect(origin:.zero,size:size).fill()
            let line="user@host:~# "+command
            let font=NSFont.monospacedSystemFont(ofSize:18,weight:.regular)
            let attr:[NSAttributedString.Key:Any]=[.font:font,.foregroundColor:NSColor.white]
            (line as NSString).draw(at:NSPoint(x:8,y:16),withAttributes:attr)
            let end=8+(line as NSString).size(withAttributes:attr).width
            NSColor.orange.setStroke();NSBezierPath(rect:NSRect(x:ceil(end)+1,y:19,width:9,height:18)).stroke()
            NSGraphicsContext.restoreGraphicsState()
            let frame=WindowFrame(image:bitmap.cgImage!,bounds:NSRect(origin:.zero,size:size))
            let result=try frame.terminalPrompt()?.line
            if result==nil && ["|","]"].contains(command) {
                print("PASS unreadable standalone glyph refused",command);continue
            }
            guard let result,let marker=result.firstIndex(of:"#"),
                  result[result.index(after:marker)...].trimmingCharacters(in:.whitespaces)==command else{
                print("FAIL expected",command,"read",result ?? "<none>");exit(1)
            }
            print("PASS read",command)
        }
    }
}
