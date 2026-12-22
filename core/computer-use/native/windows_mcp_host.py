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


async def activate(target, approval=False, switch_guard=None):
    # Only an explicit bind or verified switch may request foreground. Never retry a
    # rejected focus request, synthesize input or dismiss an owned dialog.
    hwnd = target["hwnd"]
    process = authorized_root(target)
    require(gui.IsWindowEnabled(hwnd))
    initial = gui.GetForegroundWindow()
    if switch_guard:
        switch_guard(initial)
    if approval:
        require(pid(initial) == os.getppid() and not gui.IsIconic(hwnd))
    if initial != hwnd or gui.IsIconic(hwnd):
        send({"ready": True})
        require(sys.stdin.readline().strip() == "commit")
        require(authorized_root(target) == process and gui.IsWindowEnabled(hwnd))
        require(gui.GetForegroundWindow() in (initial, hwnd))
        if switch_guard:
            switch_guard(gui.GetForegroundWindow())
        if gui.IsIconic(hwnd):
            gui.ShowWindow(hwnd, 9)  # SW_RESTORE
        if gui.GetForegroundWindow() == initial and initial != hwnd:
            root = _AutomationClient.instance().IUIAutomation.ElementFromHandle(hwnd)
            require(root.CurrentProcessId == process.pid and root.CurrentNativeWindowHandle == hwnd)
            if switch_guard:
                switch_guard(gui.GetForegroundWindow())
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
    element = _AutomationClient.instance().IUIAutomation.GetFocusedElement()
    require(element and not element.CurrentIsPassword and element.CurrentProcessId == pid(info.focus))
    return (*focus_owner(target, info.focus), tuple(element.GetRuntimeId()))


def document_pattern(target, identity, focus):
    """Only the focused, empty, writable UIA Document in this window."""
    from comtypes.gen.UIAutomationClient import IUIAutomationValuePattern
    require(focus and keyboard_target(target, identity) == focus)
    el = _AutomationClient.instance().IUIAutomation.GetFocusedElement()
    require(tuple(el.GetRuntimeId()) == focus[-1] and el.CurrentHasKeyboardFocus)
    require(el.CurrentControlType == 50030 and el.CurrentProcessId == focus[1])
    require(el.CurrentIsEnabled and not el.CurrentIsOffscreen and not el.CurrentIsPassword)
    field = el.GetCurrentPattern(10002).QueryInterface(IUIAutomationValuePattern)
    require(not field.CurrentIsReadOnly and field.CurrentValue == "")
    return field


def can_expand(identity):
    hwnd = identity[0]
    return (hwnd == identity[6] and gui.IsWindowEnabled(hwnd)
            and bool(gui.GetWindowLong(hwnd, -16) & 0x10000)  # WS_MAXIMIZEBOX
            and gui.GetWindowPlacement(hwnd)[1] == 1)


def form_control(root, point):
    # Bind a live UIA element to the actual Win32 child. No coordinate fallback.
    from ctypes.wintypes import POINT
    child = gui.WindowFromPoint(tuple(point))
    require(owns(root, point) and pid(child) == pid(root))
    require(gui.IsWindowVisible(child) and gui.IsWindowEnabled(child))
    uia = _AutomationClient.instance().IUIAutomation
    el = uia.ElementFromPoint(POINT(*point))
    require(el.CurrentProcessId == pid(root))
    require(el.CurrentIsEnabled and not el.CurrentIsOffscreen and not el.CurrentIsPassword)
    cls = gui.GetClassName(child).lower()
    style = gui.GetWindowLong(child, -16)
    info = {"handle": child, "name": el.CurrentName, "bounds": list(gui.GetWindowRect(child))}
    if cls == "combolbox" and el.CurrentControlType == 50007:
        require(uia.CompareElements(uia.RawViewWalker.GetParentElement(el), uia.ElementFromHandle(child)))
        info.update(kind="choice")
        return info
    require(child != root and el.CurrentNativeWindowHandle == child)
    if cls == "button" and el.CurrentControlType == 50002 and style & 15 in (2, 3):
        state = gui.SendMessage(child, 0x00F0, 0, 0)
        require(state in (0, 1) and el.GetCurrentPropertyValue(30086) == state)
        info.update(kind="toggle", checked=bool(state))
    elif cls == "edit" and el.CurrentControlType == 50004 and not style & 0x824:
        require(el.GetCurrentPropertyValue(30045) == "")
        info.update(kind="search")
    elif cls == "combobox" and el.CurrentControlType == 50003 and style & 3 == 3:
        require(el.GetCurrentPropertyValue(30070) == 0)
        info.update(kind="dropdown")
        # Only non-editable lists. Do not read free-form edit values.
        selected = el.GetCurrentPropertyValue(30045)
        if isinstance(selected, str) and 0 < len(selected) <= 160:
            info["selectedValue"] = selected
    else:
        raise ValueError()
    return info


