"""Isolated Windows-MCP 0.9.1 client. Only the host owns this private pipe."""
import asyncio
import base64
import hashlib
import io
import json
import os
import sys
from importlib.metadata import version

if version("windows-mcp") != "0.9.1":
    raise RuntimeError("Unsupported Windows-MCP version")

from PIL import Image
import psutil
import win32gui as gui
import win32process
from fastmcp import Client
from windows_mcp import __main__ as server
from windows_mcp.uia.core import _AutomationClient, Rect


def require(test):
    if not test:
        raise ValueError("Unverified target")


def send(data):
    print(json.dumps(data, ensure_ascii=True), flush=True)


def pid(hwnd):
    return win32process.GetWindowThreadProcessId(hwnd)[1]


def authorized_root(target):
    hwnd = target["hwnd"]
    require(gui.IsWindowVisible(hwnd) and pid(hwnd) == target["pid"])
    process = psutil.Process(target["pid"])
    require(os.path.samefile(process.exe(), target["exe"]))
    return process


async def activate(target):
    # Only an explicit initial bind may request foreground. Never retry a
    # rejected focus request, synthesize input or dismiss an owned dialog.
    hwnd = target["hwnd"]
    process = authorized_root(target)
    require(gui.IsWindowEnabled(hwnd))
    initial = gui.GetForegroundWindow()
    if initial != hwnd or gui.IsIconic(hwnd):
        send({"ready": True})
        require(sys.stdin.readline().strip() == "commit")
        require(authorized_root(target) == process and gui.IsWindowEnabled(hwnd))
        require(gui.GetForegroundWindow() in (initial, hwnd))
        if gui.IsIconic(hwnd):
            gui.ShowWindow(hwnd, 9)  # SW_RESTORE
        if gui.GetForegroundWindow() == initial and initial != hwnd:
            root = _AutomationClient.instance().IUIAutomation.ElementFromHandle(hwnd)
            require(root.CurrentProcessId == process.pid and root.CurrentNativeWindowHandle == hwnd)
            require(gui.GetForegroundWindow() == initial and authorized_root(target) == process)
            root.SetFocus()
    stable = 0
    for _ in range(20):
        require(authorized_root(target) == process)
        current = gui.GetForegroundWindow()
        if current == hwnd and not gui.IsIconic(hwnd):
            stable += 1
            if stable == 2:
                return True
        else:
            if stable or current not in (0, initial, hwnd):
                break
        await asyncio.sleep(0.075)
    return False


def surface(target):
    root = target["hwnd"]
    foreground = gui.GetForegroundWindow()
    process = authorized_root(target)
    active = psutil.Process(pid(foreground))
    require(os.path.samefile(process.exe(), target["exe"]) and
            os.path.samefile(active.exe(), target["exe"]))
    focus = foreground
    if foreground != root:
        if is_popup(root, active, focus):
            foreground = root
        else:
            require(gui.GetWindow(foreground, 4) == root or is_popup(foreground, process, root))
    else:
        # A non-activating popup may belong to a child process. Bind only
        # one visible hit-testable popup above the authorized parent.
        matches = []
        other = gui.GetWindow(root, 3)
        while other:
            if gui.IsWindowVisible(other) and not gui.IsIconic(other) and is_popup(other, process, root):
                matches.append(other)
            other = gui.GetWindow(other, 3)
        require(len(matches) <= 1)
        if matches:
            foreground = matches[0]
    require(gui.IsWindowVisible(foreground) and not gui.IsIconic(foreground))
    uia = _AutomationClient.instance().IUIAutomation
    window = uia.ElementFromHandle(foreground)
    require(window.CurrentProcessId == pid(foreground))
    password = uia.CreatePropertyCondition(30019, True)
    visible = uia.CreatePropertyCondition(30022, False)
    require(not window.FindFirst(7, uia.CreateAndCondition(password, visible)))
    left, top, right, bottom = gui.GetWindowRect(foreground)
    import win32api
    x, y, w, h = [win32api.GetSystemMetrics(i) for i in (76, 77, 78, 79)]
    rect = [max(left,x), max(top,y), min(right,x+w), min(bottom,y+h)]
    require(0 < rect[2]-rect[0] <= 4096 and 0 < rect[3]-rect[1] <= 4096)
    require((rect[2]-rect[0])*(rect[3]-rect[1]) <= 8000000)
    require(gui.GetForegroundWindow() == focus)
    return [foreground, active.pid, active.create_time(), process.create_time(),
            gui.GetWindowText(foreground), rect, focus, psutil.Process(pid(foreground)).create_time()]


