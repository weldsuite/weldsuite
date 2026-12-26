#!/usr/bin/env bash
# Google Play screenshots (1080x1920) of one native Android app, already built
# with patch.py, on a running emulator:
#
#   bash scripts/mobile/store-screenshots/android/run.sh weldcrm <output folder>
set -euo pipefail
app=$1
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../../../.." && pwd)
mkdir -p "$2/phone"
out=$(cd "$2" && pwd)

python3 "$here/../server.py" "$app" > "$out/server.log" 2>&1 &
trap 'kill %1 || true' EXIT
adb reverse tcp:8787 tcp:8787
adb reverse tcp:7880 tcp:7880
adb reverse tcp:7881 tcp:7881
adb shell wm size 1080x1920
adb shell wm density 420
adb shell settings put secure navigation_mode 2 || true
adb shell cmd overlay enable-exclusive --category com.android.internal.systemui.navbar.gestural || true
# Chrome without its first-run pages.
adb shell "echo 'chrome --disable-fre --no-default-browser-check --no-first-run' > /data/local/tmp/chrome-command-line"
adb shell am set-debug-app --persistent com.android.chrome
adb install -r "$root/apps/android/apps/$app/build/outputs/apk/debug/$app-debug.apk"
# A quiet status bar.
adb shell settings put global sysui_demo_allowed 1
demo() { adb shell am broadcast -a com.android.systemui.demo -e command "$@" >/dev/null; }
quiet() {
  demo enter; demo clock -e hhmm 0941; demo battery -e level 100 -e plugged false
  demo network -e wifi show -e level 4 -e fully true; demo network -e mobile hide
  demo notifications -e visible false
}
# The new screen size restarts the status bar, which forgets this: keep asking.
(while true; do quiet; sleep 4; done) &
bar=$!
trap 'kill %1 $bar 2>/dev/null || true' EXIT
# A time zone where it is morning now, for the times in the pictures.
offset=$(( (9 - 10#$(date -u +%H) + 36) % 24 - 12 ))
if [ $offset -ge 0 ]; then zone="Etc/GMT-$offset"; else zone="Etc/GMT+$((-offset))"; fi
adb shell cmd alarm set-timezone "$zone" || true

status=0
maestro test --test-output-dir "$out/maestro" "$here/flows/$app.yaml" || status=1
adb exec-out screencap -p > "$out/last.png" || true
if [ "$app" = weldmeet ]; then
  kill $bar || true; sleep 6; demo exit || true
  adb shell screenrecord --size 720x1280 --bit-rate 4000000 --time-limit 170 /sdcard/video.mp4 &
  recorder=$!
  maestro test --test-output-dir "$out/maestro-video" "$here/flows/video-weldmeet.yaml" || status=1
  sleep 3
  adb shell dumpsys activity services com.weldsuite.weldmeet | grep -i "isForeground\|foregroundServiceType\|types=" || true
  adb shell cmd statusbar expand-notifications
  sleep 3
  maestro test --test-output-dir "$out/maestro-video-back" "$here/flows/video-weldmeet-back.yaml" || status=1
  adb shell pkill -INT screenrecord || true
  wait $recorder || true
  sleep 3
  adb pull /sdcard/video.mp4 "$out/video.mp4" || status=1
  adb exec-out screencap -p > "$out/video-last.png" || true
fi
adb logcat -d > "$out/logcat.txt" || true
find "$out" -path '*/takeScreenshot/*' -name '*.png' -exec cp {} "$out/phone/" \;
ls "$out/phone"
# A small overview in the log, for checking a run without its artifact.
python3 "$here/overview.py" "$out"
grep "NOT FOUND" "$out/server.log" | sort | uniq -c || true
if [ "$app" = weldmeet ]; then
  grep -a "session" "$out/server.log" | tail -20 || true
  docker logs livekit 2>&1 | cut -c1-400 | tail -60
  grep -aiE "livekit|weldmeet.*(exception|error)|peerconnection" "$out/logcat.txt" | cut -c1-300 | tail -80 || true
fi
exit $status
