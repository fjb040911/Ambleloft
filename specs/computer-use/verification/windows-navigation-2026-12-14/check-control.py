"""Isolated Windows-MCP 0.9.1 method checks. No real input, hooks or configuration changes."""
import ast
import math
import sys
import threading
import time
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock

source = Path(sys.argv[1]) / 'desktop/control.py'
methods = {node.name: node for cls in ast.parse(source.read_text(encoding='utf8')).body
           if isinstance(cls, ast.ClassDef) for node in cls.body if isinstance(node, ast.FunctionDef)}
names = ('open_consent', 'begin_call', 'checkpoint')
class ControlBlocked(Exception):
    pass

current_request_closed = SimpleNamespace(get=lambda: None)
get_step_count = lambda: 0
exec(compile(ast.Module(body=[methods[name] for name in names], type_ignores=[]), str(source), 'exec'))

def state():
    return SimpleNamespace(_state='ready', status=lambda: {'state':'ready'}, _lock=threading.Lock(),
        _consented=False, _declined=False, consent_countdown_seconds=0, _stop=threading.Event(),
        _pressed=False, _mouse_down=False, _fast_takeover=False, _fast_pending=False, _emergency=False,
        _rotating=False, _visual_paused=False, _tick_locked=lambda _: False, _snapshot_locked=lambda _: {"state":"ready"},
        _suppress=True, _generation=2, input_ledger=Mock(), _set_locked=lambda _: False,
        _active_calls=0, _active_call_since=None)

s = state()
assert not open_consent(s)
s.consent_countdown_seconds = 10
assert open_consent(s)
print('PASS prompt disabled at 0 and present at 10')
for phase, field, value in [
    ('begin', '_pressed', True), ('begin', '_mouse_down', True),
    ('begin', '_state', 'user'), ('begin', '_fast_pending', True),
    ('begin', '_fast_takeover', True), ('checkpoint', '_fast_takeover', True),
    ('checkpoint', '_generation', 3),
]:
    s = state()
    s._snapshot_locked = lambda _: {'state':s._state}
    if phase == 'checkpoint':
        s._state = 'ai'
        checkpoint(s, 2)
    setattr(s, field, value)
    try:
        if phase == 'begin':
            begin_call(s, 'Click')
        else:
            checkpoint(s, 2)
    except ControlBlocked as e:
        print('PASS', phase, field, value, e.args[0])
    else:
        raise AssertionError(field)
