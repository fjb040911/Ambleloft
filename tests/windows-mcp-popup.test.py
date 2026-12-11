"""Run on any platform without importing or initializing the Windows backend."""
import ast
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, AsyncMock


class PopupTest(unittest.TestCase):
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
