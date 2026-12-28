"""Run under a fresh Xvfb server, with no real desktop attached."""
import ctypes as c
import os
from pathlib import Path
import subprocess
import sys
import time

x = c.CDLL('libX11.so.6')
xt = c.CDLL('libXtst.so.6')
x.XOpenDisplay.restype = c.c_void_p
display = c.c_void_p(x.XOpenDisplay(None))
assert display.value

def keys(*names):
    codes = [x.XKeysymToKeycode(display, x.XStringToKeysym(n.encode())) for n in names]
    for code in codes:
        xt.XTestFakeKeyEvent(display, code, True, 0)
    for code in reversed(codes):
        xt.XTestFakeKeyEvent(display, code, False, 0)
    x.XSync(display, False)
    time.sleep(.25)

path = Path('中文 目录/写作.md').absolute()
path.parent.mkdir(exist_ok=True)
original = Path('tests/note.md').read_bytes()
path.write_bytes(original)
external = original + b'\nexternal'
for i in range(2):
    app = subprocess.Popen([sys.argv[1], str(path)])
    try:
        for attempt in range(20):
            time.sleep(.6)
            assert app.poll() is None
            subprocess.run(['import', '-window', 'root', 'fedora.png'], check=True)
            pixels = subprocess.check_output(['magick','fedora.png','-depth','8','RGB:-'])
            if pixels.count(bytes.fromhex('fff1e2'))>100 and pixels.count(bytes.fromhex('f4f6f7'))>500:
                break
        else:
            raise RuntimeError('no feedback and ordinary nodes visible on the installed desktop')
        if not i:
            other = path.with_suffix('.tmp')
            other.write_bytes(external)
            other.replace(path)
            time.sleep(1)
            keys('Control_L','End')
            keys('x')
            keys('Control_L','s')
            time.sleep(.6)
        else:
            path.unlink()
            time.sleep(.5)
            keys('Control_L','End')
            keys('Control_L','s')
            time.sleep(.6)
        assert path.read_bytes()==external+b'x',path.read_bytes()[-35:]
        print('WebKitGTK write/reopen pass',i,flush=True)
    finally:
        app.terminate()
        app.wait(timeout=10)
