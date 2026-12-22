using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Text;
using System.IO;
using System.Linq;
using Microsoft.Win32;
using System.Runtime.InteropServices;
using System.Web.Script.Serialization;
using System.Windows.Automation;

class WindowProbe {
    static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength=12*1024*1024 };
    static void Reply(object data) { Console.WriteLine(Json.Serialize(data)); Console.Out.Flush(); }

    delegate bool WindowCallback(IntPtr hwnd,IntPtr unused);
    [DllImport("user32.dll")] static extern bool EnumWindows(WindowCallback fn,IntPtr unused);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hwnd);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd,out int pid);
    static bool SamePath(string a,string b){return String.Equals(a,b,StringComparison.OrdinalIgnoreCase);}
    static bool LocalExe(string p){
        return !String.IsNullOrEmpty(p) && p.Length>3 && Char.IsLetter(p[0]) && p[1]==':' && p[2]=='\\'
            && SamePath(Path.GetExtension(p),".exe") && File.Exists(p);
    }
    static int AppInfo(string query,bool exactPath){
        var paths=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        if(exactPath){if(LocalExe(query))paths.Add(Path.GetFullPath(query));}
        else {
            foreach(var registry in new[]{Registry.CurrentUser,Registry.LocalMachine}){
                using(var keys=registry.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\App Paths")){
                    if(keys==null)continue;
                    foreach(var key in keys.GetSubKeyNames()){
                        using(var sub=keys.OpenSubKey(key)){
                            var path=sub==null?null:sub.GetValue(null) as string;
                            if(path!=null && LocalExe(path.Trim('"')))paths.Add(path.Trim('"'));
                        }
                    }
                }
            }
            foreach(var proc in Process.GetProcesses())using(proc){
                try{if(proc.MainWindowHandle!=IntPtr.Zero)paths.Add(proc.MainModule.FileName);}catch(System.ComponentModel.Win32Exception){}catch(InvalidOperationException){}
            }
        }
        var hits=new List<object>();
        foreach(var path in paths){
            if(!LocalExe(path))continue;
            var info=FileVersionInfo.GetVersionInfo(path);
            var names=new[]{Path.GetFileNameWithoutExtension(path),info.FileDescription,info.ProductName}.Where(n=>!String.IsNullOrWhiteSpace(n)).Distinct().ToArray();
            if(exactPath || names.Any(n=>String.Equals(n,query,StringComparison.OrdinalIgnoreCase)))
                hits.Add(new {id=Path.GetFullPath(path).ToUpperInvariant(),path=Path.GetFullPath(path),names=names});
        }
        if(hits.Count!=1)return 3;
        Reply(hits[0]);return 0;
    }
    static int Windows(string exe){
        var windows=new List<object>();
        EnumWindows(delegate(IntPtr hwnd,IntPtr unused){
            if(!IsWindowVisible(hwnd))return true;
            try {
                int pid;GetWindowThreadProcessId(hwnd,out pid);
                using(var proc=Process.GetProcessById(pid)){
                    if(!SamePath(proc.MainModule.FileName,exe))return true;
                    string name=AutomationElement.FromHandle(hwnd).Current.Name;
                    if(!String.IsNullOrWhiteSpace(name))windows.Add(new {id=hwnd.ToInt64(),pid=pid,name=name,focused=hwnd==GetForegroundWindow()});
                }
            }catch(System.ComponentModel.Win32Exception){}catch(InvalidOperationException){}catch(ArgumentException){}catch(ElementNotAvailableException){}
            return true;
        },IntPtr.Zero);
        Reply(new {windows=windows});return 0;
    }

    sealed class Control {
        internal AutomationElement Element;
        internal string Action, Label, Original, Role, Row;
        internal bool Matches(Control other) {
            return Automation.Compare(Element,other.Element) && Action==other.Action &&
                Role==other.Role && Label==other.Label && Original==other.Original;
        }
    }

    static bool FolderType(string type) {
        return String.Equals(type,"File folder",StringComparison.OrdinalIgnoreCase) ||
            String.Equals(type,"Folder",StringComparison.OrdinalIgnoreCase) || type=="文件夹";
    }

    static bool FolderRow(AutomationElement row,int pid) {
        string type=row.Current.ItemType;
        if(!String.IsNullOrWhiteSpace(type))return FolderType(type);
        // Some providers expose the property as a cell of the row rather
        // than on the row itself. A neighbouring cell's text is not evidence.
        var cells=row.FindAll(TreeScope.Children,new PropertyCondition(
            AutomationElement.AutomationIdProperty,"System.ItemTypeText"));
        if(cells.Count!=1)return false;
        var element=cells[0];
        var cell=element.Current;
        object pattern;
        return cell.ProcessId==pid && !cell.IsPassword &&
            element.TryGetCurrentPattern(ValuePattern.Pattern,out pattern) &&
            FolderType(((ValuePattern)pattern).Current.Value);
    }

    static List<Control> Controls(AutomationElement root,int pid,bool includeCustom) {
        var result=new List<Control>();
        var queue=new List<AutomationElement>{root};
        var walker=TreeWalker.ControlViewWalker;
        for(int i=0;i<queue.Count && result.Count<50;i++) {
            var el=queue[i];
            var state=el.Current;
            if(state.ProcessId!=pid || state.IsPassword || !state.IsEnabled) continue;
            object pattern;
            if(includeCustom && !state.IsOffscreen && state.HasKeyboardFocus && state.ControlType==ControlType.Document &&
               el.TryGetCurrentPattern(ValuePattern.Pattern,out pattern)) {
                var field=((ValuePattern)pattern).Current;
                if(!field.IsReadOnly && field.Value=="")result.Add(new Control {Element=el,Action="writeDocument",
                    Label="Document",Role="UIA Document",Original=field.Value});
            } else if(!state.IsOffscreen && state.ControlType==ControlType.Edit &&
               el.TryGetCurrentPattern(ValuePattern.Pattern,out pattern)) {
                var field=((ValuePattern)pattern).Current;
                if(!field.IsReadOnly) result.Add(new Control {Element=el,Action="fill",
                    Label=String.IsNullOrEmpty(state.Name)||state.Name.Length>160?"文本框":state.Name,Original=field.Value});
            } else if(!state.IsOffscreen && !String.IsNullOrEmpty(state.Name) && state.Name.Length<=160 &&
                (state.ControlType==ControlType.TabItem || state.ControlType==ControlType.ListItem) &&
                includeCustom) {
                string row=(i+1).ToString();
                if(el.TryGetCurrentPattern(SelectionItemPattern.Pattern,out pattern))
                    result.Add(new Control {Element=el,Action="select",Role="UIA SelectionItem",Label=state.Name,Row=row});
                if(state.ControlType==ControlType.ListItem && el.TryGetCurrentPattern(InvokePattern.Pattern,out pattern)){
                    // Invoke is a default action, not necessarily navigation. Only a
                    // provider-identified folder can offer the reusable open action.
                    bool folder=FolderRow(el,pid);
                    result.Add(new Control {Element=el,Action=folder?"openItem":"click",Role="UIA ListItem",Label=state.Name,Row=row});
                }
            } else if(!includeCustom && !state.IsOffscreen && !String.IsNullOrEmpty(state.Name) && state.Name.Length<=160 &&
                (state.ControlType==ControlType.TabItem || state.ControlType==ControlType.ListItem) &&
                el.TryGetCurrentPattern(SelectionItemPattern.Pattern,out pattern)){
                result.Add(new Control {Element=el,Action="select",Role="UIA SelectionItem",Label=state.Name});
            } else if(!state.IsOffscreen && state.ControlType==ControlType.MenuItem && !String.IsNullOrEmpty(state.Name) &&
                el.TryGetCurrentPattern(ExpandCollapsePattern.Pattern,out pattern) &&
                ((ExpandCollapsePattern)pattern).Current.ExpandCollapseState!=ExpandCollapseState.LeafNode){
                result.Add(new Control {Element=el,Action="expand",Role="UIA MenuItem",Label=state.Name});
            } else if(!state.IsOffscreen && (state.ControlType==ControlType.Button || state.ControlType==ControlType.MenuItem ||
                (includeCustom && state.ControlType==ControlType.Custom)) &&
                !String.IsNullOrEmpty(state.Name) && state.Name.Length<=160 &&
                el.TryGetCurrentPattern(InvokePattern.Pattern,out pattern)) {
                result.Add(new Control {Element=el,Action="click",Role="UIA "+state.ControlType.ProgrammaticName.Substring("ControlType.".Length),Label=state.Name});
            }
            if(queue.Count>=400) continue;
            for(var child=walker.GetFirstChild(el);child!=null && queue.Count<400;child=walker.GetNextSibling(child))
                queue.Add(child);
        }
        return result;
    }

    static int Session(IntPtr hwnd,int host,string executable,int expectedPid) {
        var name=Json.Deserialize<string>(Console.ReadLine());
        var root=AutomationElement.FromHandle(hwnd);
        int pid=root.Current.ProcessId;
        if(executable!=null && (pid!=expectedPid || !SamePath(Process.GetProcessById(pid).MainModule.FileName,executable)))return 3;
        if(pid==host || String.IsNullOrEmpty(name) || root.Current.Name!=name) return 3;
        Reply(new {identity=pid+"/"+Process.GetProcessById(pid).StartTime.ToUniversalTime().Ticks,canFill=true});
        var request=Console.ReadLine();
        if(request=="raise"){Reply(new {raised=GetForegroundWindow()==hwnd || SetForegroundWindow(hwnd)});return 0;}
        if(request!="observe")return 0;
        if(!Automation.Compare(root,AutomationElement.FromHandle(hwnd)) || root.Current.Name!=name) return 3;
        var controls=Controls(root,pid,executable!=null);
        var documents=new List<object>();
        var visibleDialogTitles=new List<string>();
        if(executable!=null){
            var queue=new List<AutomationElement>{root};
            var walker=TreeWalker.ControlViewWalker;
            for(int i=0;i<queue.Count;i++){
                var el=queue[i];var state=el.Current;
                if(state.ProcessId!=pid || state.IsPassword || state.IsOffscreen)continue;
                object pattern;
                // Only an actual dialog in the foreground authorized window is evidence.
                // A button, tab or menu item with the same name never qualifies.
                var bounds=state.BoundingRectangle;
                if(visibleDialogTitles.Count<8 && GetForegroundWindow()==hwnd &&
                   !String.IsNullOrWhiteSpace(state.Name) && state.Name.Length<=120 &&
                   !bounds.IsEmpty && bounds.Width>0 && bounds.Height>0 &&
                   root.Current.BoundingRectangle.IntersectsWith(bounds) &&
                   (state.ClassName=="#32770" || (el.TryGetCurrentPattern(WindowPattern.Pattern,out pattern) &&
                    ((WindowPattern)pattern).Current.IsModal)) && !visibleDialogTitles.Contains(state.Name))
                    visibleDialogTitles.Add(state.Name);
                if(documents.Count<8 && state.ControlType==ControlType.Document && el.TryGetCurrentPattern(TextPattern.Pattern,out pattern)){
                    string text=((TextPattern)pattern).DocumentRange.GetText(256);
                    documents.Add(new {role="UIA Document",name=state.Name,empty=text!=null && text.Length<256 && String.IsNullOrWhiteSpace(text)});
                }
                if(queue.Count>=400)continue;
                for(var child=walker.GetFirstChild(el);child!=null && queue.Count<400;child=walker.GetNextSibling(child))queue.Add(child);
            }
        }
        var elements=new List<object>();
        for(int i=0;i<controls.Count;i++) {
            var c=controls[i];
            elements.Add(new {id=(i+1).ToString(),action=c.Action,role=c.Role??"UIA Edit",label=c.Label,row=c.Row});
        }
        if(GetForegroundWindow()!=hwnd || !SameWindow(hwnd,root,name))visibleDialogTitles.Clear();
        int doc=controls.FindIndex(c=>c.Action=="writeDocument");
        Reply(new {document=doc>=0 && visibleDialogTitles.Count==0 ? new {id=(doc+1).ToString()} : null,elements=elements,documents=documents,visibleDialogTitles=visibleDialogTitles,headings=new string[]{name}});
        var line=Console.ReadLine();
        if (line=="visual-capture") {
            if (executable==null || !SameWindow(hwnd,root,name)) return 3;
            if(ContainsVisiblePassword(root)){Reply(new {unavailable=true});return 0;}
            return VisualSession(hwnd,root,pid,name);
        }
        if(line==null)return 0;
        string id=line,action="click",value=null;
        bool namedRow=false;
        if(line.StartsWith("{",StringComparison.Ordinal)) {
            var op=Json.Deserialize<Dictionary<string,string>>(line);
            if(!op.TryGetValue("id",out id)||!op.TryGetValue("action",out action))return 3;
            op.TryGetValue("value",out value);
            namedRow=op.ContainsKey("namedRow") && op["namedRow"]=="true";
        }
        int index;
        if(!Int32.TryParse(id,out index) || index<1 || index>controls.Count) {Reply(new {applied=false});return 0;}
        var control=controls[index-1];
        var liveControls=Controls(root,pid,executable!=null);
        if(namedRow && (control.Row==null || liveControls.Any(c=>c.Label==control.Label && !Automation.Compare(c.Element,control.Element)))){
            Reply(new {applied=false});return 0;
        }
        if((executable!=null && GetForegroundWindow()!=hwnd) || action!=control.Action || (action=="fill"&&(value==null||value.Length>2000)) ||
           !Automation.Compare(root,AutomationElement.FromHandle(hwnd)) || root.Current.Name!=name ||
           !liveControls.Exists(el=>el.Matches(control))) {Reply(new {applied=false});return 0;}
        if(action=="writeDocument"){
            var field=(ValuePattern)control.Element.GetCurrentPattern(ValuePattern.Pattern);
            if(String.IsNullOrWhiteSpace(value)||value.Length>2000||!control.Element.Current.HasKeyboardFocus||
               GetForegroundWindow()!=hwnd||field.Current.Value!=""){Reply(new {applied=false});return 0;}
            field.SetValue(value);
            if(!SameWindow(hwnd,root,name) || GetForegroundWindow()!=hwnd || !control.Element.Current.HasKeyboardFocus ||
               field.Current.Value.Replace("\r\n","\n")!=value){Reply(new {error="unknown"});return 4;}
            Reply(new {applied=true,verified=true});return 0;
        }
        if(action=="fill") {
            var field=(ValuePattern)control.Element.GetCurrentPattern(ValuePattern.Pattern);
            field.SetValue(value);
            if(field.Current.Value!=value){Reply(new {error="unknown"});return 4;}
        } else if(action=="select"){
            ((SelectionItemPattern)control.Element.GetCurrentPattern(SelectionItemPattern.Pattern)).Select();
        } else if(action=="expand"){
            ((ExpandCollapsePattern)control.Element.GetCurrentPattern(ExpandCollapsePattern.Pattern)).Expand();
        } else {
            ((InvokePattern)control.Element.GetCurrentPattern(InvokePattern.Pattern)).Invoke();
        }
        Reply(new {applied=true});return 0;
    }
    static bool SameWindow(IntPtr hwnd,AutomationElement root,string name) {
        return Automation.Compare(root,AutomationElement.FromHandle(hwnd)) && root.Current.Name==name;
    }
    static bool ContainsVisiblePassword(AutomationElement root) {
        return root.FindFirst(TreeScope.Subtree,
            new AndCondition(new PropertyCondition(AutomationElement.IsPasswordProperty,true),
                             new PropertyCondition(AutomationElement.IsOffscreenProperty,false)))!=null;
    }

    static bool Region(Dictionary<string,string> command,out Rectangle region) {
        region=Rectangle.Empty;
        int x,y,w,h;
        if (!command.ContainsKey("x") || !command.ContainsKey("y") || !command.ContainsKey("width") ||
            !command.ContainsKey("height") || !Int32.TryParse(command["x"],out x) ||
            !Int32.TryParse(command["y"],out y) || !Int32.TryParse(command["width"],out w) ||
            !Int32.TryParse(command["height"],out h) || x<0 || y<0 || x>4096 || y>4096 ||
            w<3 || h<3 || w>400 || h>180) return false;
        region=new Rectangle(x,y,w,h);
        return true;
    }

    static int VisualSession(IntPtr hwnd,AutomationElement root,int pid,string name) {
        using(var frame=WindowsWindowVision.Capture(hwnd)) {
            if(frame==null || !SameWindow(hwnd,root,name) || ContainsVisiblePassword(root)) {
                Reply(new {unavailable=true}); return 0;
            }
            var png=WindowsWindowVision.Png(frame.Image);
            if(png.Length>8*1024*1024) { Reply(new {unavailable=true}); return 0; }
            Reply(new {png=Convert.ToBase64String(png)});
            var line=Console.ReadLine();
            if(line==null)return 0;
            // Preserve the regular semantic path by leaving it on a separate
            // observation process; this capture session accepts only checks.
            var command=Json.Deserialize<Dictionary<string,string>>(line);
            Rectangle region;
            if(!command.ContainsKey("action") || command["action"]!="visual-inspect" ||
               !Region(command,out region) || !SameWindow(hwnd,root,name)) return 3;
            using(var crop=WindowsWindowVision.Crop(frame,region)) {
                var target=crop==null?null:WindowsWindowVision.Target(hwnd,root,pid,frame,region);
                if(target==null) { Reply(new {verified=false}); return 0; }
                var bounds=target.Current.BoundingRectangle;
                var targetName=target.Current.Name;
                var targetType=target.Current.ControlType;
                string digest=WindowsWindowVision.Digest(crop);
                Reply(new {verified=true,label=targetName,role=targetType.ProgrammaticName,png=Convert.ToBase64String(WindowsWindowVision.Png(crop))});
                if(Console.ReadLine()!="visual-apply")return 0;
                using(var fresh=WindowsWindowVision.Capture(hwnd)) {
                    if(fresh==null || !SameWindow(hwnd,root,name) || ContainsVisiblePassword(root) ||
                       !fresh.Bounds.Equals(frame.Bounds)) {
                        Reply(new {applied=false,reason="staleVisual"}); return 0;
                    }
                    using(var now=WindowsWindowVision.Crop(fresh,region)) {
                        var live=now==null?null:WindowsWindowVision.Target(hwnd,root,pid,fresh,region);
                        if(live==null || !Automation.Compare(live,target) || live.Current.Name!=targetName ||
                           live.Current.ControlType!=targetType || live.Current.BoundingRectangle!=bounds ||
                           WindowsWindowVision.Digest(now)!=digest) {
                            Reply(new {applied=false,reason="staleVisual"}); return 0;
                        }
                        ((InvokePattern)live.GetCurrentPattern(InvokePattern.Pattern)).Invoke();
                        Reply(new {applied=true}); return 0;
                    }
                }
            }
        }
    }
    public static int Main(string[] args) {
        Console.InputEncoding=new UTF8Encoding(false);Console.OutputEncoding=new UTF8Encoding(false);
        WindowsWindowVision.EnableDpiAwareness();
        int process;
        long window;
        try {
            if(args.Length==2 && (args[0]=="resolve-app" || args[0]=="describe-app"))return AppInfo(args[1],args[0]=="describe-app");
            if(args.Length==2 && (args[0]=="app-windows" || args[0]=="restore-app-window"))return Windows(args[1]);
            int expectedPid=0;
            if((args.Length==3 || (args.Length==5 && Int32.TryParse(args[4],out expectedPid))) && args[0]=="session" && Int64.TryParse(args[1],out window) && Int32.TryParse(args[2],out process))
                return Session(new IntPtr(window),process,args.Length==5?args[3]:null,expectedPid);
            if(args.Length!=2 || !Int32.TryParse(args[0],out process) || !Int64.TryParse(args[1],out window))return 2;
            var el=AutomationElement.FromHandle(new IntPtr(window));
            if(el.Current.ProcessId!=process)return 3;
            Reply(new {accessibility=el.Current.ControlType==ControlType.Window?"UIA Window":"UIA Element",capture="unavailable"});return 0;
        }catch(Exception){Reply(new {error="unavailable"});return 4;}
    }
}
