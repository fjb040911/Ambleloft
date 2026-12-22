"""Run on any platform without importing or initializing the Windows backend."""
import ast
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, AsyncMock


class PopupTest(unittest.TestCase):
    def test_document_pattern_requires_focused_empty_writable_document(self):
        from unittest.mock import patch
        source = Path(__file__).resolve().parents[1] / "core/computer-use/native/windows_mcp_host.py"
        methods = [n for n in ast.parse(source.read_text(encoding="utf8")).body
                   if getattr(n, "name", "") in ("document_pattern", "require")]
        focus = (87, 42, 1, (1, 2))
        client = Mock()
        element = client.instance.return_value.IUIAutomation.GetFocusedElement.return_value
        element.GetRuntimeId.return_value = [1, 2]
        element.CurrentHasKeyboardFocus = element.CurrentIsEnabled = True
        element.CurrentIsPassword = element.CurrentIsOffscreen = False
        element.CurrentControlType, element.CurrentProcessId = 50030, 42
        value = element.GetCurrentPattern.return_value.QueryInterface.return_value
        value.CurrentValue, value.CurrentIsReadOnly = "", False
        env = dict(keyboard_target=lambda *_: focus, _AutomationClient=client)
        exec(compile(ast.Module(body=methods, type_ignores=[]), str(source), "exec"), env)
        with patch.dict("sys.modules", {"comtypes.gen.UIAutomationClient": Mock()}):
            inspect = env["document_pattern"]
            self.assertIs(inspect({}, (), focus), value)
            for obj, key, changed in [
                (element, "CurrentControlType", 50004), (element, "CurrentProcessId", 43),
                (element, "CurrentHasKeyboardFocus", False), (element, "CurrentIsPassword", True),
                (element, "CurrentIsOffscreen", True), (element, "CurrentIsEnabled", False),
                (value, "CurrentIsReadOnly", True), (value, "CurrentValue", "existing"),
            ]:
                with patch.object(obj, key, changed), self.assertRaises(ValueError):
                    inspect({}, (), focus)
            element.GetRuntimeId.return_value = [1, 3]
            with self.assertRaises(ValueError):
                inspect({}, (), focus)
            value.SetValue.assert_not_called()

    def test_only_known_wrapped_desktop_errors_are_classified(self):
        source = Path(__file__).resolve().parents[1] / "core/computer-use/native/windows_mcp_host.py"
        node = next(n for n in ast.parse(source.read_text(encoding="utf8")).body
                    if getattr(n, "name", "") == "unavailable_desktop")
        env = {}
        exec(compile(ast.Module(body=[node], type_ignores=[]), str(source), "exec"), env)
        error = RuntimeError("Connection failed")
        self.assertFalse(env["unavailable_desktop"](error))
        error.__cause__ = RuntimeError("No active interactive desktop for physical input control")
        self.assertTrue(env["unavailable_desktop"](error))

    def test_radio_evidence_requires_exact_hit_and_respects_group_boundaries(self):
        source = Path(__file__).resolve().parents[1] / "core/computer-use/native/windows_mcp_host.py"
        methods = [n for n in ast.parse(source.read_text(encoding="utf8")).body
                   if getattr(n, "name", "") in ("radio_group", "radio_evidence")]
        client, gui = Mock(), Mock()
        uia = client.instance.return_value.IUIAutomation
        nodes = uia.ElementFromHandle.return_value.FindAll.return_value
        elements = [SimpleNamespace(CurrentName="Choice", CurrentNativeWindowHandle=i,
                    CurrentBoundingRectangle=SimpleNamespace(left=0, top=i*20, right=40, bottom=i*20+10),
                    CurrentControlType=50013, CurrentIsPassword=False, CurrentProcessId=42,
                    CurrentIsOffscreen=False, CurrentIsEnabled=True,
                    GetCurrentPropertyValue={30036:True, 30079:state}.get)
                    for i,state in enumerate([True,False,None],1)]
        nodes.Length = len(elements)
        nodes.GetElement.side_effect = elements.__getitem__
        uia.CompareElements.return_value = True
        gui.GetClassName.return_value = "Button"
        gui.GetAncestor.return_value = 77
        gui.GetParent.return_value = 9
        gui.GetWindowLong.side_effect = lambda hwnd, _: 9 if hwnd == 2 else 0x20009
        gui.GetWindow.side_effect = lambda hwnd, _: hwnd-1
        env = dict(pid=lambda _:42, gui=gui, owns=lambda *_:True, _AutomationClient=client)
        exec(compile(ast.Module(body=methods, type_ignores=[]), str(source), "exec"), env)
        def read(blocked=()):
            return env["radio_evidence"](77, [0,0,90,100], blocked)
        rows = read()
        self.assertEqual([r["group"] for r in rows], [1,1,2])
        self.assertEqual([r.get("selected") for r in rows], [True,False,None])
        self.assertEqual(len(read([(0,20,4,26)])),2)
        elements[1].CurrentIsPassword = True
        elements[2].CurrentProcessId = 43
        self.assertEqual(len(read()),1)
        uia.CompareElements.return_value = False
        self.assertEqual(read(),[])

    def test_selection_evidence_needs_matching_live_control_and_boolean_pattern(self):
        source = Path(__file__).resolve().parents[1] / "core/computer-use/native/windows_mcp_host.py"
        methods = [n for n in ast.parse(source.read_text(encoding="utf8")).body
                   if getattr(n, "name", "") == "selection_state"]
        element = SimpleNamespace(CurrentProcessId=12, CurrentName="History", CurrentControlType=50019,
                                  CurrentIsOffscreen=False, CurrentIsPassword=False)
        client = Mock()
        client.instance.return_value.IUIAutomation.ElementFromPoint.return_value = element
        env = {"require": self.assertTrue, "pid": lambda _: 12, "_AutomationClient": client}
        exec(compile(ast.Module(body=methods, type_ignores=[]), str(source), "exec"), env)
        def read():
            return env["selection_state"](77, (2, 3), "History", 50019)
        props = {30036: True, 30079: False}
        element.GetCurrentPropertyValue = props.get
        self.assertIs(read(), False)
        props[30079] = True
        self.assertIs(read(), True)
        for field, bad in (("CurrentProcessId", 13), ("CurrentName", "Other"), ("CurrentControlType", 50007),
                           ("CurrentIsOffscreen", True), ("CurrentIsPassword", True)):
            old = getattr(element, field)
            setattr(element, field, bad)
            with self.assertRaises(AssertionError):
                read()
            setattr(element, field, old)
        for key, bad in ((30079, 1), (30036, False)):
            props[key] = bad
            with self.assertRaises(AssertionError):
                read()
            props[key] = True

    def test_scoped_consent_preserves_control_and_restores_on_failure(self):
        import asyncio
        source = Path(__file__).resolve().parents[1] / "core/computer-use/native/windows_mcp_host.py"
        methods = [n for n in ast.parse(source.read_text(encoding="utf8")).body
                   if getattr(n, "name", "") in ("control_ready", "call_input")]
        env = {}
        exec(compile(ast.Module(body=methods, type_ignores=[]), str(source), "exec"), env)
        owner = SimpleNamespace(enabled=True, consent_countdown_seconds=10, _last_physical_event=0,
                                _pressed=set(), _mouse_down=set(), _stop=Mock(), _emergency=False,
                                _declined=False, _fast_pending=False, _fast_takeover=False,
                                status=lambda: {"state": "ready"})
        owner._stop.is_set.return_value = False
        for stamp in (None, 0):
            async def call(name, args):
                self.assertTrue(owner.enabled)
                self.assertEqual(owner.consent_countdown_seconds, 10 if stamp is None else 0)
                raise RuntimeError()
            with self.assertRaises(RuntimeError):
                asyncio.run(env["call_input"](SimpleNamespace(call_tool=call), owner, stamp, "Click", {}))
            self.assertEqual(owner.consent_countdown_seconds, 10)
        self.assertTrue(env["control_ready"](owner, 0))
        for field in ("_fast_pending", "_fast_takeover", "_emergency", "_declined", "_pressed", "_mouse_down"):
            setattr(owner, field, True)
            self.assertFalse(env["control_ready"](owner, 0))
            setattr(owner, field, False)
        owner._last_physical_event = 1
        self.assertFalse(env["control_ready"](owner, 0))

    def test_input_after_ready_blocks_native_click_even_when_idle_again(self):
        import hashlib
        source = Path(__file__).resolve().parents[1] / "core/computer-use/native/windows_mcp_host.py"
        tree = ast.parse(source.read_text(encoding="utf8"))
        methods = [n for n in ast.walk(tree) if isinstance(n, ast.FunctionDef)
                   and n.name in ("control_ready", "check_input", "guarded_click", "guarded_pointer", "box")]
        # Run the production closures with a fake commit pipe and unchanged window.
        for method in methods:
            for i, node in enumerate(method.body):
                if isinstance(node, ast.Nonlocal):
                    method.body[i] = ast.copy_location(ast.Global(node.names), node)
        owner = SimpleNamespace(enabled=True, consent_countdown_seconds=10, _last_physical_event=0,
                                _pressed=set(), _mouse_down=set(), _stop=Mock(), _emergency=False,
                                _declined=False, _fast_pending=False, _fast_takeover=False,
                                status=lambda: {"state": "ready"})
        owner._stop.is_set.return_value = False
        desktop, pipe, click = Mock(), Mock(), Mock()
        desktop.get_screenshot.return_value.convert.return_value.tobytes.return_value = b"same"
        identity = [12, 42, 8, 8, "Test", [0, 0, 500, 500], 12]
        env = dict(msg={}, owner=owner, stamp=0, interrupted=False, desktop=desktop, sys=pipe,
                   require=self.assertTrue, click=click, hashlib=hashlib, send=Mock(),
                   gui=Mock(GetForegroundWindow=lambda: 12), Rect=Mock(), owns=lambda *_: True,
                   overlaps=lambda *_: False, surface=lambda _: identity,
                   pending=({}, identity, [45, 50], hashlib.sha256(b"same").hexdigest(), None))
        exec(compile(ast.Module(body=methods, type_ignores=[]), str(source), "exec"), env)

        def commit():
            env["send"].assert_called_once_with({"ready": True})
            owner._last_physical_event = 1
            return "commit"

        pipe.stdin.readline.side_effect = commit
        with self.assertRaisesRegex(ValueError, "Control interrupted"):
            env["guarded_click"]([45, 50], "left", 1)
        click.assert_not_called()
        self.assertTrue(env["interrupted"])
        self.assertIsNone(env["pending"])

        # A takeover between clicks must run the original lease checkpoint
        # and stop the second input. The controller must not retain this gate.
        owner._last_physical_event = 0
        lease = owner.checkpoint_current = Mock()
        env["pending"] = ({}, identity, [45, 50], hashlib.sha256(b"same").hexdigest(), None)
        env["msg"] = {"gesture": "doubleClick"}
        pipe.stdin.readline.side_effect = lambda: "commit"
        def dispatch(loc, button, clicks):
            self.assertEqual((button, clicks), ("left", 2))
            owner.checkpoint_current()
            env["gui"].GetForegroundWindow = lambda: 90
            owner.checkpoint_current()
        click.side_effect = dispatch
        with self.assertRaises(AssertionError):
            env["guarded_click"]([45, 50], "left", 1)
        self.assertEqual(lease.call_count, 2)
        self.assertIs(owner.checkpoint_current, lease)

    def test_isolated_pipe_roundtrips_non_ascii_control(self):
        import json
        import re
        import subprocess
        import sys
        driver = Path(__file__).resolve().parents[1] / "core/computer-use/windows-mcp-driver.cjs"
        code = driver.read_text(encoding="utf8")
        flags = re.search(r"spawn\(python,\[(.*?),bootstrap\]", code)
        args = ast.literal_eval("[" + flags.group(1) + "]")
        self.assertIn("-I", args)
        self.assertIn(("-X", "utf8"), list(zip(args, args[1:])))
        payload = {"control": {"name": "详细视图(V)"}}
        probe = ("# 验证" + "a"*40000 + "\nimport sys,json;print(json.dumps(json.load(sys.stdin)))").encode()
        bootstrap = re.search(r"const bootstrap=`([^`]+)`", code).group(1).replace("${source.length}",str(len(probe)))
        raw = subprocess.check_output([sys.executable, *args, bootstrap],
                                      input=probe+json.dumps(payload, ensure_ascii=False).encode())
        self.assertEqual(json.loads(raw), payload)

    def test_child_focus_requires_live_same_application_and_uia_agreement(self):
        source = Path(__file__).resolve().parents[1] / "core/computer-use/native/windows_mcp_host.py"
        fn = next(n for n in ast.parse(source.read_text(encoding="utf8")).body
                  if isinstance(n, ast.FunctionDef) and n.name == "focus_owner")
        root, child, gui, client, same = Mock(), Mock(pid=2), Mock(), Mock(), Mock(return_value=True)
        child.parent.return_value = root
        child.create_time.return_value = 3
        el = SimpleNamespace(CurrentProcessId=2, CurrentIsPassword=False)
        client.instance.return_value.IUIAutomation.GetFocusedElement.return_value = el
        env = dict(authorized_root=lambda _: root, psutil=Mock(Process=lambda _: child),
                   pid=lambda _: 2, gui=gui, _AutomationClient=client, require=self.assertTrue,
                   os=Mock(path=Mock(samefile=same)))
        exec(compile(ast.Module(body=[fn], type_ignores=[]), str(source), "exec"), env)
        check = lambda: env["focus_owner"]({"hwnd": 1}, 5)
        self.assertEqual(check(), (5, 2, 3))
        for func in (same, gui.IsChild, gui.IsWindowEnabled, gui.IsWindowVisible, child.parent):
            old = func.return_value
            func.return_value = False
            with self.assertRaises(AssertionError):
                check()
            func.return_value = old
        el.CurrentProcessId = 9
        with self.assertRaises(AssertionError):
            check()
        el.CurrentProcessId, el.CurrentIsPassword = 2, True
        with self.assertRaises(AssertionError):
            check()

    def test_focus_wait_never_repeats_or_reclaims_after_switch(self):
        source = Path(__file__).resolve().parents[1] / "core/computer-use/native/windows_mcp_host.py"
        node = next(fn for fn in ast.parse(source.read_text(encoding="utf8")).body
                    if isinstance(fn, ast.AsyncFunctionDef) and fn.name == "activate")
        gui = Mock()
        gui.IsWindowEnabled.return_value = True
        gui.IsIconic.return_value = False
        process = SimpleNamespace(pid=42)
        root = Mock(CurrentProcessId=42, CurrentNativeWindowHandle=7)
        client = Mock()
        client.instance.return_value.IUIAutomation.ElementFromHandle.return_value = root
        env = dict(gui=gui, authorized_root=Mock(return_value=process), require=self.assertTrue,
                   _AutomationClient=client,
                   sys=SimpleNamespace(stdin=SimpleNamespace(readline=lambda: "commit")),
                   send=Mock(), asyncio=SimpleNamespace(sleep=AsyncMock()))
        exec(compile(ast.Module(body=[node], type_ignores=[]), str(source), "exec"), env)
        def activate():
            # The sole await is an immediate mock. No event loop or loopback
            # socket is needed to exercise these foreground transitions.
            operation = env["activate"]({"hwnd": 7})
            try:
                operation.send(None)
            except StopIteration as completed:
                return completed.value
            finally:
                operation.close()
            self.fail("Unexpected asynchronous I/O in mocked activation")

        for sequence, expected in [([3,3,3,3,3,7,7], True), ([3,3,3,3,7,8], False),
                                   ([3]*24, False)]:
            gui.GetForegroundWindow.side_effect = sequence
            root.SetFocus.reset_mock()
            self.assertEqual(activate(), expected)
            root.SetFocus.assert_called_once_with()
        gui.IsWindowEnabled.return_value = False
        root.SetFocus.reset_mock()
        with self.assertRaises(AssertionError):
            activate()
        root.SetFocus.assert_not_called()

    def test_tab_group_needs_live_unobstructed_icon_hit_and_tab_container(self):
        source = Path(__file__).resolve().parents[1] / "core/computer-use/native/windows_mcp_host.py"
        fn = next(n for n in ast.parse(source.read_text(encoding="utf8")).body
                  if isinstance(n, ast.FunctionDef) and n.name == "window_tabs")
        client = Mock()
        uia = client.instance.return_value.IUIAutomation
        el = SimpleNamespace(CurrentClassName="ExampleTab", CurrentIsOffscreen=False,
            CurrentIsEnabled=True, CurrentProcessId=42,
            CurrentBoundingRectangle=SimpleNamespace(left=50, top=10, right=160, bottom=50))
        group = SimpleNamespace(CurrentControlType=50026, CurrentClassName="ExampleTabStrip")
        uia.RawViewWalker.GetParentElement.return_value = group
        uia.CompareElements.side_effect = lambda a, b: a is b
        uia.ElementFromPoint.return_value = el
        nodes = uia.ElementFromHandle.return_value.FindAll.return_value
        nodes.Length = 1
        nodes.GetElement.return_value = el
        env = dict(_AutomationClient=client, pid=lambda _: 42, owns=lambda *_: True)
        exec(compile(ast.Module(body=[fn], type_ignores=[]), str(source), "exec"), env)
        tabs = lambda blocked: env["window_tabs"](1, [0, 0, 600, 400], blocked)
        self.assertEqual(tabs([]), [[70,30,50,10,160,50]])
        self.assertEqual(tabs([[60,20,90,50]]), [])
        uia.ElementFromPoint.return_value = object()
        self.assertEqual(tabs([]), [])
        uia.ElementFromPoint.return_value = el
        el.CurrentProcessId = 43
        self.assertEqual(tabs([]), [])

    def test_nonactivating_popup_requires_anchor_overlap_and_hit(self):
        source = Path(__file__).resolve().parents[1] / "core/computer-use/native/windows_mcp_host.py"
        node = next(fn for fn in ast.parse(source.read_text(encoding="utf8")).body
                    if isinstance(fn, ast.FunctionDef) and fn.name == "is_popup")
        bounds = {1: (517, 134, 1389, 897), 2: (1719, 907, 1921, 1021)}
        gui = SimpleNamespace(GetWindowText=lambda _: "", GetWindowLong=lambda *_: 0x80000000,
                              GetWindowRect=bounds.get)
        parent, child, owns = Mock(), Mock(), Mock(return_value=True)
        child.parent.return_value = parent
        env = dict(gui=gui, pid=lambda h: h, owns=owns, psutil=Mock(Process=lambda _: child),
                   os=Mock(path=Mock(samefile=lambda *_: True)))
        exec(compile(ast.Module(body=[node], type_ignores=[]), str(source), "exec"), env)
        check = env["is_popup"]
        self.assertFalse(check(2, parent, 1))
        bounds[2] = (0, 0, 721, 824)
        self.assertTrue(check(2, parent, 1))
        gui.GetWindowLong = lambda _, attr: 0x80000000 if attr == -16 else 0x08080080
        gui.GetForegroundWindow = lambda: 1
        gui.IsWindowEnabled = lambda _: True
        gui.GetWindow = lambda *_: 0
        client = env["_AutomationClient"] = Mock()
        uia = client.instance.return_value.IUIAutomation
        palette = SimpleNamespace(CurrentControlType=50033, CurrentIsKeyboardFocusable=True,
                                  CurrentHasKeyboardFocus=False)
        uia.ElementFromHandle.return_value = palette
        uia.RawViewWalker.GetFirstChildElement.return_value = None
        self.assertFalse(check(2, parent, 1))
        palette.CurrentHasKeyboardFocus = True
        self.assertTrue(check(2, parent, 1))
        palette.CurrentHasKeyboardFocus = False
        gui.GetWindow = lambda *_: 1
        self.assertTrue(check(2, parent, 1))
        gui.GetWindow = lambda *_: 0
        palette.CurrentControlType = 50009
        self.assertTrue(check(2, parent, 1))
        palette.CurrentControlType = 50033
        uia.RawViewWalker.GetFirstChildElement.return_value = object()
        self.assertTrue(check(2, parent, 1))
        owns.return_value = False
        self.assertFalse(check(2, parent, 1))
        owns.return_value = True
        child.parent.return_value = Mock()
        self.assertFalse(check(2, parent, 1))


if __name__ == "__main__":
    unittest.main()