def selection_state(root, point, name, role):
    # Observation only. Missing SelectionItem support must not become False.
    from ctypes.wintypes import POINT
    uia = _AutomationClient.instance().IUIAutomation
    el = uia.ElementFromPoint(POINT(*point))
    require(el.CurrentProcessId == pid(root) and not el.CurrentIsOffscreen and not el.CurrentIsPassword)
    require(el.CurrentControlType == role and el.CurrentName == name)
    require(el.GetCurrentPropertyValue(30036) is True)  # IsSelectionItemPatternAvailable
    selected = el.GetCurrentPropertyValue(30079)
    require(isinstance(selected, bool))
    return selected


def radio_group(uia, el, hwnd):
    # Native dialog radios often have no UIA SelectionContainer. WS_GROUP
    # starts a sibling range, not necessarily a named group box.
    child = el.CurrentNativeWindowHandle
    if child and gui.GetAncestor(child, 2) == hwnd and pid(child) == pid(hwnd):
        if gui.GetClassName(child).lower() == "button" and gui.GetWindowLong(child, -16) & 15 in (4, 9):
            parent = gui.GetParent(child)
            current = child
            for _ in range(64):
                if not current or gui.GetParent(current) != parent or pid(current) != pid(hwnd):
                    break
                if gui.GetWindowLong(current, -16) & 0x20000:
                    return ("win32", parent, current), None
                current = gui.GetWindow(current, 3)
    parent = uia.RawViewWalker.GetParentElement(el)
    if (parent and parent.CurrentControlType == 50026 and parent.CurrentProcessId == pid(hwnd)
            and not parent.CurrentIsPassword and not parent.CurrentIsOffscreen):
        identity = tuple(parent.GetRuntimeId())
        if identity:
            return ("uia", identity), (parent.CurrentName or "")[:80] or None
    return None, None


