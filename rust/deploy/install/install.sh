#!/usr/bin/env bash
# WeldSuite on one machine: k3s, cert-manager, CloudNativePG, WeldID (sign-in),
# LiveKit (video) and WeldSuite itself, on a fresh Debian or Ubuntu VM.
# Running it again upgrades what it installed and keeps every key it made.
#
#   sudo ./install.sh                     # asks for what it needs
#   sudo ./install.sh --help              # every flag and environment variable
#
# README.md next to this file explains the requirements, the DNS records and
# what ends up where.
set -euo pipefail

# ── Pinned versions ──────────────────────────────────────────────────────────
# One NAME="value" per line, so a check can read them. The cert-manager,
# CloudNativePG, barman-cloud plugin and LiveKit chart versions are the pins
# in rust/deploy/validate.sh's releases=(...) list, from the same chart
# repositories; POSTGRES_IMAGE is the one in its images=(...) list. Change
# them there and here together.
# k3s on the Kubernetes minor EU runs (1.37).
K3S_VERSION="v1.37.3+k3s1"
HELM_VERSION="v4.3.2"
CERT_MANAGER_CHART_REPO="https://charts.jetstack.io"
CERT_MANAGER_VERSION="v1.21.2"
CNPG_CHART_REPO="https://cloudnative-pg.github.io/charts"
CNPG_CHART_VERSION="0.29.1"
BARMAN_PLUGIN_CHART_VERSION="0.8.1"
LIVEKIT_CHART_REPO="https://helm.livekit.io"
LIVEKIT_CHART_VERSION="1.9.0"
LIVEKIT_IMAGE_TAG="v1.13.10"
POSTGRES_IMAGE="ghcr.io/cloudnative-pg/postgresql:17.8-standard-trixie"
WELDID_CHART="oci://ghcr.io/weldsuite/charts/weldid"
WELDID_VERSION="0.1.0-alpha.7"
WELDSUITE_CHART_DEFAULT="oci://ghcr.io/weldsuite/releases/weldsuite"
# A release whose chart carries profiles/single-node.yaml and the doctor test
# (templates/tests); raise it with each self-hosted release.
WELDSUITE_VERSION_DEFAULT="1.0.0"

# ── Fixed names ──────────────────────────────────────────────────────────────
STATE_DIR_DEFAULT="/var/lib/weldsuite-install"
K3S_KUBECONFIG="/etc/rancher/k3s/k3s.yaml"
K3S_MANIFESTS="/var/lib/rancher/k3s/server/manifests"
FIELD_MANAGER="weldsuite-install"
LIVEKIT_NAME="weldsuite-livekit"   # its Deployment and Service (fullnameOverride)
LIVEKIT_PORT=7880
LIVEKIT_RTC_TCP_PORT=7881
LIVEKIT_RTC_UDP_PORT=7882
LIVEKIT_TURN_UDP_PORT=3478

usage() {
  cat <<'EOF'
Usage: install.sh [options]

Installs WeldSuite on this machine (k3s, WeldID, LiveKit, WeldSuite), or
upgrades an earlier install: run it again with the same host. Run as root.

Options (each also as an environment variable; a flag wins):
  --host NAME              WELDSUITE_HOST          the platform's host name, e.g.
                                                   weldsuite.example.com; WeldID is on
                                                   auth.NAME, the portals on sign.NAME
                                                   and forms.NAME, video on livekit.NAME
  --acme-email ADDRESS     WELDSUITE_ACME_EMAIL    Let's Encrypt account e-mail
  --smtp-url-file FILE     WELDSUITE_SMTP_URL      the SMTP relay, smtp://user:pass@host:587
                                                   (or smtps://...:465). The variable holds
                                                   the URL itself, the flag a file with it:
                                                   there is no flag for the URL, so its
                                                   password never shows in the process list
  --mail-from ADDRESS      WELDSUITE_MAIL_FROM     sender of system mail
                                                   (default notifications@HOST)
  --admin-email ADDRESS    WELDSUITE_ADMIN_EMAIL   the first admin, made a superadmin
  --version X.Y.Z          WELDSUITE_VERSION       the WeldSuite release (default: the
                                                   release this script pins)
  --chart REF              WELDSUITE_CHART         the WeldSuite chart (default
                                                   oci://ghcr.io/weldsuite/releases/weldsuite)
  --issuer NAME            WELDSUITE_ISSUER        letsencrypt (default),
                                                   letsencrypt-staging or selfsigned
  --self-signed                                    the same as --issuer selfsigned
  --public-ip ADDRESS      WELDSUITE_PUBLIC_IP     the IPv4 address LiveKit gives callers
                                                   (default: what HOST resolves to)
  --existing-cluster       WELDSUITE_EXISTING_CLUSTER=1
                                                   don't install k3s: use the current
                                                   kubectl context (CI on kind)
  --ingress-class NAME     WELDSUITE_INGRESS_CLASS the IngressClass (default traefik, the
                                                   one k3s ships)
  --state-dir DIR          WELDSUITE_STATE_DIR     where the generated keys and values
                                                   live (default /var/lib/weldsuite-install)
  --ignore-preflight       WELDSUITE_IGNORE_PREFLIGHT=1
                                                   warn instead of stopping when the
                                                   machine is smaller than required
  -y, --non-interactive    WELDSUITE_NON_INTERACTIVE=1
                                                   never ask; fail when something is missing
  -h, --help                                       this text

A setting given on an earlier run is remembered (STATE_DIR/install.env, the
SMTP URL in STATE_DIR/smtp-url), so an upgrade needs no flags. The host can't
change after the first install: WeldID's passkeys are bound to it.
EOF
}

# ── Output ───────────────────────────────────────────────────────────────────
step() { printf '\n==> %s\n' "$*"; }
info() { printf '    %s\n' "$*"; }
warn() { printf 'WARNING: %s\n' "$*" >&2; }
die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

# retry ATTEMPTS SECONDS COMMAND...: until COMMAND succeeds.
retry() {
  local attempts=$1 pause=$2 i
  shift 2
  for ((i = 1; i <= attempts; i++)); do
    if "$@"; then
      return 0
    fi
    if ((i < attempts)); then
      sleep "$pause"
    fi
  done
  return 1
}

# wait_for SECONDS DESCRIPTION COMMAND...: until COMMAND succeeds, quietly.
wait_for() {
  local timeout=$1 what=$2 waited=0
  shift 2
  until "$@" >/dev/null 2>&1; do
    if ((waited >= timeout)); then
      return 1
    fi
    if ((waited > 0 && waited % 60 == 0)); then
      info "still waiting for $what (${waited}s)"
    fi
    sleep 5
    waited=$((waited + 5))
  done
}

# ── Options ──────────────────────────────────────────────────────────────────
OPT_HOST="" OPT_ACME_EMAIL="" OPT_SMTP_URL_FILE="" OPT_MAIL_FROM="" OPT_ADMIN_EMAIL=""
OPT_VERSION="" OPT_CHART="" OPT_ISSUER="" OPT_PUBLIC_IP="" OPT_INGRESS_CLASS="" OPT_STATE_DIR=""
EXISTING_CLUSTER="${WELDSUITE_EXISTING_CLUSTER:-0}"
IGNORE_PREFLIGHT="${WELDSUITE_IGNORE_PREFLIGHT:-0}"
NON_INTERACTIVE="${WELDSUITE_NON_INTERACTIVE:-0}"

parse_args() {
  while (($#)); do
    case "$1" in
      --host) OPT_HOST="${2:?--host needs a value}"; shift 2 ;;
      --host=*) OPT_HOST="${1#*=}"; shift ;;
      --acme-email) OPT_ACME_EMAIL="${2:?--acme-email needs a value}"; shift 2 ;;
      --acme-email=*) OPT_ACME_EMAIL="${1#*=}"; shift ;;
      --smtp-url-file) OPT_SMTP_URL_FILE="${2:?--smtp-url-file needs a value}"; shift 2 ;;
      --smtp-url-file=*) OPT_SMTP_URL_FILE="${1#*=}"; shift ;;
      --smtp-url | --smtp-url=*)
        die "--smtp-url would put the relay's password in the process list: use WELDSUITE_SMTP_URL or --smtp-url-file" ;;
      --mail-from) OPT_MAIL_FROM="${2:?--mail-from needs a value}"; shift 2 ;;
      --mail-from=*) OPT_MAIL_FROM="${1#*=}"; shift ;;
      --admin-email) OPT_ADMIN_EMAIL="${2:?--admin-email needs a value}"; shift 2 ;;
      --admin-email=*) OPT_ADMIN_EMAIL="${1#*=}"; shift ;;
      --version) OPT_VERSION="${2:?--version needs a value}"; shift 2 ;;
      --version=*) OPT_VERSION="${1#*=}"; shift ;;
      --chart) OPT_CHART="${2:?--chart needs a value}"; shift 2 ;;
      --chart=*) OPT_CHART="${1#*=}"; shift ;;
      --issuer) OPT_ISSUER="${2:?--issuer needs a value}"; shift 2 ;;
      --issuer=*) OPT_ISSUER="${1#*=}"; shift ;;
      --self-signed) OPT_ISSUER="selfsigned"; shift ;;
      --public-ip) OPT_PUBLIC_IP="${2:?--public-ip needs a value}"; shift 2 ;;
      --public-ip=*) OPT_PUBLIC_IP="${1#*=}"; shift ;;
      --existing-cluster) EXISTING_CLUSTER=1; shift ;;
      --ingress-class) OPT_INGRESS_CLASS="${2:?--ingress-class needs a value}"; shift 2 ;;
      --ingress-class=*) OPT_INGRESS_CLASS="${1#*=}"; shift ;;
      --state-dir) OPT_STATE_DIR="${2:?--state-dir needs a value}"; shift 2 ;;
      --state-dir=*) OPT_STATE_DIR="${1#*=}"; shift ;;
      --ignore-preflight) IGNORE_PREFLIGHT=1; shift ;;
      -y | --non-interactive) NON_INTERACTIVE=1; shift ;;
      -h | --help) usage; exit 0 ;;
      *) die "unknown option: $1 (--help lists them)" ;;
    esac
  done
}

