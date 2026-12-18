#!/usr/bin/env bash
# Measures what a WebKitGTK window actually presents, which the in-page rAF
# harness cannot: records the probe window at 75 fps (by X window id, so it
# reads the window's own pixmap under XWayland) and reports frame cadence and
# tearing for CSS (compositor) and rAF (main thread) animation.
# Needs: python3-gi with WebKit2 4.1, ffmpeg, xwininfo, numpy.
# Usage: scripts/perf/presentation/run.sh [VAR=value ...]
#   e.g. scripts/perf/presentation/run.sh WEBKIT_DISABLE_DMABUF_RENDERER=1
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
env GDK_BACKEND=x11 "$@" python3 "$here/probe.py" 12 2>/dev/null &
pid=$!
sleep 3
wid=$(xwininfo -name wkprobe | awk '/Window id/{print $4}')
ffmpeg -loglevel error -y -f x11grab -draw_mouse 0 -framerate 75 -window_id "$wid" -i "$DISPLAY" \
  -t 6 -vf scale=1300:300 -pix_fmt gray -f rawvideo "$out/capture.raw"
wait "$pid"
echo "env: ${*:-defaults}"
python3 "$here/analyze.py" "$out/capture.raw"
