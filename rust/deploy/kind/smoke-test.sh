#!/usr/bin/env bash
# Deploy the image and the Helm chart into a local kind cluster, with Postgres
# (master + tenant built by the chart's migration Job, `weldsuite migrate`),
# Valkey and NATS, and check the full request pipeline with a signed session
# token: auth → workspace → tenant DB → licence → flags → permission →
# envelope, a job run through Restate, the platform SPA from the image on the
# same origin, the sign portal's container calling the server, the admin
# console's container closed until its sign-in is configured, then the same
# with OIDC sign-in against a stand-in issuer, inbound mail over SMTP through
# Haraka into the tenant database (MAIL-010), and (with a reachable Zitadel,
# SMOKE_ZITADEL_*) sign-up and the first workspace's provisioning.
#
#   docker build -f rust/Dockerfile -t weldsuite:dev .
#   docker build -f rust/Dockerfile --target sign-portal -t weldsuite-sign-portal:dev .
#   docker build -f rust/Dockerfile --target admin -t weldsuite-admin:dev .
#   docker build -f rust/Dockerfile --target collab-rooms -t weldsuite-collab-rooms:dev .
#   docker build -t weldsuite-haraka:dev rust/deploy/haraka
#   rust/deploy/kind/smoke-test.sh            (KEEP_CLUSTER=1 to leave it running)
#
# Needs docker, kind, kubectl, helm, node and curl (with SMTP). CI runs the same script.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
chart="$here/../helm/weldsuite"
cluster="${KIND_CLUSTER:-weldsuite-smoke}"
image="${IMAGE:-weldsuite:dev}"
portal_image="${PORTAL_IMAGE:-weldsuite-sign-portal:dev}"
admin_image="${ADMIN_IMAGE:-weldsuite-admin:dev}"
haraka_image="${HARAKA_IMAGE:-weldsuite-haraka:dev}"
rooms_image="${ROOMS_IMAGE:-weldsuite-collab-rooms:dev}"
work="$(mktemp -d)"
forwards=()

cleanup() {
  for pid in "${forwards[@]}"; do kill "$pid" 2>/dev/null || true; done
  rm -rf "$work"
  [ "${KEEP_CLUSTER:-0}" = "1" ] || kind delete cluster --name "$cluster"
}
trap cleanup EXIT

if ! kind get clusters | grep -qx "$cluster"; then
  kind create cluster --name "$cluster" --wait 120s
fi
kubectl config use-context "kind-$cluster" >/dev/null
kind load docker-image "$image" "$portal_image" "$admin_image" "$haraka_image" "$rooms_image" --name "$cluster"

# ── services ────────────────────────────────────────────────────────────────
kubectl apply -f "$here/postgres.yaml" -f "$here/services.yaml"
for deployment in postgres valkey nats s3 restate mailpit; do
  kubectl rollout status "deployment/$deployment" --timeout=180s
done

psql() {
  kubectl exec -i deployment/postgres -- psql -v ON_ERROR_STOP=1 -U weldsuite "$@"
}
psql -d master -c "create database tenant" >/dev/null
# The mail bucket Haraka spools to and stored messages keep their raw MIME in.
kubectl port-forward service/s3 18900:9000 >/dev/null 2>&1 &
s3_forward=$!
forwards+=("$s3_forward")
for _ in $(seq 1 30); do
  node "$here/s3-bucket.mjs" http://127.0.0.1:18900 weldsuite-mail weldsuite weldsuite-kind >/dev/null 2>&1 && break
  sleep 1
done
node "$here/s3-bucket.mjs" http://127.0.0.1:18900 weldsuite-mail weldsuite weldsuite-kind
# The private bucket: files, and WeldDocs' checkpoints and rooms.
node "$here/s3-bucket.mjs" http://127.0.0.1:18900 weldsuite-private weldsuite weldsuite-kind
kill "$s3_forward" 2>/dev/null || true
# How many migrations a database's bookkeeping table records.
recorded() {
  psql -d "$1" -Atc "select count(*) from $2.__drizzle_migrations"
}

