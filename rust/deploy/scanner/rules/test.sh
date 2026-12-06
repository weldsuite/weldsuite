#!/bin/bash
# Runs every rule's own test file in Opengrep's test mode (the GitLab rules
# are maintained against Semgrep, so some may not behave the same on Opengrep).
#
#   test.sh <rules-test dir> [known-failures.txt]
#
# <rules-test dir> is what build.sh writes to <out>/rules-test: each source's
# rules next to their test files. Fails on a rule that fails its test and is
# not in known-failures.txt, on a rule that cannot be loaded, and when a
# known failure stops failing (so the list shrinks). Needs opengrep and jq.
set -euo pipefail

tests=${1:?usage: test.sh <rules-test dir> [known-failures.txt]}
known=${2:-$(dirname "$0")/known-failures.txt}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

: > "$work/failing"
: > "$work/broken"
: > "$work/untested"
cd "$tests"
for source in */; do
  source=${source%/}
  opengrep test --json "$source" > "$work/$source.json" 2> "$work/$source.err" || true
  jq -e . "$work/$source.json" > /dev/null || { echo "$source: opengrep test gave no JSON" >&2; cat "$work/$source.err" >&2; exit 1; }
  jq -r '.results | to_entries[] | .key as $f | .value.checks | to_entries[] | select(.value.passed | not) | "\($f) \(.key)"' "$work/$source.json" >> "$work/failing"
  jq -r '.config_with_errors[]? | if type == "string" then . else (.path // tostring) end' "$work/$source.json" >> "$work/broken"
  jq -r '.config_missing_tests[]? | if type == "string" then . else (.path // tostring) end' "$work/$source.json" >> "$work/untested"
  total=$(jq '[.results[].checks[]] | length' "$work/$source.json")
  echo "$source: $total checks tested"
done
sort -u "$work/failing" -o "$work/failing"
grep -vE '^[[:space:]]*(#|$)' "$known" 2>/dev/null | sort -u > "$work/known" || true

status=0
if [ -s "$work/broken" ]; then
  echo "rules that cannot be loaded:" >&2; sort -u "$work/broken" >&2; status=1
fi
new=$(comm -23 "$work/failing" "$work/known" || true)
if [ -n "$new" ]; then
  echo "rules that fail their own test (new):" >&2; echo "$new" >&2; status=1
fi
fixed=$(comm -13 "$work/failing" "$work/known" || true)
if [ -n "$fixed" ]; then
  echo "known failures that pass now (remove them from known-failures.txt):" >&2; echo "$fixed" >&2; status=1
fi
if [ -s "$work/untested" ]; then
  echo "rules without a test file: $(sort -u "$work/untested" | wc -l)"
fi
echo "failing: $(wc -l < "$work/failing"), known: $(wc -l < "$work/known")"
exit $status
