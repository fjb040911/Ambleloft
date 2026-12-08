import AppKit
import ApplicationServices
import Foundation
import ScreenCaptureKit
import Vision

// Read only the host-selected process and window. Return capability evidence, never pixels or titles.
@main struct WindowProbe {
    @MainActor static func main() async {
        let args=CommandLine.arguments
        if args.count==3 && args[1]=="resolve-app" {guard let result=resolveDesktopApp(args[2]) else{exit(3)};reply(result);return}
        if args.count==3 && ["app-windows","restore-app-window"].contains(args[1]) {reply(appWindows(args[2],restoreMinimized:args[1]=="restore-app-window"));return}
        if args.count==2 && args[1]=="window-words" {
            guard let words=try? windowWords(FileHandle.standardInput.readDataToEndOfFile()) else{exit(3)}
            reply(["words":words]);return
        }
        // Offline pixel analysis. This mode never reads an OS window or sends input.
        if args.count==4 && args[1]=="read-query-frames" {
            guard #available(macOS 14.0,*),
                  let data=try? Data(contentsOf:URL(fileURLWithPath:args[2])),let input=NSBitmapImageRep(data:data)?.cgImage,
                  let output=NSBitmapImageRep(data:FileHandle.standardInput.readDataToEndOfFile())?.cgImage,
                  let receipt=try? retainedOutput(input:WindowFrame(image:input,bounds:.zero),
                      output:WindowFrame(image:output,bounds:.zero),command:args[3]) else{exit(3)}
            reply(receipt);return
        }
        if args.count==2 && args[1]=="read-terminal-page" {
            guard let image=NSBitmapImageRep(data:FileHandle.standardInput.readDataToEndOfFile())?.cgImage,
                  let page=try? TerminalPage.read(image) else{exit(3)}
            reply(["lines":page.lines]);return
        }
        if args.count==2 && args[1]=="read-terminal-lines" {
            guard let rep=NSBitmapImageRep(data:FileHandle.standardInput.readDataToEndOfFile()),
                  let image=rep.cgImage,let lines=try? terminalLines(image) else{exit(3)}
            reply(["lines":lines,"alternate":(try? alternativeTerminalLines(image)) ?? []]);return
        }
        if args.count==3 && args[1]=="read-query-png" {
            guard #available(macOS 14.0,*),
                  let image=NSBitmapImageRep(data:FileHandle.standardInput.readDataToEndOfFile())?.cgImage,
                  let end=try? WindowFrame(image:image,bounds:.zero).terminalPrompt(),isEmptyPrompt(end.line),
                  let first=try? terminalLines(image),let second=try? alternativeTerminalLines(image),
                  let rows=ocrQueryRows(first,second,command:args[2],prompt:end.line,last:end.line) else{exit(3)}
            reply(["lines":rows]);return
        }
        if CommandLine.arguments.count == 3, CommandLine.arguments[1] == "read-prompt-png" {
            guard #available(macOS 14.0,*), let width=Int(CommandLine.arguments[2]),
                  let rep=NSBitmapImageRep(data:FileHandle.standardInput.readDataToEndOfFile()),
                  let image=rep.cgImage, width>16, width<=image.width else {exit(2)}
            let region=CGRect(x:(image.width-width)/2+2,y:0,width:width-4,height:image.height)
            guard let crop=image.cropping(to:region),
                  let row=try? WindowFrame(image:crop,bounds:region).terminalPrompt() else {exit(3)}
            let receipt:[String:Any]=["line":row.line,"y":row.y,"caret":row.caret]
            FileHandle.standardOutput.write(try! JSONSerialization.data(withJSONObject:receipt))
            return
        }
        if (args.count==4 || (args.count==5 && args[4]=="--host-capture")), args[1]=="session",
           let id=UInt32(CommandLine.arguments[2]),let host=Int32(CommandLine.arguments[3]) {
            _ = NSApplication.shared
            _ = NSScreen.screens
            await nativeSession(id,host:host);return
        }
        guard (args.count==3 || (args.count==4 && args[3]=="--ax-only")),
              let pid = Int32(CommandLine.arguments[1]),
              let windowID = UInt32(CommandLine.arguments[2]) else { exit(2) }
        _ = NSApplication.shared
        _ = NSScreen.screens
        var ax = "permission-required"
        var capture = "permission-required"
        if AXIsProcessTrusted() {
            let app = AXUIElementCreateApplication(pid)
            AXUIElementSetMessagingTimeout(app, 1.5)
            var role: CFTypeRef?
            let result = AXUIElementCopyAttributeValue(app, kAXRoleAttribute as CFString, &role)
            ax = result == .success ? (role as? String ?? "unavailable") : "unavailable"
        }
        if #available(macOS 14.0, *), !args.contains("--ax-only"), CGPreflightScreenCaptureAccess() {
            do {
                let content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: true)
                guard let window = content.windows.first(where: { $0.windowID == windowID && $0.owningApplication?.processID == pid }) else { throw NSError(domain: "window", code: 1) }
                let config = SCStreamConfiguration()
                config.width = 160
                config.height = 100
                config.showsCursor = false
                let image = try await SCScreenshotManager.captureImage(contentFilter: SCContentFilter(desktopIndependentWindow: window), configuration: config)
                capture = "\(image.width)×\(image.height)"
            } catch { capture = "unavailable" }
        }
        let data = try! JSONSerialization.data(withJSONObject: ["accessibility": ax, "capture": capture])
        FileHandle.standardOutput.write(data)
    }
}

