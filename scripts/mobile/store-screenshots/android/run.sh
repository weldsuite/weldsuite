#!/usr/bin/env bash
# Google Play screenshots (1080x1920) of one native Android app, already built
# with patch.py, on a running emulator, in English and Dutch:
#
#   bash scripts/mobile/store-screenshots/android/run.sh weldcrm <output folder>
set -euo pipefail
app=$1
here=$(cd "$(dirname "$0")/.." && pwd)
root=$(cd "$here/../../.." && pwd)
mkdir -p "$2"
out=$(cd "$2" && pwd)
python3 "$here/flows.py" "$app" android "$out/flow.yaml"

adb reverse tcp:8787 tcp:8787
adb shell wm size 1080x1920
adb shell wm density 420
adb shell settings put secure navigation_mode 2 || true
adb shell cmd overlay enable-exclusive --category com.android.internal.systemui.navbar.gestural || true
adb shell settings put system time_12_24 24
adb shell svc power stayon true
# Chrome without its first-run pages.
adb shell "echo 'chrome --disable-fre --no-default-browser-check --no-first-run' > /data/local/tmp/chrome-command-line"
adb shell am set-debug-app --persistent com.android.chrome
# WeldPass needs a phone with a lock screen.
if [ "$app" = weldpass ]; then
  # Unlocked before it gets a PIN, it stays unlocked.
  adb shell input keyevent WAKEUP; adb shell wm dismiss-keyguard; sleep 5
  adb shell locksettings set-pin 1111; sleep 2
  for _ in 1 2 3 4 5; do
    adb shell dumpsys window policy | grep -q "showing=true" || break
    adb shell wm dismiss-keyguard; sleep 5
    adb shell input text 1111; adb shell input keyevent ENTER; sleep 5
  done
  adb shell dumpsys window policy | grep "showing=" || true
fi
# A time zone where it is morning now, for the times in the pictures.
offset=$(( (9 - 10#$(date -u +%H) + 36) % 24 - 12 ))
if [ $offset -ge 0 ]; then zone="Etc/GMT-$offset"; else zone="Etc/GMT+$((-offset))"; fi
adb shell settings put global auto_time_zone 0
adb shell cmd alarm set-timezone "$zone" || true
echo "Time zone: $(adb shell getprop persist.sys.timezone), wanted $zone"
# A quiet status bar.
adb shell settings put global sysui_demo_allowed 1
demo() { adb shell am broadcast -a com.android.systemui.demo -e command "$@" >/dev/null; }
quiet() {
  demo enter; demo clock -e hhmm "$(TZ=$zone date +%H%M)"; demo battery -e level 100 -e plugged false
  demo network -e wifi show -e level 4 -e fully true; demo network -e mobile hide
  demo notifications -e visible false
}
# The new screen size restarts the status bar, which forgets this: keep asking.
(while true; do quiet || true; sleep 4; done) &
bar=$!
server=
trap 'kill $bar $server 2>/dev/null || true' EXIT

status=0
for lang in en nl; do
  TZ=$zone python3 "$here/server.py" "$app" --lang $lang > "$out/server-$lang.log" 2>&1 &
  server=$!
  adb uninstall "com.weldsuite.$app" >/dev/null 2>&1 || true
  adb install "$root/apps/android/apps/$app/build/outputs/apk/debug/$app-debug.apk"
  adb shell cmd locale set-app-locales "com.weldsuite.$app" --user 0 --locales "${lang/en/en-GB}"
  adb logcat -c || true
  maestro test --test-output-dir "$out/maestro-$lang" "$out/flow.yaml" || { status=1; adb logcat -d '*:E' | tail -40; }
  adb exec-out screencap -p > "$out/last-$lang.png" || true
  find "$out/maestro-$lang" -path '*/takeScreenshot/*' -name '*.png' | while read -r picture; do
    mkdir -p "$out/$lang/phone"
    python3 "$here/android/status_bar.py" \
      "$picture" "$out/$lang/phone/$(basename "$picture" .png).jpg"
  done
  if [ $status = 1 ]; then
    python3 -c 'import sys; from PIL import Image; Image.open(sys.argv[1]).convert("RGB").save(sys.argv[2], quality=70)' "$out/last-$lang.png" "$out/last-$lang.jpg" || true
  fi
  grep -E "NOT FOUND|Traceback|Error" "$out/server-$lang.log" | sort | uniq -c || true
  kill $server; wait $server 2>/dev/null || true
done
python3 "$here/log_pictures.py" "$out"
exit $status
