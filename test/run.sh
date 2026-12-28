#!/bin/bash
# Runs the end-to-end test on a virtual 1920x1080 screen with a colour chart behind the app.
mkdir -p /tmp/t; python3 test/make-beat.py "/tmp/t/130 Silent Voice.wav"
export DISPLAY=:77; Xvfb :77 -screen 0 1920x1080x24 >/dev/null 2>&1 & X=$!; sleep 1
npx electron --no-sandbox --user-data-dir=/tmp/t/chart test/chart.js >/dev/null 2>&1 & C=$!; sleep 3
timeout ${T:-900} node ${1:-test/e2e.js}; R=$?; kill $C $X; exit $R