# ── the server and its migrations ───────────────────────────────────────────
# The install's pre-install hook Job (`weldsuite migrate --master --tenants`)
# builds the empty master database; there is no workspace yet.
# Sign-in is OIDC only (ADR SEC-012): a stand-in issuer (oidc-issuer.yaml)
# serving a discovery document and a JWKS, and a Zitadel-shaped token from
# it for the smoke workspace's organization.
oidc_issuer="http://oidc-issuer"
mkdir -p "$work/session"
node "$here/mint-token.mjs" "$work/session" user_smoke org_smoke --oidc "$oidc_issuer" weldsuite-smoke
kubectl create configmap oidc-issuer \
  --from-file=openid-configuration="$work/session/openid-configuration" \
  --from-file=keys="$work/session/jwks.json" \
  --dry-run=client -o yaml | kubectl apply -f -
kubectl apply -f "$here/oidc-issuer.yaml"
kubectl rollout status deployment/oidc-issuer --timeout=120s
helm upgrade --install weldsuite "$chart" -f "$here/values.yaml" \
  --set image.repository="${image%:*}" --set-string image.tag="${image##*:}" \
  --set signPortal.image.repository="${portal_image%:*}" \
  --set-string signPortal.image.tag="${portal_image##*:}" \
  --set admin.image.repository="${admin_image%:*}" \
  --set-string admin.image.tag="${admin_image##*:}" \
  --set mailInbound.haraka.image.repository="${haraka_image%:*}" \
  --set-string mailInbound.haraka.image.tag="${haraka_image##*:}" \
  --set collabRooms.image.repository="${rooms_image%:*}" \
  --set-string collabRooms.image.tag="${rooms_image##*:}" \
  --wait --timeout 300s
master_migrations="$(recorded master drizzle)"
echo "ok   install: the migration Job applied $master_migrations master migrations"
[ "$master_migrations" -gt 0 ] || { echo "FAIL the master database was not migrated" >&2; exit 1; }

# The smoke workspace, placed on the tenant database; an upgrade's
# pre-upgrade hook Job then migrates that database too (and finds nothing
# left to do on the master).
sed '/@@tenant@@/,$d' "$here/seed.sql" | psql -d master >/dev/null
helm upgrade weldsuite "$chart" --reuse-values --wait --timeout 300s || {
  # The pre-upgrade hooks' output: the backup (weight -10), then the migration.
  kubectl logs job/weldsuite-backup --tail=80 >&2 || true
  kubectl logs job/weldsuite-migrate --tail=80 >&2 || true
  exit 1
}
tenant_migrations="$(recorded tenant public)"
echo "ok   upgrade: the migration Job applied $tenant_migrations tenant migrations"
[ "$tenant_migrations" -gt 0 ] || { echo "FAIL the tenant database was not migrated" >&2; exit 1; }
[ "$(recorded master drizzle)" = "$master_migrations" ] || { echo "FAIL the master was migrated twice" >&2; exit 1; }
sed '1,/@@tenant@@/d' "$here/seed.sql" | psql -d tenant >/dev/null
kubectl rollout status deployment/weldsuite --timeout=120s

kubectl port-forward service/weldsuite 18080:80 >/dev/null 2>&1 &
api_forward=$!
forwards+=("$api_forward")
for _ in $(seq 1 30); do
  curl -fsS http://127.0.0.1:18080/livez >/dev/null 2>&1 && break
  sleep 1
done

