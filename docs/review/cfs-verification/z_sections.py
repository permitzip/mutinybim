# SPDX-License-Identifier: Apache-2.0
"""
Z-sections with sloping lips worked out a second way, to compare with cfs-zee.ts:
gross properties from the midline cut into short pieces, and buckling in constrained
bending from pyCUFSM, someone else's finite strip program (LGPL-3.0). pyCUFSM is run,
not copied. Sizes are out to out, inches and ksi.

  OMP_NUM_THREADS=1 python3 z_sections.py > z-sections.json     (under a minute)
"""
import json
import math
from multiprocessing import Pool

import numpy as np
from catalog_pycufsm import lowest

SECTIONS = {  # depth, top flange, bottom flange, lip, lip angle, thickness, bend radius
    "8 x 2.75 x 0.059": (8, 2.75, 2.75, 0.91, 50, 0.059, 0.1875),
    "8 x 2.75 x 0.085": (8, 2.75, 2.75, 0.95, 50, 0.085, 0.1875),
    "8 x 2.25 x 0.070": (8, 2.25, 2.25, 0.91, 50, 0.070, 0.1875),
    "10 x 2.75 x 0.085": (10, 2.75, 2.75, 0.95, 50, 0.085, 0.1875),
    "12 x 3.25 x 0.105": (12, 3.25, 3.25, 1.0, 50, 0.105, 0.1875),
    "8 x 2.5 x 0.075, square lips": (8, 2.5, 2.5, 0.75, 90, 0.075, 0.1875),
    "8.5 x 2.6 / 2.9 x 0.075": (8.5, 2.6, 2.9, 0.95, 50, 0.075, 0.1875),
}


def path(depth, top, bottom, lip, angle, t, r, per):
    """The midline from the bottom lip's edge to the top one's, bends as arcs."""
    a, m = math.radians(angle), r + t / 2
    def half(width):
        back = (r + t) * math.tan(a / 2)
        corner, flat, edge = r + t, width - (r + t) - back, lip - back
        turn = [(corner + flat + m * math.sin(p), t / 2 + m * (1 - math.cos(p))) for p in np.linspace(0, a, 5)]
        end = (turn[-1][0] + edge * math.cos(a), turn[-1][1] + edge * math.sin(a))
        web = [(corner - m * math.sin(p), t / 2 + m * (1 - math.cos(p))) for p in np.linspace(math.pi / 2, 0, 5)]
        out = [tuple(q) for q in np.linspace(web[-1], turn[0], per + 1)[1:-1]]
        rise = [tuple(q) for q in np.linspace(turn[-1], end, per // 2 + 1)[1:]]
        return web + out + turn + rise  # from the web outward
    low, high = half(bottom), half(top)
    x0 = t / 2
    low = [(x - x0, y) for x, y in low]
    high = [(-(x - x0), depth - y) for x, y in high]
    web = [tuple(q) for q in np.linspace(low[0], high[0], 2 * per + 1)[1:-1]]
    return np.array(low[::-1] + web + high)


def gross(p, t):
    a, b = p[:-1], p[1:]
    l = np.hypot(*(b - a).T)
    area = t * l.sum()
    c = ((a + b) / 2 * l[:, None]).sum(0) * t / area
    q = p - c
    a, b = q[:-1], q[1:]
    def second(i, j):
        return float((t * l * (2 * a[:, i] * a[:, j] + 2 * b[:, i] * b[:, j] + a[:, i] * b[:, j] + b[:, i] * a[:, j]) / 6).sum())
    return area, float(c[1]), second(1, 1), second(0, 0), second(0, 1)


def work(item):
    name, d = item
    depth, t = d[0], d[5]
    fine = path(*d, 400)
    area, up, ix, iy, ixy = gross(fine, t)
    out = dict(dimensions=dict(zip(("depthIn", "topFlangeIn", "bottomFlangeIn", "lipIn", "lipAngleDeg", "thicknessIn", "radiusIn"), d)),
               areaIn2=round(area, 5), centroidIn=round(up, 5), ixIn4=round(ix, 5), iyIn4=round(iy, 5), ixyIn4=round(abs(ixy), 5))
    p = path(*d, 8)
    solid = np.ones(len(p) - 1, bool)
    y = p[:, 1] - up
    for side, stress in (("top", y / (depth - up)), ("bottom", -y / up)):
        waves = np.geomspace(2, 60, 56)
        v = lowest(p, solid, t, stress, waves)
        dips = [i for i in range(1, len(v) - 1) if v[i] < v[i - 1] and v[i] <= v[i + 1]]
        out[side] = [dict(halfWaveIn=round(float(waves[i]), 2), ksi=round(float(v[i]), 3)) for i in dips]
    return name, out


if __name__ == "__main__":
    with Pool() as pool:
        rows = dict(pool.map(work, SECTIONS.items(), chunksize=1))
    print('{\n "program": "pyCUFSM",\n "commit": "7e5a25aedff60ea23d76cd64f3d82bede43131fe",\n "sections": {\n  ' + ",\n  ".join(f"{json.dumps(n)}: {json.dumps(r)}" for n, r in rows.items()) + "\n }\n}")
