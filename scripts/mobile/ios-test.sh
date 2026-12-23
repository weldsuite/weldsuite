#!/usr/bin/env bash
# Runs `xcodebuild test` on the simulator $SIMULATOR (its udid) for CI, and
# once more when the simulator hung before a test bundle could start.
#
#   bash scripts/mobile/ios-test.sh <name> <xcodebuild arguments…>
#
# On CI's machines the simulator now and then never starts a test bundle ("The
# test runner hung before establishing connection."): nothing of ours ran, and
# the same commit passes the next time. The second run is only for that. When
# a test failed as well, or the build did, the first run counts.
#
# The result bundles are $RUNNER_TEMP/results/<name>.xcresult, and
# <name>-retry.xcresult of a second run.
set -eo pipefail

HUNG='The test runner hung before establishing connection.'

name=$1
shift
results="$RUNNER_TEMP/results"

run() {
  local bundle=$1
  shift
  # pipefail: xcbeautify would otherwise hide xcodebuild's exit code.
  xcodebuild test "$@" -destination "id=$SIMULATOR" -resultBundlePath "$bundle" \
    -skipPackagePluginValidation -skipMacroValidation | xcbeautify --renderer github-actions
}

# Whether all that failed in a result bundle is the simulator's hang. No bundle,
# or one without failures (the build failed), is not.
only_hung() {
  local bundle=$1
  xcrun xcresulttool get test-results summary --path "$bundle" \
    | jq -e --arg hung "$HUNG" '(.testFailures // []) | length > 0 and all(.failureText == $hung)' >/dev/null
}

status=0
run "$results/$name.xcresult" "$@" || status=$?
if [[ "$status" -eq 0 ]]; then exit 0; fi
if ! only_hung "$results/$name.xcresult"; then exit "$status"; fi

echo "::warning title=iOS simulator hung::$name: the simulator never started a test bundle; running the tests again."
xcrun simctl shutdown "$SIMULATOR" || true
run "$results/$name-retry.xcresult" "$@"
