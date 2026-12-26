#!/usr/bin/env bash
# App Store screenshots of one native app, on a Mac with Xcode, Tuist, Maestro
# and Python with PyYAML:
#
#   bash scripts/mobile/store-screenshots/run.sh WeldDrive [output folder]
#
# Builds the app for the simulator against the demo server (server.py), signs
# in there and walks through flows/<app>.yaml on an iPhone and an iPad in the
# sizes App Store Connect asks for (6.9 and 13 inch).
set -euo pipefail

scheme=$1
app=$(tr '[:upper:]' '[:lower:]' <<<"$scheme")
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../../.." && pwd)
out=${2:-$root/store-screenshots}
work=$(mktemp -d)
mkdir -p "$out"
out=$(cd "$out" && pwd)

python3 "$here/server.py" "$app" --check

cd "$root/apps/ios"
tuist generate --no-open
# Plain http to the demo server on this Mac; only in this build.
plist=$(find Derived -name "$scheme-Info.plist" | head -1)
/usr/libexec/PlistBuddy -c "Add :NSAppTransportSecurity dict" -c "Add :NSAppTransportSecurity:NSAllowsLocalNetworking bool true" "$plist"
xcodebuild build -workspace WeldSuite.xcworkspace -scheme "$scheme" -configuration Debug \
  -destination 'generic/platform=iOS Simulator' -derivedDataPath "$work/build" \
  -skipPackagePluginValidation -skipMacroValidation ONLY_ACTIVE_ARCH=NO ARCHS=arm64 \
  WELD_EU_SERVER_URL=http://localhost:8787 | xcbeautify
bundle="$work/build/Build/Products/Debug-iphonesimulator/$scheme.app"

python3 "$here/server.py" "$app" > "$out/server.log" 2>&1 &
server=$!
trap 'kill $server' EXIT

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

status=0
for device in "iphone:iPhone.*Pro Max" "ipad:iPad Pro 13"; do
  folder=${device%%:*}
  udid=$(create "store-$folder" "${device#*:}")
  xcrun simctl bootstatus "$udid" -b
  xcrun simctl status_bar "$udid" override --time 9:41 --batteryState charged --batteryLevel 100 --wifiBars 3 --cellularBars 4
  xcrun simctl install "$udid" "$bundle"
  mkdir -p "$out/$folder"
  # Maestro writes the flow's pictures to takeScreenshot/ in this folder.
  maestro --device "$udid" test --test-output-dir "$out/$folder-maestro" "$here/flows/$app.yaml" || status=1
  xcrun simctl io "$udid" screenshot "$out/$folder-last.png" || true
  find "$out/$folder-maestro" -name '*.png'
  # App Store Connect refuses a picture with an alpha channel, so JPEG.
  find "$out/$folder-maestro" -path '*/takeScreenshot/*' -name '*.png' | while read -r picture; do
    sips -s format jpeg -s formatOptions 95 "$picture" --out "$out/$folder/$(basename "$picture" .png).jpg" >/dev/null
  done
  if [ -z "$(ls "$out/$folder")" ]; then
    echo "No pictures for $folder" >&2
    status=1
  fi
  xcrun simctl delete "$udid"
done
exit $status