func terminalLines(_ image:CGImage) throws -> [String] {
    let request=VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.usesLanguageCorrection=false
    request.minimumTextHeight=0.004
    try VNImageRequestHandler(cgImage:image).perform([request])
    let observations=(request.results ?? []).sorted{$0.boundingBox.midY>$1.boundingBox.midY}
    var lines=[[VNRecognizedTextObservation]]()
    for box in observations {
        if let first=lines.last?.first, abs(first.boundingBox.midY-box.boundingBox.midY)<box.boundingBox.height*0.5 {
            lines[lines.count-1].append(box)
        } else {lines.append([box])}
    }
    let text=lines.map{$0.sorted{$0.boundingBox.minX<$1.boundingBox.minX}.compactMap{$0.topCandidates(1).first?.string}.joined(separator:" ")}
    return text
}

// Only disclose rows bracketed by the actual submitted input and its returned prompt.
func queryRows(_ lines:[String],command:String,prompt:String)->[String]? {
    func trim(_ s:String)->String{s.trimmingCharacters(in:.whitespaces)}
    let prefix=trim(prompt)
    guard isEmptyPrompt(prefix),let end=lines.lastIndex(where:{!trim($0).isEmpty}),
          trim(lines[end])==prefix,
          let start=lines[..<end].lastIndex(where:{line in
              guard let p=promptPrefix(line),String(line[p])==prefix else{return false}
              let tail=String(line[p.upperBound...])
              return tail==command || tail==" "+command
          }) else{return nil}
    let output=lines[(start+1)..<end]
    guard !output.contains(where:{promptPrefix($0) != nil}) else{return nil}
    return Array(output)
}

func alternativeTerminalLines(_ image:CGImage) throws -> [String] {
    let width=max(1,image.width*3/4),height=max(1,image.height*3/4)
    guard let ctx=CGContext(data:nil,width:width,height:height,bitsPerComponent:8,bytesPerRow:0,
              space:CGColorSpaceCreateDeviceGray(),bitmapInfo:CGImageAlphaInfo.none.rawValue) else{return []}
    let area=CGRect(x:0,y:0,width:width,height:height)
    ctx.interpolationQuality = .high
    ctx.draw(image,in:area)
    ctx.setBlendMode(.difference);ctx.setFillColor(gray:1,alpha:1);ctx.fill(area)
    guard let alternate=ctx.makeImage() else{return []}
    return try terminalLines(alternate)
}

// Either pass may establish the echo. Both must agree on every intervening line.
func ocrQueryRows(_ first:[String],_ second:[String],command:String,prompt:String,last:String)->[String]? {
    guard !first.isEmpty,!second.isEmpty,isEmptyPrompt(last) else{return nil}
    let a=Array(first.dropLast())+[last],b=Array(second.dropLast())+[last]
    for (candidate,other) in [(a,b),(b,a)] {
        guard let rows=queryRows(candidate,command:command,prompt:prompt),
              other.count>=rows.count+2,
              Array(other.dropLast().suffix(rows.count))==rows else{continue}
        if rows.isEmpty,queryRows(other,command:command,prompt:prompt) != [] {continue}
        return rows
    }
    return nil
}
