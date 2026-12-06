#!/bin/bash
# The scanner image end to end, the way a pod runs: the agent with no network,
# a read-only root filesystem and a tmpfs /scratch; a second container shares
# its network namespace and plays the server (snapshot upload, scan request,
# polling, results check).
#
#   [E2E_PR=1] e2e/run.sh [image-prefix] [out-dir]
#
# E2E_PR=1 runs a pull request scan instead: no secrets in the snapshot, a
# diff uploaded that adds a key-shaped line to a new file.
#
# Build first (from the repo root):
#   docker build -f rust/deploy/scanner/Dockerfile -t weldscan:e2e .
#   docker build -f rust/deploy/scanner/Dockerfile --target e2e-client -t weldscan-client:e2e .
#
# image-prefix is "weldscan" for those two tags (the default). Leaves
# <out-dir>/results.json, request.json and agent.log.
set -euo pipefail

prefix=${1:-weldscan}
out=${2:-$(mktemp -d)}
here=$(cd "$(dirname "$0")" && pwd)
agent_name=scanner-e2e-agent-$$
token=e2e-pod-token-$$
token_sha=$(printf '%s' "$token" | sha256sum | cut -d' ' -f1)
mkdir -p "$out"
out=$(cd "$out" && pwd)
# Git Bash on Windows needs the drive-letter form for a bind mount.
mount=$(cd "$out" && (pwd -W 2>/dev/null || pwd))

cleanup() {
  docker logs "$agent_name" > "$out/agent.log" 2>&1 || true
  docker rm -f "$agent_name" > /dev/null 2>&1 || true
}
trap cleanup EXIT

# The host may have no jq: the client image has one (files are in /work).
cd "$out"
jq() { MSYS_NO_PATHCONV=1 docker run --rm -i --network none -v "$mount:/work" -w /work --entrypoint jq "$prefix-client:e2e" "$@"; }

"$here/make-fixture.sh" "$out/fixture"
# A forge's archive has one top folder: the agent strips it.
mkdir -p "$out/wrapper"
rm -rf "$out/wrapper/scan-fixture-main"
cp -r "$out/fixture" "$out/wrapper/scan-fixture-main"
(cd "$out/wrapper" && tar -czf ../snapshot.tar.gz scan-fixture-main)

snapshot_secrets=true
[ -n "${E2E_PR:-}" ] && snapshot_secrets=false
cat > "$out/request.json" <<JSON
{
  "scanId": "msc_e2e",
  "kinds": ["dependency", "secret", "code", "config", "licence"],
  "mode": "full",
  "secretKey": "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff",
  "secretsInSnapshot": $snapshot_secrets,
  "storeSnippets": true
}
JSON

docker run -d --name "$agent_name" \
  --network none --read-only --tmpfs /scratch:uid=1000,gid=1000,mode=1777,size=2g \
  --cap-drop ALL --security-opt no-new-privileges \
  -e SCANNER_TOKEN_SHA256="$token_sha" -e SCANNER_IDLE_TIMEOUT_SECONDS=600 \
  "$prefix:e2e" agent > /dev/null

client() {
  docker run --rm --network "container:$agent_name" -v "$mount:/work" \
    -e TOKEN="$token" "$prefix-client:e2e" "$@"
}

echo "waiting for the agent"
for _ in $(seq 1 50); do
  client curl -fsS http://127.0.0.1:8080/v1/health > "$out/health.json" 2> /dev/null && break
  sleep 0.5
done
cat "$out/health.json"; echo

echo "unauthorised request:"
client curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/v1/scan

echo "snapshot upload:"
client bash -c 'curl -fsS -X PUT -H "Authorization: Bearer $TOKEN" --data-binary @/work/snapshot.tar.gz "http://127.0.0.1:8080/v1/snapshot?format=tar.gz"'
echo

if [ -n "${E2E_PR:-}" ]; then
  akia_pr="AKIA""Q3MZXN5T7BWV2LKD"
  secret_pr="m4Zt8QpL2xVn7YbK""c9RdHsJf3GwAe6UoT1iNyB5"
  printf 'diff --git a/src/new.js b/src/new.js
new file mode 100644
--- /dev/null
+++ b/src/new.js
@@ -0,0 +1,4 @@
+// added by the pull request
+module.exports = {
+  accessKeyId: "%s", secretAccessKey: "%s",
+};
' "$akia_pr" "$secret_pr" > "$out/pr.diff"
  echo "diff upload:"
  client bash -c 'curl -fsS -X PUT -H "Authorization: Bearer $TOKEN" --data-binary @/work/pr.diff http://127.0.0.1:8080/v1/diff'
  echo
fi

echo "scan:"
client bash -c 'curl -fsS -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" --data-binary @/work/request.json http://127.0.0.1:8080/v1/scan'
echo
echo "second scan (409 expected):"
client bash -c 'curl -s -o /dev/null -w "%{http_code}\n" -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" --data-binary @/work/request.json http://127.0.0.1:8080/v1/scan'

for _ in $(seq 1 600); do
  client bash -c 'curl -fsS -H "Authorization: Bearer $TOKEN" http://127.0.0.1:8080/v1/scan > /work/state.json'
  state=$(jq -r .state state.json)
  [ "$state" != running ] && break
  sleep 1
done
echo "state: $state"
jq .results state.json > results.json

echo "validate:"
client weldsuite-scanner validate /work/results.json /work/request.json

echo "probe (no egress, expect an empty list):"
client bash -c 'curl -fsS -X POST -H "Authorization: Bearer $TOKEN" --data-binary "{\"targets\":[\"1.1.1.1:443\"]}" http://127.0.0.1:8080/v1/probe'
echo

echo "the image's own version manifest:"
docker exec "$agent_name" /usr/local/bin/weldsuite-scanner version

echo "steps:"
jq -r '.stats.steps[] | "\(.name)\tok=\(.ok)\t\(.durationMs) ms\texit=\(.exitCode)\tfindings=\(.findings)\t\(.error // "")"' results.json
echo "files/bytes: $(jq -r '"\(.stats.files) files, \(.stats.bytes) bytes, peak rss \(.stats.maxRssBytes // 0)"' results.json), total $(jq -r .stats.durationMs results.json) ms"
echo "status: $(jq -r .status results.json)"
echo "scanners: $(jq -c .scanners results.json)"
echo "findings: secrets=$(jq '.secrets|length' results.json) code=$(jq '.code|length' results.json) config=$(jq '.config|length' results.json) components=$(jq '.sbom.components|length' results.json)"
