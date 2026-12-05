# WeldSuite on one machine

`install.sh` installs a complete WeldSuite on one fresh Linux VM: Kubernetes
(k3s), certificates, the databases, sign-in, video and WeldSuite itself. It
takes about 20 to 30 minutes, most of it pulling images. Running it again
upgrades the install and keeps every key it made.

## Requirements

- A fresh VM running **Debian 12 or 13, or Ubuntu 22.04 or 24.04**, amd64 or
  arm64, with a public IPv4 address.
- At least **4 vCPU, 16 GB of memory and 100 GB of disk** (the script stops
  below 4 vCPU, 15 GiB of memory or 80 GB free under `/var/lib`). 8 vCPU and
  32 GB for about 50 active users.
- Root (`sudo`).
- Ports **80 and 443** free, and reachable from the internet (Let's Encrypt
  checks each certificate over port 80).
- Outbound HTTPS to `github.com`, `ghcr.io`, `get.helm.sh`, the chart
  repositories (`charts.jetstack.io`, `cloudnative-pg.github.io`,
  `helm.livekit.io`), Docker Hub and Let's Encrypt.
- An **SMTP relay** for sign-in codes and notifications, as a URL:
  `smtp://user:password@smtp.example.com:587` (STARTTLS) or
  `smtps://user:password@smtp.example.com:465`. The relay must accept the
  sender address (`notifications@<host>` unless you choose another), and that
  domain's SPF and DKIM must cover the relay.

## DNS

Pick the platform's host name, for example `weldsuite.example.com`. Before
running the script, create two records pointing at the machine's public IPv4
address:

| Name | Type | Value |
|---|---|---|
| `weldsuite.example.com` | A | the machine's address |
| `*.weldsuite.example.com` | A | the machine's address |

The wildcard covers the other hosts the install uses:

| Host | What |
|---|---|
| `weldsuite.example.com` | WeldSuite (the platform and its API) |
| `auth.weldsuite.example.com` | Sign-in and sign-up (WeldID) |
| `sign.weldsuite.example.com` | WeldSign's signing portal |
| `forms.weldsuite.example.com` | WeldForms' respondent page |
| `livekit.weldsuite.example.com` | Video calls (LiveKit) |

The script warns when a name doesn't resolve to the machine yet; the
certificates are issued as soon as it does.

**The host name can't change after the first install**: passkeys are bound
to `auth.<host>`.

## Firewall

Open to the internet:

| Port | What |
|---|---|
| 80/tcp, 443/tcp | Web traffic and certificate checks |
| 7882/udp | Call media |
| 7881/tcp | Call media when a network blocks UDP |
| 3478/udp | TURN, for callers behind strict firewalls |

Keep everything else closed, in particular 6443 (the Kubernetes API), 10250
(the kubelet) and 7880 (LiveKit's API, which is served through 443).

## Running it

Get the script from the release you install (its tag is
`weldsuite-v<version>`):

```bash
curl -fsSLO https://raw.githubusercontent.com/weldsuite/weldsuite/weldsuite-v1.0.0/rust/deploy/install/install.sh
chmod +x install.sh
```

### Interactive

```bash
sudo ./install.sh
```

It asks for the host name, the Let's Encrypt e-mail, the SMTP relay URL (not
shown as you type), the sender of system mail and the first admin's e-mail.

### Non-interactive

Every question has a flag and an environment variable (`./install.sh --help`
lists them). With `-y` the script never asks and stops when something is
missing:

```bash
sudo install -m 600 /dev/null /root/smtp-url
sudo nano /root/smtp-url    # one line: smtp://user:password@smtp.example.com:587
sudo ./install.sh -y \
  --smtp-url-file /root/smtp-url \
  --host weldsuite.example.com \
  --acme-email ops@example.com \
  --admin-email admin@example.com
```

