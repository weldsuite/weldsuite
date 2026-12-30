#!/usr/bin/env bash
# App Store screenshots of one native app, on a Mac with Xcode, Tuist, Maestro
# and Python with PyYAML:
#
#   bash scripts/mobile/store-screenshots/run.sh WeldDrive [output folder] ["iphone ipad"]
#
# Builds the app for the simulator against the demo server (server.py), signs
# in there and walks through flows/<app>.yaml on an iPhone and an iPad in the
# sizes App Store Connect asks for (6.9 and 13 inch), in English and Dutch.
set -euo pipefail

scheme=$1
app=$(tr '[:upper:]' '[:lower:]' <<<"$scheme")
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../../.." && pwd)
out=${2:-$root/store-screenshots}
devices=${3:-iphone ipad}
work=$(mktemp -d)
mkdir -p "$out"
out=$(cd "$out" && pwd)

python3 "$here/server.py" "$app" --check

python3 "$here/flows.py" "$app" ios "$out/flow.yaml"
cd "$root/apps/ios"
if [ "$app" = weldpass ]; then
  # A simulator has no passcode to unlock with; only in this build.
  perl -0pi -e 's/try await context\.evaluatePolicy\([^\n]*\)/true/; s/LAContext\(\)\.canEvaluatePolicy\(\.deviceOwnerAuthentication, error: nil\)/true/' WeldKit/Sources/WeldCore/AppLock.swift
  # An item keeps itself out of screenshots.
  perl -pi -e 's/isSecureTextEntry = true/isSecureTextEntry = false/' Apps/WeldPass/Sources/ScreenCapture.swift
fi
if [ "$app" = welddrive ]; then
  # A starred file has the same words as the tab.
  perl -pi -e 's/label: DriveStrings\.browserStarredLabel/label: "\xE2\x98\x85"/' Apps/WeldDrive/Sources/ItemViews.swift
fi
if [ "$app" = weldchat ]; then
  # This machine is too slow for the time the app gives a chat to lay itself out.
  perl -pi -e 's/milliseconds\(100\)/seconds(4)/' Apps/WeldChat/Sources/Channel/ChannelView.swift
fi
git diff --stat
if [ "$app" = weldmeet ]; then
  # The invitation link shows the real address, not the demo server's.
  perl -0pi -e 's/return "\\\(base\)\/w\//return "https:\/\/weldsuite.eu\/w\//' Apps/WeldMeet/Sources/MeetLogic.swift
  grep -q 'return "https://weldsuite.eu/w/' Apps/WeldMeet/Sources/MeetLogic.swift
