# Analyzes a 1300x300 gray rawvideo capture of probe.py: per-captured-frame
# step of each bar, repeated frames (<2 px step), skips (>1.5x ideal step) and
# torn frames (bar edge differs between rows of one lane).
import sys, numpy as np
path, W, H = sys.argv[1], 1300, 300
raw = np.fromfile(path, np.uint8); n = raw.size // (W*H)
fr = raw[:n*W*H].reshape(n, H, W)
def lane(y0, y1):
    xs, tears = [], 0
    for f in fr:
        rows = f[y0:y1] > 128
        cols = []
        for r in rows[::10]:
            idx = np.nonzero(r)[0]
            cols.append(idx.mean() if idx.size else np.nan)
        cols = np.array(cols)
        if np.isnan(cols).all(): xs.append(np.nan); continue
        if np.nanmax(cols) - np.nanmin(cols) > 2: tears += 1
        xs.append(np.nanmedian(cols))
    xs = np.array(xs); d = np.diff(xs); d = d[(~np.isnan(d)) & (d > -600)]  # drop wraps
    return d, tears
for name, (a, b) in {"css": (5, 135), "raf": (165, 295)}.items():
    d, tears = lane(a, b)
    ideal = 1200 / 75
    print(f"{name}: frames={len(d)} step mean={d.mean():.1f} sd={d.std():.1f} "
          f"dup(<2px)={np.mean(d<2)*100:.1f}% skip(>1.5x)={np.mean(d>1.5*ideal)*100:.1f}% "
          f"torn frames={tears}")
