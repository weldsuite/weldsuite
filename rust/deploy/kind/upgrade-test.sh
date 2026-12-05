#!/usr/bin/env bash
# Upgrade an install of the newest release to this checkout's chart and image,
# in a local kind cluster, the way a self-hosted install upgrades: install the
# release's chart from oci://ghcr.io/weldsuite/releases with its own image,
# seed a workspace and write to it through the API, then `helm upgrade` to
# this chart (packaged as the next minor version) and image, and check that
# the migration Job ran, `weldsuite doctor` passes, the API answers with the
# data written before, the install state is recorded, and `weldsuite migrate`
# refuses a release more than two minor versions ahead.
#
#   docker build -f rust/Dockerfile -t weldsuite:dev .
#   rust/deploy/kind/upgrade-test.sh          (KEEP_CLUSTER=1 to leave it running)
#
# FROM picks what to upgrade from: a release (X.Y.Z) or a main build's chart
# (X.Y.Z-main.N, oci://ghcr.io/weldsuite/charts). Unset, it is the newest
# release; while no release is recent enough for this test (MIN_RELEASE:
# OIDC sign-in, the migrations in rust/migrations), the newest main build,
# with a warning that a release is due.
#
# Only the server (and its consumers) is installed: the portals, the admin
# console, collab-rooms and the MX are the smoke test's (smoke-test.sh).
# Needs docker, kind, kubectl, helm, node, curl and git. CI runs the same
# script (rust-upgrade.yml).
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
chart="$here/../helm/weldsuite"
cluster="${KIND_CLUSTER:-weldsuite-upgrade}"
image="${IMAGE:-weldsuite:dev}"
registry=ghcr.io/weldsuite
min_release="${MIN_RELEASE:-0.2.0}"
work="$(mktemp -d)"
forwards=()

cleanup() {
  for pid in "${forwards[@]}"; do kill "$pid" 2>/dev/null || true; done
  rm -rf "$work"
  [ "${KEEP_CLUSTER:-0}" = "1" ] || kind delete cluster --name "$cluster"
}
trap cleanup EXIT

# tags <repository>: its tags in ghcr.io, anonymously (the packages are public).
tags() {
  local token
  token="$(curl -fsS "https://ghcr.io/token?scope=repository:$1:pull" |
    node -pe 'JSON.parse(require("node:fs").readFileSync(0, "utf8")).token')"
  curl -fsS -H "Authorization: Bearer $token" "https://ghcr.io/v2/$1/tags/list?n=10000" |
    node -pe '(JSON.parse(require("node:fs").readFileSync(0, "utf8")).tags ?? []).join("\n")'
}
# at_least <a> <b>: version a is b or newer.
at_least() { [ "$(printf '%s\n%s\n' "$1" "$2" | sort -V | head -n 1)" = "$2" ]; }

# ── what to upgrade from ────────────────────────────────────────────────────
from="${FROM:-}"
if [ -z "$from" ]; then
  release="$(tags weldsuite/releases/weldsuite | grep -E '^[0-9]+\.[0-9]+\.[0-9]+$' | sort -V | tail -n 1 || true)"
  if [ -n "$release" ] && at_least "$release" "$min_release"; then
    from="$release"
  else
    from="$(tags weldsuite/charts/weldsuite | grep -E '^[0-9]+\.[0-9]+\.[0-9]+-main\.[0-9]+$' | sort -V | tail -n 1)"
    note="The newest release (${release:-none}) is older than $min_release, the first this test can install: upgrading from the newest main build ($from) instead. Cut a release to test the path self-hosted installs take."
    echo "warn $note"
    [ -z "${GITHUB_ACTIONS:-}" ] || echo "::warning title=Upgrade test::$note"
  fi
fi
case "$from" in
  *-main.*) from_chart="oci://$registry/charts/weldsuite" ;;
  *) from_chart="oci://$registry/releases/weldsuite" ;;