fi
# A time zone where it is morning now, for the times in the pictures. Only on
# a CI machine, which is thrown away afterwards; the simulators take it over.
zone=$(date +%Z)
if [ -n "${CI:-}" ]; then
  offset=$(( (9 - 10#$(date -u +%H) + 36) % 24 - 12 ))
  if [ $offset -ge 0 ]; then zone="Etc/GMT-$offset"; else zone="Etc/GMT+$((-offset))"; fi
  sudo ln -sf "/var/db/timezone/zoneinfo/$zone" /etc/localtime
  date
fi
# Makes a simulator of the newest device whose name matches, on the newest iOS
# here that takes it: Xcode lists devices its runtimes can't run.
create() {
  local runtime type udid
  for runtime in $(xcrun simctl list runtimes --json | jq -r '[.runtimes[] | select(.isAvailable and (.identifier | test("iOS")))] | sort_by(.version | split(".") | map(tonumber)) | reverse[].identifier'); do
    for type in $(xcrun simctl list devicetypes --json | jq -r --arg name "$2" '[.devicetypes[] | select(.name | test($name))] | sort_by(.name | [scan("[0-9]+") | tonumber]) | reverse[].identifier'); do
      # simctl writes why it failed to standard output, where the id goes too.
      if udid=$(xcrun simctl create "$1" "$type" "$runtime" 2>/dev/null); then
        echo "$1: $type on $runtime" >&2
        echo "$udid"
        return
      fi
    done
  done
  echo "No simulator for $2" >&2
  xcrun simctl list runtimes >&2
  xcrun simctl list devicetypes >&2
  return 1
}

# The first start of a simulator takes minutes, so it happens during the build.
device() {
  if [ "$1" = iphone ]; then create store-iphone "iPhone.*Pro Max"; else create store-ipad "iPad Pro 13"; fi
}
first=$(device "${devices%% *}")
xcrun simctl boot "$first"
tuist generate --no-open
# Plain http to the demo server on this Mac; only in this build.
plist=$(find Derived -name "$scheme-Info.plist" | head -1)
/usr/libexec/PlistBuddy -c "Add :NSAppTransportSecurity dict" -c "Add :NSAppTransportSecurity:NSAllowsLocalNetworking bool true" "$plist"
xcodebuild build -workspace WeldSuite.xcworkspace -scheme "$scheme" -configuration Debug \
  -destination 'generic/platform=iOS Simulator' -derivedDataPath "$work/build" \
  -skipPackagePluginValidation -skipMacroValidation ONLY_ACTIVE_ARCH=NO ARCHS=arm64 \
  WELD_EU_SERVER_URL=http://localhost:8787 | xcbeautify
bundle="$work/build/Build/Products/Debug-iphonesimulator/$scheme.app"

server=
trap 'kill $server 2>/dev/null || true' EXIT

status=0
for folder in $devices; do
  udid=$first
  [ "$folder" = "${devices%% *}" ] || udid=$(device "$folder")
  xcrun simctl bootstatus "$udid" -b >/dev/null
  xcrun simctl install "$udid" "$bundle"
  for lang in en nl; do
    TZ=$zone python3 "$here/server.py" "$app" --lang $lang > "$out/server-$folder-$lang.log" 2>&1 &
    server=$!
    curl -fsS --retry 300 --retry-connrefused --retry-delay 1 -o /dev/null http://localhost:8787/config.json
    # An app takes the language when it starts.
    region=$([ $lang = nl ] && echo NL || echo GB)
    xcrun simctl spawn "$udid" defaults write "Apple Global Domain" AppleLanguages -array "$lang-$region"
    xcrun simctl spawn "$udid" defaults write "Apple Global Domain" AppleLocale "${lang}_$region"
    # The pictures show the time they were taken, like the times in them.
    (while true; do
      xcrun simctl status_bar "$udid" override --time "$(TZ=$zone date +%H:%M)" --batteryState charged --batteryLevel 100 --wifiBars 3 --cellularBars 4 || true
      sleep 30
    done) &
    bar=$!
    # Maestro writes the flow's pictures to takeScreenshot/ in this folder.
    results="$out/maestro-$folder-$lang"
    # Maestro sometimes hangs, so each try has a time limit; the flow starts
    # with a clean app. A first try after a slow start can take 10 minutes.
    done=
    for try in 1 2 3; do
      rm -rf "$results"
      if perl -e 'alarm shift; exec @ARGV' 900 maestro --device "$udid" test --test-output-dir "$results" "$out/flow.yaml"; then done=1; break; fi
      echo "Try $try failed"
      pkill -f maestro || true
    done
    if [ -z "$done" ]; then
      status=1
      xcrun simctl io "$udid" screenshot --type=jpeg "$out/last-$folder-$lang.jpg" || true
      sips -Z 1000 "$out/last-$folder-$lang.jpg" >/dev/null || true
    fi
    mkdir -p "$out/$lang/$folder"
    # App Store Connect refuses a picture with an alpha channel, so JPEG.
    find "$results" -path '*/takeScreenshot/*' -name '*.png' | while read -r picture; do
      sips -s format jpeg -s formatOptions 95 "$picture" --out "$out/$lang/$folder/$(basename "$picture" .png).jpg" >/dev/null
    done
    grep -E "NOT FOUND|Traceback" "$out/server-$folder-$lang.log" | sort | uniq -c || true
    kill $server $bar; wait $server $bar 2>/dev/null || true
  done
  xcrun simctl delete "$udid"
  # Per device, so a run that is stopped halfway still has these.
  python3 "$here/log_pictures.py" "$out" "$folder"
done
exit $status