def radio_evidence(hwnd, rect, blocked):
    # Read-only supplement to Snapshot. No handles, paths or raw runtime IDs
    # leave this process and no observation here creates an input reference.
    from ctypes.wintypes import POINT
    uia = _AutomationClient.instance().IUIAutomation
    root = uia.ElementFromHandle(hwnd)
    nodes = root.FindAll(4, uia.CreatePropertyCondition(30003, 50013))
    groups, rows = {}, []
    for i in range(min(nodes.Length, 48)):
        try:
            el = nodes.GetElement(i)
            if (el.CurrentProcessId != pid(hwnd) or el.CurrentIsOffscreen or el.CurrentIsPassword
                    or not el.CurrentIsEnabled or el.CurrentControlType != 50013):
                continue
            name = el.CurrentName
            if not name or len(name) > 120:
                continue
            box = el.CurrentBoundingRectangle
            l, t, r, b = box.left, box.top, box.right, box.bottom
            if not (rect[0] <= l < r <= rect[2] and rect[1] <= t < b <= rect[3]):
                continue
            if any(max(l, a) < min(r, c) and max(t, d) < min(b, e) for a,d,c,e in blocked):
                continue
            x, y = (l+r)//2, (t+b)//2
            if not owns(hwnd, [x,y]) or not uia.CompareElements(el, uia.ElementFromPoint(POINT(x,y))):
                continue
            row = {"label": name, "bounds": [l,t,r,b]}
            if el.GetCurrentPropertyValue(30036) is True:
                selected = el.GetCurrentPropertyValue(30079)
                if isinstance(selected, bool):
                    row["selected"] = selected
            group, title = radio_group(uia, el, hwnd)
            if group:
                row["group"] = groups.setdefault(group, len(groups)+1)
                row["basis"] = group[0]
                if title:
                    row["groupLabel"] = title
            rows.append(row)
        except Exception:
            continue
    return rows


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
    selection_roles = {
        **dict.fromkeys(("TabItem", "Tab Item", "选项卡项目"), 50019),
        **dict.fromkeys(("TreeItem", "Tree Item", "树项目", "树项"), 50024),
        **dict.fromkeys(("ListItem", "List Item", "列表项目", "列表项"), 50007),
    }
    for node in state.tree_state.interactive_nodes[:500]:
        point = [node.center.x, node.center.y]
        if any(l <= point[0] < r and t <= point[1] < b for l,t,r,b in blocked):
            continue
        if not node.name or len(node.name) > 120 or not owns(hwnd, point):
            continue
        control = None
        if node.control_type in ("CheckBox", "复选框", "Edit", "编辑", "编辑框", "ComboBox", "组合框", "ListItem", "List Item", "列表项目", "列表项"):
            try:
                control = form_control(hwnd, point)
            except Exception:
                pass
        row = [node.control_type, node.name, *point, control]
        # Only a title-matching selection can satisfy a display request.
        # Avoid extra cross-process UIA calls for every visible list entry.
        role = selection_roles.get(node.control_type)
        if role and identity[4].strip().casefold().startswith(node.name.strip().casefold()):
            try:
                row.append(selection_state(hwnd, point, node.name, role))
            except Exception:
                pass
        nodes.append(row)
    try:
        radios = radio_evidence(hwnd, rect, blocked)
    except Exception:
        radios = []
    require(surface(target) == identity)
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
    document = None
    if keyboard:
        try:
            document_pattern(target, identity, keyboard)
            document = {"id": "document"}
        except Exception:
            pass
    return {"document": document, "identity": identity, "expandable": can_expand(identity), "nodes": nodes, "tabs": tabs, "keyboard": keyboard, "radios": radios,
            "png": base64.b64encode(png.getvalue()).decode()}, image


def control_ready(owner, stamp):
    # Pinned 0.9.1 hook timestamp survives the transition from user back to ready.
    return (owner.enabled and owner.status()["state"] in ("ready", "ai")
            and not (owner._stop.is_set() or owner._emergency or owner._declined
                     or owner._fast_takeover or owner._fast_pending
                     or owner._pressed or owner._mouse_down)
            and owner._last_physical_event == stamp)


async def call_input(client, owner, stamp, name, arguments):
    # This private process serves one serialized request at a time. Keep the
    # MCP gate, hooks, lease and checkpoints active throughout the call.
    if stamp is None:
        return await client.call_tool(name, arguments)
    previous = owner.consent_countdown_seconds
    try:
        owner.consent_countdown_seconds = 0
        return await client.call_tool(name, arguments)
    finally:
        owner.consent_countdown_seconds = previous