esac
from_app="$(helm show chart "$from_chart" --version "$from" | sed -n 's/^appVersion: *"\{0,1\}\([^"]*\)"\{0,1\} *$/\1/p')"
IFS=. read -r major minor _ <<<"${from%%-*}"
# This chart is packaged as the next minor version (WELDSUITE_RELEASE, the
# release `weldsuite migrate` records); the guard is tried three past it.
next="$major.$((minor + 1)).0"
too_far="$major.$((minor + 4)).0"
echo "Upgrading $from ($from_chart, image $registry/weldsuite:$from_app) to $next ($image)"

# The release's own kind values, when its tag has them (an operator keeps
# their values across the upgrade); this checkout's otherwise.
from_values="$here/values.yaml"
if [[ "$from" != *-main.* ]] &&
  git -C "$here" fetch --quiet --depth=1 origin "refs/tags/weldsuite-v$from:refs/tags/weldsuite-v$from" 2>/dev/null &&
  git -C "$here" show "weldsuite-v$from:rust/deploy/kind/values.yaml" >"$work/from-values.yaml" 2>/dev/null; then
  from_values="$work/from-values.yaml"
fi
from_seed="$here/seed.sql"
if [ "$from_values" != "$here/values.yaml" ] &&
  git -C "$here" show "weldsuite-v$from:rust/deploy/kind/seed.sql" >"$work/from-seed.sql" 2>/dev/null; then
  from_seed="$work/from-seed.sql"
fi

# ── cluster and services ────────────────────────────────────────────────────
if ! kind get clusters | grep -qx "$cluster"; then
  kind create cluster --name "$cluster" --wait 120s
fi
kubectl config use-context "kind-$cluster" >/dev/null
kind load docker-image "$image" --name "$cluster"
kubectl apply -f "$here/postgres.yaml" -f "$here/services.yaml"
for deployment in postgres valkey nats s3 restate mailpit; do
  kubectl rollout status "deployment/$deployment" --timeout=180s
done
psql() {
  kubectl exec -i deployment/postgres -- psql -v ON_ERROR_STOP=1 -U weldsuite "$@"
}
psql -d master -c "create database tenant" >/dev/null
kubectl port-forward service/s3 18900:9000 >/dev/null 2>&1 &
s3_forward=$!
forwards+=("$s3_forward")
for _ in $(seq 1 30); do
  node "$here/s3-bucket.mjs" http://127.0.0.1:18900 weldsuite-mail weldsuite weldsuite-kind >/dev/null 2>&1 && break
  sleep 1
done
node "$here/s3-bucket.mjs" http://127.0.0.1:18900 weldsuite-mail weldsuite weldsuite-kind
node "$here/s3-bucket.mjs" http://127.0.0.1:18900 weldsuite-private weldsuite weldsuite-kind
kill "$s3_forward" 2>/dev/null || true
recorded() {
  psql -d "$1" -Atc "select count(*) from $2.__drizzle_migrations"
}

oidc_issuer="http://oidc-issuer"
mkdir -p "$work/session"
node "$here/mint-token.mjs" "$work/session" user_smoke org_smoke --oidc "$oidc_issuer" weldsuite-smoke
kubectl create configmap oidc-issuer \
  --from-file=openid-configuration="$work/session/openid-configuration" \
  --from-file=keys="$work/session/jwks.json" \
  --dry-run=client -o yaml | kubectl apply -f -
kubectl apply -f "$here/oidc-issuer.yaml"
kubectl rollout status deployment/oidc-issuer --timeout=120s
token="$(cat "$work/session/token")"

# The server and its consumers only, with a WeldPass root key so
# `weldsuite doctor` has nothing to fail on. A throwaway test value.
weldpass_key="$(node -e 'console.log(require("node:crypto").randomBytes(32).toString("hex"))')"
server_only=(
  --set signPortal.enabled=false --set admin.enabled=false
  --set collabRooms.enabled=false --set mailInbound.enabled=false
  --set-string "secret.values.WELDPASS_ROOT_KEY=$weldpass_key"
)

failed=0
base=http://127.0.0.1:18080
forward_api() {
  [ -z "${api_forward:-}" ] || kill "$api_forward" 2>/dev/null || true
  kubectl port-forward service/weldsuite 18080:80 >/dev/null 2>&1 &
  api_forward=$!
  forwards+=("$api_forward")
  for _ in $(seq 1 30); do
    curl -fsS "$base/livez" >/dev/null 2>&1 && return 0
    sleep 1
  done
}
check() {
  local method="$1" path="$2" expected="$3" auth="${4:-}" body="${5:-}" status
  local args=(-s -o "$work/body" -w '%{http_code}' -X "$method")
  [ -n "$auth" ] && args+=(-H "Authorization: Bearer $token")
  [ -n "$body" ] && args+=(-H 'Content-Type: application/json' --data "$body")
  status="$(curl "${args[@]}" "$base$path")"
  if [ "$status" != "$expected" ]; then
    echo "FAIL $method $path: $status, expected $expected: $(head -c 300 "$work/body")" >&2
    failed=1
  else
    echo "ok   $method $path $status"
  fi
}
contains() {
  if ! grep -q "$1" "$work/body"; then
    echo "FAIL the last body has no $1: $(head -c 300 "$work/body")" >&2
    failed=1
  fi
}
diagnose() {
  kubectl get pods >&2 || true
  kubectl logs deployment/weldsuite --tail=80 >&2 || true
  kubectl logs job/weldsuite-migrate --tail=80 >&2 || true
  kubectl logs job/weldsuite-backup --tail=80 >&2 || true
}

# ── the release ─────────────────────────────────────────────────────────────
# Its pre-install hook builds the master database; the workspace, placed on
# the tenant database, is migrated by the next run of the hook.
helm install weldsuite "$from_chart" --version "$from" -f "$from_values" "${server_only[@]}" \
  --set image.repository="$registry/weldsuite" --set-string image.tag="$from_app" \
  --set image.pullPolicy=IfNotPresent --wait --timeout 600s || { diagnose; exit 1; }
sed '/@@tenant@@/,$d' "$from_seed" | psql -d master >/dev/null
helm upgrade weldsuite "$from_chart" --version "$from" --reuse-values --wait --timeout 300s || { diagnose; exit 1; }
sed '1,/@@tenant@@/d' "$from_seed" | psql -d tenant >/dev/null
master_before="$(recorded master drizzle)"
tenant_before="$(recorded tenant public)"
echo "ok   $from installed: $master_before master and $tenant_before tenant migrations"
kubectl rollout status deployment/weldsuite --timeout=120s
forward_api
check GET /readyz 200
check GET /api/me/permissions 200 auth
check POST /api/knowledge/spaces 201 auth '{"name":"Before the upgrade","visibility":"open"}'
[ "$failed" = "0" ] || { diagnose; exit 1; }

# ── the upgrade ─────────────────────────────────────────────────────────────
helm package "$chart" --version "$next" --app-version "$next" --destination "$work" >/dev/null
helm upgrade weldsuite "$work/weldsuite-$next.tgz" -f "$here/values.yaml" "${server_only[@]}" \
  --set image.repository="${image%:*}" --set-string image.tag="${image##*:}" \
  --set image.pullPolicy=Never --wait --timeout 600s || { diagnose; exit 1; }
kubectl rollout status deployment/weldsuite --timeout=180s
master_after="$(recorded master drizzle)"
tenant_after="$(recorded tenant public)"
if [ "$master_after" -ge "$master_before" ] && [ "$tenant_after" -ge "$tenant_before" ]; then
  echo "ok   upgrade: $((master_after - master_before)) master and $((tenant_after - tenant_before)) tenant migrations applied"
else
  echo "FAIL the migration bookkeeping shrank: master $master_before → $master_after, tenant $tenant_before → $tenant_after" >&2
  failed=1
fi

# `weldsuite doctor`, in the running pod (the same environment as `serve`).
if kubectl exec deployment/weldsuite -- weldsuite doctor --no-model-calls --no-sandbox-probe >"$work/doctor" 2>&1; then
  echo "ok   weldsuite doctor"
else
  echo "FAIL weldsuite doctor:" >&2
  failed=1
fi
sed 's/^/     /' "$work/doctor"
grep -q '^pass  install: ' "$work/doctor" || { echo "FAIL doctor names no install" >&2; failed=1; }

forward_api
check GET /livez 200
check GET /readyz 200
check GET /health 200
contains "\"version\":\"$next\""
check GET /version 200
contains "\"release\":\"$next\""
check GET /api/me/permissions 200 auth
contains '"billing:read"'
check GET /api/knowledge/spaces 200 auth
contains '"name":"Before the upgrade"'
check POST /api/knowledge/spaces 201 auth '{"name":"After the upgrade","visibility":"open"}'

# The install state `weldsuite migrate` recorded (master system_settings).
setting() { psql -d master -Atc "select value #>> '{}' from system_settings where key = '$1'"; }
install_id="$(setting install.id)"
install_release="$(setting install.release)"
last_release="$(psql -d master -Atc "select value -> -1 ->> 'release' from system_settings where key = 'install.release_history'")"
if [[ "$install_id" == ins_* ]] && [ "$install_release" = "$next" ] && [ "$last_release" = "$next" ]; then
  echo "ok   install $install_id runs $install_release"
else
  echo "FAIL install state: id '$install_id', release '$install_release', last in its history '$last_release'" >&2
  failed=1
fi

# The skip guard: three minor versions past the recorded release is refused
# (exit 3), and nothing is recorded.
kubectl run upgrade-guard --image="$image" --image-pull-policy=Never --restart=Never \
  --env="WELDSUITE_RELEASE=$too_far" \
  --env="DATABASE_URL_MASTER=postgres://weldsuite:weldsuite@postgres:5432/master" \
  -- migrate --master >/dev/null
phase=""
for _ in $(seq 1 90); do
  phase="$(kubectl get pod upgrade-guard -o jsonpath='{.status.phase}')"
  [ "$phase" = "Succeeded" ] || [ "$phase" = "Failed" ] && break
  sleep 1
done
code="$(kubectl get pod upgrade-guard -o jsonpath='{.status.containerStatuses[0].state.terminated.exitCode}')"
kubectl logs upgrade-guard >"$work/guard" 2>&1 || true
if [ "$code" = "3" ] && grep -q 'REFUSED' "$work/guard" && [ "$(setting install.release)" = "$next" ]; then
  echo "ok   migrate refuses $next → $too_far"
else
  echo "FAIL the skip guard: $phase, exit ${code:-none}, install.release $(setting install.release):" >&2
  sed 's/^/     /' "$work/guard" >&2
  failed=1
fi
kubectl delete pod upgrade-guard --wait=false >/dev/null

if [ "$failed" != "0" ]; then
  diagnose
  exit 1
fi
echo "upgrade test passed: $from → $next"
