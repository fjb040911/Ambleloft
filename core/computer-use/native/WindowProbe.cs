using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows.Automation;

class WindowProbe {
    static readonly JavaScriptSerializer Json = new JavaScriptSerializer();
    static void Reply(object data) { Console.WriteLine(Json.Serialize(data)); Console.Out.Flush(); }

    sealed class Control {
        internal AutomationElement Element;
        internal string Action, Label, Original;
        internal bool Matches(Control other) {
            return Automation.Compare(Element,other.Element) && Action==other.Action &&
                Label==other.Label && Original==other.Original;
        }
    }

    static List<Control> Controls(AutomationElement root,int pid) {
        var result=new List<Control>();
        var queue=new List<AutomationElement>{root};
        var walker=TreeWalker.ControlViewWalker;
        for(int i=0;i<queue.Count && result.Count<50;i++) {
            var el=queue[i];
            var state=el.Current;
            if(state.ProcessId!=pid || state.IsPassword || !state.IsEnabled) continue;
            object pattern;
            if(!state.IsOffscreen && state.ControlType==ControlType.Edit &&
               el.TryGetCurrentPattern(ValuePattern.Pattern,out pattern)) {
                var field=((ValuePattern)pattern).Current;
                if(!field.IsReadOnly) result.Add(new Control {Element=el,Action="fill",
                    Label=String.IsNullOrEmpty(state.Name)||state.Name.Length>160?"文本框":state.Name,Original=field.Value});
            } else if(!state.IsOffscreen && state.ControlType==ControlType.Button &&
                !String.IsNullOrEmpty(state.Name) && state.Name.Length<=160 &&
                el.TryGetCurrentPattern(InvokePattern.Pattern,out pattern)) {
                result.Add(new Control {Element=el,Action="click",Label=state.Name});
            }
            if(queue.Count>=400) continue;
            for(var child=walker.GetFirstChild(el);child!=null && queue.Count<400;child=walker.GetNextSibling(child))
                queue.Add(child);
        }
        return result;
    }

    static int Session(IntPtr hwnd,int host) {
        var name=Json.Deserialize<string>(Console.ReadLine());
        var root=AutomationElement.FromHandle(hwnd);
        int pid=root.Current.ProcessId;
        if(pid==host || String.IsNullOrEmpty(name) || root.Current.Name!=name) return 3;
        Reply(new {identity=pid+"/"+Process.GetProcessById(pid).StartTime.ToUniversalTime().Ticks,canFill=true});
        if(Console.ReadLine()!="observe")return 0;
        if(!Automation.Compare(root,AutomationElement.FromHandle(hwnd)) || root.Current.Name!=name) return 3;
        var controls=Controls(root,pid);
        var elements=new List<object>();
        for(int i=0;i<controls.Count;i++) {
            var c=controls[i];
            elements.Add(new {id=(i+1).ToString(),action=c.Action,role=c.Action=="fill"?"UIA Edit":"UIA Button",label=c.Label});
        }
        Reply(new {elements=elements,headings=new string[]{name}});
        var line=Console.ReadLine();
        if(line==null)return 0;
        string id=line,action="click",value=null;
        if(line.StartsWith("{",StringComparison.Ordinal)) {
            var op=Json.Deserialize<Dictionary<string,string>>(line);
            if(!op.TryGetValue("id",out id)||!op.TryGetValue("action",out action))return 3;
            op.TryGetValue("value",out value);
        }
        int index;
        if(!Int32.TryParse(id,out index) || index<1 || index>controls.Count) {Reply(new {applied=false});return 0;}
        var control=controls[index-1];
        if(action!=control.Action || (action=="fill"&&(value==null||value.Length>2000)) ||
           !Automation.Compare(root,AutomationElement.FromHandle(hwnd)) || root.Current.Name!=name ||
           !Controls(root,pid).Exists(el=>el.Matches(control))) {Reply(new {applied=false});return 0;}
        if(action=="fill") {
            var field=(ValuePattern)control.Element.GetCurrentPattern(ValuePattern.Pattern);
            field.SetValue(value);
            if(field.Current.Value!=value){Reply(new {error="unknown"});return 4;}
        } else {
            ((InvokePattern)control.Element.GetCurrentPattern(InvokePattern.Pattern)).Invoke();
        }
        Reply(new {applied=true});return 0;
    }
    public static int Main(string[] args) {
        Console.InputEncoding=new UTF8Encoding(false);Console.OutputEncoding=new UTF8Encoding(false);
        int process;
        long window;
        try {
            if(args.Length==3 && args[0]=="session" && Int64.TryParse(args[1],out window) && Int32.TryParse(args[2],out process))
                return Session(new IntPtr(window),process);
            if(args.Length!=2 || !Int32.TryParse(args[0],out process) || !Int64.TryParse(args[1],out window))return 2;
            var el=AutomationElement.FromHandle(new IntPtr(window));
            if(el.Current.ProcessId!=process)return 3;
            Reply(new {accessibility=el.Current.ControlType==ControlType.Window?"UIA Window":"UIA Element",capture="unavailable"});return 0;
        }catch(Exception){Reply(new {error="unavailable"});return 4;}
    }
}