There is no flag for the SMTP URL itself, so its password never shows in the
process list or the shell history: put it in a file only root can read and
pass `--smtp-url-file`, or let the script ask for it. `WELDSUITE_SMTP_URL` is
for automation that already holds the URL in its environment, such as a CI
secret; typed on a command line it would show in both. The script keeps its
own copy in the state folder, so the file can go after the first run.

Other options:

| Flag | Default | What |
|---|---|---|
| `--mail-from` | `notifications@<host>` | Sender of system mail |
| `--version` | the release the script pins | WeldSuite release to install |
| `--issuer` | `letsencrypt` | `letsencrypt-staging` while testing (no rate limits, untrusted certificates), or `selfsigned` |
| `--public-ip` | what `<host>` resolves to | The address callers send media to |
| `--state-dir` | `/var/lib/weldsuite-install` | Where the keys and values live |

When it finishes it prints the URLs. Open `https://<host>`, sign up with the
first admin's e-mail, and create the first workspace. Anyone can sign up at
`auth.<host>` by default.

## Upgrading

Run the script again, with a newer release if you like:

```bash
sudo ./install.sh --version 1.1.0
```

Without `--version` it installs the release the script pins, so use the
script of the release you upgrade to. A release given with `--version` is
remembered until `--version` names another; the script warns when its own
release is newer. Every other setting from the last run is remembered too,
so no other flags are needed. Each
run uses `helm upgrade --install` for every component; the databases, the
files and every key stay. When LiveKit itself is upgraded, the old pod waits
for calls in progress to end, and new calls start once the new pod is up.

The script also pins the versions of k3s, the operators, WeldID and LiveKit
that go with its release.

## What it installs

