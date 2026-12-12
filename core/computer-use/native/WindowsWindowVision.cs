using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Windows.Automation;

static class WindowsWindowVision {
    [StructLayout(LayoutKind.Sequential)]
    internal struct Rect { internal int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)]
    struct Point { internal int X, Y; }

    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, out Rect rect);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point point);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);
    [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr hwnd, IntPtr hdc, uint flags);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();

    internal static void EnableDpiAwareness() { SetProcessDPIAware(); }

    internal sealed class Frame : IDisposable {
        internal readonly Rect Bounds;
        internal readonly Bitmap Image;
        internal Frame(Rect bounds, Bitmap image) { Bounds=bounds; Image=image; }
        public void Dispose() { Image.Dispose(); }
    }

    internal static Frame Capture(IntPtr window) { return Capture(window,window); }
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hwnd, uint command);
    static bool ActiveSurface(IntPtr window, IntPtr foreground) {
        return foreground!=IntPtr.Zero && GetForegroundWindow()==foreground &&
            (window==foreground || GetWindow(window,4)==foreground);
    }
    internal static Frame Capture(IntPtr window, IntPtr foreground) {
        Rect bounds;
        if (!IsWindowVisible(window) || IsIconic(window) || !ActiveSurface(window,foreground) ||
            !GetWindowRect(window,out bounds)) return null;
        int width=bounds.Right-bounds.Left, height=bounds.Bottom-bounds.Top;
        if (width<32 || height<32 || width>4096 || height>4096 || (long)width*height>8000000) return null;
        var image=new Bitmap(width,height,PixelFormat.Format24bppRgb);
        try {
            bool rendered;
            using (var graphics=Graphics.FromImage(image)) {
                var dc=graphics.GetHdc();
                try { rendered=PrintWindow(window,dc,2); }
                finally { graphics.ReleaseHdc(dc); }
            }
            if (!rendered) { image.Dispose(); return null; }
            Rect after;
            if (!ActiveSurface(window,foreground) || !GetWindowRect(window,out after) || !bounds.Equals(after)) {
                image.Dispose(); return null;
            }
            return new Frame(bounds,image);
        } catch { image.Dispose(); throw; }
    }

    internal static byte[] Png(Image image) {
        using (var stream=new MemoryStream()) {
            image.Save(stream,ImageFormat.Png);
            return stream.ToArray();
        }
    }

    internal static Bitmap Crop(Frame frame, Rectangle region) {
        if (region.Width<3 || region.Height<3 || region.Width>400 || region.Height>180 ||
            !new Rectangle(0,0,frame.Image.Width,frame.Image.Height).Contains(region)) return null;
        return frame.Image.Clone(region,PixelFormat.Format24bppRgb);
    }

    internal static string Digest(Image image) {
        using(var sha=SHA256.Create()) return Convert.ToBase64String(sha.ComputeHash(Png(image)));
    }

    // Coordinates nominate an accessibility element. The final operation is
    // InvokePattern on that element, so no screen-wide mouse input is needed.
    internal static AutomationElement Target(IntPtr window, AutomationElement root, int pid, Frame frame, Rectangle region) {
        Rect current;
        if (GetForegroundWindow()!=window || !GetWindowRect(window,out current) ||
            !frame.Bounds.Equals(current)) return null;
        var point=new Point { X=frame.Bounds.Left+region.Left+region.Width/2,
                              Y=frame.Bounds.Top+region.Top+region.Height/2 };
        if (GetAncestor(WindowFromPoint(point),2)!=window) return null;
        var node=AutomationElement.FromPoint(new System.Windows.Point(point.X,point.Y));
        var walker=TreeWalker.RawViewWalker;
        AutomationElement target=null;
        for (int depth=0; node!=null && depth<32; depth++,node=walker.GetParent(node)) {
            if (Automation.Compare(node,root)) return target;
            var info=node.Current;
            if (info.ProcessId!=pid || info.IsPassword || !info.IsEnabled || info.IsOffscreen) return null;
            object pattern;
            if (target==null && (info.ControlType==ControlType.Button || info.ControlType==ControlType.Custom ||
                                 info.ControlType==ControlType.MenuItem) &&
                info.BoundingRectangle.Contains(point.X,point.Y) &&
                info.BoundingRectangle.Width<=400 && info.BoundingRectangle.Height<=260 &&
                node.TryGetCurrentPattern(InvokePattern.Pattern,out pattern)) target=node;
        }
        return null;
    }
}