async def main():
    mcp = server._build_mcp()
    server._apply_tool_filter(mcp, ["Snapshot", "Click", "Shortcut", "Move", "Scroll"], None)
    async with Client(mcp) as client:
        require({tool.name for tool in await client.list_tools()} <= {"Snapshot","Click","Shortcut","Move","Scroll","ControlStatus"})
        desktop = server._get_desktop()
        from windows_mcp.desktop.control import get_controller
        owner = get_controller()

        def check_input():
            nonlocal interrupted
            if stamp is not None and not control_ready(owner, stamp):
                interrupted = True
                raise ValueError("Control interrupted")

        click, move, scroll, drag = desktop.click, desktop.move, desktop.scroll, desktop.drag
        pending = None

        def guarded_pointer(loc, dispatch):
            # Runs inside the tool, after Windows-MCP's control/consent wait.
            nonlocal pending
            target, identity, point, digest, control = pending
            pending = None
            require(list(loc) == point)
            require(surface(target) == identity and owns(identity[0], point))
            rect = identity[5]
            patch = box(point, rect)
            require(not overlaps(identity[0], patch))
            live = desktop.get_screenshot(capture_rect=Rect(*patch))
            require(hashlib.sha256(live.convert("RGB").tobytes()).hexdigest() == digest)
            if control:
                require(form_control(identity[0], point) == control)
            def verify_route():
                require(gui.GetForegroundWindow() == identity[6] and owns(identity[0], point))
                if msg.get("gesture") == "drag":
                    end = msg["to"]
                    box(end, rect)
                    require(end != point)
                    for step in range(1, 21):
                        pos = [a + round((b-a)*step/20) for a,b in zip(point, end)]
                        require(owns(identity[0], pos))

            verify_route()
            check_input()
            send({"ready": True})
            require(sys.stdin.readline().strip() == "commit")
            require(gui.GetForegroundWindow() == identity[6] and owns(identity[0], point))
            if control:
                require(form_control(identity[0], point) == control)
            check_input()
            require(surface(target) == identity)
            verify_route()
            if msg.get("gesture") == "drag":
                end_patch = box(msg["to"], rect)
                require(not overlaps(identity[0], end_patch))
                x, y, r, b = end_patch
                expected = frame.crop((x-rect[0], y-rect[1], r-rect[0], b-rect[1]))
                live = desktop.get_screenshot(capture_rect=Rect(*end_patch))
                require(live.convert("RGB").tobytes() == expected.convert("RGB").tobytes())
            check_input()
            # Keep the original MCP lease/physical takeover check on each
            # step, including the wait before drag and the second click.
            original = owner.checkpoint_current
            def checkpoint():
                original()
                require(gui.GetForegroundWindow() == identity[6] and owns(identity[0], point))
                if msg.get("gesture") == "drag":
                    verify_route()
            try:
                owner.checkpoint_current = checkpoint
                return dispatch()
            finally:
                owner.checkpoint_current = original

        def guarded_click(loc, button, clicks):
            require(button == "left" and clicks == 1)
            return guarded_pointer(loc, lambda: click(loc=loc,
                button="right" if msg.get("gesture") == "rightClick" else "left",
                clicks=2 if msg.get("gesture") == "doubleClick" else 1))

        def guarded_drag(loc, from_loc, duration):
            require(list(loc) == msg["to"] and duration == 0.2)
            return guarded_pointer(from_loc, lambda: drag(loc, from_loc, duration))

        def guarded_scroll(loc, axis, direction, count):
            require(axis == "vertical" and direction in ("up", "down") and count == 1)
            def dispatch():
                # scroll(loc) calls self.move, which must not re-enter the commit gate.
                move(loc)
                require(list(gui.GetCursorPos()) == list(loc))
                require(gui.GetForegroundWindow() == identity[6] and owns(identity[0], list(loc)))
                check_input()
                return scroll(None, axis, direction, count)
            return guarded_pointer(loc, dispatch)


        def guarded_new(shortcut):
            nonlocal pending
            from windows_mcp.desktop.control import get_controller
            from windows_mcp.desktop.service import _shortcut_to_sendkeys, uia
            require(shortcut == expected_shortcut)
            target, identity, focus = pending
            pending = None
            owner = get_controller()
            owner.checkpoint_current()
            require(surface(target) == identity and keyboard_target(target, identity) == focus)
            check_input()
            send({"ready": True})
            require(sys.stdin.readline().strip() == "commit")
            require(keyboard_target(target, identity) == focus)
            check_input()
            owner.checkpoint_current()
            require(surface(target) == identity)
            uia.SendKeys(_shortcut_to_sendkeys(expected_shortcut), interval=0.01)
            owner.record_step_current()

        desktop.shortcut = guarded_new
        desktop.click = guarded_click
        desktop.move = lambda loc: guarded_pointer(loc, lambda: move(loc))
        desktop.drag = guarded_drag
        desktop.scroll = guarded_scroll
        seen = None
        while line := await asyncio.to_thread(sys.stdin.readline):
            interrupted = False
            try:
                msg = json.loads(line)
                target = msg["target"]
                stamp = msg.get("authorizedStamp")
                check_input()
                if msg["op"] == "activate":
                    seen = None
                    send({"focused": await activate(target)})
                elif msg["op"] == "switchWindow":
                    require(seen and seen[0]["exe"] == target["exe"])
                    previous, identity, _, _ = seen
                    seen = None
                    require(identity[0] == identity[6] == previous["hwnd"])
                    require(target["hwnd"] != previous["hwnd"] and surface(previous) == identity)

                    def guard_switch(active):
                        require(active == previous["hwnd"] and gui.IsWindowEnabled(active))
                        require(authorized_root(previous).create_time() == identity[3])
                        require(not gui.IsIconic(target["hwnd"]))
                        require(gui.GetWindowText(target["hwnd"]) == msg["title"])
                        require(owner._last_physical_event == msg["inputStamp"])
                        require(not (owner._stop.is_set() or owner._emergency or owner._declined
                                     or owner._fast_pending or owner._fast_takeover
                                     or owner._pressed or owner._mouse_down))

                    send({"focused": await activate(target, switch_guard=guard_switch)})
                elif msg["op"] == "returnFromApproval":
                    require(seen and seen[0] == target and seen[1][0] == target["hwnd"])
                    require(pid(gui.GetForegroundWindow()) == os.getppid())
                    require(authorized_root(target).create_time() == seen[1][3])
                    send({"focused": await activate(target, approval=True)})
                elif msg["op"] == "observe":
                    seen = None
                    observed_stamp = owner._last_physical_event
                    data, image = await observe(client, target)
                    data["inputStamp"] = observed_stamp
                    seen = (target, data["identity"], image, data["keyboard"])
                    send(data)
                elif msg["op"] == "writeDocument":
                    require(seen and seen[0] == target and stamp is not None)
                    _, identity, _, focus = seen
                    seen = None
                    value = msg["value"]
                    require(0 < len(value) <= 2000 and all(c.isprintable() or c == "\n" for c in value))
                    require(surface(target) == identity)
                    document_pattern(target, identity, focus)
                    check_input()
                    send({"ready": True})
                    require(sys.stdin.readline().strip() == "commit")
                    require(surface(target) == identity)
                    field = document_pattern(target, identity, focus)
                    check_input()
                    field.SetValue(value)
                    require(surface(target) == identity and keyboard_target(target, identity) == focus)
                    require(field.CurrentValue.replace("\r\n", "\n") == value)
                    send({"sent": True, "verified": True})
                elif msg["op"] == "fill":
                    require(seen and seen[0] == target)
                    _, identity, _, _ = seen
                    seen = None
                    point, control, value = msg["point"], msg["control"], msg["value"]
                    require(control["kind"] == "search" and 0 < len(value) <= 120 and value.isprintable())
                    require(surface(target) == identity and form_control(identity[0], point) == control)
                    check_input()
                    send({"ready": True})
                    require(sys.stdin.readline().strip() == "commit")
                    require(surface(target) == identity and form_control(identity[0], point) == control)
                    import ctypes
                    check_input()
                    child = control["handle"]
                    require(ctypes.windll.user32.SendMessageW(ctypes.c_void_p(child), 12, 0, ctypes.c_wchar_p(value)))
                    require(surface(target) == identity)
                    el = _AutomationClient.instance().IUIAutomation.ElementFromHandle(child)
                    require(el.CurrentProcessId == pid(identity[0]) and el.GetCurrentPropertyValue(30045) == value)
                    send({"sent": True})
                elif msg["op"] == "expand":
                    require(seen and seen[0] == target)
                    _, identity, _, _ = seen
                    seen = None
                    require(surface(target) == identity and can_expand(identity))
                    check_input()
                    send({"ready": True})
                    require(sys.stdin.readline().strip() == "commit")
                    require(surface(target) == identity and can_expand(identity))
                    check_input()
                    gui.ShowWindow(target["hwnd"], 3)  # SW_MAXIMIZE, never synthesize keys
                    send({"sent": True})
                elif msg["op"] in ("newDocument", "pressKey"):
                    require(seen and seen[0] == target)
                    _, identity, _, keyboard = seen
                    seen = None
                    require(keyboard and keyboard_target(target, identity) == keyboard)
                    pending = (target, identity, keyboard)
                    expected_shortcut = "ctrl+n"
                    if msg["op"] == "pressKey":
                        expected_shortcut = {"find":"ctrl+f","tab":"Tab","pageUp":"PageUp","pageDown":"PageDown",
                                             "up":"Up","down":"Down","left":"Left","right":"Right"}[msg["key"]]
                    response = await call_input(client, owner, stamp, "Shortcut", {"shortcut": expected_shortcut})
                    require(pending is None and not response.is_error)
                    send({"sent": True})
                else:
                    require(msg["op"] == "click" and seen and seen[0] == target)
                    _, identity, frame, _ = seen
                    seen = None
                    point, rect = msg["point"], identity[5]
                    l, t, r, b = box(point, rect)
                    crop = frame.crop((l-rect[0], t-rect[1], r-rect[0], b-rect[1]))
                    pending = (target, identity, point, hashlib.sha256(crop.convert("RGB").tobytes()).hexdigest(), msg.get("control"))
                    gesture = msg.get("gesture")
                    if gesture == "drag":
                        name, args = "Move", {"loc":msg["to"], "drag":True, "from_loc":point, "duration":0.2}
                    elif gesture == "hover":
                        name, args = "Move", {"loc":point}
                    elif gesture == "scroll":
                        name, args = "Scroll", {"loc":point, "direction":msg["direction"]}
                    else:
                        require(gesture in (None, "rightClick", "doubleClick"))
                        name, args = "Click", {"loc":point, "button":"left", "clicks":1}
                    response = await call_input(client, owner, stamp, name, args)
                    require(pending is None and not response.is_error)
                    send({"sent": True})
            except Exception:
                pending = seen = None
                send({"failed": True, "interrupted": interrupted})


def box(point, rect):
    x, y = point
    require(rect[0] <= x < rect[2] and rect[1] <= y < rect[3])
    return [max(rect[0], x-28), max(rect[1], y-9), min(rect[2], x+28), min(rect[3], y+9)]


def unavailable_desktop(error):
    # FastMCP wraps Windows-MCP 0.9.1 controller startup failures. Forward
    # only the known condition, never third-party exception text.
    for _ in range(12):
        if error is None:
            break
        if isinstance(error, RuntimeError) and "No active interactive desktop for physical input control" in str(error):
            return True
        error = error.__cause__ or error.__context__
    return False


try:
    asyncio.run(main())
except Exception as error:
    if not unavailable_desktop(error):
        raise
    send({"failed": True, "interactiveDesktopUnavailable": True})
