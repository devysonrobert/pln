"""Reproduce PLN vector assets from the owner's original transparent PNG.

Requires Pillow and libpotrace (provided by Inkscape on Linux).
The trace uses the supplied alpha silhouette; it does not substitute lettering
or redraw the brand. Potrace's API is documented at
https://potrace.sourceforge.net/potracelib.pdf.
"""
from __future__ import annotations
import ctypes
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
class Bitmap(ctypes.Structure):
    _fields_ = [('w', ctypes.c_int), ('h', ctypes.c_int), ('dy', ctypes.c_int), ('map', ctypes.POINTER(ctypes.c_ulong))]
class Point(ctypes.Structure):
    _fields_ = [('x', ctypes.c_double), ('y', ctypes.c_double)]
class Curve(ctypes.Structure):
    _fields_ = [('n', ctypes.c_int), ('tag', ctypes.POINTER(ctypes.c_int)), ('c', ctypes.POINTER(Point * 3))]
class TracePath(ctypes.Structure):
    pass
TracePath._fields_ = [('area', ctypes.c_int), ('sign', ctypes.c_int), ('curve', Curve), ('next', ctypes.POINTER(TracePath)), ('childlist', ctypes.POINTER(TracePath)), ('sibling', ctypes.POINTER(TracePath)), ('priv', ctypes.c_void_p)]
class State(ctypes.Structure):
    _fields_ = [('status', ctypes.c_int), ('plist', ctypes.POINTER(TracePath)), ('priv', ctypes.c_void_p)]

# These enum values are defined by libpotrace's public API.
POTRACE_CURVETO = 1
POTRACE_CORNER = 2
lib = ctypes.CDLL('libpotrace.so.0')
lib.potrace_param_default.restype = ctypes.c_void_p
lib.potrace_trace.argtypes = [ctypes.c_void_p, ctypes.POINTER(Bitmap)]
lib.potrace_trace.restype = ctypes.POINTER(State)
lib.potrace_state_free.argtypes = [ctypes.POINTER(State)]
lib.potrace_param_free.argtypes = [ctypes.c_void_p]

alpha = Image.open(ROOT / 'public/pln-logo-original.png').getchannel('A')
w, h = alpha.size
bits = ctypes.sizeof(ctypes.c_ulong) * 8
dy = (w + bits - 1) // bits
words = (ctypes.c_ulong * (dy * h))()
for y in range(h):
    for x in range(w):
        if alpha.getpixel((x, y)) >= 128:
            words[y * dy + x // bits] |= 1 << (bits - 1 - x % bits)
bitmap = Bitmap(w, h, dy, words)
params = lib.potrace_param_default()
state = lib.potrace_trace(params, ctypes.byref(bitmap))
if not state or state.contents.status != 0:
    raise RuntimeError('Potrace could not complete the supplied logo trace.')

all_paths, symbol_paths = [], []
point = lambda p: f'{p.x:.3f},{p.y:.3f}'
try:
    current = state.contents.plist
    while current:
        trace = current.contents
        curve = trace.curve
        coords = [curve.c[i][j] for i in range(curve.n) for j in range(3)
                  if curve.tag[i] == POTRACE_CURVETO or j > 0]
        path = 'M' + point(curve.c[curve.n - 1][2])
        for i in range(curve.n):
            controls = curve.c[i]
            if curve.tag[i] == POTRACE_CORNER:
                path += 'L' + point(controls[1]) + ' ' + point(controls[2])
            elif curve.tag[i] == POTRACE_CURVETO:
                path += 'C' + point(controls[0]) + ' ' + point(controls[1]) + ' ' + point(controls[2])
            else:
                raise RuntimeError(f'Unknown Potrace segment: {curve.tag[i]}')
        path += 'Z'
        all_paths.append(path)
        # Original bird sits wholly left of the separated PLN lettering.
        if max(p.x for p in coords) < 315:
            symbol_paths.append(path)
        current = trace.next
finally:
    lib.potrace_state_free(state)
    lib.potrace_param_free(params)

for name, paths, viewbox, title in [
    ('pln-logo.svg', all_paths, '77 95 552 148', 'PLN Confecções Ltda'),
    ('pln-symbol.svg', symbol_paths, '78 96 228 146', 'Símbolo PLN'),
]:
    svg = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{viewbox}" '
           f'role="img" aria-label="{title}"><title>{title}</title>'
           f'<path fill="#000" fill-rule="evenodd" d="{"".join(paths)}"/></svg>\n')
    (ROOT / 'public' / name).write_text(svg)
    print(f'{name}: {len(paths)} contours; {len(svg.encode())} bytes')
