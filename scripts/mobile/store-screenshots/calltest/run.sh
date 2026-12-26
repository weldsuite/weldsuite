#!/usr/bin/env bash
# A phone call during a meeting, then the meeting server gone for two minutes.
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd); root=$(cd "$here/../../../.." && pwd); out=$1; mkdir -p "$out"
python3 "$here/../server.py" weldmeet > "$out/server.log" 2>&1 & srv=$!
for p in 8787 7880 7881; do adb reverse tcp:$p tcp:$p; done
adb shell "echo 'chrome --disable-fre --no-default-browser-check --no-first-run' > /data/local/tmp/chrome-command-line"
adb shell am set-debug-app --persistent com.android.chrome
adb install -r "$root/apps/android/apps/weldmeet/build/outputs/apk/debug/weldmeet-debug.apk"
maestro test --test-output-dir "$out/maestro" "$here/join.yaml" || { adb exec-out screencap -p > "$out/join-failed.png"; exit 1; }
state() {
  echo "=== $1"
  adb shell dumpsys audio > "$out/audio-$1.txt"
  grep -iE "mode owner|requested mode|actual mode|- mMode|^ *mMode|CommunicationDevice|preferred comm|mic mute|MicMute|isSpeakerphone" "$out/audio-$1.txt" | head -14
  grep -A6 "Audio Focus stack" "$out/audio-$1.txt" | cut -c1-240
  grep -iE "weldmeet|silenced" "$out/audio-$1.txt" | grep -iE "silenced|rec " | tail -3 | cut -c1-240
  adb exec-out screencap -p > "$out/$1.png"
}
screen() {
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1; adb shell cat /sdcard/ui.xml > "$out/ui-$1.xml"
  echo "$1: $(grep -oE 'resource-id="room[a-z-]*"' "$out/ui-$1.xml" | sort -u | tr '\n' ' ')"
}
sleep 3; state 1-meeting; screen 1-meeting
adb emu gsm call 5551234; sleep 5; state 2-ringing
adb emu gsm accept 5551234; adb shell input keyevent KEYCODE_CALL; sleep 6; state 3-in-phone-call
adb emu gsm cancel 5551234; sleep 7; adb shell am start -n com.weldsuite.weldmeet/.MainActivity; sleep 3; state 4-after-phone-call; screen 4-after
docker stop -t 1 livekit
for i in 1 2 3 4 5; do sleep 25; screen "5-server-gone-$((i*25))s"; done
docker start livekit; sleep 40; screen 6-server-back; adb exec-out screencap -p > "$out/6-server-back.png"
docker logs --since 60s livekit 2>&1 | grep -iE "participant active|mediaTrack published|starting RTC" | cut -c1-260
adb logcat -d > "$out/logcat.txt"; grep -c join "$out/server.log"; grep -a "session" "$out/server.log" | tail -12; kill $srv
exit 0