token="$(cat "$work/session/token")"
failed=0
base=http://127.0.0.1:18080
check() {
  local method="$1" path="$2" expected="$3" auth="${4:-}" body="${5:-}" status
  local args=(-s -o "$work/body" -D "$work/headers" -w '%{http_code}' -X "$method")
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
# header <name> <text>: the last answer's header holds the text.
header() {
  if ! tr -d '\r' <"$work/headers" | grep -qi "^$1:.*$2"; then
    echo "FAIL the last answer's $1 has no $2: $(tr -d '\r' <"$work/headers" | grep -i "^$1:" || echo none)" >&2
    failed=1
  fi
}

check GET /livez 200
check GET /readyz 200
check GET /health 200
check GET /public/nope 404
contains '"NOT_FOUND"'
check GET /api/me/permissions 401
# The signed-in member: session → workspace → tenant database → permissions.
check GET /api/me/permissions 200 auth
contains '"billing:read"'
# Feature flags from the flag layer.
check GET /api/feature-flags 200 auth
contains '"upgrade-button":false'
# A write: notifications for the admins, published to Valkey.
check POST /api/access-requests 201 auth '{"permission":"team:read","pageLabel":"Team"}'
contains '"status":"pending"'
check POST /api/access-requests 400 auth '{"permission":"*"}'
# The permission gate: a member without team:update may not resolve.
check PATCH /api/access-requests/areq_smoke 403 auth '{"status":"approved"}'
contains '"FORBIDDEN"'
# The first ported module (know): a teamspace, a page in it, and the list
# with the member's private space created on first visit.
check POST /api/knowledge/spaces 201 auth '{"name":"Smoke space","visibility":"open"}'
space_id="$(sed -n 's/.*"id":"\(kspc_[a-z0-9]*\)".*/\1/p' "$work/body")"
check POST /api/knowledge/pages 201 auth "{\"spaceId\":\"$space_id\",\"title\":\"Runbook\"}"
contains '"title":"Runbook"'
check GET /api/knowledge/spaces 200 auth
contains '"kind":"personal"'
contains '"name":"Smoke space"'

# Jobs: the pod registered its endpoint with Restate; a call through the
# ingress runs the no-op job and answers when it has finished.
kubectl port-forward service/restate 18180:8080 >/dev/null 2>&1 &
forwards+=($!)
job_ok=0
for _ in $(seq 1 60); do
  status="$(curl -s -o "$work/body" -w '%{http_code}' -X POST http://127.0.0.1:18180/WeldsuiteJobs/run \
    -H 'Content-Type: application/json' --data '{"name":"weldsuite.noop","key":"smoke","payload":{"from":"kind"}}' || true)"
  if [ "$status" = "200" ]; then job_ok=1; break; fi
  sleep 2
done
if [ "$job_ok" = "1" ]; then
  echo "ok   job weldsuite.noop ran on restate"
else
  echo "FAIL the no-op job did not run through restate: $status $(head -c 300 "$work/body")" >&2
  failed=1
fi

# ── The platform SPA (spa.rs) ───────────────────────────────────────────────
# The image's build, on the API's origin: index.html for the root and any
# client route, revalidated; hashed assets cached for good and precompressed;
# a missing asset a 404, never HTML; /config.json still the server's.
check GET / 200
contains '<div id="root">'
header cache-control no-cache
check GET /weldcrm/contacts 200
contains '<div id="root">'
asset="$(grep -o '/assets/index-[A-Za-z0-9_-]*\.js' "$work/body" | head -n 1)"
check GET "${asset:-/assets/no-entry-chunk-in-index.js}" 200
header cache-control immutable
header content-type javascript
encoding="$(curl -s -o /dev/null -D - -H 'Accept-Encoding: br, gzip' "$base$asset" | tr -d '\r' | awk -F': ' 'tolower($1)=="content-encoding"{print $2}')"
if [ "$encoding" = br ]; then
  echo "ok   GET $asset precompressed (br)"
else
  echo "FAIL GET $asset: content-encoding '$encoding', expected br" >&2
  failed=1
fi
check GET /assets/index-0ld0ld0l.js 404
header cache-control no-store
check GET /config.json 200
contains '"backend":"rust"'

# ── The sign portal (ADR FE-017) ────────────────────────────────────────────
# Its container renders the signer pages and calls the server's
# /public/sign-portal/* with the shared secret. Those endpoints are not
# ported yet (rust/modules/sign), so the server's 404 comes back through the
# portal for now; check for the portal's answers once they are.
kubectl rollout status deployment/weldsuite-sign-portal --timeout=120s
kubectl port-forward service/weldsuite-sign-portal 18081:80 >/dev/null 2>&1 &
forwards+=($!)
for _ in $(seq 1 30); do
  curl -fsS http://127.0.0.1:18081/healthz >/dev/null 2>&1 && break
  sleep 1
done
base=http://127.0.0.1:18081
check GET /healthz 200
check GET /r/smoke-unknown-link-token-0001 200
contains '<html'
header x-frame-options DENY
check POST /api/session 404 "" '{"token":"smoke-unknown-link-token-0001"}'
contains '"NOT_FOUND"'
base=http://127.0.0.1:18080

# ── The admin console (ADR FE-018) ──────────────────────────────────────────
# Its Node container, without its sign-in keys (ADMIN_OIDC_*,
# ADMIN_SESSION_SECRET): every page sends people to /auth/sign-in, which says
# what is missing and lets nobody in.
kubectl rollout status deployment/weldsuite-admin --timeout=120s
kubectl port-forward service/weldsuite-admin 18082:80 >/dev/null 2>&1 &
forwards+=($!)
for _ in $(seq 1 30); do
  curl -fsS http://127.0.0.1:18082/healthz >/dev/null 2>&1 && break
  sleep 1
done
base=http://127.0.0.1:18082
check GET /healthz 200
check GET /workspaces 307
header location '/auth/sign-in?redirect_url=%2Fworkspaces'
check GET /ai-costs 307
check GET /auth/sign-in 503
contains 'ADMIN_OIDC_CLIENT_ID is not set'
check POST /auth/sign-out 403
base=http://127.0.0.1:18080

# ── WeldDocs' rooms (rust/docs/collab-rooms.md) ─────────────────────────────
# A document through the server's routes; its session asks the collab-rooms
# pod that holds the room for a ticket, and the socket opens through the
# server's proxy to that pod.
kubectl rollout status statefulset/weldsuite-collab-rooms --timeout=120s
field() { node -e 'const v=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); console.log(process.argv[2].split(".").reduce((o,k)=>o[k],v))' "$work/body" "$1"; }
check POST /api/docs 201 auth '{"name":"Smoke doc"}'
doc_id="$(field data.id)"
check POST "/api/docs/$doc_id/session" 200 auth
contains '"mode":"edit"'
ticket="$(field data.ticket)"
upgrade="$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 -H 'Connection: Upgrade' -H 'Upgrade: websocket' \
  -H 'Sec-WebSocket-Version: 13' -H 'Sec-WebSocket-Key: c21va2Utd2Vic29ja2V0LWtleQ==' "$base/api/docs/connect?ticket=$ticket" || true)"
if [ "$upgrade" = "101" ]; then echo "ok   GET /api/docs/connect 101 (the room's socket, proxied)"; else echo "FAIL GET /api/docs/connect: $upgrade, expected 101" >&2; failed=1; fi
check GET "/api/docs/$doc_id/snapshot" 200 auth
contains '"revision":0'

# ── Inbound mail (ADR MAIL-010) ─────────────────────────────────────────────
# Over SMTP to Haraka: RCPT TO asks the server (the registry knows
# inbox@kind.test, not nobody@kind.test), the message goes to the mail bucket
# and its key to NATS, and `weldsuite consume` stores it in the tenant
# database. The sender's domain is a .test name, which publishes nothing, so
# the MX finds no SPF, DKIM or DMARC pass and the message goes to Spam: mail
# that nothing authenticates is spam on its own.
kubectl rollout status deployment/weldsuite-mx --timeout=120s
kubectl rollout status deployment/weldsuite-consume --timeout=120s
kubectl port-forward service/weldsuite-mx 12525:25 >/dev/null 2>&1 &
forwards+=($!)
for _ in $(seq 1 30); do
  (exec 3<>/dev/tcp/127.0.0.1/12525) 2>/dev/null && break
  sleep 1
done
printf 'From: Partner <partner@partner.test>\r\nTo: inbox@kind.test\r\nSubject: Smoke over SMTP\r\nMessage-ID: <smoke-1@kind.test>\r\nDate: Mon, 26 Oct 2026 09:00:00 +0000\r\n\r\nHello from the smoke test.\r\n' >"$work/message.eml"
if curl -sS smtp://127.0.0.1:12525 --mail-from partner@partner.test --mail-rcpt nobody@kind.test \
  --upload-file "$work/message.eml" >"$work/smtp" 2>&1; then
  echo "FAIL an unknown recipient was accepted" >&2
  failed=1
elif grep -q '550' "$work/smtp"; then
  echo "ok   SMTP RCPT TO nobody@kind.test: 550"
else
  echo "FAIL an unknown recipient: $(cat "$work/smtp")" >&2
  failed=1
fi
if curl -sS smtp://127.0.0.1:12525 --mail-from partner@partner.test --mail-rcpt inbox@kind.test \
  --upload-file "$work/message.eml" >"$work/smtp" 2>&1; then
  echo "ok   SMTP to inbox@kind.test accepted"
else
  echo "FAIL SMTP to inbox@kind.test: $(cat "$work/smtp")" >&2
  failed=1
fi
stored=""
for _ in $(seq 1 60); do
  stored="$(psql -d tenant -Atc "select subject || '|' || (labels->>0) from mail_messages where account_id = 'mbx_smoke' and message_id = '<smoke-1@kind.test>'")"
  [ -n "$stored" ] && break
  sleep 1
done
if [ "$stored" = "Smoke over SMTP|SPAM" ]; then
  echo "ok   inbound mail stored in the tenant database ($stored)"
else
  echo "FAIL the message was not stored: '$stored'" >&2
  psql -d tenant -Atc "select 'spf=' || coalesce(spf_status, '-') || ' dkim=' || coalesce(dkim_status, '-') || ' dmarc=' || coalesce(dmarc_status, '-') from mail_messages where account_id = 'mbx_smoke' and message_id = '<smoke-1@kind.test>'" >&2 || true
  kubectl logs deployment/weldsuite-mx --tail=40 >&2 || true
  kubectl logs deployment/weldsuite-consume --tail=40 >&2 || true
  failed=1
fi

# ── OIDC sign-in (ADR SEC-012) ──────────────────────────────────────────────
# The same server against the stand-in issuer with another organization:
# discovery → JWKS → a Zitadel-shaped token whose organization claim is
# stored in `workspaces.clerk_org_id`.
oidc_org="300000000000000001"
mkdir -p "$work/oidc"
node "$here/mint-token.mjs" "$work/oidc" user_smoke "$oidc_org" --oidc "$oidc_issuer" weldsuite-smoke
kubectl create configmap oidc-issuer \
  --from-file=openid-configuration="$work/oidc/openid-configuration" \
  --from-file=keys="$work/oidc/jwks.json" \
  --dry-run=client -o yaml | kubectl apply -f -
kubectl apply -f "$here/oidc-issuer.yaml"
kubectl rollout restart deployment/oidc-issuer
kubectl rollout status deployment/oidc-issuer --timeout=120s
psql -d master -c "update workspaces set clerk_org_id = '$oidc_org' where id = 'ws_smoke'" >/dev/null
helm upgrade weldsuite "$chart" --reuse-values \
  --set config.auth.oidc.issuer="$oidc_issuer" \
  --set-string config.auth.oidc.audience=weldsuite-smoke \
  --set-string config.auth.oidc.webClientId=smoke-web \
  --set-string config.auth.oidc.mobileClientId=smoke-mobile \
  --set-string config.auth.oidc.desktopClientId=smoke-desktop \
  --wait --timeout 180s
kubectl rollout status deployment/weldsuite --timeout=120s
kill "$api_forward" 2>/dev/null || true
kubectl port-forward service/weldsuite 18080:80 >/dev/null 2>&1 &
forwards+=($!)
for _ in $(seq 1 30); do
  curl -fsS http://127.0.0.1:18080/livez >/dev/null 2>&1 && break
  sleep 1
done
token="$(cat "$work/oidc/token")"
check GET /api/me/permissions 401
check GET /api/me/permissions 200 auth
contains '"billing:read"'
check GET /config.json 200
contains '"provider":"oidc"'
contains '"clientId":"smoke-web"'
contains '"mobileClientId":"smoke-mobile"'
contains '"desktopClientId":"smoke-desktop"'

# ── Sign-up and the first workspace (P4 4a) ─────────────────────────────────
# Only with a Zitadel the cluster can reach (SMOKE_ZITADEL_URL as the pods
# see it, SMOKE_ZITADEL_LOCAL_URL as this script does, SMOKE_ZITADEL_HOST its
# instance's host, SMOKE_ZITADEL_TOKEN an IAM_OWNER service user's token,
# SMOKE_ZITADEL_PROJECT_ID the WeldSuite project with roles admin and
# member); CI has none and skips it. A person Zitadel knows, signed in
# without a workspace, creates one: the organization in Zitadel, the
# workspace row, then the workspace.provision job (on Restate) puts its
# database on the tenant shard (this Postgres) and makes them its owner; the
# identity sync then runs once.
if [ -n "${SMOKE_ZITADEL_URL:-}" ]; then
  zitadel_local="${SMOKE_ZITADEL_LOCAL_URL:-$SMOKE_ZITADEL_URL}"
  zitadel() {
    curl -fsS -H "Authorization: Bearer $SMOKE_ZITADEL_TOKEN" -H 'Content-Type: application/json' "$@"
  }
  signup_email="kind-signup-$$@example.test"
  signup_user="$(zitadel -X POST "$zitadel_local/v2/users/human" --data \
    "{\"username\":\"$signup_email\",\"profile\":{\"givenName\":\"Kind\",\"familyName\":\"Signup\"},\"email\":{\"email\":\"$signup_email\",\"isVerified\":true}}" |
    sed -n 's/.*"userId":"\([0-9]*\)".*/\1/p')"
  # A token for them without an organization, from a fresh stand-in key.
  mkdir -p "$work/signup"
  node "$here/mint-token.mjs" "$work/signup" "$signup_user" - --oidc "$oidc_issuer" weldsuite-smoke
  kubectl create configmap oidc-issuer \
    --from-file=openid-configuration="$work/signup/openid-configuration" \
    --from-file=keys="$work/signup/jwks.json" \
    --dry-run=client -o yaml | kubectl apply -f -
  kubectl rollout restart deployment/oidc-issuer
  kubectl rollout status deployment/oidc-issuer --timeout=120s
  # The shard is this Postgres, as its superuser (--set-file: --set splits on commas).
  printf '%s' '[{"name":"kind","adminUrl":"postgres://weldsuite:weldsuite@postgres:5432/master","poolerHost":"postgres","urlOptions":""}]' >"$work/shards.json"
  helm upgrade weldsuite "$chart" --reuse-values \
    --set config.identity.zitadel.apiUrl="$SMOKE_ZITADEL_URL" \
    --set config.identity.zitadel.host="${SMOKE_ZITADEL_HOST:-}" \
    --set-string config.identity.zitadel.projectId="$SMOKE_ZITADEL_PROJECT_ID" \
    --set-string secret.values.ZITADEL_SERVICE_TOKEN="$SMOKE_ZITADEL_TOKEN" \
    --set-string secret.values.DATABASE_ENCRYPTION_KEY_V2=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef \
    --set-file secret.values.TENANT_SHARDS="$work/shards.json" \
    --set cron.jobs.identity-sync.enabled=true \
    --wait --timeout 180s
  # The keys the server fetched at start are the old ones.
  kubectl rollout restart deployment/weldsuite
  kubectl rollout status deployment/weldsuite --timeout=120s
  kubectl port-forward service/weldsuite 18081:80 >/dev/null 2>&1 &
  forwards+=($!)
  for _ in $(seq 1 30); do
    curl -fsS http://127.0.0.1:18081/livez >/dev/null 2>&1 && break
    sleep 1
  done
  base=http://127.0.0.1:18081
  token="$(cat "$work/signup/token")"
  check GET /api/onboarding/status 200 auth
  contains '"hasOrganization":false'
  check POST /api/onboarding/workspace 200 auth '{"name":"Kind Signup","country":"NL"}'
  contains '"success":true'
  signup_ws="$(sed -n 's/.*"workspaceId":"\([^"]*\)".*/\1/p' "$work/body")"
  signup_org="$(sed -n 's/.*"organizationId":"\([^"]*\)".*/\1/p' "$work/body")"
  provisioned=""
  for _ in $(seq 1 60); do
    provisioned="$(psql -d master -Atc "select provisioning_status from workspaces where id = '$signup_ws'")"
    if [ "$provisioned" = "ready" ] || [ "$provisioned" = "failed" ]; then break; fi
    sleep 2
  done
  if [ "$provisioned" = "ready" ]; then
    echo "ok   signup: workspace $signup_ws provisioned (organization $signup_org)"
  else
    echo "FAIL signup: workspace $signup_ws is $provisioned: $(psql -d master -Atc "select provisioning_error from workspaces where id = '$signup_ws'")" >&2
    failed=1
  fi
  signup_db="$(psql -d master -Atc "select neon_database_name from workspaces where id = '$signup_ws'")"
  owner="$(psql -d "$signup_db" -Atc "select role from workspace_members where user_id = '$signup_user'" 2>/dev/null || true)"
  if [ "$owner" = "OWNER" ]; then
    echo "ok   signup: $signup_db has its owner"
  else
    echo "FAIL signup: no owner in $signup_db ($owner)" >&2
    failed=1
  fi
  kubectl create job --from=cronjob/weldsuite-identity-sync identity-sync-smoke >/dev/null
  # The CronJob keeps few finished Jobs (its history limit may remove this one
  # at once), so the run is checked by what it leaves: the watermark.
  watermark=""
  for _ in $(seq 1 60); do
    watermark="$(psql -d master -Atc "select value from system_settings where key = 'identity_sync.watermark'")"
    [ -n "$watermark" ] && break
    sleep 2
  done
  if [ -n "$watermark" ]; then
    echo "ok   identity sync: the provider's changes are handled up to $watermark"
  else
    echo "FAIL the identity sync left no watermark: $(kubectl logs job/identity-sync-smoke --tail=20 2>&1)" >&2
    failed=1
  fi
  if [ -n "$signup_org" ]; then
    zitadel -X DELETE -H "x-zitadel-orgid: $signup_org" "$zitadel_local/management/v1/orgs/me" >/dev/null || true
  fi
  zitadel -X DELETE "$zitadel_local/v2/users/$signup_user" >/dev/null || true
  # The server restarted: keep the new forward for the rest of the run.
else
  echo "skip sign-up: SMOKE_ZITADEL_URL is not set"
fi

if [ "$failed" != "0" ]; then
  kubectl logs deployment/weldsuite --tail=80 >&2 || true
  kubectl logs deployment/restate --tail=40 >&2 || true
  exit 1
fi
curl -s "$base/health"
echo
echo "smoke test passed"