def is_popup(hwnd, parent, anchor):
    if gui.GetWindowText(hwnd) or not (gui.GetWindowLong(hwnd, -16) & 0x80000000):
        return False
    # A detached status surface is not evidence of a menu on this window.
    l, t, r, b = gui.GetWindowRect(hwnd)
    al, at, ar, ab = gui.GetWindowRect(anchor)
    if max(l, al) >= min(r, ar) or max(t, at) >= min(b, ab):
        return False
    child = psutil.Process(pid(hwnd))
    if child.parent() != parent or not os.path.samefile(child.exe(), parent.exe()):
        return False
    # A nonactivating tool palette is not a menu just because the
    # maximized editor now intersects it. Keep it in overlaps() so pixels
    # underneath remain masked and cannot be clicked.
    flags = gui.GetWindowLong(hwnd, -20)
    if flags & 0x08000080 == 0x08000080 and gui.GetForegroundWindow() == anchor:
        if gui.IsWindowEnabled(anchor) and not gui.GetWindow(hwnd, 4):
            uia = _AutomationClient.instance().IUIAutomation
            node = uia.ElementFromHandle(hwnd)
            if (node.CurrentControlType == 50033 and not node.CurrentHasKeyboardFocus and
                    flags & 0x80000 and  # WS_EX_LAYERED, UIA Pane, not a menu
                    not uia.RawViewWalker.GetFirstChildElement(node)):
                return False
    return owns(hwnd, [(l+r)//2, (t+b)//2])


def owns(hwnd, point):
    return gui.GetAncestor(gui.WindowFromPoint(tuple(point)), 2) == hwnd


def overlaps(hwnd, rect):
    # Mask foreign overlap. Same-process owned decorations are only eligible
    # where the original surface itself still receives the mouse hit.
    blocked = []
    other = gui.GetWindow(hwnd, 3)
    while other:
        if pid(other) != os.getpid() and gui.IsWindowVisible(other) and not gui.IsIconic(other):
            l, t, r, b = gui.GetWindowRect(other)
            if max(l, rect[0]) < min(r, rect[2]) and max(t, rect[1]) < min(b, rect[3]):
                if not (pid(other) == pid(hwnd) and gui.GetWindow(other, 4) == hwnd):
                    blocked.append((max(l,rect[0]), max(t,rect[1]), min(r,rect[2]), min(b,rect[3])))
        other = gui.GetWindow(other, 3)
    return blocked


def window_tabs(hwnd, rect, blocked):
    # Some frameworks expose tab strips as nested unnamed groups. Only
    # take the leading icon inside a verified tab, never the close affordance.
    import re
    from ctypes.wintypes import POINT
    uia = _AutomationClient.instance().IUIAutomation
    root = uia.ElementFromHandle(hwnd)
    walker = uia.RawViewWalker
    nodes = root.FindAll(4, uia.CreatePropertyCondition(30003, 50026))
    result = []
    for i in range(min(nodes.Length, 250)):
        el = nodes.GetElement(i)
        if not re.search(r"Tab[0-9]*$", el.CurrentClassName or "", re.I):
            continue
        if el.CurrentIsOffscreen or not el.CurrentIsEnabled or el.CurrentProcessId != pid(hwnd):
            continue
        box = el.CurrentBoundingRectangle
        l, t, r, b = box.left, box.top, box.right, box.bottom
        if not (rect[0] <= l < r <= rect[2] and rect[1] <= t < b <= rect[3]
                and t-rect[1] < 110 and 20 <= b-t <= 85 and r-l >= 72):
            continue
        parent = el
        for _ in range(6):
            parent = walker.GetParentElement(parent)
            if not parent or uia.CompareElements(parent, root):
                break
            if parent.CurrentControlType == 50018 or re.search(
                    r"Tab(Bar|Strip|Control)[0-9]*$", parent.CurrentClassName or "", re.I):
                point = [l+min(24, (b-t)//2), (t+b)//2]
                x, y = point
                if (owns(hwnd, point) and not any(a <= x < c and d <= y < e for a,d,c,e in blocked)
                        and uia.CompareElements(el, uia.ElementFromPoint(POINT(x, y)))):
                    result.append([x, y, l, t, r, b])
                break
    return sorted(result)[:12]


def focus_owner(target, focus):
    root = authorized_root(target)
    child = psutil.Process(pid(focus))
    if child != root:
        require(gui.IsChild(target["hwnd"], focus) and gui.IsWindowVisible(focus)
                and gui.IsWindowEnabled(focus))
        require(child.parent() == root and os.path.samefile(child.exe(), root.exe()))
        element = _AutomationClient.instance().IUIAutomation.GetFocusedElement()
        require(element.CurrentProcessId == child.pid and not element.CurrentIsPassword)
    return focus, child.pid, child.create_time()


def keyboard_target(target, identity):
    import ctypes
    from ctypes import wintypes
    import win32api
    class GUIInfo(ctypes.Structure):
        _fields_ = [("cbSize", wintypes.DWORD), ("flags", wintypes.DWORD)] + [
            (name, wintypes.HWND) for name in ("active", "focus", "capture", "menu", "move", "caret")
        ] + [("rect", wintypes.RECT)]
    info = GUIInfo()
    info.cbSize = ctypes.sizeof(info)
    hwnd = target["hwnd"]
    require(identity[0] == identity[6] == hwnd and gui.GetForegroundWindow() == hwnd)
    require(ctypes.windll.user32.GetGUIThreadInfo(0, ctypes.byref(info)))
    require(info.active == hwnd and info.focus and gui.GetAncestor(info.focus, 2) == hwnd)
    require(not (info.capture or info.menu or info.move))
    require(gui.IsWindowEnabled(hwnd) and not gui.IsIconic(hwnd))
    require(not any(win32api.GetAsyncKeyState(k) & 0x8000 for k in (16,17,18,78,91,92)))
    return focus_owner(target, info.focus)


def can_expand(identity):
    hwnd = identity[0]
    return (hwnd == identity[6] and gui.IsWindowEnabled(hwnd)
            and bool(gui.GetWindowLong(hwnd, -16) & 0x10000)  # WS_MAXIMIZEBOX
            and gui.GetWindowPlacement(hwnd)[1] == 1)


async def observe(client, target):
    identity = surface(target)
    hwnd, rect = identity[0], identity[5]
    blocked = overlaps(hwnd, rect)
    # Region only clips the screenshot. Windows-MCP would otherwise walk
    # unrelated windows behind the authorized surface at those coordinates.
    tree = server._get_desktop().tree
    original = tree.get_state
    called = False

    def scoped_tree(active_window_handle, other_windows_handles, use_dom=False):
        nonlocal called
        require(not called and not use_dom)
        called = True
        return original(hwnd, [], use_dom=False)

    tree.get_state = scoped_tree
    try:
        response = await client.call_tool("Snapshot", {"region": rect, "use_annotation": False, "use_vision": True})
        require(called)
    finally:
        tree.get_state = original
    state = server._get_desktop().desktop_state
    # Snapshot releases its cached screenshot after encoding the MCP response.
    images = [item for item in response.content if item.type == "image"]
    require(len(images) == 1 and images[0].mimeType == "image/png")
    image = Image.open(io.BytesIO(base64.b64decode(images[0].data, validate=True))).convert("RGB")
    require(image.size == (rect[2]-rect[0], rect[3]-rect[1]))
    require(surface(target) == identity)
    blocked += overlaps(hwnd, rect)
    for l, t, r, b in blocked:
        image.paste((0, 0, 0), (l-rect[0], t-rect[1], r-rect[0], b-rect[1]))
    nodes = []
    for node in state.tree_state.interactive_nodes[:500]:
        point = [node.center.x, node.center.y]
        if any(l <= point[0] < r and t <= point[1] < b for l,t,r,b in blocked):
            continue
        if not node.name or len(node.name) > 120 or not owns(hwnd, point):
            continue
        nodes.append([node.control_type, node.name, *point])
    try:
        tabs = window_tabs(hwnd, rect, blocked)
    except Exception:
        tabs = []
    png = io.BytesIO()
    image.save(png, "PNG")
    require(png.tell() <= 8 * 1024 * 1024)
    try:
        keyboard = keyboard_target(target, identity)
    except Exception:
        keyboard = None
    return {"identity": identity, "expandable": can_expand(identity), "nodes": nodes, "tabs": tabs, "keyboard": keyboard,
            "png": base64.b64encode(png.getvalue()).decode()}, image


async def main():
    mcp = server._build_mcp()
    server._apply_tool_filter(mcp, ["Snapshot", "Click", "Shortcut"], None)
    async with Client(mcp) as client:
        require({tool.name for tool in await client.list_tools()} <= {"Snapshot","Click","Shortcut","ControlStatus"})
        desktop = server._get_desktop()
        click = desktop.click
        pending = None

        def guarded_click(loc, button, clicks):
            # Runs inside the tool, after Windows-MCP's control/consent wait.
            nonlocal pending
            target, identity, point, digest = pending
            pending = None
            require(button == "left" and clicks == 1 and list(loc) == point)
            require(surface(target) == identity and owns(identity[0], point))
            rect = identity[5]
            patch = box(point, rect)
            require(not overlaps(identity[0], patch))
            live = desktop.get_screenshot(capture_rect=Rect(*patch))
            require(hashlib.sha256(live.convert("RGB").tobytes()).hexdigest() == digest)
            send({"ready": True})
            require(sys.stdin.readline().strip() == "commit")
            require(gui.GetForegroundWindow() == identity[6] and owns(identity[0], point))
            return click(loc=loc, button=button, clicks=clicks)

        def guarded_new(shortcut):
            nonlocal pending
            from windows_mcp.desktop.control import get_controller
            from windows_mcp.desktop.service import _shortcut_to_sendkeys, uia
            require(shortcut == "ctrl+n")
            target, identity, focus = pending
            pending = None
            owner = get_controller()
            owner.checkpoint_current()
            require(surface(target) == identity and keyboard_target(target, identity) == focus)
            send({"ready": True})
            require(sys.stdin.readline().strip() == "commit")
            require(keyboard_target(target, identity) == focus)
            uia.SendKeys(_shortcut_to_sendkeys("ctrl+n"), interval=0.01)
            owner.record_step_current()

        desktop.shortcut = guarded_new
        desktop.click = guarded_click
        seen = None
        while line := await asyncio.to_thread(sys.stdin.readline):
            try:
                msg = json.loads(line)
                target = msg["target"]
                if msg["op"] == "activate":
                    seen = None
                    send({"focused": await activate(target)})
                elif msg["op"] == "observe":
                    seen = None
                    data, image = await observe(client, target)
                    seen = (target, data["identity"], image, data["keyboard"])
                    send(data)
                elif msg["op"] == "expand":
                    require(seen and seen[0] == target)
                    _, identity, _, _ = seen
                    seen = None
                    require(surface(target) == identity and can_expand(identity))
                    send({"ready": True})
                    require(sys.stdin.readline().strip() == "commit")
                    require(surface(target) == identity and can_expand(identity))
                    gui.ShowWindow(target["hwnd"], 3)  # SW_MAXIMIZE, never synthesize keys
                    send({"sent": True})
                elif msg["op"] == "newDocument":
                    require(seen and seen[0] == target)
                    _, identity, _, keyboard = seen
                    seen = None
                    require(keyboard and keyboard_target(target, identity) == keyboard)
                    pending = (target, identity, keyboard)
                    response = await client.call_tool("Shortcut", {"shortcut": "ctrl+n"})
                    require(pending is None and not response.is_error)
                    send({"sent": True})
                else:
                    require(msg["op"] == "click" and seen and seen[0] == target)
                    _, identity, frame, _ = seen
                    seen = None
                    point, rect = msg["point"], identity[5]
                    l, t, r, b = box(point, rect)
                    crop = frame.crop((l-rect[0], t-rect[1], r-rect[0], b-rect[1]))
                    pending = (target, identity, point, hashlib.sha256(crop.convert("RGB").tobytes()).hexdigest())
                    await client.call_tool("Click", {"loc": point, "button":"left", "clicks":1})
                    require(pending is None)
                    send({"sent": True})
            except Exception:
                pending = seen = None
                send({"failed": True})


def box(point, rect):
    x, y = point
    require(rect[0] <= x < rect[2] and rect[1] <= y < rect[3])
    return [max(rect[0], x-28), max(rect[1], y-9), min(rect[2], x+28), min(rect[3], y+9)]


asyncio.run(main())