# ── Input checks ─────────────────────────────────────────────────────────────
valid_host() { [[ "$1" =~ ^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$ ]] && ((${#1} <= 200)); }
valid_email() { [[ "$1" =~ ^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$ ]]; }
valid_version() { [[ "$1" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]]; }
valid_ipv4() {
  [[ "$1" =~ ^([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})$ ]] || return 1
  local part
  for part in "${BASH_REMATCH[@]:1}"; do
    ((10#$part <= 255)) || return 1
  done
}
# newer_version A B: A is a later release than B.
newer_version() { [ "$1" != "$2" ] && [ "$(printf '%s\n%s\n' "$1" "$2" | sort -V | tail -n 1)" = "$1" ]; }
valid_smtp_url() { [[ "$1" =~ ^smtps?://[^[:space:]]+$ ]]; }
valid_chart() { [[ "$1" =~ ^oci://[A-Za-z0-9._/:-]+$ ]]; }

# ── Interaction ──────────────────────────────────────────────────────────────
can_prompt() {
  [ "$NON_INTERACTIVE" != 1 ] && { : </dev/tty; } 2>/dev/null
}

# ask VARIABLE PROMPT [DEFAULT] [secret]: read a value from the terminal.
ask() {
  local __var=$1 prompt=$2 default=${3:-} secret=${4:-} answer=""
  if [ -n "$default" ]; then
    prompt="$prompt [$default]"
  fi
  if [ "$secret" = secret ]; then
    read -r -s -p "$prompt: " answer </dev/tty
    printf '\n' >&2
  else
    read -r -p "$prompt: " answer </dev/tty
  fi
  printf -v "$__var" '%s' "${answer:-$default}"
}

# ── State ────────────────────────────────────────────────────────────────────
STATE_DIR=""
declare -A SAVED=()

load_state() {
  mkdir -p "$STATE_DIR"
  chmod 700 "$STATE_DIR"
  mkdir -p "$STATE_DIR/values" "$STATE_DIR/tmp" "$STATE_DIR/backup"
  local key value
  if [ -f "$STATE_DIR/install.env" ]; then
    while IFS='=' read -r key value; do
      case "$key" in
        '' | '#'*) continue ;;
        HOST | ACME_EMAIL | MAIL_FROM | ADMIN_EMAIL | VERSION | CHART | ISSUER | PUBLIC_IP | INGRESS_CLASS)
          SAVED[$key]=$value ;;
      esac
    done <"$STATE_DIR/install.env"
  fi
}

save_state() {
  local file="$STATE_DIR/install.env"
  (
    umask 077
    {
      echo "# Written by install.sh; the settings of the last run, read by the next."
      echo "HOST=$HOST"
      echo "ACME_EMAIL=$ACME_EMAIL"
      echo "MAIL_FROM=$MAIL_FROM"
      echo "ADMIN_EMAIL=$ADMIN_EMAIL"
      # Only a release given with --version; otherwise the script's own.
      echo "VERSION=$VERSION_PINNED"
      echo "CHART=$CHART"
      echo "ISSUER=$ISSUER"
      # Only an address given with --public-ip; a detected one is detected again.
      echo "PUBLIC_IP=$PUBLIC_IP_GIVEN"
      echo "INGRESS_CLASS=$INGRESS_CLASS"
    } >"$file.new"
    mv "$file.new" "$file"
  )
}

# write_secret_file FILE: stdin into FILE, readable by root only.
write_secret_file() {
  (
    umask 077
    cat >"$1.new"
    mv "$1.new" "$1"
  )
}

# ── Settings ─────────────────────────────────────────────────────────────────
HOST="" ACME_EMAIL="" SMTP_URL_FILE="" MAIL_FROM="" ADMIN_EMAIL="" VERSION="" VERSION_PINNED="" CHART=""
ISSUER="" PUBLIC_IP="" PUBLIC_IP_GIVEN="" INGRESS_CLASS=""

resolve_settings() {
  step "Settings"
  local saved_host=${SAVED[HOST]:-}

  HOST="${OPT_HOST:-${WELDSUITE_HOST:-$saved_host}}"
  if [ -z "$HOST" ] && can_prompt; then
    ask HOST "Platform host name (e.g. weldsuite.example.com)"
  fi
  HOST="$(printf '%s' "$HOST" | tr '[:upper:]' '[:lower:]')"
  [ -n "$HOST" ] || die "the platform host is required (--host or WELDSUITE_HOST)"
  valid_host "$HOST" || die "'$HOST' is not a host name such as weldsuite.example.com"
  if [ -n "$saved_host" ] && [ "$HOST" != "$saved_host" ]; then
    die "this machine was installed for $saved_host; the host can't change (WeldID's passkeys are bound to auth.$saved_host)"
  fi

  ISSUER="${OPT_ISSUER:-${WELDSUITE_ISSUER:-${SAVED[ISSUER]:-letsencrypt}}}"
  case "$ISSUER" in
    letsencrypt | letsencrypt-staging | selfsigned) ;;
    *) die "--issuer is letsencrypt, letsencrypt-staging or selfsigned, not '$ISSUER'" ;;
  esac

  ACME_EMAIL="${OPT_ACME_EMAIL:-${WELDSUITE_ACME_EMAIL:-${SAVED[ACME_EMAIL]:-}}}"
  if [ "$ISSUER" != selfsigned ]; then
    if [ -z "$ACME_EMAIL" ] && can_prompt; then
      ask ACME_EMAIL "E-mail for Let's Encrypt (certificate expiry notices)"
    fi
    [ -n "$ACME_EMAIL" ] || die "the Let's Encrypt e-mail is required (--acme-email or WELDSUITE_ACME_EMAIL)"
    valid_email "$ACME_EMAIL" || die "'$ACME_EMAIL' is not an e-mail address"
  fi

  # The SMTP URL: the variable, a file, the last run's, or the terminal.
  SMTP_URL_FILE="$STATE_DIR/smtp-url"
  local smtp=""
  if [ -n "${WELDSUITE_SMTP_URL:-}" ]; then
    smtp="$WELDSUITE_SMTP_URL"
  elif [ -n "$OPT_SMTP_URL_FILE" ]; then
    [ -r "$OPT_SMTP_URL_FILE" ] || die "can't read $OPT_SMTP_URL_FILE"
    smtp="$(tr -d '\r\n' <"$OPT_SMTP_URL_FILE")"
  elif [ -s "$SMTP_URL_FILE" ]; then
    smtp="$(cat "$SMTP_URL_FILE")"
  elif can_prompt; then
    ask smtp "SMTP relay URL (smtp://user:password@host:587), not shown" "" secret
  fi
  [ -n "$smtp" ] || die "the SMTP relay is required (WELDSUITE_SMTP_URL or --smtp-url-file)"
  valid_smtp_url "$smtp" || die "the SMTP relay must be an smtp:// or smtps:// URL"
  printf '%s' "$smtp" | write_secret_file "$SMTP_URL_FILE"
  unset smtp

  MAIL_FROM="${OPT_MAIL_FROM:-${WELDSUITE_MAIL_FROM:-${SAVED[MAIL_FROM]:-}}}"
  if [ -z "$MAIL_FROM" ] && can_prompt; then
    ask MAIL_FROM "Sender of system mail" "notifications@$HOST"
  fi
  MAIL_FROM="${MAIL_FROM:-notifications@$HOST}"
  valid_email "$MAIL_FROM" || die "'$MAIL_FROM' is not an e-mail address"

  ADMIN_EMAIL="${OPT_ADMIN_EMAIL:-${WELDSUITE_ADMIN_EMAIL:-${SAVED[ADMIN_EMAIL]:-}}}"
  if [ -z "$ADMIN_EMAIL" ] && can_prompt; then
    ask ADMIN_EMAIL "E-mail of the first admin (made a superadmin)"
  fi
  [ -n "$ADMIN_EMAIL" ] || die "the first admin's e-mail is required (--admin-email or WELDSUITE_ADMIN_EMAIL)"
  valid_email "$ADMIN_EMAIL" || die "'$ADMIN_EMAIL' is not an e-mail address"
  ADMIN_EMAIL="$(printf '%s' "$ADMIN_EMAIL" | tr '[:upper:]' '[:lower:]')"

  # The release this script pins, unless --version names one; a release
  # named that way is remembered until --version names another.
  VERSION_PINNED="${OPT_VERSION:-${WELDSUITE_VERSION:-${SAVED[VERSION]:-}}}"
  VERSION="${VERSION_PINNED:-$WELDSUITE_VERSION_DEFAULT}"
  valid_version "$VERSION" || die "'$VERSION' is not a release version (X.Y.Z)"
  if [ -z "${OPT_VERSION:-${WELDSUITE_VERSION:-}}" ] && [ -n "$VERSION_PINNED" ] \
    && newer_version "$WELDSUITE_VERSION_DEFAULT" "$VERSION_PINNED"; then
    warn "an earlier run pinned WeldSuite $VERSION_PINNED with --version; this script's release is $WELDSUITE_VERSION_DEFAULT: pass --version $WELDSUITE_VERSION_DEFAULT to upgrade"
  fi
  CHART="${OPT_CHART:-${WELDSUITE_CHART:-${SAVED[CHART]:-$WELDSUITE_CHART_DEFAULT}}}"
  valid_chart "$CHART" || die "'$CHART' is not a chart reference (oci://...)"

  INGRESS_CLASS="${OPT_INGRESS_CLASS:-${WELDSUITE_INGRESS_CLASS:-${SAVED[INGRESS_CLASS]:-traefik}}}"
  [[ "$INGRESS_CLASS" =~ ^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$ ]] || die "'$INGRESS_CLASS' is not an IngressClass name"

  PUBLIC_IP="${OPT_PUBLIC_IP:-${WELDSUITE_PUBLIC_IP:-${SAVED[PUBLIC_IP]:-}}}"
  if [ -n "$PUBLIC_IP" ]; then
    valid_ipv4 "$PUBLIC_IP" || die "'$PUBLIC_IP' is not an IPv4 address"
  fi
  PUBLIC_IP_GIVEN="$PUBLIC_IP"

  info "host:        $HOST (WeldID auth.$HOST, portals sign.$HOST and forms.$HOST, video livekit.$HOST)"
  info "certificates: $ISSUER"
  info "mail from:   $MAIL_FROM"
  info "first admin: $ADMIN_EMAIL"
  info "release:     $CHART $VERSION"
  info "state:       $STATE_DIR"
}

# ── 1. Preflight ─────────────────────────────────────────────────────────────
ARCH=""
K3S_PRESENT=0

# The first IPv4 address HOST resolves to, if any.
resolve_ipv4() {
  getent ahostsv4 "$1" 2>/dev/null | awk 'NR == 1 { print $1 }'
}

local_ipv4s() {
  if command -v ip >/dev/null 2>&1; then
    ip -4 -o addr show scope global 2>/dev/null | awk '{ split($4, a, "/"); print a[1] }'
  else
    hostname -I 2>/dev/null | tr ' ' '\n' | grep -E '^[0-9.]+$' || true
  fi
}

preflight() {
  step "1. Preflight"
  [ "$(id -u)" -eq 0 ] || die "run as root (sudo $0)"

  case "$(uname -m)" in
    x86_64 | amd64) ARCH=amd64 ;;
    aarch64 | arm64) ARCH=arm64 ;;
    *) die "unsupported architecture $(uname -m): amd64 or arm64" ;;
  esac

  local os_id="" os_like="" os_name=""
  if [ -r /etc/os-release ]; then
    # shellcheck disable=SC1091
    os_id="$(. /etc/os-release && echo "${ID:-}")"
    # shellcheck disable=SC1091
    os_like="$(. /etc/os-release && echo "${ID_LIKE:-}")"
    # shellcheck disable=SC1091
    os_name="$(. /etc/os-release && echo "${PRETTY_NAME:-$ID}")"
  fi
  if [ "$EXISTING_CLUSTER" != 1 ]; then
    case " $os_id $os_like " in
      *" debian "* | *" ubuntu "*) info "OS: $os_name ($ARCH)" ;;
      *) die "this script supports Debian and Ubuntu, not '${os_name:-unknown}'" ;;
    esac
  else
    info "OS: ${os_name:-unknown} ($ARCH), existing cluster"
  fi

  # Tools. On a fresh Debian or Ubuntu, install what's missing.
  local missing=() tool
  for tool in curl openssl tar sha256sum base64 awk getent; do
    command -v "$tool" >/dev/null 2>&1 || missing+=("$tool")
  done
  if ((${#missing[@]})); then
    if command -v apt-get >/dev/null 2>&1; then
      info "installing what provides ${missing[*]} (apt-get)"
      DEBIAN_FRONTEND=noninteractive apt-get update -qq
      DEBIAN_FRONTEND=noninteractive apt-get install -y -qq curl openssl ca-certificates tar coreutils >/dev/null
      for tool in "${missing[@]}"; do
        command -v "$tool" >/dev/null 2>&1 || die "$tool is still missing"
      done
    else
      die "missing tools: ${missing[*]}"
    fi
  fi

  if command -v k3s >/dev/null 2>&1 && systemctl is-active --quiet k3s 2>/dev/null; then
    K3S_PRESENT=1
  fi

  # Size. A re-run only warns: the install itself uses the disk.
  local problems=() cpus mem_kb disk_kb
  cpus="$(nproc)"
  mem_kb="$(awk '/^MemTotal:/ { print $2 }' /proc/meminfo)"
  mkdir -p /var/lib
  disk_kb="$(df -Pk /var/lib | awk 'NR == 2 { print $4 }')"
  info "machine: $cpus vCPU, $((mem_kb / 1024 / 1024)) GiB memory, $((disk_kb / 1024 / 1024)) GiB free under /var/lib"
  ((cpus >= 4)) || problems+=("$cpus vCPU; at least 4 are needed")
  ((mem_kb >= 15 * 1024 * 1024)) || problems+=("$((mem_kb / 1024)) MiB of memory; at least 15 GiB (a 16 GB machine) is needed")
  if [ "$K3S_PRESENT" != 1 ]; then
    ((disk_kb >= 78125000)) || problems+=("$((disk_kb / 1024 / 1024)) GiB free under /var/lib; at least 80 GB is needed")
  fi
  if ((${#problems[@]})); then
    local p
    for p in "${problems[@]}"; do
      warn "$p"
    done
    if [ "$IGNORE_PREFLIGHT" != 1 ] && [ "$K3S_PRESENT" != 1 ]; then
      die "this machine is too small (--ignore-preflight to go on anyway)"
    fi
  fi

  # Ports 80 and 443 for the ingress, unless k3s already holds them.
  if [ "$EXISTING_CLUSTER" != 1 ] && [ "$K3S_PRESENT" != 1 ]; then
    if command -v ss >/dev/null 2>&1; then
      local busy
      busy="$(ss -Hltn '( sport = :80 or sport = :443 )' 2>/dev/null || true)"
      if [ -n "$busy" ]; then
        printf '%s\n' "$busy" >&2
        die "ports 80 and 443 must be free for the ingress: stop what listens on them"
      fi
    else
      warn "ss is missing: ports 80 and 443 not checked"
    fi
  fi

  # DNS: warn, never fail (CI and a not-yet-propagated record).
  local name ip mine
  mine="$(local_ipv4s | tr '\n' ' ')"
  for name in "$HOST" "auth.$HOST"; do
    ip="$(resolve_ipv4 "$name")"
    if [ -z "$ip" ]; then
      warn "$name does not resolve yet: create its A record (README.md, \"DNS\"); certificates wait for it"
    elif [ -n "$PUBLIC_IP" ] && [ "$ip" != "$PUBLIC_IP" ]; then
      warn "$name resolves to $ip, not this machine's $PUBLIC_IP"
    elif [ -z "$PUBLIC_IP" ] && [[ " $mine " != *" $ip "* ]]; then
      warn "$name resolves to $ip, which is not an address of this machine ($mine); fine behind a 1:1 NAT"
    else
      info "DNS: $name -> $ip"
    fi
  done

  # The address LiveKit hands to callers for media.
  if [ -z "$PUBLIC_IP" ]; then
    PUBLIC_IP="$(resolve_ipv4 "$HOST")"
  fi
  if [ -z "$PUBLIC_IP" ] && command -v ip >/dev/null 2>&1; then
    PUBLIC_IP="$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{ for (i = 1; i < NF; i++) if ($i == "src") { print $(i + 1); exit } }')"
  fi
  valid_ipv4 "${PUBLIC_IP:-}" || die "can't tell this machine's public IPv4 address: pass --public-ip"
  info "media address (LiveKit): $PUBLIC_IP"
}

# ── 2. k3s and helm ──────────────────────────────────────────────────────────
TMP_DIR=""

cleanup() {
  if [ -n "$TMP_DIR" ] && [ -d "$TMP_DIR" ]; then
    rm -rf "$TMP_DIR"
  fi
}

# k3s's own settings, before it starts: Traefik keeps the client's address
# (externalTrafficPolicy Local through k3s's ServiceLB), which WeldID's and
# the portals' rate limits key on.
write_k3s_manifests() {
  mkdir -p "$K3S_MANIFESTS"
  cat >"$K3S_MANIFESTS/weldsuite-traefik-config.yaml" <<'YAML'
# Written by WeldSuite's install.sh: Traefik sees the client's own address.
apiVersion: helm.cattle.io/v1
kind: HelmChartConfig
metadata:
  name: traefik
  namespace: kube-system
spec:
  valuesContent: |-
    service:
      spec:
        externalTrafficPolicy: Local
YAML
}

install_k3s() {
  step "2. k3s $K3S_VERSION"
  if [ "$EXISTING_CLUSTER" = 1 ]; then
    command -v kubectl >/dev/null 2>&1 || die "--existing-cluster needs kubectl on PATH"
    kubectl cluster-info >/dev/null 2>&1 || die "kubectl can't reach a cluster (context: $(kubectl config current-context 2>/dev/null || echo none))"
    info "existing cluster, context $(kubectl config current-context 2>/dev/null || echo '(in-cluster)'): k3s not installed"
    return
  fi

  write_k3s_manifests
  local installed=""
  if command -v k3s >/dev/null 2>&1; then
    installed="$(k3s --version 2>/dev/null | awk 'NR == 1 { print $3 }')"
  fi
  if [ "$installed" = "$K3S_VERSION" ]; then
    info "k3s $installed is installed"
    systemctl is-active --quiet k3s || systemctl start k3s
  else
    if [ -n "$installed" ]; then
      info "k3s $installed is installed: moving it to $K3S_VERSION"
    fi
    local script="$TMP_DIR/k3s-install.sh"
    # The installer of the pinned release; it checks the binary's checksum.
    curl -sfL "https://raw.githubusercontent.com/k3s-io/k3s/${K3S_VERSION}/install.sh" -o "$script" \
      || die "can't download k3s's installer"
    INSTALL_K3S_VERSION="$K3S_VERSION" INSTALL_K3S_EXEC="server --write-kubeconfig-mode=0600" sh "$script"
  fi

  export KUBECONFIG="$K3S_KUBECONFIG"
  wait_for 300 "the Kubernetes API" kubectl get --raw /readyz || die "k3s did not come up: journalctl -u k3s"
  wait_for 300 "the node" kubectl wait --for=condition=Ready node --all --timeout=5s \
    || die "the node is not Ready: kubectl describe node"
  info "node ready"
  if [ "$INGRESS_CLASS" = traefik ]; then
    wait_for 600 "Traefik" kubectl -n kube-system get deployment traefik \
      || die "k3s's Traefik did not appear: kubectl -n kube-system get pods"
    kubectl -n kube-system rollout status deployment/traefik --timeout=300s >/dev/null \
      || die "Traefik did not start: kubectl -n kube-system get pods"
    info "Traefik ready"
  fi
}

# Pods reach the install's own host names through Traefik inside the
# cluster, not out to the public address and back: the server reads WeldID's
# discovery document at https://auth.<host>, and cert-manager checks each
# HTTP-01 challenge itself before asking Let's Encrypt. k3s's CoreDNS imports
# *.override from the coredns-custom ConfigMap.
configure_cluster_dns() {
  [ "$EXISTING_CLUSTER" = 1 ] && return
  [ "$INGRESS_CLASS" = traefik ] || return
  local name rules="" current
  for name in "$HOST" "auth.$HOST" "sign.$HOST" "forms.$HOST" "livekit.$HOST"; do
    rules+="rewrite name exact $name traefik.kube-system.svc.cluster.local"$'\n'
  done
  current="$(kubectl -n kube-system get configmap coredns-custom -o 'jsonpath={.data.weldsuite\.override}' 2>/dev/null || true)"
  if [ "$current" = "${rules%$'\n'}" ] || [ "$current" = "$rules" ]; then
    info "cluster DNS: the install's host names already go to Traefik"
    return
  fi
  {
    printf 'apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: coredns-custom\n  namespace: kube-system\ndata:\n'
    printf '  weldsuite.override: |\n'
    printf '%s' "$rules" | sed 's/^/    /'
  } | apply_stdin
  kubectl -n kube-system rollout restart deployment/coredns >/dev/null
  kubectl -n kube-system rollout status deployment/coredns --timeout=180s >/dev/null \
    || die "CoreDNS did not restart: kubectl -n kube-system logs deploy/coredns"
  info "cluster DNS: $HOST and its subdomains go to Traefik inside the cluster"
}

install_helm() {
  if command -v helm >/dev/null 2>&1; then
    local have
    have="$(helm version --template '{{.Version}}' 2>/dev/null || true)"
    case "$have" in
      v3.1[4-9].* | v3.[2-9][0-9].* | v[4-9].*)
        info "helm $have"
        return ;;
    esac
    die "helm ${have:-unknown} is too old (3.14 or later is needed): remove it, and this script installs $HELM_VERSION"
  fi
  local tarball="helm-${HELM_VERSION}-linux-${ARCH}.tar.gz" want got
  curl -sfL "https://get.helm.sh/$tarball" -o "$TMP_DIR/$tarball" || die "can't download helm"
  want="$(curl -sfL "https://get.helm.sh/$tarball.sha256sum" | awk '{ print $1 }')" || die "can't download helm's checksum"
  got="$(sha256sum "$TMP_DIR/$tarball" | awk '{ print $1 }')"
  [ -n "$want" ] && [ "$want" = "$got" ] || die "helm's checksum does not match ($got, expected $want)"
  tar -xzf "$TMP_DIR/$tarball" -C "$TMP_DIR"
  install -m 0755 "$TMP_DIR/linux-$ARCH/helm" /usr/local/bin/helm
  info "helm $HELM_VERSION installed"
}

# ── Kubernetes helpers ───────────────────────────────────────────────────────
# Server-side apply: no last-applied annotation copying a Secret's values,
# and keys someone added to a Secret by hand survive the next run.
apply_stdin() {
  kubectl apply --server-side --force-conflicts --field-manager="$FIELD_MANAGER" -f - | sed 's/^/    /'
}

apply_file_quietly() {
  kubectl apply --server-side --force-conflicts --field-manager="$FIELD_MANAGER" -f "$1" >/dev/null 2>&1
}

ensure_namespace() {
  kubectl create namespace "$1" --dry-run=client -o yaml | apply_stdin
}

b64() { base64 | tr -d '\n'; }

# apply_secret NAMESPACE NAME KEY=FILE...: a Secret whose values are read
# from files (never from arguments, so never in the process list).
apply_secret() {
  local namespace=$1 name=$2 pair key file
  shift 2
  {
    printf 'apiVersion: v1\nkind: Secret\nmetadata:\n  name: %s\n  namespace: %s\ntype: Opaque\ndata:\n' "$name" "$namespace"
    for pair in "$@"; do
      key=${pair%%=*}
      file=${pair#*=}
      printf '  %s: %s\n' "$key" "$(b64 <"$file")"
    done
  } | apply_stdin
}

# secret_value NAMESPACE NAME KEY: a Secret's value, decoded ("" when absent).
secret_value() {
  local encoded
  encoded="$(kubectl -n "$1" get secret "$2" -o "jsonpath={.data.$3}" 2>/dev/null || true)"
  if [ -n "$encoded" ]; then
    printf '%s' "$encoded" | base64 -d
  fi
}

# workload_ready NAMESPACE KIND/NAME: all its replicas ready.
workload_ready() {
  local want ready
  want="$(kubectl -n "$1" get "$2" -o 'jsonpath={.spec.replicas}')"
  ready="$(kubectl -n "$1" get "$2" -o 'jsonpath={.status.readyReplicas}')"
  [ "${ready:-0}" = "${want:-1}" ]
}

# rollout_all NAMESPACE TIMEOUT: every Deployment and StatefulSet there.
# rollout status refuses a StatefulSet with the OnDelete strategy: those
# are checked by their ready replicas.
rollout_all() {
  local namespace=$1 timeout=$2 workload failed=0
  for workload in $(kubectl -n "$namespace" get deployments,statefulsets -o name); do
    if kubectl -n "$namespace" rollout status "$workload" --timeout="$timeout" >/dev/null 2>&1 \
      || wait_for 120 "$workload" workload_ready "$namespace" "$workload"; then
      info "$workload ready"
    else
      warn "$workload is not ready: kubectl -n $namespace describe $workload"
      failed=1
    fi
  done
  return "$failed"
}

# wait_certificate NAMESPACE NAME: warn when the certificate isn't issued.
wait_certificate() {
  local namespace=$1 name=$2
  if wait_for 600 "certificate $name" kubectl -n "$namespace" wait "certificate/$name" --for=condition=Ready --timeout=5s; then
    info "certificate $name issued"
  else
    warn "certificate $name is not issued yet; DNS must point at this machine and port 80 be reachable: kubectl -n $namespace describe certificate $name"
  fi
}

# ── 3. cert-manager and CloudNativePG ───────────────────────────────────────
install_operators() {
  step "3. cert-manager $CERT_MANAGER_VERSION, CloudNativePG $CNPG_CHART_VERSION, barman-cloud plugin $BARMAN_PLUGIN_CHART_VERSION"
  helm upgrade --install cert-manager cert-manager \
    --repo "$CERT_MANAGER_CHART_REPO" --version "$CERT_MANAGER_VERSION" \
    --namespace cert-manager --create-namespace \
    --set crds.enabled=true --set crds.keep=true \
    --wait --timeout 10m >/dev/null
  info "cert-manager ready"
  helm upgrade --install cloudnative-pg cloudnative-pg \
    --repo "$CNPG_CHART_REPO" --version "$CNPG_CHART_VERSION" \
    --namespace cnpg-system --create-namespace \
    --set crds.create=true \
    --wait --timeout 10m >/dev/null
  info "CloudNativePG ready"
  # The bundled Postgres's backups (postgres.backup in the chart) use it.
  # It gets its certificates from cert-manager, so it comes second.
  helm upgrade --install plugin-barman-cloud plugin-barman-cloud \
    --repo "$CNPG_CHART_REPO" --version "$BARMAN_PLUGIN_CHART_VERSION" \
    --namespace cnpg-system \
    --wait --timeout 10m >/dev/null
  info "barman-cloud plugin ready"

  local manifest="$TMP_DIR/cluster-issuer.yaml"
  case "$ISSUER" in
    selfsigned)
      cat >"$manifest" <<'YAML'
apiVersion: cert-manager.io/v1
kind: ClusterIssuer
metadata:
  name: selfsigned
spec:
  selfSigned: {}
YAML
      ;;
    letsencrypt | letsencrypt-staging)
      local server="https://acme-v02.api.letsencrypt.org/directory"
      if [ "$ISSUER" = letsencrypt-staging ]; then
        server="https://acme-staging-v02.api.letsencrypt.org/directory"
      fi
      cat >"$manifest" <<YAML
apiVersion: cert-manager.io/v1
kind: ClusterIssuer
metadata:
  name: $ISSUER
spec:
  acme:
    server: $server
    email: $ACME_EMAIL
    privateKeySecretRef:
      name: $ISSUER-account
    solvers:
      - http01:
          ingress:
            ingressClassName: $INGRESS_CLASS
YAML
      ;;
  esac
  # cert-manager's webhook can take a moment after its pods are ready.
  retry 12 10 apply_file_quietly "$manifest" \
    || die "can't create the ClusterIssuer $ISSUER: kubectl -n cert-manager logs deploy/cert-manager-webhook"
  info "ClusterIssuer $ISSUER"
}

# ── 4. State: the keys made once ─────────────────────────────────────────────
WELDID_KEY_X="" WELDID_KEY_Y=""
LIVEKIT_API_KEY=""

b64url() { openssl base64 -A | tr '+/' '-_' | tr -d '='; }

generate_state() {
  step "4. Keys (in $STATE_DIR)"

  # WeldID's master key: seals its signing keys. Never changed: a Secret
  # already in the cluster wins over a missing file, and a different one
  # stops the run.
  local master="$STATE_DIR/weldid-master-key" in_cluster
  in_cluster="$(secret_value weldid weldid-env WELDID_MASTER_KEY)"
  if [ ! -s "$master" ]; then
    if [ -n "$in_cluster" ]; then
      printf '%s' "$in_cluster" | write_secret_file "$master"
      info "WeldID master key: recovered from the cluster"
    else
      openssl rand -base64 32 | tr -d '\n' | write_secret_file "$master"
      info "WeldID master key: generated"
    fi
  else
    info "WeldID master key: kept"
  fi
  if [ -n "$in_cluster" ] && [ "$in_cluster" != "$(cat "$master")" ]; then
    die "$master differs from WELDID_MASTER_KEY in weldid/weldid-env; changing it makes every WeldID signing key unreadable. Restore the right file, or delete it to keep the cluster's"
  fi
  unset in_cluster

  # The WeldSuite server's key for WeldID's admin API (private_key_jwt,
  # ES256): the private half to the server, the public half (a JWK) to
  # WeldID's client list.
  local key="$STATE_DIR/weldsuite-backend-key.pem"
  if [ ! -s "$key" ]; then
    (umask 077 && openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out "$key" 2>/dev/null)
    info "WeldID client key (weldsuite-backend): generated"
  else
    info "WeldID client key (weldsuite-backend): kept"
  fi
  # A P-256 SubjectPublicKeyInfo is 91 bytes and ends with 04 || X || Y.
  local spki="$TMP_DIR/backend.spki"
  openssl pkey -in "$key" -pubout -outform DER >"$spki" 2>/dev/null || die "can't read $key"
  [ "$(wc -c <"$spki" | tr -d ' ')" = 91 ] || die "$key is not a P-256 key"
  WELDID_KEY_X="$(tail -c 64 "$spki" | head -c 32 | b64url)"
  WELDID_KEY_Y="$(tail -c 32 "$spki" | b64url)"

  # LiveKit's API key pair: the key's name is public (the webhook config),
  # the secret is not.
  if [ ! -s "$STATE_DIR/livekit-api-key" ] || [ ! -s "$STATE_DIR/livekit-api-secret" ]; then
    printf 'weldsuite-%s' "$(openssl rand -hex 4)" | write_secret_file "$STATE_DIR/livekit-api-key"
    openssl rand -hex 32 | tr -d '\n' | write_secret_file "$STATE_DIR/livekit-api-secret"
    info "LiveKit key pair: generated"
  else
    info "LiveKit key pair: kept"
  fi
  LIVEKIT_API_KEY="$(cat "$STATE_DIR/livekit-api-key")"
  # LiveKit's key file: <key>: <secret>, quoted so YAML never reads a number.
  {
    printf '%s: "' "$LIVEKIT_API_KEY"
    cat "$STATE_DIR/livekit-api-secret"
    printf '"\n'
  } | write_secret_file "$STATE_DIR/livekit-keys.yaml"
}

# ── 5. WeldID ────────────────────────────────────────────────────────────────
write_weldid_values() {
  cat >"$STATE_DIR/values/weldid.yaml" <<YAML
# WeldID (sign-in) for $HOST, written by install.sh on every run: edit the
# script's inputs, not this file. The chart's own values and what each means:
# deploy/helm/weldid/values.yaml in https://github.com/weldsuite/weldid.
publicUrl: https://auth.$HOST
replicaCount: 1
# Traefik is the one proxy in front, and keeps the client's address.
trustedProxyHops: 1

branding:
  productName: WeldSuite

mail:
  from: "$MAIL_FROM"

passkeys:
  # Bound to every passkey made here: never changes after the first start.
  rpId: auth.$HOST

# The first install's migration Job may start before weldid-db takes writes.
migrations:
  backoffLimit: 5

ingress:
  enabled: true
  className: $INGRESS_CLASS
  clusterIssuer: $ISSUER
  tls:
    enabled: true
    secretName: weldid-tls

secrets:
  # WELDID_DATABASE_URL, WELDID_MASTER_KEY, WELDID_SMTP_URL (install.sh).
  existingSecret: weldid-env
  valkeyUrl:
    enabled: false

topologySpread:
  enabled: false
podDisruptionBudget:
  enabled: false
networkPolicy:
  enabled: false

clients:
  # The platform: public, PKCE.
  - id: weldsuite-web
    issuer: platform
    kind: public
    redirectUris:
      - https://$HOST/auth/sso-callback
    postLogoutRedirectUris:
      - https://$HOST/
    grantTypes: [authorization_code, refresh_token]
    scopes: [openid, profile, email, offline_access]
    audience: [weldsuite-api]
    firstParty: true

  # The mobile apps: one public native client, one redirect per app.
  - id: weldsuite-mobile
    issuer: platform
    kind: public
    redirectUris:
      - weldagent://sso-callback
      - weldbooks://sso-callback
      - weldcalendar://sso-callback
      - weldchat://sso-callback
      - weldcrm://sso-callback
      - welddesk://sso-callback
      - welddrive://sso-callback
      - weldflow://sso-callback
      - weldhr://sso-callback
      - weldmail://sso-callback
      - weldmeet://sso-callback
      - weldpass://sso-callback
    grantTypes: [authorization_code, refresh_token]
    scopes: [openid, profile, email, offline_access]
    audience: [weldsuite-api]
    firstParty: true

  # The desktop app: loopback redirect on any port (RFC 8252).
  - id: weldsuite-desktop
    issuer: platform
    kind: public
    redirectUris:
      - http://127.0.0.1/callback
    grantTypes: [authorization_code, refresh_token]
    scopes: [openid, profile, email, offline_access]
    audience: [weldsuite-api]
    firstParty: true

  # The WeldPass browser extension: one redirect per published extension id.
  - id: weldsuite-extension
    issuer: platform
    kind: public
    redirectUris:
      - https://nlmnjlkgeoeklbahlemmlcfnlfgdimnp.chromiumapp.org/
      - https://mpdkemnoibiaicjfidmkpkfabodieedc.chromiumapp.org/
    grantTypes: [authorization_code, refresh_token]
    scopes: [openid, profile, email, offline_access]
    audience: [weldsuite-api]
    firstParty: true

  # The WeldSuite server: WeldID's admin API, private_key_jwt with the key
  # in $STATE_DIR/weldsuite-backend-key.pem.
  - id: weldsuite-backend
    issuer: platform
    kind: confidential
    authMethod: private_key_jwt
    jwks:
      keys:
        - kty: EC
          crv: P-256
          alg: ES256
          use: sig
          kid: weldsuite-backend-1
          x: "$WELDID_KEY_X"
          "y": "$WELDID_KEY_Y"
    grantTypes: [client_credentials]
    scopes: [weldid:users.read, weldid:users.write, weldid:sessions, weldid:events.read, weldid:sso, weldid:tenants]
    audience: [weldid-admin]
YAML
}

install_weldid() {
  step "5. WeldID $WELDID_VERSION (auth.$HOST)"
  ensure_namespace weldid

  # Its database first: WeldID's migrations run in a pre-install hook.
  apply_stdin <<YAML
apiVersion: postgresql.cnpg.io/v1
kind: Cluster
metadata:
  name: weldid-db
  namespace: weldid
spec:
  instances: 1
  imageName: $POSTGRES_IMAGE
  bootstrap:
    initdb:
      database: weldid
      owner: weldid
  storage:
    size: 10Gi
YAML
  wait_for 900 "weldid-db" kubectl -n weldid wait clusters.postgresql.cnpg.io/weldid-db --for=condition=Ready --timeout=5s \
    || die "weldid-db is not ready: kubectl -n weldid describe clusters.postgresql.cnpg.io weldid-db"
  wait_for 120 "weldid-db-app" kubectl -n weldid get secret weldid-db-app || die "CloudNativePG made no weldid-db-app Secret"
  info "weldid-db ready"

  local url
  url="$(secret_value weldid weldid-db-app uri)"
  [ -n "$url" ] || die "weldid-db-app has no uri"
  case "$url" in
    *\?*) ;;
    *) url="$url?sslmode=require" ;;
  esac
  printf '%s' "$url" | write_secret_file "$TMP_DIR/weldid-database-url"
  unset url
  apply_secret weldid weldid-env \
    "WELDID_DATABASE_URL=$TMP_DIR/weldid-database-url" \
    "WELDID_MASTER_KEY=$STATE_DIR/weldid-master-key" \
    "WELDID_SMTP_URL=$SMTP_URL_FILE"

  write_weldid_values
  helm upgrade --install weldid "$WELDID_CHART" --version "$WELDID_VERSION" \
    --namespace weldid -f "$STATE_DIR/values/weldid.yaml" \
    --wait --timeout 15m \
    || die "WeldID did not install: kubectl -n weldid get pods; kubectl -n weldid logs job/weldid-migrate"
  info "WeldID ready"
  wait_certificate weldid weldid-tls
}

# ── 6. LiveKit ───────────────────────────────────────────────────────────────
write_livekit_values() {
  cat >"$STATE_DIR/values/livekit.yaml" <<YAML
# LiveKit (WeldMeet and WeldChat calls) on this one machine, written by
# install.sh. Media goes straight to $PUBLIC_IP on the host network:
# $LIVEKIT_RTC_UDP_PORT/udp, $LIVEKIT_RTC_TCP_PORT/tcp and TURN on $LIVEKIT_TURN_UDP_PORT/udp; signalling through
# Traefik as wss://livekit.$HOST.
fullnameOverride: $LIVEKIT_NAME
replicaCount: 1
image:
  # v1.13 or later for the platform's livekit-client.
  tag: $LIVEKIT_IMAGE_TAG
podHostNetwork: true
# The new pod can't start beside the old one (same host ports).
deploymentStrategy:
  type: Recreate

resources:
  requests:
    cpu: 250m
    memory: 256Mi
  limits:
    memory: 2Gi

# fsGroup lets the non-root user read the key file.
podSecurityContext:
  runAsNonRoot: true
  runAsUser: 65532
  runAsGroup: 65532
  fsGroup: 65532
  seccompProfile:
    type: RuntimeDefault
securityContext:
  allowPrivilegeEscalation: false
  readOnlyRootFilesystem: true
  capabilities:
    drop: [ALL]

# The Service (port $LIVEKIT_PORT) is for Traefik and the WeldSuite server; the
# Ingress for livekit.$HOST is install.sh's own.
loadBalancer:
  type: disable
  servicePort: $LIVEKIT_PORT
turnLoadbalancer:
  enable: false

# The key pair from the Secret livekit-keys (install.sh), not this file.
storeKeysInSecret:
  enabled: true
  existingSecret: livekit-keys

livekit:
  port: $LIVEKIT_PORT
  log_level: info
  key_file: keys.yaml
  rtc:
    tcp_port: $LIVEKIT_RTC_TCP_PORT
    # All media over one UDP port instead of the chart's 10,000-port range.
    udp_port: $LIVEKIT_RTC_UDP_PORT
    port_range_start: null
    port_range_end: null
    # The address callers are given, without a STUN lookup.
    use_external_ip: false
    node_ip: $PUBLIC_IP
  # TURN over UDP for callers behind strict firewalls (also their STUN).
  turn:
    enabled: true
    domain: livekit.$HOST
    udp_port: $LIVEKIT_TURN_UDP_PORT
  # Presence and the end of a session, signed with the same key pair.
  webhook:
    api_key: $LIVEKIT_API_KEY
    urls:
      - http://weldsuite.weldsuite.svc/api/webhooks/livekit
YAML
}

install_livekit() {
  step "6. LiveKit (chart $LIVEKIT_CHART_VERSION, livekit.$HOST)"
  ensure_namespace livekit
  apply_secret livekit livekit-keys "keys.yaml=$STATE_DIR/livekit-keys.yaml"
  write_livekit_values

  local first=1
  if helm status livekit --namespace livekit >/dev/null 2>&1; then
    first=0
  fi
  # No --wait on an upgrade: a stopping LiveKit pod keeps its calls going
  # until they end, and its successor starts after that.
  helm upgrade --install livekit livekit-server \
    --repo "$LIVEKIT_CHART_REPO" --version "$LIVEKIT_CHART_VERSION" \
    --namespace livekit -f "$STATE_DIR/values/livekit.yaml" \
    --timeout 10m >/dev/null \
    || die "LiveKit did not install: kubectl -n livekit get pods"

  apply_stdin <<YAML
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: livekit
  namespace: livekit
  annotations:
    cert-manager.io/cluster-issuer: $ISSUER
spec:
  ingressClassName: $INGRESS_CLASS
  rules:
    - host: livekit.$HOST
      http:
        paths:
          - path: /
            pathType: Prefix
            backend:
              service:
                name: $LIVEKIT_NAME
                port:
                  number: $LIVEKIT_PORT
  tls:
    - secretName: livekit-tls
      hosts:
        - livekit.$HOST
YAML

  if [ "$first" = 1 ]; then
    kubectl -n livekit rollout status "deployment/$LIVEKIT_NAME" --timeout=600s >/dev/null \
      || die "LiveKit did not start: kubectl -n livekit logs deploy/$LIVEKIT_NAME"
    info "LiveKit ready"
  else
    info "LiveKit upgraded (a running call keeps the old pod until it ends)"
  fi
}

# ── 7. WeldSuite ─────────────────────────────────────────────────────────────
CHART_DIR=""

write_weldsuite_values() {
  local tls_annotation="cert-manager.io/cluster-issuer: $ISSUER"
  cat >"$STATE_DIR/values/weldsuite.yaml" <<YAML
# WeldSuite on $HOST, written by install.sh on every run, after the chart's
# profiles/single-node.yaml. Settings and what each means: the chart's
# values.yaml (rust/deploy/helm/weldsuite).
config:
  publicUrl: https://$HOST
  mail:
    from: "$MAIL_FROM"
  # Sign-in at WeldID (ADR SEC-019): its platform issuer, whose access
  # tokens name weldsuite-api. Membership mode: every request names its
  # workspace (X-Weld-Workspace) and WeldSuite's own memberships decide.
  auth:
    oidc:
      issuer: https://auth.$HOST
      audience: weldsuite-api
      workspaceSource: header
      signIn: provider
      webClientId: weldsuite-web
      mobileClientId: weldsuite-mobile
      desktopClientId: weldsuite-desktop
      extensionClientId: weldsuite-extension
  # WeldID's admin API inside the cluster (sent with the issuer's host);
  # the client's private key is WELDID_CLIENT_KEY in weldsuite-env.
  identity:
    provider: weldid
    weldid:
      adminUrl: http://weldid.weldid.svc:8080
      clientId: weldsuite-backend
  # WeldMeet and WeldChat calls on LiveKit; the key pair is in weldsuite-env.
  video:
    provider: livekit
    livekit:
      url: wss://livekit.$HOST
      apiUrl: http://$LIVEKIT_NAME.livekit.svc:$LIVEKIT_PORT
  sign:
    portalUrl: https://sign.$HOST
  forms:
    portalUrl: https://forms.$HOST

# SMTP_URL, WELDID_CLIENT_KEY, LIVEKIT_API_KEY and LIVEKIT_API_SECRET
# (install.sh); the install's own keys are generated by the chart
# (secret.generate, in the profile) into weldsuite-generated.
secret:
  existingSecret: weldsuite-env

ingress:
  enabled: true
  className: $INGRESS_CLASS
  annotations:
    $tls_annotation
  hosts:
    - host: $HOST
      paths:
        - path: /
          pathType: Prefix
  tls:
    - secretName: weldsuite-tls
      hosts:
        - $HOST

signPortal:
  enabled: true
  ingress:
    enabled: true
    className: $INGRESS_CLASS
    annotations:
      $tls_annotation
    hosts:
      - host: sign.$HOST
        paths:
          - path: /
            pathType: Prefix
    tls:
      - secretName: weldsuite-sign-tls
        hosts:
          - sign.$HOST

formsPortal:
  enabled: true
  ingress:
    enabled: true
    className: $INGRESS_CLASS
    annotations:
      $tls_annotation
    hosts:
      - host: forms.$HOST
        paths:
          - path: /
            pathType: Prefix
    tls:
      - secretName: weldsuite-forms-tls
        hosts:
          - forms.$HOST

# WeldDocs', WeldSheets' and WeldBoard's live editing; without it those apps
# are hidden.
collabRooms:
  enabled: true
  replicaCount: 1

# WeldID's changes into the databases, scheduled workspace deletions and
# unfinished teardowns, as on the EU edition.
cron:
  jobs:
    identity-sync:
      enabled: true
    workspace-deletion:
      enabled: true
    workspace-teardown:
      enabled: true
YAML
}

install_weldsuite() {
  step "7. WeldSuite $VERSION ($HOST)"
  ensure_namespace weldsuite

  local pem="$STATE_DIR/weldsuite-backend-key.pem"
  apply_secret weldsuite weldsuite-env \
    "SMTP_URL=$SMTP_URL_FILE" \
    "WELDID_CLIENT_KEY=$pem" \
    "LIVEKIT_API_KEY=$STATE_DIR/livekit-api-key" \
    "LIVEKIT_API_SECRET=$STATE_DIR/livekit-api-secret"

  # The chart, with its single-node profile in it.
  CHART_DIR="$TMP_DIR/chart"
  mkdir -p "$CHART_DIR"
  helm pull "$CHART" --version "$VERSION" --untar --untardir "$CHART_DIR" >/dev/null \
    || die "can't pull $CHART $VERSION (a release that exists? a registry that needs 'helm registry login'?)"
  local chart_path="$CHART_DIR/weldsuite" profile
  profile="$chart_path/profiles/single-node.yaml"
  [ -f "$profile" ] || die "$CHART $VERSION has no profiles/single-node.yaml: use a release made for this script"
  cp "$profile" "$STATE_DIR/values/single-node.yaml"

  write_weldsuite_values
  # The operator's own settings (postgres.backup, for one), last so they
  # win. The script never writes this file.
  local own="$STATE_DIR/weldsuite.local.yaml" values=(-f "$profile" -f "$STATE_DIR/values/weldsuite.yaml")
  if [ -f "$own" ]; then
    values+=(-f "$own")
    info "with your settings in $own"
  fi
  helm upgrade --install weldsuite "$chart_path" \
    --namespace weldsuite \
    "${values[@]}" \
    --timeout 20m >/dev/null \
    || die "WeldSuite did not install: helm -n weldsuite status weldsuite"
  info "release installed; waiting for it to start"

  wait_for 900 "the database (weldsuite-pg)" kubectl -n weldsuite wait clusters.postgresql.cnpg.io/weldsuite-pg --for=condition=Ready --timeout=5s \
    || die "the database is not ready: kubectl -n weldsuite describe clusters.postgresql.cnpg.io weldsuite-pg"
  info "database ready"
  # The server migrates in an init container before it serves.
  rollout_all weldsuite 15m \
    || die "WeldSuite did not start: kubectl -n weldsuite get pods; kubectl -n weldsuite logs deploy/weldsuite -c migrate"

  # The keys the chart made: a copy here, so backing up this folder backs
  # them up too.
  local copy="$STATE_DIR/backup/weldsuite-generated.yaml"
  if (umask 077 && kubectl -n weldsuite get secret weldsuite-generated -o yaml >"$copy.new"); then
    mv "$copy.new" "$copy"
  else
    rm -f "$copy.new"
    warn "no Secret weldsuite-generated to copy into $copy"
  fi
  wait_certificate weldsuite weldsuite-tls
  wait_certificate weldsuite weldsuite-sign-tls
  wait_certificate weldsuite weldsuite-forms-tls
  wait_certificate livekit livekit-tls
}

# ── 8. Checks and the first admin ────────────────────────────────────────────
DOCTOR_FAILED=0
SUPERADMIN_NOTE=""

run_doctor() {
  step "8. Checks (helm test: weldsuite doctor)"
  if helm test weldsuite --namespace weldsuite --timeout 10m >/dev/null; then
    info "every check passed"
  else
    DOCTOR_FAILED=1
    warn "weldsuite doctor found problems:"
    kubectl -n weldsuite logs weldsuite-doctor >&2 || true
  fi
}

admin_cli() {
  kubectl -n weldsuite exec deploy/weldsuite -c api -- /usr/local/bin/weldsuite admin "$@"
}

make_superadmin() {
  local out
  # The first superadmin needs no --as while the staff list is empty.
  if out="$(admin_cli staff add "$ADMIN_EMAIL" --role superadmin --reason "first superadmin (install.sh)" 2>&1)"; then
    info "$ADMIN_EMAIL is a superadmin"
    return
  fi
  # A later run: the list isn't empty. If they are on it as a superadmin,
  # this links their platform account once they have signed up.
  if out="$(admin_cli staff add "$ADMIN_EMAIL" --role superadmin --as "$ADMIN_EMAIL" --reason "install.sh run again" 2>&1)"; then
    info "$ADMIN_EMAIL is a superadmin (already on the staff list)"
    return
  fi
  SUPERADMIN_NOTE="$out"
  warn "could not make $ADMIN_EMAIL a superadmin: $out"
  warn "a superadmin can add them: kubectl -n weldsuite exec deploy/weldsuite -c api -- /usr/local/bin/weldsuite admin staff add $ADMIN_EMAIL --role superadmin --as <superadmin e-mail> --reason <why>"
}

summary() {
  step "Done"
  cat <<EOF
    WeldSuite        https://$HOST
    Sign-in (WeldID) https://auth.$HOST
    Signing portal   https://sign.$HOST
    Forms portal     https://forms.$HOST
    Video (LiveKit)  wss://livekit.$HOST

    Next: open https://$HOST and sign up as $ADMIN_EMAIL, then create the
    first workspace. Run this script again any time to upgrade; it keeps
    every key in $STATE_DIR.

    Firewall: allow 80/tcp and 443/tcp, and for calls $LIVEKIT_RTC_UDP_PORT/udp,
    $LIVEKIT_RTC_TCP_PORT/tcp and $LIVEKIT_TURN_UDP_PORT/udp. Keep 6443 (Kubernetes API),
    10250 and $LIVEKIT_PORT closed to the internet.

    Checks again: helm test weldsuite -n weldsuite; logs: kubectl -n weldsuite logs weldsuite-doctor

    ################################################################################
    #  BACK UP $STATE_DIR OUTSIDE THIS MACHINE, NOW.
    #
    #  It holds WeldID's master key (weldid-master-key): without it every
    #  WeldID signing key in the database is unreadable. And a copy of the keys
    #  WeldSuite generated (backup/weldsuite-generated.yaml, the Secret
    #  weldsuite/weldsuite-generated): without WELDPASS_ROOT_KEY and the
    #  DATABASE_ENCRYPTION_KEYs every WeldPass secret and every workspace's
    #  database is lost. Copy it again after each run.
    #
    #  The databases and files are not backed up by this script: set
    #  postgres.backup in $STATE_DIR/weldsuite.local.yaml and run the
    #  script again, or snapshot the disk.
    ################################################################################
EOF
}

main() {
  parse_args "$@"
  STATE_DIR="${OPT_STATE_DIR:-${WELDSUITE_STATE_DIR:-$STATE_DIR_DEFAULT}}"
  [ "$(id -u)" -eq 0 ] || die "run as root (sudo $0)"
  load_state
  TMP_DIR="$(mktemp -d "$STATE_DIR/tmp/run.XXXXXX")"
  trap cleanup EXIT

  resolve_settings
  preflight
  save_state

  install_k3s
  install_helm
  configure_cluster_dns
  install_operators
  generate_state
  install_weldid
  install_livekit
  install_weldsuite
  run_doctor
  make_superadmin
  summary

  if [ "$DOCTOR_FAILED" = 1 ]; then
    die "installed, but weldsuite doctor found problems (above)"
  fi
  if [ -n "$SUPERADMIN_NOTE" ]; then
    exit 1
  fi
}

main "$@"