| Component | Namespace | Version |
|---|---|---|
| k3s (with its Traefik ingress and local-path storage) | `kube-system` | pinned in the script |
| Helm, if missing | | pinned in the script |
| cert-manager, with a `ClusterIssuer` (Let's Encrypt over HTTP-01, or self-signed) | `cert-manager` | pinned |
| CloudNativePG and its barman-cloud backup plugin | `cnpg-system` | pinned |
| WeldID (sign-in) and its Postgres cluster `weldid-db` | `weldid` | pinned |
| LiveKit (video) on the host network | `livekit` | pinned |
| WeldSuite, with the chart's `profiles/single-node.yaml`: Postgres, Valkey, NATS, Restate and an S3 store bundled, the signing and forms portals, live editing | `weldsuite` | `--version` |

The versions are at the top of `install.sh`.

It also points the install's host names at Traefik inside the cluster
(the `coredns-custom` ConfigMap), so the services reach each other without
going out to the public address, and makes Traefik keep the client's address
(rate limits depend on it).

## Where the state lives

`/var/lib/weldsuite-install` (mode 0700, root only):

| File | What |
|---|---|
| `install.env` | The settings of the last run |
| `smtp-url` | The SMTP relay URL |
| `weldid-master-key` | WeldID's master key: it seals WeldID's signing keys |
| `weldsuite-backend-key.pem` | WeldSuite's private key for WeldID's admin API |
| `livekit-api-key`, `livekit-api-secret`, `livekit-keys.yaml` | LiveKit's key pair |
| `values/` | The Helm values each run generates (`weldid.yaml`, `livekit.yaml`, `weldsuite.yaml`, and the chart's `single-node.yaml`) |
| `backup/weldsuite-generated.yaml` | A copy of the keys WeldSuite's chart generated (`weldsuite/weldsuite-generated`), refreshed on every run |
| `weldsuite.local.yaml` | Yours, if you make it: chart values passed after the script's own on every run, so they win. The script never writes it |

**Back this folder up outside the machine.** Without `weldid-master-key`
WeldID can't read its signing keys: it can't sign anyone in until new keys
are made. Without the keys in `weldsuite-generated` (`WELDPASS_ROOT_KEY`,
`DATABASE_ENCRYPTION_KEY`, `DATABASE_ENCRYPTION_KEY_V2`) everything WeldSuite
stores encrypted, WeldPass vaults and connected accounts' tokens among it,
can't be read again. Never change either on a running install.

The script doesn't back up the databases or the files. Point the bundled
Postgres's continuous backups at an S3 bucket elsewhere, or snapshot the
disk. For the backups, put the bucket's key pair in a Secret in the
`weldsuite` namespace and `postgres.backup` in `weldsuite.local.yaml`, then
run the script again:

```yaml
postgres:
  backup:
    destinationPath: s3://my-backups/weldsuite
    endpointURL: https://s3.example.com   # leave out for AWS S3
    s3Credentials:
      existingSecret: weldsuite-backup-s3 # keys ACCESS_KEY_ID, ACCESS_SECRET_KEY
```

WeldID's own database (`weldid/weldid-db`) holds the accounts and passkeys;
it isn't backed up by `postgres.backup`, so snapshot the disk or back it up
with CloudNativePG yourself.

Secrets the script writes into the cluster (`weldsuite/weldsuite-env`,
`weldid/weldid-env`, `livekit/livekit-keys`) are applied with server-side
apply: a key you add yourself (`kubectl -n weldsuite edit secret
weldsuite-env`, for example `MAIL_SMTP_URL` for WeldMail's own sending)
stays on the next run.

## An existing cluster

`--existing-cluster` skips k3s and uses the current `kubectl` context, for
example a kind cluster in CI:

```bash
WELDSUITE_SMTP_URL='smtp://mail.example.test:25' ./install.sh -y \
  --existing-cluster --self-signed --ingress-class nginx \
  --host weldsuite.example.test --admin-email admin@example.test \
  --public-ip 127.0.0.1 --ignore-preflight
```

Everything from step 3 on is the same. What k3s mode adds is not done: the
cluster must have an ingress controller (`--ingress-class`, default
`traefik`), and the install's host names must resolve inside the cluster for
WeldSuite to reach WeldID at `https://auth.<host>`. With `--self-signed` the
certificates are not trusted by browsers or by the services themselves.

## Troubleshooting

The script ends with `helm test`, which runs `weldsuite doctor` against
everything the server uses (databases, Valkey, NATS, Restate, the object
store, WeldID, the mail relay). Each check and what to fix:

```bash
kubectl -n weldsuite logs weldsuite-doctor        # the last run's report
helm test weldsuite -n weldsuite                  # run it again
```

On a k3s install, `kubectl` and `helm` work as root (`KUBECONFIG` is
`/etc/rancher/k3s/k3s.yaml`; `export KUBECONFIG=/etc/rancher/k3s/k3s.yaml`
when helm can't find the cluster).

| Symptom | Look at |
|---|---|
| A certificate is not issued | `kubectl get certificates -A`, `kubectl describe challenges -A`: DNS must point at the machine and port 80 be open |
| Sign-in fails | `kubectl -n weldid logs deploy/weldid`; WeldID's migrations: `kubectl -n weldid logs job/weldid-migrate` |
| WeldSuite doesn't start | `kubectl -n weldsuite get pods`, `kubectl -n weldsuite logs deploy/weldsuite -c migrate`, `kubectl -n weldsuite logs deploy/weldsuite -c api` |
| A database isn't ready | `kubectl -n weldsuite describe clusters.postgresql.cnpg.io weldsuite-pg` (WeldID's: `-n weldid ... weldid-db`) |
| Calls don't connect | `kubectl -n livekit logs deploy/weldsuite-livekit`, and the firewall ports above |
| k3s doesn't come up | `journalctl -u k3s` |
| No mail arrives | the relay's logs; `kubectl -n weldsuite logs weldsuite-doctor` checks the relay |

The first admin is made a superadmin with `weldsuite admin staff add`. A run
after they have signed up links the staff entry to their account. To run the
staff commands yourself:

```bash
kubectl -n weldsuite exec deploy/weldsuite -c api -- /usr/local/bin/weldsuite admin --help
```

`/usr/local/bin/k3s-uninstall.sh` removes k3s and **everything in it**,
databases and files included.
