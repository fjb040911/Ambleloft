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
        if args.count==3 && args[1]=="app-windows" {reply(["windows":appWindows(args[2])]);return}
        if args.count==2 && args[1]=="window-words" {
            guard let words=try? windowWords(FileHandle.standardInput.readDataToEndOfFile()) else{exit(3)}
            reply(["words":words]);return
        }
        // Offline pixel analysis. This mode never reads an OS window or sends input.
        if CommandLine.arguments.dropFirst() == ["read-disk-table"] {
            guard let rep=NSBitmapImageRep(data:FileHandle.standardInput.readDataToEndOfFile()),
                  let image=rep.cgImage, let rows=try? diskTable(image), !rows.isEmpty else {exit(3)}
            FileHandle.standardOutput.write(try! JSONSerialization.data(withJSONObject:rows))
            return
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
        if CommandLine.arguments.count == 4, CommandLine.arguments[1] == "session",
           let id=UInt32(CommandLine.arguments[2]),let host=Int32(CommandLine.arguments[3]) {
            _ = NSApplication.shared
            _ = NSScreen.screens
            await nativeSession(id,host:host);return
        }
        guard CommandLine.arguments.count == 3,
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
        if #available(macOS 14.0, *), CGPreflightScreenCaptureAccess() {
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

// Export only a complete df table bracketed by an echoed command and the next prompt.
private func diskTable(_ original:CGImage) throws -> [String:Any] {
    let width=Int(Double(original.width)*0.62), height=Int(Double(original.height)*0.62)
    guard let ctx=CGContext(data:nil,width:width,height:height,bitsPerComponent:8,bytesPerRow:0,space:CGColorSpaceCreateDeviceGray(),bitmapInfo:CGImageAlphaInfo.none.rawValue) else{return [:]}
    let area=CGRect(x:0,y:0,width:width,height:height)
    ctx.interpolationQuality = .high
    ctx.draw(original,in:area)
    ctx.setBlendMode(.difference); ctx.setFillColor(gray:1,alpha:1); ctx.fill(area)
    guard let image=ctx.makeImage() else{return [:]}
    let request=VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.usesLanguageCorrection=false
    try VNImageRequestHandler(cgImage:image).perform([request])
    let observations=(request.results ?? []).sorted{$0.boundingBox.midY>$1.boundingBox.midY}
    var lines=[[VNRecognizedTextObservation]]()
    for box in observations {
        if let first=lines.last?.first, abs(first.boundingBox.midY-box.boundingBox.midY)<box.boundingBox.height*0.5 {
            lines[lines.count-1].append(box)
        } else {lines.append([box])}
    }
    let text=lines.map{$0.sorted{$0.boundingBox.minX<$1.boundingBox.minX}.compactMap{$0.topCandidates(1).first?.string}.joined(separator:" ")}
    guard let end=text.indices.last, text[end].range(of:#"^[\w.-]+@[\w.-]+:.*[#$]"#,options:.regularExpression) != nil,
          let start=text[..<end].lastIndex(where:{$0.contains("Filesystem") && $0.contains("Mounted")}),
          start>0, text[start-1].range(of:#"[#$]\s*df -h$"#,options:.regularExpression) != nil else{return [:]}
    let rows=Array(text[(start+1)..<end])
    if let first=lines[start].min(by:{$0.boundingBox.minX<$1.boundingBox.minX}),
       let last=lines[end].first,let grid=TerminalGrid(original),
       let exact=grid.rows(header:first.boundingBox,prompt:last.boundingBox) {
        return ["recognizedRows":exact,"unreadableRows":0]
    }

    let matched=rows.filter{$0.range(of:diskRowPattern,options:.regularExpression) != nil}
    return ["recognizedRows":matched,"unreadableRows":rows.count-matched.count]
}

let diskRowPattern=#"^(?:/dev/[\w/.-]+|tmpfs|devtmpfs|overlay|shm)\s+[0-9.]+[KMGTPE]?\s+[0-9.]+[KMGTPE]?\s+[0-9.]+[KMGTPE]?\s+\d{1,3}%\s+/[\w./-]*$"#
