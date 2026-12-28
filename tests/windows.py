"""Exercise the installed release on the disposable Actions desktop."""
import ctypes as c
from ctypes import wintypes as w
from pathlib import Path
import subprocess
import sys
import time

from PIL import ImageGrab

u = c.windll.user32
u.SetProcessDPIAware()
u.GetForegroundWindow.restype = w.HWND
u.SetForegroundWindow.argtypes = [w.HWND]
u.GetWindowRect.argtypes = [w.HWND, c.POINTER(w.RECT)]
u.GetWindowTextW.argtypes = [w.HWND, w.LPWSTR, c.c_int]
u.GetWindowThreadProcessId.argtypes = [w.HWND, c.POINTER(w.DWORD)]
u.ShowWindow.argtypes = [w.HWND, c.c_int]
u.MoveWindow.argtypes = [w.HWND, c.c_int, c.c_int, c.c_int, c.c_int, w.BOOL]


def find_window(app):
    matches = []

    @c.WINFUNCTYPE(w.BOOL, w.HWND, w.LPARAM)
    def visit(hwnd, _):
        pid = w.DWORD()
        u.GetWindowThreadProcessId(hwnd, c.byref(pid))
        if pid.value == app.pid:
            title = c.create_unicode_buffer(512)
            u.GetWindowTextW(hwnd, title, len(title))
            if 'ycant' in title.value:
                matches.append((hwnd, title.value))
        return True

    u.EnumWindows(visit, 0)
    return matches


def ctrl(code):
    u.keybd_event(0x11, 0, 0, 0)
    u.keybd_event(code, 0, 0, 0)
    u.keybd_event(code, 0, 2, 0)
    u.keybd_event(0x11, 0, 2, 0)
    time.sleep(.4)


def smoke(step):
    app = subprocess.Popen([sys.argv[1], str(path)])
    try:
        for _ in range(80):
            time.sleep(.25)
            if app.poll() is not None:
                raise RuntimeError(f'early exit {app.returncode}')
            matches = find_window(app)
            if matches:
                break
        else:
            raise RuntimeError(f'Window not found, windows {matches}')
        hwnd, title = matches[0]
        print('Opened', title, flush=True)
        u.ShowWindow(hwnd, 9)
        u.MoveWindow(hwnd, 0, 0, 980, 780, True)
        u.SetForegroundWindow(hwnd)
        for _ in range(40):
            time.sleep(.4)
            rect = w.RECT()
            u.GetWindowRect(hwnd, c.byref(rect))
            screen = ImageGrab.grab(bbox=(rect.left, rect.top, rect.right, rect.bottom))
            colors = {rgb: count for count, rgb in screen.getcolors(1000000)}
            if colors.get((255, 241, 226), 0) > 100 and colors.get((244, 246, 247), 0) > 500:
                break
        else:
            raise RuntimeError('Ordinary and feedback nodes not visible')
        print('WebView2 node fill pixels', colors[(244, 246, 247)], colors[(255, 241, 226)], flush=True)
        if not step:
            assert u.GetForegroundWindow() == hwnd, 'Window does not have keyboard focus'
            other = path.with_suffix('.tmp')
            other.write_bytes(external)
            other.replace(path)
            time.sleep(1)
            ctrl(0x23)  # End
            u.keybd_event(ord('X'), 0, 0, 0)
            u.keybd_event(ord('X'), 0, 2, 0)
            time.sleep(.5)
            ctrl(ord('S'))
            for _ in range(40):
                if path.read_bytes() == external + b'x':
                    break
                time.sleep(.25)
        assert path.read_bytes() == external + b'x', path.read_bytes()[-32:]
        print('File comparison passed', step, flush=True)
    finally:
        ImageGrab.grab().save(f'windows-{step}.png')
        app.terminate()
        app.wait(timeout=15)


path = Path('中文 目录/写作.md').absolute()
path.parent.mkdir(exist_ok=True)
original = Path('tests/note.md').read_bytes()
path.write_bytes(original)
external = original + b'\nexternal'
for step in range(2):
    smoke(step)
