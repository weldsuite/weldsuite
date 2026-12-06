#!/bin/bash
# Builds the scanner's SAST rule pack from its sources (MERGE-009).
#
#   build.sh <rules dir with sources.txt, dropped.txt> <out dir>
#
# Needs git, jq and opengrep on PATH, and network (the Dockerfile's `rules`
# stage). Writes:
#
#   <out>/rules/        what ships: every rule file of every source, whole and
#                       with its licence header, under <source name>/…
#   <out>/PACK.json   sources, pinned commits, file counts and `id` (a hash of
#                       the shipped files: the pack's version)
#   <out>/THIRD_PARTY_RULES.md   each source's URL, commit, SPDX id, copyright
#                       and licence text (committed next to this script)
#   <out>/rules-test/   the same tree plus each rule's own test files, for
#                       test.sh
#   <out>/dropped.txt   the rule files Opengrep can't parse, left out
#
# Steps, each failing the build:
#   1. every source is fetched at its pinned commit (never a branch, never a
#      release zip) and its LICENSE file must hash to the pinned sha256;
#   2. only the listed folders are taken, rule files are told from test
#      fixtures (a top-level `rules:` key, not `*.test.y*ml`);
#   3. the rules that fail to parse in Opengrep are dropped, and the list must
#      equal dropped.txt, so an update that drops another rule is noticed
#      (RULES_ACCEPT_DROPS=1 prints the new list instead of failing);
#   4. THIRD_PARTY_RULES.md must name every source's commit.
set -euo pipefail

here=${1:?usage: build.sh <rules dir> <out dir>}
out=${2:?usage: build.sh <rules dir> <out dir>}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

rm -rf "$out"
mkdir -p "$out/rules" "$out/rules-test"

sources=()
while IFS= read -r line; do
  line="${line%%#*}"
  [[ -z "${line//[[:space:]]/}" ]] && continue
  sources+=("$line")
done < "$here/sources.txt"

is_rule_file() {
  case "$1" in
    *.test.yml | *.test.yaml) return 1 ;;
    *.yml | *.yaml) grep -qE '^rules:[[:space:]]*$' "$1" ;;
    *) return 1 ;;
  esac
}

pack_sources='[]'
for line in "${sources[@]}"; do
  IFS='|' read -r name url commit spdx licsha folders <<< "$line"
  name=$(echo "$name" | xargs); url=$(echo "$url" | xargs); commit=$(echo "$commit" | xargs)
  spdx=$(echo "$spdx" | xargs); licsha=$(echo "$licsha" | xargs); folders=$(echo "$folders" | xargs)
  [[ "$commit" =~ ^[0-9a-f]{40}$ ]] || { echo "$name: the commit must be a full sha, not '$commit'" >&2; exit 1; }

  repo="$work/$name"
  git init -q "$repo"
  git -C "$repo" fetch -q --depth 1 "$url" "$commit"
  git -C "$repo" checkout -q FETCH_HEAD
  [ "$(git -C "$repo" rev-parse HEAD)" = "$commit" ] || { echo "$name: fetched the wrong commit" >&2; exit 1; }
  echo "$licsha  $repo/LICENSE" | sha256sum -c - >/dev/null \
    || { echo "$name: the LICENSE no longer hashes to $licsha (reread it, update THIRD_PARTY_RULES.md)" >&2; exit 1; }
  grep -qF "$commit" "$here/THIRD_PARTY_RULES.md" \
    || { echo "$name: THIRD_PARTY_RULES.md does not name commit $commit" >&2; exit 1; }

  for folder in $folders; do
    [ -d "$repo/$folder" ] || { echo "$name: no folder $folder" >&2; exit 1; }
    while IFS= read -r -d '' file; do
      rel="${file#"$repo"/}"
      mkdir -p "$out/rules-test/$name/$(dirname "$rel")"
      cp "$file" "$out/rules-test/$name/$rel"
      if is_rule_file "$file"; then
        mkdir -p "$out/rules/$name/$(dirname "$rel")"
        cp "$file" "$out/rules/$name/$rel"
      fi
    done < <(find "$repo/$folder" -type f -print0 | sort -z)
  done
  count=$(find "$out/rules/$name" -type f | wc -l)
  pack_sources=$(jq -c --arg name "$name" --arg url "$url" --arg commit "$commit" --arg spdx "$spdx" --argjson files "$count" \
    '. + [{name: $name, url: $url, commit: $commit, spdx: $spdx, files: $files}]' <<< "$pack_sources")
done

# 3. Drop what Opengrep can't parse. One run over every rule, a tiny target.
probe="$work/probe"
mkdir -p "$probe"
echo 'x = 1' > "$probe/a.py"
opengrep scan --config "$out/rules" --no-rewrite-rule-ids --json --quiet -o "$work/parse.json" "$probe" >/dev/null 2>"$work/parse.err" || true
jq -r '.errors[]? | select(.type == "Rule parse error" or .type == "InvalidRuleSchemaError" or .type == "Invalid rule schema") | .rule_id // empty' "$work/parse.json" | sort -u > "$work/bad-ids"
: > "$work/dropped"
if [ -s "$work/bad-ids" ]; then
  while IFS= read -r id; do
    # The id may carry a path prefix; find the file that declares it.
    short="${id##*.}"
    for candidate in "$id" "$short"; do
      files=$(grep -rlE "^[[:space:]]*-[[:space:]]+id:[[:space:]]*[\"']?${candidate//./\\.}[\"']?[[:space:]]*\$" "$out/rules" --include='*.yml' --include='*.yaml' || true)
      [ -n "$files" ] && break
    done
    [ -n "$files" ] || { echo "cannot find the file of the rule that fails to parse: $id" >&2; exit 1; }
    for file in $files; do
      echo "${file#"$out"/rules/}" >> "$work/dropped"
    done
  done < "$work/bad-ids"
fi
sort -u "$work/dropped" -o "$work/dropped"
expected=$(grep -vE '^[[:space:]]*(#|$)' "$here/dropped.txt" | sort -u || true)
actual=$(cat "$work/dropped")
if [ "$expected" != "$actual" ]; then
  echo "the rules that fail to parse differ from dropped.txt." >&2
  echo "--- expected" >&2; echo "$expected" >&2
  echo "--- actual" >&2; echo "$actual" >&2
  if [ "${RULES_ACCEPT_DROPS:-}" != 1 ]; then
    echo "review them; RULES_ACCEPT_DROPS=1 builds with the actual list." >&2
    exit 1
  fi
fi
while IFS= read -r file; do
  [ -z "$file" ] && continue
  rm -f "$out/rules/$file" "$out/rules-test/$file"
done < "$work/dropped"
cp "$work/dropped" "$out/dropped.txt"
# Folders left empty by the drops.
find "$out/rules" -type d -empty -delete

# The pack's version: a hash over every shipped file's path and content.
id=$(cd "$out/rules" && find . -type f | LC_ALL=C sort | xargs sha256sum | sha256sum | cut -c1-16)
total=$(find "$out/rules" -type f | wc -l)
jq -n --arg id "$id" --argjson sources "$pack_sources" --argjson files "$total" --slurpfile dropped <(jq -R . "$work/dropped") \
  '{id: $id, files: $files, sources: $sources, dropped: $dropped}' > "$out/PACK.json"
cp "$here/THIRD_PARTY_RULES.md" "$out/THIRD_PARTY_RULES.md"
echo "rule pack $id: $total files, $(wc -l < "$work/dropped") dropped"
