# WeldSuite on Hetzner: install guide

The Kubernetes edition of WeldSuite (the Rust backend, ADRs API-014 and
OPS-012/013) on Hetzner Cloud: **Talos** Kubernetes across Falkenstein (FSN1)
and Nuremberg (NBG1) with a Helsinki (HEL1) control-plane tie-breaker,
CloudNativePG on a dedicated local-NVMe pool, and everything else in the
cluster. Design: "EU: Kubernetes on Hetzner, then own servers" in
`design/platform/editions-and-self-hosting.md` (docs repo), phase P5.

This guide installs it on a cluster of your own: the self-hosted
distribution of [ADR OPS-014](https://github.com/weldsuite/weldsuite-documentation/blob/main/adr/OPS-014-self-hosted-distribution.md).
Your cluster's folder starts as a copy of `flux/clusters/example`, in your
own copy of this repository. WeldSuite runs its own clusters (EU production,
its test cluster and a monthly restore drill) with this module, the same
base layers and the same chart, but from a private repository that holds
their settings, secrets and runbooks (ADR OPS-018).

| Layer | What | Where |
|---|---|---|
| Servers, network, firewall, load balancers, Talos bootstrap | OpenTofu (`hetznercloud/hcloud` 1.70.0, `siderolabs/talos` 0.12.0) | `rust/deploy/hetzner` |
| Everything in the cluster | Flux (v2.9.6), Helm, kustomize, External Secrets Operator | `rust/deploy/flux` |
| Secret values | A secret store outside the cluster: OpenBao on a server of its own (Vault works too) | `rust/deploy/hetzner/secret-store`; never in git |
| The application | the `weldsuite` chart | `rust/deploy/helm/weldsuite` |
| Checks without a cloud account | `rust/deploy/validate.sh` (CI: `Rust · deploy config`) | |

Nothing here uses a Hetzner-only managed service: no Cloud Volumes (local
NVMe through OpenEBS LocalPV), no managed Postgres, no cloud controller
manager (zones are node labels set by Talos). The same Flux tree runs on own
servers later; only this OpenTofu module is replaced by Talos on bare metal.

## What runs in the cluster

| Component | Version | Notes |
|---|---|---|
| Talos Linux | v1.14.3 | Image from Talos' Image Factory (`scripts/upload-talos-image.sh`) |
| OpenEBS LocalPV hostpath | chart 4.6.0 | Default StorageClass `openebs-hostpath`, under `/var/mnt/local-storage` (a Talos user volume) |
| cert-manager | v1.21.2 | Let's Encrypt (HTTP-01 through Traefik) |
| External Secrets Operator | chart 2.14.0 (v2.14.0) | Writes every Secret the layers read from the cluster's secret store (`flux/secrets`) |
| Traefik | chart 41.7.1 (Traefik v3.7.14) | NodePorts 30080/30443 behind the Hetzner LB, PROXY protocol |
| CloudNativePG | chart 0.29.1 (operator 1.30.1) | Clusters `master`, `tenants-1`, `zitadel-db`; Postgres 17.8 "standard" image (pgvector) |
| barman-cloud plugin | chart 0.8.1 (v0.15.1) | WAL archive + nightly base backups to a second EU provider |
| PgBouncer | CNPG `Pooler` | `master-pooler`, `tenants-1-pooler`, transaction mode (spikes S3, S4) |
| NATS JetStream | chart 2.15.0 | 3 nodes across locations, token auth |
| Valkey | chart 0.12.0 (Valkey 9.1.2) | One primary, ACL auth |
| Restate | chart 1.7.13 | One node to start |
| Zitadel | chart 10.4.0 (v4.19.2) | `auth.<domain>`, own CNPG cluster |
| WeldID (opt-in) | chart `WELDID_VERSION` ([weldsuite/weldid](https://github.com/weldsuite/weldid)) | Replaces Zitadel at `auth.<domain>`, own CNPG cluster ("WeldID instead of Zitadel" below) |
| weldsuite | this repository | `app.<domain>` (the platform SPA and its API on one origin), `api.<domain>`, and `widget.<domain>` (WeldDesk's helpdesk widget, which sites embed), 2-6 replicas |
| weldsuite sign portal | this repository | `sign.<domain>`, 2 replicas (Node; ADR FE-017) |
| weldsuite forms portal | this repository | `forms.<domain>`, 2 replicas (Node; ADR FORMS-002) |
| weldsuite pay portal (off) | this repository | `pay.<domain>`, 2 replicas (Node; ADR BOOKS-014): WeldBooks' public invoice and quote page, calls the server's `/public/weldbooks`. On with `PAY_PORTAL_ENABLED` once `pay.` resolves |
| weldsuite present portal (off) | this repository | `present.<domain>`, 2 replicas (Node): WeldSlides' audience page (join a live show by code, polls, published and embedded decks), calls the server's `/public/present/*` and tunnels `/ws/show/*`. On with `PRESENT_PORTAL_ENABLED` once `present.` resolves. The server needs `PRESENT_TOKEN_SECRET`, which the chart generates; with `secret.generate: false` put it in your Secret, or those routes answer 503 |
| weldsuite meet portal (off) | this repository | `meet.<domain>`, 2 replicas (Node): WeldMeet's guest page (join a meeting from its invitation link without an account), calls the server's `/public/meet/*` and tunnels `/ws/chat/meet_*`; media goes from the browser to LiveKit. On with `MEET_PORTAL_ENABLED` once `meet.` resolves; then the server's invitation links and the platform's share links point at it (`MEETING_PORTAL_URL`, `VITE_MEETING_PORTAL_URL`) |
| weldsuite booking portal (off) | this repository | `book.<domain>`, 2 replicas (Node; ADR CAL-006): WeldCalendar's public booking page (book a time on a booking page without an account, cancel or reschedule from the link in the email), calls the server's `/public/booking/*`. On with `BOOKING_PORTAL_ENABLED` once `book.` resolves; then the server's booking emails and the platform's booking page links point at it (`BOOKING_PORTAL_URL`, `VITE_BOOKING_PORTAL_URL`). Run the meet portal too, or the WeldMeet links of booking pages open only after signing in |
| weldsuite bound portal (off) | this repository | The `BOUND_LINK_DOMAIN` host (a domain of its own, e.g. `links.<domain>`), 2 replicas (Node): WeldBound's link domain (unsubscribe, preferences and double opt-in pages; tracking, the web view and images through the server's `/public/bound/*`). On with `BOUND_PORTAL_ENABLED` once the link domain resolves. The server needs `BOUND_LINK_KEY`, which the chart generates |
| weldsuite help site (off) | this repository | `help.<domain>`, 2 replicas (Node): the help guides (`apps/web/docs`). On with `DOCS_ENABLED` once `help.` resolves |
| weldsuite API docs (off) | this repository | `docs.<domain>`, 2 replicas (Node): the External API's reference (`apps/web/api-docs`). On with `API_DOCS_ENABLED` once `docs.` resolves |
| weldsuite storefront renderer (off) | this repository | WeldCommerce's online stores: the server's storefront edge takes every shop host (`*.<shop domain>`, merchants' own domains CNAMEd to `shops.<domain>`) and proxies builder shops to the renderer, 2 replicas (Node; ADR COM-015), reached only by the edge. On once the shop domain is picked (`STOREFRONT_ENABLED`, "DNS" below) |
| LiveKit | chart 1.9.0 (livekit-server v1.13.10) | WeldMeet and WeldChat calls: one pod on each of two general workers, host network; `livekit.<domain>` and TURN at `turn.<domain>` ("Video" below) |
| LiveKit SIP (opt-in) | v1.25.0 | WeldCall's phone calls through the carrier (DIDWW): one pod beside LiveKit on each LiveKit node, host network (`telephony` layer; "Telephony: LiveKit SIP and DIDWW" below) |
| weldsuite MTA | this repository (`weldsuite mta`) | Outgoing mail from the mail nodes' own addresses, pools `system` and `customer`, and `marketing` (WeldBound, on its own nodes) once enabled; bounce MX at `bounces.<domain>` ("Mail" below) |
| kube-prometheus-stack | chart 92.3.1 | Prometheus (30 days), Alertmanager, Grafana at `grafana.<domain>` ("Monitoring, alerts and logs" below) |
| Blackbox exporter | chart 11.20.2 | Probes the public hosts through the load balancer |
| Loki | chart 7.5.0 | Logs, single binary, chunks in the logs bucket, 30 days |
| Fluent Bit | chart 0.58.3 | Every node's pod and Talos logs, and the cluster's events, to Loki |
| Haraka | this repository (`rust/deploy/haraka`) | WeldMail's MX at `mx.<domain>`, port 25 on the ingress load balancer ("Mail" below) |
| WeldAgent sandbox | this repository (`rust/deploy/sandbox`), gVisor from the Talos extension | Pods the server starts per agent conversation in `weldsuite-sandbox` ("Agent sandbox" below) |
| SearXNG | 2026.10.28-c360868e5 (Valkey 9.1.2 beside it) | WeldAgent's web search, asked only by the server ("Agent sandbox" below) |
| kube-router (opt-in) | v2.11.2 | Its network policy controller alone, beside Flannel: NetworkPolicy enforced, the metadata service out of pods' reach (`network-policy` layer; "Agent sandbox" below) |
| rclone (opt-in) | 1.75.2 | A daily copy of the buckets to a second provider (`offsite-copy` layer; "Offsite copy" below) |

Every version is pinned and was released at least two weeks before it was
pinned. `validate.sh` fails when a HelmRelease's pin and the one it checks
differ.

## Prerequisites

- A **Hetzner Cloud project** and an API token (read/write), kept out of git:
  `export TF_VAR_hcloud_token=…` (and `HCLOUD_TOKEN` for the image script).
- A **domain** at an EU DNS provider (Hetzner DNS works).
- **Object storage**:
  - Hetzner Object Storage bucket(s) for files: the private bucket
    (`FILES_BUCKET_PRIVATE`) and S3 keys for it, and the public bucket
    (`FILES_BUCKET_PUBLIC`: avatars, product images, social media;
    private at Hetzner too, the server serves it) next to it with the
    same keys;
  - a bucket at a **second EU provider** for Postgres backups, and its keys.
- A **secret store** outside the cluster: a KV version 2 store (mount
  `secret`) behind the HashiCorp Vault API. WeldSuite's clusters each have
  an OpenBao server of their own, built with `secret-store/` here (ADR
  OPS-023; its README takes it from `tofu apply` to a running store);
  Vault works the same way. Its address, `https://secrets.<domain>`, is the
  cluster's `SECRET_STORE_URL` (step 4). Two tokens for it, kept out of
  git: the operator token, which may write, for you (step 4), and the
  read-only cluster token, for the cluster (step 6; `secret-store/README.md`,
  "The cluster's token"). The cluster's lives ten years, since External
  Secrets Operator doesn't renew a token; if it expires anyway, the
  Secrets stay as they are and stop refreshing until it is replaced.
- Tools: `tofu` (OpenTofu ≥ 1.9), `talosctl` v1.14, `kubectl`, `flux` v2.9,
  `node` (20 or later) and `hcloud-upload-image`.
- **Your copy of this repository** (a fork or a mirror) for your cluster's
  folder. Flux reads it (step 6) and never
  pushes: a public copy needs no credentials, a private one a read-only
  credential (a GitHub App, `flux create secret githubapp`, or a deploy key).
- **A release** to run: `WELDSUITE_VERSION` (step 4), a `weldsuite-vX.Y.Z`
  release of this repository ("Releases" below). Its seventeen images
  (`weldsuite`, the portals, the help site, the API docs, `weldsuite-admin`,
  `weldsuite-collab-rooms`, `weldsuite-haraka`, `weldsuite-sandbox`,
  `weldsuite-scanner`, `weldsuite-call-worker`; linux/amd64 and arm64,
  signed) and chart are public
  packages on ghcr.io. All but Haraka, the sandbox and the scanner build
  from `rust/Dockerfile` at the repo root: `docker build -f rust/Dockerfile .`
  (the server, with the platform SPA in `/srv/spa`; also the MTA,
  `weldsuite mta`), `--target sign-portal`, `--target collab-rooms` and so
  on; Haraka from `rust/deploy/haraka`, the sandbox from
  `rust/deploy/sandbox`, the scanner from `rust/deploy/scanner`.
- For mail: a **paid first invoice** on the Hetzner project before the
  outbound port 25 unblock can be requested ("Mail" below).

## 1. Talos image

```bash
HCLOUD_TOKEN=… TALOS_VERSION=v1.14.3 rust/deploy/hetzner/scripts/upload-talos-image.sh
```

Uploads the Talos image (stock, plus the `siderolabs/gvisor` extension for
WeldAgent's sandbox: `scripts/schematic.yaml`) as a snapshot labelled
`os=talos, talos_version=v1.14.3`; `servers.tf` picks the newest one with that
label.

## 2. Settings

```bash
cd rust/deploy/hetzner
cp terraform.tfvars.example terraform.tfvars   # git-ignored
# domain, admin_cidrs (your address), sizes
```

Server types (`cpx22` control plane, `cpx32` workers, `ccx23` Postgres) are
defaults, not facts: check availability in the console first (Hetzner has
listed "limited availability" of cloud instances since April 2026). `livekit_worker_count` (2) is how many general
workers also run LiveKit; on a cluster without general workers,
`livekit_control_planes` names the control-plane nodes that do ("Video" below).

**State.** The state holds the Talos secrets and the kubeconfig. Use the S3
backend in `versions.tf` (a private bucket) and OpenTofu's state encryption,
e.g. in a git-ignored `encryption.tf`:

```hcl
terraform {
  encryption {
    key_provider "pbkdf2" "main" { passphrase = var.state_passphrase }
    method "aes_gcm" "main" { keys = key_provider.pbkdf2.main }
    state { method = method.aes_gcm.main }
  }
}
```

## 3. Infrastructure

```bash
tofu init
tofu apply
tofu output -raw kubeconfig  > kubeconfig  && export KUBECONFIG=$PWD/kubeconfig
tofu output -raw talosconfig > talosconfig && export TALOSCONFIG=$PWD/talosconfig
kubectl get nodes -L topology.kubernetes.io/zone,node.weldsuite.org/pool,node.weldsuite.org/livekit,weldsuite.org/mail-pool
```

This creates the private network, a spread placement group per location,
the firewall (only 6443 and 50000, from `admin_cidrs`), three control-plane
nodes, the general workers, the two Postgres nodes (tainted
`node.weldsuite.org/postgres`), and two load balancers: one for the
Kubernetes and Talos APIs, one for HTTP(S) to Traefik with the PROXY
protocol. The first `livekit_worker_count` workers (or the
`livekit_control_planes`) also get the `node.weldsuite.org/livekit` label and
a second firewall with LiveKit's media ports (UDP 7882, TCP 7881, UDP 3478),
and with `sip_carrier_source_cidrs` LiveKit SIP's ports for the carrier
("Telephony" below). With `mail_pools`, the mail nodes
come too, each with its own primary IPv4, reverse DNS and the mail firewall
(TCP 25), and with `mx_node_port` the ingress load balancer also listens on
25 ("Mail" below). Talos boots from the machine config in the server's user
data; OpenTofu bootstraps etcd and writes the kubeconfig.

Later changes to a machine config: `talosctl apply-config` (OpenTofu ignores
`user_data` after creation, so it never replaces a running node). Talos and
Kubernetes upgrades: `talosctl upgrade` / `talosctl upgrade-k8s`, one node at
a time.

### Unused images

A node removes container images that nothing on it has used for a week
(two days on a mail node, whose disk is small; `imageMaximumGCAge` in
`talos/common.yaml.tftpl`), so old releases don't
fill its disk; without it the kubelet waits until the disk is 85% full. The
kubelet counts from its own start, so the first ones go a week after that. A
node made before the setting needs it once, one node at a time; no reboot:

```bash
printf 'apiVersion: v1alpha1\nkind: KubeletConfig\nconfig:\n  imageMaximumGCAge: 168h\n' > images.yaml
talosctl -n <private ip> patch machineconfig --mode=no-reboot --patch @images.yaml
```

Use `48h` for a mail node: with several releases a day, a small disk fills up
before anything on it is a week old.

### Dedicated servers on a vSwitch

Dedicated (Robot) servers can join the private network through a vSwitch, for
example to run nodes as VMs on them. Optional; without `vswitch_id` nothing
changes.

1. In Robot, create a vSwitch (Servers, "vSwitches"; VLAN ID 4000–4091) and
   add the servers. Each one shows "ready" within a few minutes.
2. Set `vswitch_id` to the vSwitch's ID in Robot and apply. The network gets
   a subnet of type `vswitch` with `vswitch_subnet_cidr` (default
   `10.10.2.0/24`, inside `network_cidr`, apart from `nodes_subnet_cidr`).
   `tofu output vswitch_gateway` is its gateway, the subnet's first address.
3. On each dedicated server (or VM), configure the vSwitch's VLAN on its
   uplink with an MTU of 1400, Hetzner's limit for a vSwitch, and an
   address in `vswitch_subnet_cidr`. Route `network_cidr` through the
   gateway. Hetzner routes between this subnet and the cloud servers'.
4. Check that a dedicated server reaches a cloud node over TCP, for
   example `curl -k https://<control-plane private IP>:6443/version`
   (HTTP 401 means it got through). Use TCP: the gateway doesn't answer
   ping, and pings to the nodes got no answer over it either.

Traffic between servers on a vSwitch is free, across locations too. The
1 TB Robot shows with a vSwitch is a monthly allowance for public subnets
routed into it. With the Robot firewall on, the vSwitch's addresses have to
be allowed in it. Unsetting `vswitch_id` removes the subnet and cuts the
dedicated servers off the network.

### Nodes the module doesn't create

`external_nodes` adds Talos nodes that something else creates: VMs on a
dedicated server on the vSwitch, or a bare-metal server. The module renders
their machine configs and puts them behind the load balancers by private IP,
which Hetzner allows for a dedicated server in the load balancer's network,
inside its vSwitch subnet. Control planes go on the API load balancer;
general workers go on the ingress one, and the control planes, cloud and
external, while no worker takes ingress. `ingress` overrides it: `false` on a
general worker keeps the control planes on the ingress load balancer, so
workers can join a running cluster before ingress, and the controller's pods,
move to them.

```hcl
private_mtu = 1400   # every cloud node's eth1; see below

external_nodes = {
  "cp-hel1" = {
    role     = "controlplane"
    ip       = "10.10.2.10"
    location = "hel1"
    config_patches = [<<-EOT
      apiVersion: v1alpha1
      kind: LinkConfig
      name: eth0
      mtu: 1400
      addresses:
        - address: 10.10.2.10/24
      routes:
        - destination: 10.10.0.0/16
          gateway: 10.10.2.1
    EOT
    ]
  }
  "mail-system" = {
    role        = "worker"
    ip          = "10.10.2.60"
    location    = "fsn1"
    pool        = "mail"            # tainted like a dedicated mail node
    mail        = "system"          # the weldsuite.org/mail-pool label
    public_ipv4 = "203.0.113.10"    # the address it sends from
    public_name = "mail2-system.example.eu"
    config_patches = [ /* its network */ ]
  }
}
```

- The key is the node's name; the hostname is `<cluster_name>-<key>`. Keys
  shaped like the module's own nodes (`cp-N`, `worker-N`, `pg-N`,
  `mail-<pool>-N`) are refused.
- `ip` lies in `network_cidr` and outside `nodes_subnet_cidr`; on a vSwitch,
  in `vswitch_subnet_cidr`, whose first address is the gateway.
  The kubelet and etcd use exactly this address.
- `config_patches` holds the node's own Talos documents. Its network is the
  one that matters: the address, MTU 1400 and a route to `network_cidr`
  through `tofu output vswitch_gateway`.
- `tofu output -json external_machine_configs` has each node's machine
  config. It holds the cluster's secrets: hand it to the machine the way it
  boots (a cloud-init snippet on its hypervisor, say), never into git.
- The control planes count towards the odd number etcd needs, with
  `control_plane_locations`. A cluster can consist of external nodes only
  (`control_plane_locations = []`, `worker_count = 0`); etcd is then
  bootstrapped on the first external control plane by key, and
  `api_lb_location` defaults to its `location`.
- A node with `mail` sends that pool's mail from `public_ipv4`, and shows up
  in `mail_nodes` and `mail_dns_records` under `public_name`. Its PTR is set
  wherever the address lives (Robot, for a failover IP); a LiveKit node's
  `public_ipv4` goes into `livekit_ipv4`.
- Two nodes may share a `public_ipv4` that moves between servers, such as a
  Hetzner failover IP: a node and a cold standby on the other server, of
  which only the one the address is routed to runs. They need the same
  `mail`, `public_name` and `livekit`, and the outputs list the address
  once.
- The Hetzner firewalls don't cover these nodes; their own host's firewall
  does.

**`private_mtu`.** Hetzner gives the cloud servers' private interface (`eth1`)
an MTU of 1450, and a vSwitch carries 1400. Flannel's VXLAN takes 50 bytes off
the interface's MTU, so with external nodes set `private_mtu = 1400`, or pods
on a cloud node send packets that don't fit to pods behind the vSwitch. On a
new cluster it is in the first machine config. A running cluster keeps its
nodes' config (OpenTofu ignores `user_data` after creation), so after the
apply, give each node the patch, one node at a time, control planes last:

```bash
talosctl -n <node private IP> patch machineconfig --patch @eth1-mtu.yaml --mode no-reboot
talosctl -n <node private IP> get addresses   # eth1 keeps its 10.x address
kubectl drain <node> --ignore-daemonsets --delete-emptydir-data --timeout=2m
talosctl -n <node private IP> reboot
kubectl uncordon <node>   # once it is Ready again
```

with `eth1-mtu.yaml`:

```yaml
apiVersion: v1alpha1
kind: LinkConfig
name: eth1
mtu: 1400
---
apiVersion: v1alpha1
kind: DHCPv4Config
name: eth1
```

Both documents, always: Talos runs its default DHCP only on links the config
doesn't name, and Hetzner hands out the private address by DHCP, so a
`LinkConfig` alone leaves `eth1` without an address after the next boot. The
node then can't reach the control plane, gets no certificate for its own
Talos API, and Flannel falls back to the public interface. Applied without a
reboot first, the link takes the new MTU and keeps its address, which shows
the patch is right while the node is still reachable. The reboot then
recreates Flannel's VXLAN device and the pods' interfaces with the smaller
MTU; changing the link alone leaves them at the old one. A Postgres instance
without a replica has a disruption budget, so the drain gives up on it after
the timeout; it starts again on the same node after the reboot, where its
volume is.

**`control_planes_schedulable`.** The control planes take workloads only while
the cluster has no general workers of its own (`worker_count = 0`). Set it to
`true` to keep them schedulable while workers join, for example so LiveKit or a
mail pool on a control plane keeps running until it has moved, or to `false`
to taint them anyway. The kubelet sets the taint when the node registers, so on
a running cluster the setting only reaches rebuilt nodes; add or remove the
taint on the others with
`kubectl taint nodes <node> node-role.kubernetes.io/control-plane:NoSchedule[-]`.

### A gate for the health checks

By default the HTTP and HTTPS services check their own NodePorts over TCP.
Traefik's Service is `externalTrafficPolicy: Local`, so only a target with a
Traefik pod answers, and every such target takes traffic. Where the targets
sit in two sites and only one should serve at a time, with the other a warm
standby, `ingress_health_check` makes both services ask a gate instead:

```hcl
ingress_health_check = { port = 30090, path = "/" }
```

The load balancer asks `GET <path>` on that NodePort of each target every
10 seconds (timeout 5, three retries) and counts a 2xx as healthy; anything
else, or no answer, takes the target out of HTTP and HTTPS. The gate is yours
to run: a NodePort Service with `externalTrafficPolicy: Local`, so each target
answers for itself, in front of a pod that answers 2xx only when both hold:

- its site should serve;
- a ready Traefik pod runs on that node. The check replaces the TCP check
  that kept the load balancer off nodes without one, whose connections
  kube-proxy would drop.

The MX's port 25 keeps its TCP check on `mx_node_port` either way: only a
node with a local Haraka pod takes mail. The services still forward with the
PROXY protocol. Hetzner doesn't document whether its checks send that
header, so prove a gate on a test cluster before production's load balancer
follows it: a gate that answers nothing takes every target out at once.
`null` goes back to the TCP checks.

## 4. Settings and secrets for Flux

- Your cluster's folder: copy `rust/deploy/flux/clusters/example` to
  `clusters/<cluster>`, and in its `layers.yaml` change the path that names
  `example` (`configs-extra`). Then `cluster-settings.yaml`: domain, ACME
  email, the secret store's address (`SECRET_STORE_URL`), the backup and
  files endpoints and buckets, and the release (`WELDSUITE_VERSION`,
  "Releases" below). Not secret; commit it. Sizing or other changes to a base
  layer go in that layer's `patches` in `layers.yaml`.
- The secrets layer's `components` in `layers.yaml` name the optional parts
  your cluster runs: `mta`, `monitoring` and `logging` in the example, plus
  `marketing`, `offsite-copy` and `registry` (`flux/secrets/kustomization.yaml`
  lists them).
  A store of another kind than the Vault API (Scaleway, a cloud's secret
  manager): replace the ClusterSecretStore's `spec.provider` in that layer's
  `patches`, and fill the store by hand from `store.example.yaml`.
- Secrets: the store holds every value the layers read; no value is ever in
  the repository. `flux/secrets/store.example.yaml` lists them, and
  `seed-secrets.mjs` fills the store with them:

  ```bash
  export SECRET_STORE_URL=https://secrets.<domain>   # as in cluster-settings.yaml
  read -rs SECRET_STORE_TOKEN; export SECRET_STORE_TOKEN   # the operator token
  FILES_S3_ACCESS_KEY_ID=… FILES_S3_SECRET_ACCESS_KEY=… \
  BACKUP_S3_ACCESS_KEY_ID=… BACKUP_S3_SECRET_ACCESS_KEY=… \
  MISTRAL_API_KEY=… \
    node rust/deploy/flux/scripts/seed-secrets.mjs
  ```

  It generates every value that isn't a provider's, takes a provider's from
  the environment variable the example names (`$NAME`), and writes
  `CHANGE_ME` for one it doesn't have yet (Zitadel's tokens, made in step 7);
  a later run with the variable set replaces it. It never changes any other
  value the store holds, and prints names, never values. The ExternalSecrets
  in `flux/secrets` build every Secret from these values, so a value shared
  by several Secrets (the Valkey password, the LiveKit key pair, a database
  password and the URL that holds it) is stored once.
  `MISTRAL_API_KEY` is the one AI key the cluster needs (`config.ai`, the EU
  edition's account on Mistral's La Plateforme): the server, `consume` and
  the cron jobs don't start without it while `config.ai.defaultProvider` is
  `mistral`. The script generates `AI_KEYS_ENCRYPTION_KEY`, which seals the
  keys workspaces bring for Claude and ChatGPT, and `SANDBOX_TOKEN_SECRET`,
  WeldAgent's sandbox tokens.

  `DATABASE_ENCRYPTION_KEY` decrypts `workspaces.database_url`; the Zitadel
  masterkey seals Zitadel's data; `MTA_KEY` seals every sending domain's DKIM
  key. Losing one makes stored data unreadable: keep a copy of each in the
  password manager too (`seed-secrets.mjs` names them when it makes them).
- **A value changed later** (a rotation, a provider's new key): change it in
  the store (its web UI, `https://secrets.<domain>/ui/`, or `bao kv patch
  secret/<entry> <PROPERTY>=…`), or run `seed-secrets.mjs` with its variable set when the
  store still holds `CHANGE_ME`. Its Secrets follow within the hour, or at
  once with `kubectl -n <namespace> annotate externalsecret <name>
  force-sync=$(date +%s) --overwrite`; then restart the pods that read it as
  environment variables.
- The Traefik values trust PROXY headers from `10.10.0.0/16`; change them in
  `flux/infrastructure/controllers/values/traefik.yaml` if you change
  `network_cidr`.

## 5. DNS

Create the records `tofu output dns_records` prints (A and AAAA for `app.`,
`api.`, `mcp.`, `auth.`, `sign.`, `forms.`, `pay.`, `present.`, `meet.`, `book.`, `admin.`, `widget.`, `grafana.`, `livekit.`, `turn.`, `collect.`, `shops.`, and `mx.` with
`mx_node_port` → the ingress load balancer) at the DNS provider. cert-manager
issues certificates once they resolve. `collect.` is what customers point
WeldPanel's own collection domains at (ADR PANEL-014); turn them on with
`config.panel.customDomains.enabled` in `flux/apps/eu/values/weldsuite.yaml`
once it resolves. `shops.` is the same for WeldCommerce's shops on merchants'
own domains (`STOREFRONT_CUSTOM_DOMAINS` in the cluster's settings). The free
shop addresses live on a domain of their own, not under `<domain>`: a
wildcard `*.<shop domain>` record to the load balancer, and a wildcard
certificate from a DNS-01 issuer in the Secret
`weldsuite-storefront-wildcard-tls` (HTTP-01 can't issue wildcards), then
`STOREFRONT_ENABLED` and `STOREFRONT_BASE_DOMAIN`. (external-dns is not installed: a
handful of static records doesn't need it.) Media needs no record: LiveKit
gives clients the nodes' addresses itself. The mail records are in "Mail" below.

## 6. Flux

Read only: the cluster pulls from your copy of the repository, nothing is
pushed. The configuration comes from its branch; the chart and images come
from the release `WELDSUITE_VERSION` names. The flux CLI must be the version
it installs (v2.9.6; a newer CLI refuses).

```bash
flux install --version=v2.9.6
# The one Secret put in by hand: the secret store's read-only token. The
# controllers layer gives the namespace its labels later.
kubectl create namespace external-secrets
kubectl -n external-secrets create secret generic secret-store-token --from-literal=token=<the read-only token>
flux create source git flux-system \
  --url=https://github.com/<you>/weldsuite --branch=main
flux create kustomization flux-system \
  --source=GitRepository/flux-system --path=./rust/deploy/flux/clusters/<cluster> --prune=true
flux get kustomizations --watch
```

A private copy needs a credential first, e.g. a GitHub App with read access
to it (`flux create secret githubapp <name> --app-id=… --app-installation-id=…
--app-private-key=<pem>`, then `--provider=github --secret-ref=<name>` on the
source; Flux 2.5 or later).

The layers come up in order: `sources` → `controllers` (namespaces, OpenEBS,
cert-manager, Traefik, CloudNativePG, the backup plugin, External Secrets
Operator) → `secrets` (ready once every Secret is written from the store;
`kubectl get clustersecretstore,externalsecrets -A` shows why one isn't) →
`configs` (Postgres clusters, poolers, backups, the issuer; then
`configs-extra`, the MTA's database) → `services`
(NATS, Valkey, Restate, Zitadel) → `apps` (weldsuite), with `video`
(LiveKit) beside `apps`: a missing `livekit.` or `turn.` record holds up
calls only.

### Moving a cluster off SOPS

A cluster set up before the secret store reads its Secrets from a
SOPS-encrypted `secrets/<cluster>/secrets.sops.yaml`. It moves once the base
layers it runs include External Secrets Operator and `flux/secrets` (a
release or main build with them), without restarting anything:

1. **The store and its two tokens** (Prerequisites).
2. **Take the values over**, with the age key that decrypts the file:

   ```bash
   SECRET_STORE_URL=… SECRET_STORE_TOKEN=<the writing one> SOPS_AGE_KEY_FILE=~/<cluster>.agekey \
     node rust/deploy/flux/scripts/seed-secrets.mjs --import secrets/<cluster>/secrets.sops.yaml --dry-run
   ```

   It decrypts the file in memory and works out each value's place in the
   store. It then makes every Secret of the file again, the way the
   ExternalSecrets will from what the store would then hold. It stops,
   writing nothing, if one would come out different or if the store already
   holds a different value. Without `--dry-run` it writes. Then run it once
   more without `--import`, to add the values the file lacked.
3. **The cluster's token**: `kubectl -n external-secrets create secret
   generic secret-store-token --from-literal=token=<the read-only one>`.
4. **Switch the secrets layer**, in one commit: `SECRET_STORE_URL` in
   `cluster-settings.yaml`, and the layer as in
   `flux/clusters/example/layers.yaml` (path `./rust/deploy/flux/secrets`,
   your components, the health checks, no `decryption`) but with
   `prune: false`. Flux then leaves the Secrets it applied from the file in
   place, and External Secrets Operator takes each one over as it is (it
   adopts a Secret nothing owns) and writes it from the store from then on.
   Wait until `kubectl get externalsecrets -A` shows every one
   `SecretSynced`.
5. **Clean up**: `prune: true` again; then delete `secrets/<cluster>/`, its
   `.sops.yaml` rule and the cluster's `flux-system/sops-age` Secret.
6. **Rotate what can be.** The old file stays in git history, readable by
   anyone with a copy of the age key. Rotate in the store what can be
   replaced (tokens, internal secrets, provider keys), and destroy spare
   copies of the age key. `DATABASE_ENCRYPTION_KEY`, the Zitadel masterkey
   and `MTA_KEY` seal stored data and can't simply be replaced.

## 7. Zitadel: first admin, the WeldSuite project, sign-in

Zitadel starts with the organisation's human `admin` and the password from
`zitadel-first-admin`. Sign in at `https://auth.<domain>/ui/console`, change
the password, add a second admin and MFA. Then, in that (the instance's
default) organisation:

1. **Project** `WeldSuite`, with the roles `admin` and `member` (Clerk's
   `org:admin` and `org:member` without the prefix). Turn on "Assert roles on
   authentication"; leave "Check authorization on authentication" **off**: a
   person signs up before they have a workspace, and with it on Zitadel
   refuses their first sign-in. Workspace access is the server's check (a
   token names only organisations that granted the person a role). Its **resource id** is
   the tokens' audience: `ZITADEL_PROJECT_ID` in
   `flux/clusters/<cluster>/cluster-settings.yaml` (quoted; it is 18 digits).
2. **Web application** `platform` in the project: type *User Agent*,
   authentication *PKCE*, redirect URIs on `https://app.<domain>` (the auth
   facade's callback, P4 4.F5), and **Auth token type: JWT**: the server
   verifies access tokens as JWTs against Zitadel's JWKS and never
   introspects. Its client id is `ZITADEL_WEB_CLIENT_ID`, which the server
   hands the frontends in `/config.json`. Commit the settings.
   - **2b. Native application** `mobile` in the same project, for the mobile
     apps: type *Native*, authentication *PKCE*, refresh tokens on, **Auth
     token type: JWT**, and one redirect URI per app:
     `weldagent://sso-callback`, `weldbooks://sso-callback`,
     `weldcalendar://sso-callback`, `weldchat://sso-callback`,
     `weldcrm://sso-callback`, `welddesk://sso-callback`,
     `welddrive://sso-callback`,
     `weldflow://sso-callback`, `weldhr://sso-callback`,
     `weldmail://sso-callback`, `weldmeet://sso-callback`,
     and `weldpass://sso-callback` (the
     route the apps use for SSO). Under *Token settings*
     turn on **User roles inside ID Token** and **User Info inside ID
     Token**: the apps read the workspaces and the person's name from the
     ID token and don't call userinfo. Its
     client id is `ZITADEL_MOBILE_CLIENT_ID`; until it is set the apps can't
     sign in to the cluster
     (`weldsuite-documentation/plans/mobile-server-choice.md` in the code repo).
   - **2c. Native application** `desktop` in the same project, for the
     desktop app, which signs in through the system browser (Google and
     Microsoft refuse sign-in inside its window) and takes the answer on a
     loopback listener (RFC 8252, `apps/desktop/docs/auth-handoff.md`): type
     *Native*, authentication *PKCE*, refresh tokens on, **Auth token type:
     JWT**, the same token settings as `platform`, and the one redirect URI
     `http://127.0.0.1/callback`. Zitadel ignores the port of a native
     application's loopback redirect, so it covers the random port the app
     picks. No post-logout URI: signing out opens Zitadel's own page in the
     browser. With `OIDC_SIGN_IN=platform`, point its sign-in at
     `https://app.<domain>/auth` too, like `platform`'s. Its client id is
     `ZITADEL_DESKTOP_CLIENT_ID` (optional); until it is set the desktop app
     signs in inside its own window with the web application.
   - **2d. User Agent application** `extension` in the same project, for
     the WeldPass browser extension, which signs in from its service worker
     (ADR PASS-009, `apps/web/weldpass-extension/README.md`): type *User
     Agent*, authentication *PKCE*, refresh tokens on, **Auth token type:
     JWT**, the same token settings as `platform`, and one redirect URI per
     extension id, `https://<extension id>.chromiumapp.org/` with the
     trailing slash (the README lists the ids). Its client id goes in
     `config.auth.oidc.extensionClientId` (`OIDC_EXTENSION_CLIENT_ID`,
     optional); until it is set the extension can't sign in to the cluster.
3. **Scopes** the platform asks for: `openid profile email offline_access`,
   `urn:zitadel:iam:org:project:id:<project id>:aud` (puts the project in
   `aud`), `urn:zitadel:iam:org:projects:roles`, and
   `urn:zitadel:iam:org:roles:id:<workspace org id>` for the active
   workspace. The token's `urn:zitadel:iam:org:project:<project id>:roles`
   claim then names that one organisation, which the server takes as the
   session's (`config.auth.oidc.orgClaim` in the app's values). Without the
   narrowing scope, someone in two workspaces gets `ORG_REQUIRED`, never a
   guessed workspace. (The chart's default claim, `urn:zitadel:iam:org:id`
   from the `urn:zitadel:iam:org:id:<org id>` scope, is only set when the
   workspace is the person's own organisation; checked on Zitadel v4.19.)
4. **Second factor**: the server's step-up check reads `auth_time` and
   `amr`; Zitadel puts `mfa` in `amr` after two factors or a passkey. Require
   MFA in the login policy, or let step-up send the user back through
   `prompt=login`.
5. **Service user** for the server's identity adapter (`ZitadelIdentity`:
   organisations, users, invitations, memberships, and the event store the
   identity sync reads): a machine user `weldsuite-api` with the instance
   manager role `IAM_OWNER` and a personal access token, in the instance's
   default organisation (which owns the project). The token is
   `ZITADEL_SERVICE_TOKEN` in `weldsuite-env`; the app's values point the
   server at `http://zitadel.zitadel.svc:8080` with `auth.<domain>` as the
   host (`config.identity`).
6. **Self-registration**: in the default organisation's login settings,
   allow users to register. People sign up there (the platform's "Sign up",
   `prompt=create`), and each workspace they create becomes an organisation
   of its own (next section).
7. **WeldSuite's own sign-in screens** (ADR SEC-016; `config.auth.oidc.signIn:
   platform` in the app's values). Zitadel stays the identity provider, but
   people see the screens Global shows, on `app.<domain>`, and the server
   signs them in as Zitadel's *login client* (`/api/sign-in`). Until the
   steps below are done Zitadel's own pages keep working, so do them on the
   test cluster first, in this order:
   1. Give the service user of step 5 the instance role `IAM_LOGIN_CLIENT`
      as well: Default settings → Administrators, click its row, tick the
      role (or `PUT /admin/v1/members/<user id>` with
      `{"roles": ["IAM_OWNER", "IAM_LOGIN_CLIENT"]}`).
      `IAM_OWNER` alone may open sessions but not finish a sign-in
      (`session.link`); the server then logs "the provider refused the
      service user" and sign-in answers 503. To keep sign-in on a user of its
      own, make a second machine user with only `IAM_LOGIN_CLIENT` and put
      its token in `weldsuite-env` as `ZITADEL_LOGIN_TOKEN`.
   2. Give every other application a login setting: open each one (the
      admin console's `admin` in the `WeldSuite Staff` organisation, and
      Zitadel's own "Management Console" in the default organisation's
      ZITADEL project), tick "Use new Login UI", leave "Custom base URL for
      the new Login UI" empty, and save. They keep Zitadel's pages under
      `/ui/v2/login`. An application left without the setting falls back to
      the old Login V1 at step 4.
   3. Application `platform`: tick "Use new Login UI" and set "Custom base
      URL for the new Login UI" to `https://app.<domain>/auth`. Nothing
      changes yet: the instance feature "Login V2" is *Enabled* (required)
      on a new v4 instance, which sends every application to Zitadel's own
      pages whatever it asks for.
   4. The switch: Default settings → Features → "Login V2" → *Disabled*
      (or `PUT /v2/features/instance` with `{"loginV2": {"required":
      false}}`). Applications now use their own setting, and Zitadel sends
      the platform's sign-in to
      `https://app.<domain>/auth/login?authRequest=…`.
   5. Check: open `https://app.<domain>` signed out. The WeldSuite sign-in
      shows; signing in lands in the workspace; switching workspace asks for
      no password; signing out and opening the platform again shows the
      sign-in. `https://auth.<domain>/ui/console` still signs in under
      `/ui/v2/login`. To go back, set "Login V2" to *Enabled* again.

   What these screens do themselves: email and password, a second factor by
   authenticator app or emailed code, sign-up with a verified address, and a
   forgotten password. For anything else (a passkey, a security key, a code
   by SMS, a forced password change, setting up a second factor the policy
   demands) they hand that one sign-in to Zitadel's page, which is why the
   `login` ingress stays. Invitations open the platform too: the link goes
   to `https://app.<domain>/invite`, where the invitee chooses a password on
   WeldSuite's "Complete your account" screen and is signed straight in
   (`config.identity.zitadel.inviteUrlTemplate`, when set, overrides that
   link). The emails for verifying an address and resetting a password link
   to the platform as well (`PLATFORM_URL`). The server counts attempts in Valkey; Zitadel's lockout
   policy (Default settings → Lockout) applies on top when it is set.

The server sends those emails itself (sign-up codes, password resets,
invitations, emailed second factors) in WeldSuite's templates, through the
MTA's `system` pool (`SMTP_URL`): Zitadel hands it each code instead of
mailing it (ADR SEC-017). Without `SMTP_URL` or `PLATFORM_URL` Zitadel sends
its own, through an SMTP provider you give it once the MTA runs, which it also
uses for its own pages: "Mail", "Zitadel's own mail". With neither, sign-up
stops at the code.

A workspace is a Zitadel organisation: its id is what `workspaces.clerk_org_id`
holds, where Global keeps the Clerk org id, and the server looks a session's
organisation up there (or in `workspaces.id`).

The server fetches Zitadel's discovery document and keys from
`https://auth.<domain>` through the load balancer. If pods can't reach it
that way, set `config.auth.oidc.jwksUrl` to a URL they can; Zitadel picks its
instance by host name, so an in-cluster URL needs that host.

## WeldID instead of Zitadel

WeldID, WeldSuite's own OpenID Connect provider (ADR SEC-019), takes
Zitadel's place at `auth.<domain>`: step 7 and Zitadel's parts of "Staff
work" and "Monitoring" then fall away. Opt-in, in two layers a cluster
lists: `flux/clusters/example/weldid.yaml` (WeldID next to Zitadel, in the
cluster only) and `weldid-switch.yaml` (sign-in moves to it). Details, and
what each piece is: `flux/infrastructure/weldid/README.md`.

1. **Settings** in `cluster-settings.yaml`: `WELDID_VERSION` (the chart,
   `oci://ghcr.io/weldsuite/charts/weldid`), `WELDID_RP_ID`, and
   `WELDID_BACKEND_KEY_X` / `_Y` from step 2.
2. **Secrets.** In `rust/deploy/flux`, `node scripts/fill-secrets.mjs --weldid
   --main secrets/<cluster>/secrets.sops.yaml secrets/<cluster>/weldid/weldid.sops.yaml`
   (with `SOPS_AGE_KEY_FILE`) generates the database password,
   `WELDID_MASTER_KEY` and the server's admin API key, copies what WeldID
   shares with the platform (the MTA's system pool, Valkey, the admin
   console's and Grafana's client secrets, the backup keys, the registry
   login), and prints the key's public half for step 1. Encrypt the file,
   list it in `secrets/<cluster>/weldid/kustomization.yaml`, and put
   `WELDID_MASTER_KEY` in the password manager: without it a restored
   `weldid-db` has no usable signing key.
3. **Image pull.** `ghcr.io/weldsuite/weldid` and its chart stay private
   until WeldID 1.0, so the cluster pulls both with the Secret
   `weldid/registry`: a classic GitHub token with `read:packages` of an
   account that may read the two packages (on GitHub, each package's
   "Manage access"), as `printf '%s:%s' <user> <token> | base64` in its
   `auth`. Step 2 copies `weldsuite/registry`'s login, or takes
   `GHCR_USER` and `GHCR_TOKEN`. The alternative is making both packages
   public, then deleting that Secret and the `secretRef` in
   `flux/infrastructure/weldid/source.yaml`.
4. **The passkey RP ID.** `WELDID_RP_ID` binds every passkey ever made
   on the cluster: set it once, before WeldID's first start, to the
   cluster's domain (a parent of `auth.<domain>`), and never change it.
   Changing it breaks every passkey of every user, with no way back.

The cut-over on EU test, in this order (production keeps Zitadel until
WeldID 1.0):

1. **WeldID next to Zitadel.** Steps 1-4, then list `weldid.yaml` in the
   cluster's `kustomization.yaml`. WeldID, `weldid-db` and its certificate
   for `auth.<domain>` come up; Zitadel keeps the host. Check `/readyz` and
   the discovery document through a port-forward, and add the staff
   (`weldid admin staff add`, the layer's README, step 5).
2. **Switch the app.** `ADMIN_OIDC_CLIENT_ID: weldsuite-admin` in
   `weldsuite-env`, the staff roster unbound from its Zitadel accounts
   (`admin_users.console_subject`, the layer's README, "Switching"),
   `AUTH_PROBE_PATH: /.well-known/openid-configuration` in
   the settings, and `weldid-switch.yaml` listed: WeldID's Ingress goes on
   and Zitadel's off, and the platform, the mobile apps, the admin console
   and Grafana sign in through WeldID. Unlisting it goes back.
3. **Wipe the test accounts.** Zitadel's accounts are test accounts and are
   not migrated (SEC-019): its users, and the workspaces and memberships
   made under them, have no WeldID account to sign in with. Delete them
   (the test cluster's runbook), and let testers sign up afresh.
4. **Remove Zitadel** from EU test: its release, values, `zitadel-db` and
   backups, Secrets, namespace and settings (the layer's README,
   "Switching", step 6).

## Sign-up and the first workspace

With `TENANT_SHARDS` and `ZITADEL_*` in `weldsuite-env` (`flux/secrets`),
the server serves `/api/onboarding` and runs the provisioning job; the
`identity-sync` CronJob (every minute), `workspace-deletion` (daily) and
`workspace-teardown` (hourly) run with the same environment. What happens,
so each step can be checked:

1. The person registers at Zitadel and signs in to `app.<domain>`. Their
   token names no organisation, so the platform shows onboarding.
2. `POST /api/onboarding/workspace` (or `/create-workspace` for another one)
   creates the organisation (`POST /v2/organizations`; a name another
   organisation has becomes `Name (slug)` in Zitadel, the workspace keeps its
   own), grants it the project with `admin` and `member`, makes the person
   its `admin`, and writes the `workspaces` row (Free plan,
   `provisioning_status = 'pending'`) with the person's `users` and
   `user_workspaces` rows. Check: `select id, clerk_org_id, provisioning_status from workspaces order by created_at desc limit 5;`
3. The `workspace.provision` job (on Restate) creates the database on a
   shard (role, database, sealed URL, tenant migrations), adds the person as
   OWNER, installs the apps they picked, and marks the workspace `ready`;
   then the digest schedule and the first credits. The platform polls
   `/api/onboarding/database-status`. A failure shows `failed` with the
   reason in `provisioning_error`; "Retry" (`POST /api/onboarding/retry`)
   starts it again. Restate's UI (`kubectl -n weldsuite port-forward svc/restate 9070`)
   shows the invocation and each step.
4. The platform asks Zitadel for a token scoped to the new organisation
   (`urn:zitadel:iam:org:roles:id:<org id>`), and the person is in.

Changes made in Zitadel's console (renames, removed members, deleted users
or organisations) reach the databases through the `identity-sync` CronJob
within a minute; its watermark is the `identity_sync.watermark` row in the
master's `system_settings`. To run it by hand:
`kubectl -n weldsuite create job --from=cronjob/weldsuite-identity-sync sync-now`.
Organisations made in the console are not workspaces: only onboarding makes
those.

## Staff work

Staff work in the admin console at `https://admin.<domain>` (ADR FE-018) or
with `weldsuite admin`, run in a server pod (ADR SEC-014;
`weldsuite admin --help`, and "Staff work" in `rust/README.md`). Both let in
only the cluster's staff list, master `admin_users`. The commands need the
cluster's API, which only `admin_cidrs` reach. Once per cluster, add the first
superadmin with a command (allowed without `--as` only while the staff list is
empty):

```bash
A="kubectl -n weldsuite exec deploy/weldsuite -- weldsuite admin"
$A staff add you@example.com --role superadmin --name "Your Name" --reason "first superadmin"
$A staff add colleague@example.com --role admin --as you@example.com --reason "support"
```

Then, for example, WeldReach's access requests (REACH-003; the module answers
403 until a workspace is approved):

```bash
$A access list --status requested
$A access show <workspace>               # id, slug or organization id
$A access approve <workspace> --as you@example.com --reason "B2B, own customer list"
$A access limits <workspace> --max-mailboxes 20 --as you@example.com --reason "launch"
$A access suspend <workspace> --as you@example.com --reason "complaints"
```

Every change is a row in `admin_audit_events`. Approval installs WeldReach in
the workspace and emails the requester through `SMTP_URL`, with links to
`PLATFORM_URL` (set in `flux/apps/eu/values/weldsuite.yaml`); without SMTP the
command warns and you tell them yourself. Feature flags (`feature_flag_overrides`)
and plan rows (`plans`) are the console's **Feature flags**
and **Plans** pages; the staff list is its **Staff** page too, for
superadmins.

### The admin console

The chart runs it (`admin` in `flux/apps/eu/values/weldsuite.yaml`), but it
lets nobody in until these are done, once per cluster:

1. **Zitadel.** In `https://auth.<domain>/ui/console`, an organization
   `WeldSuite Staff` for the staff's own accounts (MFA required in its login
   policy), a project `WeldSuite Staff`, and in it a web application `admin`:
   code flow, authentication method Basic (a client secret), redirect URI
   `https://admin.<domain>/auth/callback`, post-logout URI
   `https://admin.<domain>/sign-in?signed_out=1`. Keep its client id and
   secret, and the organization's id (its **Organization** page), which is
   `ZITADEL_STAFF_ORG_ID` (step 4).
2. **Secrets.** `ADMIN_OIDC_CLIENT_ID` and `ADMIN_OIDC_CLIENT_SECRET` from that
   app in the store's `weldsuite/server`, next to the generated
   `ADMIN_SESSION_SECRET` and `OUTBOUND_ADMIN_SECRET`; `weldsuite-env` takes
   them from there (step 4, "A value changed later"):

   ```bash
   ADMIN_OIDC_CLIENT_ID=… ADMIN_OIDC_CLIENT_SECRET=… SECRET_STORE_URL=… SECRET_STORE_TOKEN=… \
     node rust/deploy/flux/scripts/seed-secrets.mjs
   ```

3. **Who may reach it.** `ADMIN_CIDRS` in `flux/clusters/<cluster>/cluster-settings.yaml`:
   the staff's addresses as an unquoted YAML list (`[203.0.113.7/32]`). The
   default, `[127.0.0.1/32]`, refuses everyone; Traefik checks it with the
   client's own address, which the load balancer passes on (PROXY protocol).
4. **Whose accounts.** `ZITADEL_STAFF_ORG_ID` in the same file (Grafana's
   too): the `WeldSuite Staff` organization's id from step 1, quoted. The
   console asks Zitadel to sign in only that organization's accounts, and
   lets in only accounts its `urn:zitadel:iam:user:resourceowner:id` claim
   says are in it; empty, its sign-in answers 503.
5. **DNS.** `admin.` is in `tofu output dns_records`.

A person on the staff list then signs in with their `WeldSuite Staff` account,
not their platform account, even where both have the same email (ADR SEC-018).
The console matches the account against the row's `console_subject`, or, the
first time, on its verified email, and then binds the row to that account, so
from then on only that account gets in. `staff add` never fills
`console_subject`: it fills `user_id` with the person's platform account (one
with that email that is in a workspace), which the WeldApps review gate
matches, and running it again picks up an account they made since. `staff
list` shows both. `staff remove`, or `staff add` again with another `--role`,
takes effect on their next click.

A row the console bound before SEC-018 has the staff account in `user_id`.
After the upgrade the first console sign-in binds `console_subject`; then run
`staff add` for the person once more (same `--role`) to put their platform
account in `user_id`.

## 8. The master database schema

The `master` cluster starts with an empty `weldsuite_master` database. The
chart's migration Job builds it: Flux's first install runs
`weldsuite migrate --master --tenants` as a pre-install hook, with the
release's image and the `weldsuite-env` Secret, before any pod starts, and
every upgrade runs it again first (`migrations` in
`flux/apps/eu/values/weldsuite.yaml`). The migrations are built into the
image, so there is nothing to apply by hand. Follow it with

```bash
kubectl -n weldsuite get jobs -w                  # weldsuite-migrate, removed once it succeeded
kubectl -n weldsuite logs -f job/weldsuite-migrate
```

A failed Job stays, with its log, and fails the release; fix the cause and
let Flux retry (`flux reconcile helmrelease weldsuite -n weldsuite`). To run
it by hand against the live cluster, use a server pod, which has the same
environment (the image has no shell):
`kubectl -n weldsuite exec deploy/weldsuite -- /usr/local/bin/weldsuite migrate --dry-run`.

## Releases

A cluster runs a release, never a development build. (WeldSuite's own EU
production is the exception: it follows the main builds its test cluster ran,
ADR OPS-020.) WeldSuite cuts a release with the "Rust release" workflow (`.github/workflows/rust-release.yml`)
from a build its own test cluster already ran, promoted unchanged: the
seventeen images under the version tag (`ghcr.io/weldsuite/weldsuite:X.Y.Z`,
`-sign-portal`, `-forms-portal`, `-storefront`, `-pay-portal`,
`-present-portal`, `-meet-portal`, `-booking-portal`, `-bound-portal`,
`-docs`, `-api-docs`, `-admin`, `-collab-rooms`, `-haraka`, `-sandbox`,
`-scanner`, `-call-worker`; the same digests as the build, linux/amd64 and arm64), the
chart of the same commit as `oci://ghcr.io/weldsuite/releases/weldsuite`
X.Y.Z (its appVersion names those images), and the GitHub release
`weldsuite-vX.Y.Z` on that commit, with notes, the SBOMs and
`channels.json`. A release is never replaced: a fix is the next version.
Every image and the chart are signed with cosign by the release workflow;
check one before you deploy it (`rust/README.md`, "Verifying an image"):

```bash
cosign verify ghcr.io/weldsuite/weldsuite:X.Y.Z \
  --certificate-identity https://github.com/weldsuite/weldsuite/.github/workflows/rust-release.yml@refs/heads/main \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

Which release to run: the channels at
`https://github.com/weldsuite/weldsuite/releases/download/weldsuite-channels/channels.json`
name the `stable` release (chosen each month, fixed for a month) and the
`lts` one (chosen a year, fixed for twelve months), with the date their
fixes end.

1. **Take the release's base layers.** Merge the tag `weldsuite-vX.Y.Z` into
   your copy's branch, so the layers and `apps/eu/values/weldsuite.yaml`
   are the ones the release was tested with.
2. **Deploy it.** Set `WELDSUITE_VERSION: "X.Y.Z"` in your cluster's
   `cluster-settings.yaml` and push. Flux runs the release's migration Job
   first, then rolls the pods (step 8): `flux get helmreleases -A`. The Job
   refuses a release more than two minor versions past the one the cluster
   ran (`weldsuite migrate` exits 3, "Upgrade check: REFUSED", and nothing
   is migrated): deploy the releases in between, or add `--allow-skip` to
   `migrations.args` when the release notes say the jump is safe. The
   cluster's install id and the releases it ran are in the master
   database's `system_settings` (`install.*`); `weldsuite doctor` shows them.
3. **Roll back** by putting the previous version back the same way. Its
   migrations stay applied, so the older release runs on the newer schema:
   check that the release's migrations only add before rolling back.

The chart ignores values it doesn't know, so a value for a newer release can
land before it; but don't remove or rename a value until the cluster runs a
release that no longer reads it.

## Tenant databases

Each workspace has its own database on a tenant shard (DATA-016); `tenants-1`
is the first. The `DatabaseProvisioner` port's CloudNativePG adapter
(`rust/crates/adapters-oss/src/cnpg.rs`) makes them, called by the
`workspace.provision` job on signup (above). What it does, so a database can
be checked or made the same way by hand:

- It logs in to the shard's primary (`tenants-1-rw`) as `tenant`, which
  needs `CREATEDB` and `CREATEROLE` (the `Cluster`'s `postInitSQL`; on a
  cluster made before that, run `ALTER ROLE tenant CREATEDB CREATEROLE` once).
- Role `role_<workspace id>` with a random password, database
  `ws_<workspace id>` owned by it, `REVOKE ALL ON DATABASE … FROM PUBLIC`
  (`vector` and `pg_trgm` come from `template1`). It is a copy of the
  prepared database `tenant_tpl_<migrations>_<hash>`, which has the schema
  already and which each server keeps on every shard for its own version
  (made at start, looked at every ten minutes; older versions' are dropped).
  Without one, signup still works and takes some seconds longer. It is safe
  to drop, with the role of the same name; a server makes it again.
- The workspace's master row gets its placement (`neon_project_id` =
  `cnpg:tenants-1`, `shared_project_id` = the shard's `neon_shared_projects`
  row, which counts its databases, `neon_database_name`, `neon_role_name`)
  and `database_url`:
  `postgres://role_<id>:<password>@tenants-1-pooler.postgres.svc:5432/ws_<id>?sslmode=require`,
  sealed with `DATABASE_ENCRYPTION_KEY_V2` (v3 with `FIELD_ENCRYPTION_AAD_WRITES`).
  The server also reads a plain URL, as the kind smoke test does, but don't
  store one in production.
- Then the tenant migrations a copy still lacks (all of them in a database
  that isn't a copy), as `weldsuite migrate` applies them. By hand,
  for a database already placed and stored:
  `kubectl -n weldsuite exec deploy/weldsuite -- /usr/local/bin/weldsuite migrate --tenants --only <workspace id>`.

The provisioner's shards come from its configuration (`TENANT_SHARDS`, a
JSON list: `name`, `adminUrl` to `<cluster>-rw` as `tenant`, `poolerHost`,
optional `poolerPort`, `urlOptions`, `maxDatabases`). A new shard is another
`Cluster` + `Pooler` + `ObjectStore` + `ScheduledBackup` copied from
`tenants-1`, plus an entry there.

## Video (LiveKit)

WeldMeet sessions and WeldChat calls run on LiveKit in the cluster
(`flux/infrastructure/video`, the `video` layer), where Global uses
Cloudflare RealtimeKit (rust/README.md, "WeldMeet on LiveKit").

- **Where.** One pod on each of the `livekit_worker_count` general workers
  (two, one per location), on the host network, sharing those nodes with
  the weldsuite server. Rooms are routed between the two through Valkey
  (database 1). Each pod requests half a CPU and has no CPU limit, because
  throttling breaks up audio. A cluster without general workers
  (`worker_count = 0`, where the control planes take the workloads) runs it
  on two control-plane nodes instead: `livekit_control_planes = ["cp-1",
  "cp-2"]`. They then share the node with etcd and the Kubernetes API too;
  move LiveKit to workers of its own before calls get busy.
- **What comes in where:**

  | Traffic | Path |
  |---|---|
  | Signalling and LiveKit's API | `wss://livekit.<domain>` → load balancer → Traefik → `livekit:7880` |
  | Media | UDP 7882 on the node's public address; TCP 7881 when a network blocks UDP |
  | TURN over UDP (also the clients' STUN) | UDP 3478 on the node's public address |
  | TURN over TLS (networks that only allow 443) | `turn.<domain>:443` → load balancer → Traefik, which ends TLS → `livekit-turn:5349` |
  | Webhooks | LiveKit → `http://weldsuite.weldsuite.svc/api/webhooks/livekit` (WeldMeet) and `/public/webhooks/livekit-call` (phone calls, "Telephony" below); each ignores the other's rooms |

- **The address LiveKit advertises** is the node's first IPv4, which on
  Hetzner Cloud is its public address (`use_external_ip: false`, so LiveKit
  never asks Google's or Twilio's STUN servers). After the first start,
  check that `kubectl -n livekit logs deploy/livekit | grep -i nodeIP` shows
  the node's public IPv4 (`tofu output nodes`), not a `10.10.x.x` address.
- **A cluster built before this**, or nodes added to `livekit_control_planes`
  later, get the firewall from `tofu apply`, but not the label: it lives in
  the machine config, which OpenTofu doesn't push (step 3). Patch it into
  each running node's config, which needs no reboot:

  ```bash
  cat > livekit-label.yaml <<'EOF'
  apiVersion: v1alpha1
  kind: KubeNodeConfig
  labels:
    node.weldsuite.org/livekit: "true"
  EOF
  talosctl -n <private address> patch machineconfig --mode=no-reboot --patch @livekit-label.yaml
  ```

  New servers get the label from their machine config.
- **Check it** with a call between two people on different networks, then
  one from a network that only allows 443 out (TURN over TLS). Before relying
  on the capacity estimate (about 100 people in calls at once per shared
  node), load-test with `lk load-test` from the LiveKit CLI against
  `wss://livekit.<domain>`.
- **Upgrades take hours.** A stopping pod keeps its calls for up to five
  hours (`terminationGracePeriodSeconds`), and a rollout replaces one node's
  pod at a time (the new one needs the same host ports). Draining those two
  nodes for a Talos upgrade waits for their calls too, so do it at night. The
  PodDisruptionBudget keeps one pod up throughout.
- **When it outgrows the shared nodes** (around a million participant-minutes
  a month, roughly 1,000 users, or calls breaking up while the server is
  busy), move LiveKit to nodes of its own: dedicated servers or larger
  workers carrying the label and the `livekit` firewall. Flux needs no change.
- **Not on LiveKit yet:** meeting recordings and transcripts. A video
  recording would be LiveKit Egress in Chrome, at about 4 CPUs per concurrent
  recording, so it doesn't belong on these shared nodes. Phone calls are
  recorded (audio only, far cheaper): "Recording calls" under "Telephony".

## Telephony: LiveKit SIP and DIDWW

WeldCall's phone calls are moving off Telnyx: DIDWW (Ireland) is the
carrier, and LiveKit SIP the call engine, which turns each call into a
participant in a LiveKit room. This part is the infrastructure, outbound calls
and inbound calls on DIDWW numbers (the call worker, "Inbound calls" below).
All of it is opt-in: a cluster gets nothing but LiveKit's second webhook URL until its
own repository (for WeldSuite's clusters, the deploy repository) turns it on.

- **What runs.** The `telephony` layer (`flux/infrastructure/telephony`):
  `livekit-sip` (`livekit/sip` v1.25.0), a Deployment of two pods in the
  `livekit` namespace, one on each LiveKit node, on the host network beside
  livekit-server. It reaches LiveKit's API at `ws://livekit.livekit.svc:7880`
  and finds rooms and calls through LiveKit's Valkey database (1). Its config
  is in the Deployment (`SIP_CONFIG_BODY`); the API key's secret and
  Valkey's password come from `livekit-sip-env`, which the secrets layer's
  `telephony` component writes from values the store already holds (no new
  ones). The server places calls with the same key pair and follows them on
  LiveKit's webhook at `/public/webhooks/livekit-call`
  (`flux/infrastructure/video/values/livekit.yaml`).
- **Rollouts take hours**, as LiveKit's: a stopping pod keeps its calls for up
  to five hours, a rollout replaces one node's pod at a time, the
  PodDisruptionBudget keeps one up, and node drains wait for the calls. So
  Flux doesn't wait for the layer (`wait: false`); `WorkloadDegraded` warns
  when a pod stays down.
- **What comes in where**, on each LiveKit node's public address:

  | Traffic | Port | Open to |
  |---|---|---|
  | SIP signalling | UDP and TCP 5060 | `sip_carrier_source_cidrs` |
  | SIP over TLS (not served yet, below) | TCP 5061 | `sip_carrier_source_cidrs` |
  | Call audio (RTP), one port per call | UDP 10000-20000 | `sip_carrier_source_cidrs` |
  | Health (readiness) | TCP 7885 | the private network only |

  The address LiveKit SIP puts in SIP and SDP is the node's public IPv4.
  Unlike livekit-server, LiveKit SIP would take the first IPv4 of any
  interface, which on Talos is the host DNS address on `lo`
  (`169.254.116.108`), so the pod's `config` init container sets
  `nat_1_to_1_ip` to the source address of the node's default route (a
  routing-table lookup, no STUN). On a provider where that address is a
  private one behind NAT, the carrier can't reach it: patch the init
  container's command to write the public one. It listens for INVITEs on
  5060 as it does for the carrier's other traffic; an INVITE is only taken
  when the inbound trunk's numbers, digest login and allowed addresses accept
  it ("Inbound calls"), and the firewall keeps everyone but the carrier off
  the port.
- **Not in it yet:**
  - **SIP over TLS and SRTP.** LiveKit SIP needs a certificate for a name
    that points at the LiveKit nodes (`sip.<domain>`), and the cluster's
    issuer only does HTTP-01 through the ingress load balancer, which that
    name wouldn't point at. It needs a DNS-01 issuer: a `Certificate` for
    `sip.<domain>` mounted into the pod, and a `tls` section (`port: 5061`,
    `certs: [{cert_file, key_file}]`) in its config. Until then, signalling
    goes over TCP and audio is plain RTP, both only to and from the carrier's
    networks.
  - **Stable addresses.** The LiveKit nodes' public addresses are the
    servers' own: a replaced node comes back with a new one, and DIDWW's
    trunks (below) must be changed with it. Primary IPs that outlive the
    server, as the mail nodes have (`mail.tf`), would fix that.
  - **The single-VM installer** (`rust/deploy/install/install.sh`) runs
    LiveKit but not LiveKit SIP.

### Turning it on

Test cluster first.

1. **The firewall.** Set `sip_carrier_source_cidrs` in the cluster's tfvars
   to DIDWW's SIP signalling and media networks for the points of presence
   its trunks use (Amsterdam, Frankfurt), from DIDWW's own documentation
   ("Outbound SIP information" and its inbound counterpart), never from
   memory. The list serves both directions: the addresses DIDWW sends
   inbound INVITEs from (which can differ from the ones outbound calls go
   to) and its media networks, because DIDWW's media servers send audio from
   addresses of their own. DIDWW's network
   (`46.19.208.0/21`, `2a01:ad00::/32`) is where its API callbacks come from,
   which reach the server through the load balancer like any webhook; its
   SIP and media servers may be in it, but list what DIDWW documents. Then
   `tofu plan`, where only the `livekit` firewall should change (its SIP
   rules), and `tofu apply`. `tofu output livekit_ipv4` prints the LiveKit
   nodes' public addresses, which DIDWW needs below.
2. **The Secret.** Add `telephony` to the secrets layer's `components` in
   the cluster's `layers.yaml`. Check: `kubectl -n livekit get externalsecret
   livekit-sip-env` is `Ready`.
3. **The layer.** Add the `telephony` Kustomization to the cluster, as
   `flux/clusters/example/telephony.yaml` (in the deploy repository with
   `sourceRef` GitRepository `weldsuite`, as its other base layers). A
   cluster with more than two LiveKit nodes raises the Deployment's
   `replicas` in its `patches`. Check:

   ```bash
   kubectl -n livekit get pods -l app.kubernetes.io/name=livekit-sip -o wide
   kubectl -n livekit logs deploy/livekit-sip | grep "signaling listening"
   ```

   One pod per LiveKit node, ready, and `external` is that node's public
   IPv4 (`tofu output livekit_ipv4`), not a `10.10.x.x` or `169.254.x.x`
   address (`kubectl -n livekit logs <pod> -c config` says which address
   it wrote).
4. **DIDWW's outbound trunk** (`voice_out_trunk`; Voice → Outbound Trunks in
   DIDWW's panel): authentication "Credentials & IP-Based", allowed SIP IPs
   the LiveKit nodes' addresses (each `/32`), the numbers that may be the
   caller ID under CLI settings, a capacity and 24-hour limit if wanted, and
   media encryption off (until TLS and SRTP above). Its Credentials (the key
   icon) give the username, the password and the SIP hosts the trunk may
   use: take the one nearest the cluster (Frankfurt). Keep the username and
   password in the password manager; the only other place they go is
   LiveKit's trunk.
5. **LiveKit's outbound trunk**, once, with the `lk` CLI as the key pair the
   cluster holds (the store's `weldsuite/livekit` `API_SECRET`):

   ```bash
   export LIVEKIT_URL=https://livekit.<domain> LIVEKIT_API_KEY=weldsuite
   read -rs LIVEKIT_API_SECRET; export LIVEKIT_API_SECRET
   cat > didww-outbound.json <<'EOF'
   {
     "trunk": {
       "name": "DIDWW outbound",
       "address": "<DIDWW's SIP host from step 4: a host name only, no sip:, port or ;transport>",
       "transport": "SIP_TRANSPORT_TCP",
       "numbers": ["*"]
     }
   }
   EOF
   read -r DIDWW_USER; read -rs DIDWW_PASS
   lk sip outbound create didww-outbound.json --auth-user "$DIDWW_USER" --auth-pass "$DIDWW_PASS"
   ```

   It prints the trunk's id (`ST_…`); `lk sip outbound list` shows it again.
   `numbers: ["*"]` lets the server pass any caller ID; DIDWW's CLI settings
   decide which it accepts. LiveKit keeps the trunk, credentials included,
   in its Valkey database.
6. **The server.** Put the id in the cluster's `config.telephony.sipOutboundTrunkId`
   (the chart's `LIVEKIT_SIP_OUTBOUND_TRUNK_ID`): a patch on the `weldsuite`
   HelmRelease in the `apps` layer's `patches` in `layers.yaml`, since the
   trunk is the cluster's own (not in `flux/apps/eu/values/weldsuite.yaml`,
   which every EU cluster reads):

   ```yaml
       - target:
           kind: HelmRelease
           name: weldsuite
         patch: |-
           apiVersion: helm.toolkit.fluxcd.io/v2
           kind: HelmRelease
           metadata:
             name: weldsuite
             namespace: weldsuite
           spec:
             values:
               config:
                 telephony:
                   sipOutboundTrunkId: ST_…
   ```

   `spec.values` wins over the values ConfigMaps.
7. **A test call**, before WeldCall places any: dial a phone you hold into a
   room with `lk`, answer, talk both ways, hang up.

   ```bash
   cat > sip-test.json <<'EOF'
   {
     "sip_trunk_id": "ST_…",
     "sip_call_to": "+31…",
     "room_name": "sip-test",
     "participant_identity": "sip-test",
     "wait_until_answered": true
   }
   EOF
   lk sip participant create sip-test.json
   kubectl -n livekit logs deploy/livekit-sip -f   # meanwhile
   ```

   Then the same from WeldCall, and check the call in DIDWW's call records.
   What goes wrong: 401, 403 or 407 is DIDWW refusing the credentials or the
   source address (step 4's allowed IPs); 484 a number not in E.164 (`+` and
   the country code); a call that connects with no audio, or audio one way,
   is the RTP range not open to DIDWW's media networks (step 1) or the wrong
   `external` address (step 3); 500 "No suitable media" is SRTP on one side
   only. DIDWW speaks PCMA and PCMU only.

### Recording calls

A call from a number with "Record calls" on (WeldCall's settings → Phone
numbers) is recorded by LiveKit Egress (`livekit-egress` in the telephony
layer): the server asks for an audio-only room composite of the call's room
when it dials, Egress mixes both sides into one MP3 and uploads it into the
private files bucket (`workspaces/<id>/call-recordings/<call>.mp3`), and
LiveKit's `egress_ended` webhook puts it on the call. The call page plays it
through a link that holds for an hour, and the server transcribes it with
the install's AI (Voxtral; charged to the workspace as AI usage) and writes a
summary. The recording starts at the dial, so it includes the ringing.

- **Size.** An audio-only recording runs on Egress's own media pipeline, not
  Chrome. Egress counts a new one as one CPU of its node until it has
  measured what the recording really uses, and refuses a recording that
  would take the node past 80% (`cpu_cost` in its config): the call goes on
  unrecorded. One pod with 500m requested and no CPU limit, on a LiveKit
  node, takes the first calls (a node with less CPU to spare can request
  less: Egress goes by the node's cores, not the request). Raise `replicas`
  in the layer's patches as calls grow.
- **Rollouts** wait for recordings, as LiveKit SIP's do: a stopping pod
  finishes each recording until its call ends (up to five hours).
- **Turning it on**, after the telephony layer runs:
  1. The Secret: the telephony component writes `livekit-egress-env`
     (its `config.yaml`, with the files bucket's keys, Valkey's password and
     the key pair's secret). Check: `kubectl -n livekit get externalsecret
     livekit-egress-env` is `Ready`.
  2. The layer applies `livekit-egress`. Check: `kubectl -n livekit get pods
     -l app.kubernetes.io/name=livekit-egress` is ready, and
     `kubectl -n livekit logs deploy/livekit-egress | grep -i "service ready"`.
  3. The server: `config.telephony.recordCalls: true` in the same
     HelmRelease patch as `sipOutboundTrunkId` (the chart's
     `LIVEKIT_EGRESS_ENABLED`). Features `call-recording` and, with an AI
     provider, `call-transcription` become available.
  4. A test: turn "Record calls" on for a number, call a phone you hold from
     it, talk, hang up. Within a minute the call page plays the recording;
     its transcript follows. What goes wrong: no `egress_ended` in the
     server's log is Egress not running or not reaching Valkey; a
     `FAILED` one with an upload error is the bucket's keys or address
     (`livekit-egress-env`).

### Inbound calls

A call to a DIDWW number reaches the server in four hops: DIDWW's inbound
trunk sends an INVITE to LiveKit SIP on a LiveKit node (UDP/TCP 5060); the
inbound trunk and dispatch rule made below accept it and put it in a LiveKit
room whose name starts with `in-`; LiveKit's webhook tells the server, which
finds the number, applies its route (ring members, menu, queue, voicemail,
forward) and starts a call; and the **call worker** (`weldsuite-call-worker`,
a pod of its own) joins the room, which is what answers the call, and plays
the greeting, menu and hold audio, collects keypresses and records the
voicemail, on the server's instructions. The caller hears ringing until
LiveKit SIP has subscribed to the worker's audio (a second or two), and it
refuses the call with 486 when that doesn't happen within the trunk's
`ringing_timeout`. The worker therefore can't be a hidden participant, and it
speaks only once the call is picked up. Signalling is TCP on
5060 and the audio plain RTP, as for outbound calls, until SIP over TLS and
SRTP ("Not in it yet", above); minutes are billed at 3 credits a minute of
talk time, and voicemail is always recorded.

Turn it on after "Turning it on" (outbound calls work), test cluster first:

1. **The firewall** admits DIDWW's inbound signalling addresses and its media
   networks: `sip_carrier_source_cidrs`, step 1 above, one list for both
   directions. Check DIDWW's documentation for the networks of the points of
   presence the inbound trunk uses; this repository does not list them, and
   nothing here is a substitute for DIDWW's own list. Then `tofu plan` (only
   the `livekit` firewall changes) and `tofu apply`.
2. **LiveKit's inbound trunk and dispatch rule**, once, with `lk` as in step
   5 above. Take the username and password at random (`openssl rand -hex
   16` and `openssl rand -hex 32`): they are the digest login DIDWW's trunk
   (step 4) will use, and go nowhere else. `allowed_addresses` is DIDWW's
   signalling networks from its documentation (an INVITE from anywhere else
   is refused; older LiveKit projects may need LiveKit to enable enforcing
   it). Check the field names with `lk sip inbound create --help` if the
   command refuses the file.

   ```bash
   cat > didww-inbound.json <<'EOF'
   {
     "trunk": {
       "name": "DIDWW inbound",
       "numbers": [],
       "auth_username": "<random username>",
       "auth_password": "<random password>",
       "allowed_addresses": ["<DIDWW's signalling networks>"],
       "ringing_timeout": "25s"
     }
   }
   EOF
   lk sip inbound create didww-inbound.json
   lk sip inbound list          # the id again: ST_…
   ```

   `numbers: []` takes every number DIDWW sends, so a new number needs no
   change here: the digest login and `allowed_addresses` are the gate, and
   the server drops a call for a number it doesn't know. Then the rule, with
   the trunk's id. It names the room after the number called, never the
   caller's (room names end up in LiveKit's logs), and makes one room per
   call. Do not set `hide_phone_number`: the caller's number is how the
   server matches a contact and shows the caller ID.

   ```bash
   cat > didww-dispatch.json <<'EOF'
   {
     "dispatch_rule": {
       "name": "WeldCall inbound",
       "trunk_ids": ["ST_…"],
       "rule": {
         "dispatch_rule_callee": { "room_prefix": "in-", "randomize": true }
       },
       "attributes": { "weldsuite.inbound": "1" }
     }
   }
   EOF
   lk sip dispatch create didww-dispatch.json
   lk sip dispatch list         # the id: SDR_…
   rm didww-inbound.json didww-dispatch.json
   ```
3. **DIDWW's inbound trunk** (`voice_in_trunk`; Voice → Inbound Trunks in
   DIDWW's panel): a SIP trunk, one destination per LiveKit node (host: the
   node's public IPv4, `tofu output livekit_ipv4`, port 5060), transport
   TCP, the digest username and password from step 2, codecs PCMA and PCMU
   only, media encryption off (until TLS and SRTP), the caller's number
   passed through as DIDWW received it (CLI/ANI as received, so the server
   sees who is calling), and a capacity limit if wanted. This is the trunk
   whose id is `config.telephony.didww.inboundTrunkId` ("Buying numbers"):
   numbers bought in WeldCall are routed to it, and a number bought before it
   was set needs routing by hand in DIDWW's panel. A replaced LiveKit node
   comes back with a new address: change the trunk's destinations with it.
   Which destination DIDWW tries when one is down is its own failover
   setting; check it.
4. **The server and the worker**: in the same HelmRelease patch as
   `sipOutboundTrunkId` (step 6 above):

   ```yaml
               config:
                 telephony:
                   sipInboundTrunkId: ST_…
                   sipDispatchRuleId: SDR_…
                   callWorker:
                     enabled: true
   ```

   The chart then runs `weldsuite-call-worker` (two pods; the image is
   linux/amd64 and arm64) with its Service on 8090, generates
   `CALL_WORKER_SECRET` (the bearer between it and the server), and gives the
   server `LIVEKIT_SIP_INBOUND_TRUNK_ID`, `LIVEKIT_SIP_DISPATCH_RULE_ID` and
   `CALL_WORKER_URL`. The server starts a call only for a SIP participant of
   exactly this trunk and this rule, so a second rule someone adds to the
   LiveKit project cannot open calls. Check: `kubectl -n weldsuite get pods
   -l app.kubernetes.io/component=call-worker` are ready (`/readyz`), and
   `kubectl -n weldsuite logs deploy/weldsuite-call-worker` shows it
   listening on 8090. With `networkPolicy.enabled` the chart lets the server
   reach the worker and the worker reach the server, DNS and LiveKit (7880,
   7881/tcp, 7882/udp, 443, TURN 3478 and 5349); change those ports with the
   LiveKit values.
5. **A test call**, with a number you own routed to the trunk: in WeldCall's
   settings give it a route that rings you (or a greeting and a voicemail),
   call it from a mobile phone, answer in the platform, talk both ways, hang
   up, and check the call on its page. Meanwhile `lk room list` shows an
   `in-…` room for the length of the call, the worker's log shows it joining
   and the server's log the call starting. Call again and let it ring out to
   hear the voicemail prompt.

6. **AI agents** (optional): `config.telephony.voiceAgents: true` lets a
   workspace route a number to an AI agent that speaks with the caller. It
   needs `callWorker.enabled` and Mistral as the AI provider, and every minute
   uses its speech and transcription models: check the price before turning it
   on. Check: `/config.json` no longer lists `call-voice-agent` under
   `unavailableFeatures`; route a number to an agent, call it, ask something
   the help center answers and ask for a person.

What goes wrong:

- **486 after about 25 seconds**: LiveKit accepted the call and nothing joined
  the room, the worker never did. The server didn't start the call (its log
  says why: unknown number, the number's rule or trunk id not the configured
  ones, a number paused) or the worker isn't running or can't reach LiveKit.
  `kubectl logs` of the server and the worker, and the server's
  `/public/webhooks/livekit-call` requests (LiveKit's webhook URL must reach
  it).
- **403** (or 401, 407) at DIDWW: the digest login in DIDWW's trunk differs
  from the LiveKit trunk's, or the INVITE came from an address outside
  `allowed_addresses`.
- **It rings and then says busy** (`486`, `cannot-subscribe` in the SIP pod's
  log): nobody published audio the caller could hear. Check that the call
  worker joined the room and logged `picked up`.
- **No ringing, DIDWW can't connect, or a timeout**: the firewall
  (`sip_carrier_source_cidrs` lacks the address the INVITE comes from), a
  wrong node address in DIDWW's trunk, or transport UDP at DIDWW (the
  firewall allows both, but set the trunk to TCP).
- **One-way or no audio**: the RTP range (UDP 10000-20000) isn't open to
  DIDWW's media networks (the firewall list, step 1), the `external` address
  in the SIP pod's log isn't the node's public one, or media encryption is on
  at DIDWW (a 500 "No suitable media" in LiveKit SIP's log is SRTP on one
  side only).
- **A caller hears the call answered but silence**: the worker joined but
  cannot publish or fetch audio: its log shows the audio fetch from the
  server (`CALL_SERVER_URL`) or LiveKit's media transport (the network
  policy's egress ports, the node's 7881 and 7882).
- **Calls drop when the worker restarts**: they should not: the server puts
  the room on another replica and plays the step again. A pod that stops
  answers `/readyz` 503 and leaves within seconds.

### Buying numbers at DIDWW

Workspaces buy numbers in WeldCall's settings; the server orders them at
DIDWW, routes them to the inbound trunk and bills them in tokens each month.
To turn it on: `DIDWW_API_KEY` and `DIDWW_CALLBACK_SECRET` in `weldsuite-env`,
`config.telephony.didww.callbackBaseUrl` (the public API origin) and
`inboundTrunkId` (the DIDWW trunk that sends calls to LiveKit SIP) in the
cluster values, and `cron.jobs.phone-number-renewals` enabled. In DIDWW's
API callbacks, enable the secret and point the callback at
`https://api.<domain>/public/webhooks/didww` (the signature covers that URL,
so it must match `callbackBaseUrl` exactly). Without these, the feature
`phone-number-purchase` is unavailable and nothing else changes. The price of
a number comes from the master `telephony_number_pricing` rows (an active
EUR row per country and number type; one token is one euro cent).

A number needs a channel for each call it takes at once, and the offer the
server buys (the cheapest) has none: DIDWW then refuses every call to it with
"Dedicated channels capacity exceeded", and the caller hears that the number
can't be reached. Make a capacity group in DIDWW's panel (Phone Numbers), with
pay-per-minute channels, which cost nothing until a call uses them, and put
its id in `config.telephony.didww.capacityGroupId`. Numbers bought from then
on join it; add the ones bought before it by hand. An error in the server's
log names a number that got no channel.

## AI (Mistral)

Every AI feature of the EU edition runs on Mistral, in the EU (ADR AI-012,
`weldsuite-documentation/plans/eu-ai-mistral.md`; rust/README.md, "AI"). The app's values set
`config.ai` (Mistral as the install provider, Claude and ChatGPT offered to
workspaces with their own key, the credit gate on); the search index embeds
through it with `mistral-embed`, metered as `search-index` (so
`consume.embeddings`, for installs without AI, stays unset).

- **Keys** (`weldsuite-env`): `MISTRAL_API_KEY`, from the EU edition's
  account on Mistral's La Plateforme (zero data retention, the rate-limit
  tier it was granted); `AI_KEYS_ENCRYPTION_KEY`, 64 hex characters. The
  server, `consume` and the cron jobs don't start without them. A running
  cluster adds them with

  ```bash
  MISTRAL_API_KEY=… SOPS_AGE_KEY_FILE=~/<cluster>.agekey \
    node rust/deploy/flux/scripts/fill-secrets.mjs --update rust/deploy/flux/secrets/<cluster>/secrets.sops.yaml
  ```

  (it generates `AI_KEYS_ENCRYPTION_KEY`), before Flux applies a release
  with `config.ai` set.
- **WeldSuite's own Claude and ChatGPT accounts**, once opened for the EU
  edition: add `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` to `weldsuite-env`,
  then set `weldsuiteKey: true` for that provider under `config.ai.optIn`.
  The other order stops the server: an opt-in with WeldSuite's key needs the
  key.
- **Check it**: `kubectl -n weldsuite exec deploy/weldsuite -- weldsuite doctor`
  lists each key the install holds (a model list, free) and asks the default
  chat models for one token each; `--no-model-calls` skips that.
  `/config.json` names the providers under `ai`.
- **Credits**: every call on WeldSuite's key is charged to the workspace's
  credit wallet and written to the ops ledger (`ai_provider_usage`); with
  `creditGate: true` a workspace with an empty wallet gets 402 until it tops
  up.

## Agent sandbox

WeldAgent's code execution, web search and fetch, browser and computer use
run on this cluster (ADR AI-012 phase 5, `weldsuite-documentation/plans/eu-ai-mistral.md`, "The
EU sandbox"; rust/README.md, "WeldAgent's sandbox"). The EU values turn on the
chart's `sandbox` and `searxng`: the server starts one gVisor pod per agent
conversation in `weldsuite-sandbox`, behind a default-deny NetworkPolicy
(public internet on 80/443 only), and asks SearXNG for web searches.

**The server hands out no sandbox until the cluster isolates it.** Before the
first one (and hourly), a new sandbox tries to reach the metadata service and
the Kubernetes API; if either answers, it is deleted, the agents get "the
sandbox is switched off", and the server logs `isolation check failed`. Do
these first:

1. **gVisor on the nodes.** The image from step 1 carries the
   `siderolabs/gvisor` extension. Nodes installed from an older image need
   the new one, one node at a time:

   ```bash
   HCLOUD_TOKEN=… rust/deploy/hetzner/scripts/upload-talos-image.sh   # prints the schematic id
   talosctl -n <node> upgrade --image factory.talos.dev/installer/<schematic>:v1.14.3 --preserve
   talosctl -n <node> get extensions          # lists gvisor
   kubectl get runtimeclass gvisor            # the chart creates it (handler runsc)
   ```

   A node without it can't start sandbox pods (they stay Pending: "no
   runtime for gvisor"). To keep sandboxes off the database and mail nodes,
   give them a pool of their own and set `sandbox.nodeSelector` and
   `sandbox.tolerations`.
2. **A CNI that enforces NetworkPolicy.** Talos' default, Flannel, routes pod
   traffic but ignores NetworkPolicy, so without more every pod can reach
   every other pod, the Kubernetes API and the **Hetzner metadata service,
   which serves each server's user data: the Talos machine configuration,
   secrets included**. The opt-in `network-policy` layer
   (`flux/infrastructure/network-policy`, `flux/clusters/example/network-policy.yaml`)
   fixes that and leaves Flannel alone: kube-router's network policy
   controller and nothing else of kube-router on every node
   (`--run-firewall=true --run-router=false --run-service-proxy=false
   --enable-cni=false`, the pairing k3s ships), and in every namespace the
   base layers run pods in a policy that lets pods reach anything but
   `169.254.169.254` (`metadata-service.yaml` says which and why). Each
   policy goes with the layer that makes its namespace: WeldID's is in the
   `weldid` layer and Zitadel's in Zitadel's own release, so a cluster
   without either has nothing to apply in a namespace it lacks. The other
   way, Cilium instead of Flannel (`cluster.network.cni.name: none` in the
   Talos config), takes a maintenance window in which every pod restarts.

   From then on **every** NetworkPolicy in the cluster is enforced:

   - the new ones, egress only (nothing that reaches a pod changes);
   - Flux's own three in `flux-system`, which `flux install` makes: Flux's
     controllers then take connections only from `flux-system`, plus
     metrics on 8080 and webhooks on 9292 from any pod. Prometheus scrapes
     8080; nothing else calls them;
   - the weldsuite chart's, where they are on: the sandbox's default-deny
     (the point: it's what makes `sandbox isolation` pass), SearXNG's, and
     `networkPolicy.enabled` (off in the EU values; check its `*From` lists
     on the test cluster before turning it on). WeldID's chart keeps its
     `networkPolicy` off. No other chart in the base layers renders one.

   **The first second.** kube-router holds a pod to its policies only once
   it has built that pod's chain, about a second after the pod starts. On
   the EU test cluster, a probe that tried every 0.2 s from container start
   reached `169.254.169.254` at t=0 and was refused from t=1 s. That is
   enough for a start command to fetch `/hetzner/v1/userdata`, the Talos
   machine configuration with its secrets, and it makes the sandbox
   isolation check, which runs in a fresh pod, pass or fail at random. The
   layer's metadata guard closes it: a DaemonSet in kube-system
   (`metadata-guard.yaml`) that keeps one rule on every node,
   `FORWARD -s <pod network> -d 169.254.169.254/32 -j REJECT`, so a pod's
   traffic to the metadata service is refused before kube-router knows the
   pod. Once it does, the pod's policies decide, as before. The pod network
   is Flannel's `FLANNEL_NETWORK` (`/run/flannel/subnet.env` on the node).
   The guard checks the rule every 15 seconds and puts it back if something
   rewrote the chain. It is ready only while the rule is there, and
   `NetworkPolicyEnforcementDegraded` warns about a node where kube-router or
   the guard isn't ready.

   Still open after it: hostNetwork pods (LiveKit, the MTA, Fluent Bit, the
   node exporter, Flannel, kube-proxy, kube-router and the guard) send from
   the node itself, which neither NetworkPolicy nor the guard's rule covers,
   so they can still reach the metadata service. So can `flux-system`, whose
   `allow-egress` allows all egress, and any namespace you add until it gets
   a copy of the policy (after the first second; the guard covers every pod
   until then).

   **Rollout**: the test cluster first, a day of normal use, then production.

   1. List `network-policy.yaml` in the cluster's `kustomization.yaml`.
      `flux get kustomizations network-policy` turns ready once kube-router
      and the guard run on every node: `kubectl -n kube-system get ds
      kube-router metadata-guard` (one ready pod per node each), and their
      logs (`kubectl -n kube-system logs -l
      app.kubernetes.io/name=metadata-guard` says `guarding <node>`)
      without errors.
   2. **The policy**: a pod that waits a few seconds is refused by the
      metadata service and still reaches other namespaces and the outside.
      **The guard**: a pod whose start command asks the metadata service on
      its very first packet is refused too. Both specs pass the restricted
      Pod Security Standard, so they run in any namespace with the policy
      (`weldsuite` here, which enforces it):

      ```bash
      kubectl -n weldsuite apply -f - <<'EOF'
      apiVersion: v1
      kind: Pod
      metadata:
        name: np-check-policy
      spec:
        restartPolicy: Never
        automountServiceAccountToken: false
        securityContext:
          runAsNonRoot: true
          runAsUser: 65534
          runAsGroup: 65534
          seccompProfile: { type: RuntimeDefault }
        containers:
          - name: check
            image: busybox:1.37.0
            command: ["sh", "-c"]
            args:
              - |
                sleep 5
                wget -q -T 5 -O- http://169.254.169.254/hetzner/v1/metadata/hostname; echo "metadata: $?"
                wget -q -T 5 -O- http://kube-prometheus-stack-prometheus.monitoring.svc:9090/-/ready; echo " prometheus: $?"
                wget -q -T 5 -O /dev/null http://example.com; echo "outside: $?"
            securityContext:
              allowPrivilegeEscalation: false
              capabilities: { drop: [ALL] }
      ---
      apiVersion: v1
      kind: Pod
      metadata:
        name: np-check-guard
      spec:
        restartPolicy: Never
        automountServiceAccountToken: false
        securityContext:
          runAsNonRoot: true
          runAsUser: 65534
          runAsGroup: 65534
          seccompProfile: { type: RuntimeDefault }
        containers:
          - name: check
            image: busybox:1.37.0
            command: ["wget", "-q", "-T", "5", "-O-", "http://169.254.169.254/hetzner/v1/metadata/hostname"]
            securityContext:
              allowPrivilegeEscalation: false
              capabilities: { drop: [ALL] }
      EOF
      kubectl -n weldsuite wait --for=jsonpath='{.status.phase}'=Succeeded pod/np-check-policy --timeout=2m
      kubectl -n weldsuite wait --for=jsonpath='{.status.phase}'=Failed pod/np-check-guard --timeout=2m
      kubectl -n weldsuite logs np-check-policy   # metadata: 1 (Connection refused), prometheus: 0, outside: 0
      kubectl -n weldsuite logs np-check-guard    # wget: can't connect to remote host (169.254.169.254): Connection refused
      kubectl -n weldsuite delete pod np-check-policy np-check-guard
      ```

      `np-check-guard` must end `Failed` (wget got nothing). A leak shows
      as the node's name in a log, and `np-check-guard` then ends
      `Succeeded`, so its wait times out. Before the guard, `np-check-guard`
      leaks while `np-check-policy` is refused: that is the first-second
      window. The
      outside check is plain http on purpose: busybox's wget can't do TLS
      1.3, so an https site would fail whatever the policy.
   3. `kubectl -n weldsuite exec deploy/weldsuite -- weldsuite doctor
      --no-model-calls` (step 5 below): with the sandbox on, `sandbox
      isolation` passes, every time.
   4. Nothing else changed: Flux reconciles (`flux get all -A`), and
      Alertmanager stays quiet (no `EndpointDown`, `CoreWorkloadDown`,
      `NetworkPolicyEnforcementDegraded`, `KubePodCrashLooping` for
      kube-router).

   **Taking it out**: remove the layer. Flux deletes kube-router, the guard
   and the policies, but the rules they wrote stay in each node's netfilter
   tables, kube-router's enforcing what was there and the guard's refusing
   the metadata service, until the node reboots (`talosctl -n <node>
   reboot`, one node at a time). The guard also leaves its rule in place
   when its pod stops (an upgrade, a drain), so a rolling update has no gap.
3. **The token secret.** `SANDBOX_TOKEN_SECRET` in `weldsuite-env`, the same
   on every replica: `fill-secrets.mjs --update` generates it.
4. **The nodes' public addresses** in `sandbox.deniedCidrs` (`tofu output`):
   a pod reaches its own node's host ports on them (node-exporter, the
   kubelet), which the private ranges don't cover.
5. **Check it:**

   ```bash
   kubectl -n weldsuite exec deploy/weldsuite -- weldsuite doctor --no-model-calls
   ```

   `sandbox` (the API and the Role answer), `web search` (SearXNG answers) and
   `sandbox isolation` (a throwaway sandbox reaches neither the metadata
   service nor the API) must pass. `kubectl -n weldsuite-sandbox get pods`
   lists the sandboxes; `weldsuite cron sandbox-cleanup` (every 5 minutes)
   deletes the finished ones.

**Web search.** SearXNG keeps no query log (debug and metrics off; the server
posts the query, so it shows in no access line) and is reachable from the
server's pods only. The query itself goes to the engines in
`searxng.engines` (Qwant, Startpage, Mojeek, Wikipedia by default), each a
company outside WeldSuite; Startpage passes it on to Google without the user,
Wikipedia is in the US. Add or remove engines there. Update the image pins
(`searxng.image.tag`, two weeks old at least) as SearXNG's engines change.

**Computer use** (the desktop) is offered only to a Claude or GPT-5 model the
workspace enabled outside the EU; on Mistral it's hidden. Screenshots of the
sandbox's desktop then go to that provider with the conversation.

## Mail

The EU edition sends and receives its own mail (plan:
`weldsuite-documentation/plans/eu-mail-service.md`; ADRs MAIL-010 and MAIL-011). No relay, no
mail provider:

| Path | What | Where |
|---|---|---|
| Out | The MTA (`weldsuite mta`, the chart's `mta`): every message the platform (pool `system`, `SMTP_URL`) and its customers (pool `customer`, `MAIL_SMTP_URL`) send, straight to the recipients' MX | Mail nodes (`mail_pools`), one DaemonSet per pool, host network, each node sending from its own IPv4 |
| Back | The MTA's bounce MX: DSNs and complaint reports (ARF) for `bounces.<domain>` | Port 25 on the mail nodes |
| In | Haraka (`mailInbound`): the MX of WeldMail mailboxes and WeldReach replies | `mx.<domain>`, port 25 on the ingress load balancer → NodePort 30025 (`mx_node_port`) |

The MTA's queue is its own database, `weldsuite_mta` on `master`
(`flux/infrastructure/configs/eu/mta-database.yaml`, role `mta`), which it
migrates at start. It runs in its own namespace, `weldsuite-mail` (Pod
Security `privileged`: the host network), with its keys in the
`weldsuite-mta` Secret there; the server reads the API secret and the
submission passwords from `weldsuite/weldsuite-mta-client`. Its delivery
events reach `weldsuite consume` over NATS (`mail.sending-events`), with
`NATS_URL` and `NATS_TOKEN` in `weldsuite-mta` too (the MTA can't read
`weldsuite-env`); without them they stay in its outbox (`pendingEvents` in
`$M queue`). On a running cluster: `fill-secrets.mjs --update --only
weldsuite-mail/weldsuite-mta` copies them from `weldsuite-env`.

Nothing below is optional: a new address that sends without its DNS in
place, or too much on its first days, lands in spam folders for weeks.

### 1. Outbound port 25

Hetzner blocks outbound ports 25 and 465 on every new Cloud project. The
unblock is a request to Hetzner support, possible **once the project's first
invoice is paid**, one request per project (it covers all its servers, now
and later). In the Cloud Console's support/limit request form, name the
project and say what the mail is: transactional and user-written mail of a
business platform, sent by our own MTA from dedicated servers, with SPF, DKIM
and DMARC, bounce and complaint processing, suppression of hard bounces and
complaints, and a warm-up. Inbound 25 (the bounce MX, Haraka) is not blocked.

Check from a mail node once it is granted (a debug pod shares the node's
network):

```bash
kubectl debug node/weldsuite-eu-mail-system-1 -it --image=busybox:1.37 -- \
  nc -w 5 gmail-smtp-in.l.google.com 25     # a 220 banner, not a timeout
```

### 2. Mail nodes, addresses, reverse DNS

`mail_pools` in `terraform.tfvars` (one `system` and one `customer` node to
start), then `tofu apply`. Each node gets a **primary IPv4**, which outlives
the server (rebuilding a node keeps the address and its reputation; `tofu
destroy` still deletes it), its **PTR** `mail<n>-<pool>.<domain>`, the mail
firewall (inbound TCP 25; submission 2587 and the MTA's API 8025 listen on
the private address only), the label `weldsuite.org/mail-pool=<pool>` and
the taint `weldsuite.org/mail` (nothing else runs there). Port 25 is
unprivileged in the host network on these nodes only (`talos/mail.yaml`), as
the MTA runs as a non-root user.

```bash
tofu output mail_nodes        # name, pool, location, IPv4 of each
tofu output mail_dns_records  # the A records and _spf.<domain>
dig -x <ipv4> +short          # mail1-system.<domain>.
```

The MTA's EHLO is that PTR name. More nodes for a pool (`count`) is another
`tofu apply`; the chart's DaemonSet starts on them, and their addresses join
`_spf.<domain>` (`tofu output mail_dns_records` again) **before** they send.

**Or on nodes the cluster already has.** `mail_pool_nodes` puts a pool on an
existing node instead of a server of its own (`{ system = "worker-1",
customer = "worker-2" }`): the node sends from its own IPv4, which gets the
PTR `mail1-<pool>.<domain>`, and gets the mail firewall and the
`weldsuite.org/mail-pool` label, but not the taint, so its other workloads
stay. Only nodes without a taint qualify, as the MTA's DaemonSet tolerates
the mail taint alone: general workers, or control-plane nodes on a cluster
without general workers (`worker_count = 0`, where they take the workloads
and have no taint), never the Postgres nodes. A plan with a tainted node
stops with an error. No extra server or address; the costs are that the pool's address is
the node's (a replaced node comes back with a new address and warms up
again) and that everything else on the node leaves through it too. The
node's machine config gains the label and the port 25 setting; on a running
node apply them with `talosctl patch machineconfig` (OpenTofu ignores
`user_data` after creation):

```yaml
machine:
  sysctls:
    net.ipv4.ip_unprivileged_port_start: "25"
---
apiVersion: v1alpha1
kind: KubeNodeConfig
labels:
  weldsuite.org/mail-pool: system
```

### 3. DNS

With `<domain>` the EU domain, `bounces.<domain>` the bounce domain
(`mta.bounceDomain`) and the **system domain** the domain of the platform's
sender (`config.mail.from`; the chart's default is
`notifications@mail.weldsuite.eu`, set it to an address at the install's domain to
send from there):

| Name | Type | Value |
|---|---|---|
| `mail<n>-<pool>.<domain>` | A | the node's IPv4 (`mail_dns_records`); its PTR is OpenTofu's |
| `mail<n>-<pool>.<domain>` | TXT | `v=spf1 a -all` (the EHLO name's own SPF) |
| `_spf.<domain>` | TXT | `v=spf1 ip4:<each mail IPv4> -all` (`mail_dns_records`) |
| `bounces.<domain>` | MX | `10 mail<n>-<pool>.<domain>`, one per mail node |
| `bounces.<domain>` | TXT | `v=spf1 include:_spf.<domain> -all` |
| `<selector>._domainkey.bounces.<domain>` | TXT | what `weldsuite mta domains add bounces.<domain>` prints (below) |
| system domain | TXT | `v=spf1 include:_spf.<domain> -all` |
| `<selector>._domainkey.<system domain>` | TXT | what `weldsuite mta domains add` prints (below) |
| `_dmarc.<system domain>` | TXT | `v=DMARC1; p=none; rua=mailto:<an address you read>` first; `p=quarantine`, then `p=reject`, once the reports show only your own mail passing |
| `mx.<domain>` | A, AAAA | the ingress load balancer (`dns_records`) |

The system domain's DKIM key is the MTA's; register it once the MTA runs,
for the `system` pool only:

```bash
M="kubectl -n weldsuite-mail exec ds/weldsuite-mta-system -- weldsuite mta"
$M domains add mail.<domain> --pool system   # prints the TXT record to publish
$M domains add bounces.<domain> --pool system
$M domains list
```

The bounce domain needs a key of its own: the MTA's daily TLS-RPT reports
come from `tlsrpt-noreply@bounces.<domain>` (`MTA_TLSRPT_FROM`), and Google
relays the ones for Gmail inside its own network, where SPF can't pass.
Unsigned, they fail DMARC in `<domain>`'s aggregate reports. A key
registered for the customer pool (a workspace's WeldMail domain at the EU
domain) doesn't sign system mail.

Customers' sending domains are registered by the server (the mail domain
routes, `MTA_API_URL`) for the `customer` pool; their DNS needs that DKIM
record and `include:_spf.<domain>` in their SPF. Until a domain has a key
the pool can use, submission refuses its mail (`550 5.7.1`).

**Free addresses** (`config.mail.freeAddressDomain`, `weldmail.eu` on the EU
edition; ADR MAIL-012) are `<name>@<workspace slug>.<free domain>`. Register
the free domain once for the `customer` pool; the MTA signs every workspace
subdomain with its key (`d=<free domain>`, which DMARC's relaxed alignment
accepts), so a new workspace needs no DNS of its own:

```bash
M="kubectl -n weldsuite-mail exec ds/weldsuite-mta-customer -- weldsuite mta"
$M domains add <free domain> --pool customer   # prints the TXT record to publish
```

| Name | Type | Value |
|---|---|---|
| `*.<free domain>` | MX | `10 mx.<domain>` |
| `*.<free domain>` | TXT | `v=spf1 include:_spf.<domain> -all` |
| `<selector>._domainkey.<free domain>` | TXT | what `weldsuite mta domains add` printed |
| `_dmarc.<free domain>` | TXT | `v=DMARC1; p=none; sp=none; rua=mailto:<an address you read>`, tightened as for the system domain |

Never `weldmail.com` or `weldmail.org`: they are Global's, and the server
refuses to start with them.

**Addresses for people without one** (`config.mail.personalAddressDomain`)
are `<name>@<personal domain>`, chosen at sign-up. Register that domain for
the `customer` pool the same way, and publish the records on the domain
itself instead of on `*.`: its MX, SPF, DKIM and DMARC. On WeldID, set the
same domain and `https://app.<domain>/api/weldid/new-addresses` as
`newAddresses` in WeldID's chart, after the server runs with the setting.

These people can start on the free plan of private people once they prove a
mobile number with a texted code (`config.telephony.didww.sms`). At DIDWW,
have the sender name verified, make an HTTP OUT trunk that may use it, and
allow only the cluster's egress addresses on it. Put the trunk's login and a
new `FREE_PHONE_HASH_KEY` in the Secret, then set `sender`. Without it they
choose a paid plan, or start with nothing proved while
`config.telephony.didww.freeWithoutPhone` is on.

At most 50 of these addresses are handed out in 24 hours
(`config.mail.personalAddressesPerDay`); after that, sign-up asks for an
email address the person has.

Check with a message to a Gmail and an Outlook address ("Show original":
SPF, DKIM and DMARC `pass`, the PTR name in the first `Received`) and with
mail-tester.com.

### 4. Warm-up

Receivers trust an address by its history, and a new one has none. The MTA
caps each address's deliveries per UTC day and raises the cap one step at a
time (`mta.warmupSchedule`, `MTA_WARMUP_SCHEDULE`: by default 50, 100, 200,
400, 800, 1,500, 3,000, 6,000, 12,000, 25,000, 50,000, then no cap).

**An address moves up a step only after a day on which it sent at least
half of that step's cap** (`mta.warmupAdvancePercent`, 50). A quiet day, or
a day without mail, keeps it where it is, and no day moves it more than one
step. So an address that sends a few messages a day stays at 50 a day
however long it has existed, and one with a backlog moves up a step a day
(no cap after eleven full days). The step is worked out from the address's
daily counts of the last 60 days: one that goes quiet for two months comes
back down to what its recent days earn. What is over the cap waits in the
queue for the next UTC day; it is not lost, and holding it is not a
delivery attempt. So:

- `$M warmup` shows each address's step, today's cap, what it sent today and
  what it takes to advance. The MTA logs `warm-up step advanced` on the
  first send of a day that starts a new step, and `today reached the advance
  share` when a day has earned the next one.
- **Time-critical mail.** Sign-in codes, password resets and invitations
  (the server's, WeldID's and Zitadel's) all go through the `system` pool,
  and a code the cap holds until tomorrow is no use. While the `system`
  address's daily volume can pass its cap, set `mta.warmupSoftPools:
  [system]`: that pool's mail then goes out over the cap, logged once a day
  (`warm-up cap passed`) and counted in
  `weldsuite_mta_warmup_capped_total{decision="sent"}` (held mail is
  `decision="held"`). Those sends count as the address's volume, so it still
  moves up a step a day. Keep `customer` strict.
- Send the platform's own mail (the `system` pool) first; move customer
  mail over as the `customer` addresses warm up. Expect some deferrals
  (421/451 from Microsoft and Yahoo) the first week: the MTA retries.
- Keep complaints under 0.1% (Gmail's and Yahoo's sender rules refuse bulk
  mail above 0.3%) and hard bounces low: the MTA suppresses a hard-bounced
  recipient per pool for `mta.suppressDays` (30).
- Watch the queue: `$M queue` (counts by pool and status). A growing
  `queued` count with `$M warmup` showing the cap reached is the cap, not a
  fault.
- A new address (a node added, a primary IP replaced) starts again at the
  first step. An address with history can skip it: `mta.warmupSchedule:
  "off"`.

### 5. Postmaster tools and feedback loops

Complaint reports go to `fbl@bounces.<domain>`, which the bounce MX takes
and turns into `complained` events (as `abuse@` and `postmaster@`).

- **Google Postmaster Tools** (postmaster.google.com): add the system domain
  and `bounces.<domain>`, verified by a TXT record. Gmail sends no complaint
  reports; it shows spam rate, reputation and authentication per domain,
  and per `Feedback-ID` (the MTA sets `<pool>:weldsuite`).
- **Microsoft SNDS** (sendersupport.olc.protection.outlook.com/snds): request
  access for each mail IPv4 (confirmed by mail to an address at the PTR's
  domain, e.g. `postmaster@<domain>`), then enroll the same addresses in
  **JMRP** (the Junk Mail Reporting Program) with `fbl@bounces.<domain>` as
  the report address. A blocked address is delisted through Microsoft's
  sender support form.
- **Yahoo Complaint Feedback Loop** (senders.yahooinc.com): register the
  DKIM domains (the system domain, then the larger customer domains) with
  `fbl@bounces.<domain>` as the report address; Yahoo matches complaints by
  DKIM domain, not by IP.

### 6. Blocklists

Check every mail IPv4 before it sends for the first time and weekly after:
Spamhaus (check.spamhaus.org), Barracuda, SpamCop, and a multi-list lookup
(multirbl.valli.org, MXToolbox). Hetzner Cloud ranges sometimes carry old
listings; a listed fresh address is cheaper to replace than to delist,
before it has sent anything: replace the address and the node together
(`tofu apply -replace='hcloud_primary_ip.mail["mail-system-1"]'
-replace='hcloud_server.mail["mail-system-1"]'`; the PTR follows), then
update its A record and `_spf.<domain>`. Spamhaus refuses lookups through
public resolvers (the nodes use Quad9), so check from its website, not with
`dig` on a node.

### Zitadel's own mail

The server sends the platform's sign-up codes, password resets, invitations
and emailed second factors in WeldSuite's templates through `SMTP_URL`, once
`PLATFORM_URL` is set too: Zitadel hands it the codes (ADR SEC-017). Zitadel
still mails what its own pages send (its console, the `WeldSuite Staff`
login, a passkey or SMS step the platform hands to its page), and everything
when the server has no `SMTP_URL`. Without an active SMTP provider it logs
`Errors.SMTPConfig.NotFound` and sends nothing. Give it the MTA's `system`
pool once the system domain has its key (step 3): in the console, Default
settings → SMTP provider → Generic SMTP.

| Field | Value |
|---|---|
| Host and port | `weldsuite-mta.weldsuite-mail.svc.cluster.local:587`, the submission Service |
| TLS | off: submission has no STARTTLS unless `mta.submission.tls` is on, and the connection stays in the cluster |
| User | `system` |
| Password | `MTA_SUBMISSION_PASSWORD_SYSTEM` from the Secret `weldsuite-mail/weldsuite-mta` |
| Sender | the platform's sender (`config.mail.from`, e.g. `notifications@mail.<domain>`): the MTA refuses a sender whose domain has no key for the pool (`550 5.7.1`) |

Then **Test** with an address of your own and **Activate**. The admin API
does the same with an `IAM_OWNER` token: the chart's machine user
`iam-admin`, whose PAT Zitadel's first start writes to the Secret
`zitadel/iam-admin-pat` (the chart's default
`FirstInstance.Org.Machine`), or the service user's from step 7.5
(`ZITADEL_SERVICE_TOKEN` in `weldsuite-env`). `POST /admin/v1/email/smtp` with
`senderAddress`, `senderName`, `tls`, `host`, `user` and `password`, then
`POST /admin/v1/email/smtp/_test` with the same settings, `id` and
`receiverAddress`, and `POST /admin/v1/email/<id>/_activate`. (Zitadel v4.19
answers `/admin/v1/email/smtp/<id>/_test` with "not implemented".)

Zitadel keeps the provider and its copy of the password in its own database,
not in the chart's values: set it again after rotating
`MTA_SUBMISSION_PASSWORD_SYSTEM`, with `PUT /admin/v1/email/smtp/<id>/password`
(or the console's password field alone). Don't send the password in the same
update as the other settings: v4.19's projection then sets the column twice
("multiple assignments to same column password") and holds back every later
change, the activation included, until it gives up on that event after five
failures. Both senders' mail counts against the system
address's warm-up cap (step 4), and a code that waits a day in the queue is
no use: make `system` a soft pool while its volume can pass the cap (step
4, "Time-critical mail"), and don't send a large batch of invitations in the
first week.

### Inbound: Haraka

`mx_node_port = 30025` in `terraform.tfvars` makes the ingress load balancer
pass port 25 to Haraka's NodePort with the PROXY protocol; `mx.<domain>`
points at the load balancer, so cert-manager's HTTP-01 issues Haraka's
certificate through Traefik. It needs the mail bucket
(`FILES_BUCKET_MAIL`, created next to the private one, same keys) and
`MAIL_INBOUND_SECRET` in `weldsuite-env`. A WeldMail domain's MX is
`mx.<domain>`.

## WeldHost DNS

WeldHost keeps its customers' zones in Hetzner's Cloud DNS (ADR HOST-008).
Customers point their domains at branded nameservers, `ns1.weldhost.com` to
`ns3.weldhost.com`, which are glue for Hetzner's three nameservers.

1. **A Hetzner project for the zones only.** A Cloud API token reaches every
   resource in its project, so keep customer zones out of the cluster's
   project. Create a project (e.g. `weldhost-dns`), then a **Read & Write** API
   token in it (Security → API tokens).
2. **The token** goes into `weldsuite-env` as `HETZNER_DNS_API_TOKEN`. On EU
   that is the deploy repo's SOPS file.
3. **The chart:**

   ```yaml
   config:
     host:
       nameservers: [ns1.weldhost.com, ns2.weldhost.com, ns3.weldhost.com]
   ```

4. **Glue at weldhost.com's registrar.** Register each name as a host
   (child nameserver) with the addresses of the Hetzner nameserver it stands
   for. Check the addresses first (`dig +short A hydrogen.ns.hetzner.com`,
   `… AAAA …`), because the glue has to follow them if Hetzner ever renumbers:

   | Name | Stands for | IPv4 | IPv6 |
   |---|---|---|---|
   | `ns1.weldhost.com` | `hydrogen.ns.hetzner.com` | `213.133.100.98` | `2a01:4f8:0:1::add:1098` |
   | `ns2.weldhost.com` | `oxygen.ns.hetzner.com` | `88.198.229.192` | `2a01:4f8:0:1::add:2992` |
   | `ns3.weldhost.com` | `helium.ns.hetzner.de` | `193.47.99.5` | `2001:67c:192c::add:5` |

5. **The same A and AAAA records in the weldhost.com zone**, DNS only, never
   proxied. Resolvers that re-check the glue against the zone must get the
   same addresses. On EU, weldhost.com's zone is in Hetzner's Cloud DNS (the
   cluster's project) and has them. At a provider with a wildcard or a proxy
   the names need explicit records, or `ns1.weldhost.com` resolves to
   something else and those resolvers get no answer.
6. **Check:**

   ```sh
   curl -s https://rdap.verisign.com/com/v1/nameserver/ns1.weldhost.com    # the glue: ipAddresses, v4 and v6
   dig +norec @a.gtld-servers.net <a domain on the branded names> NS      # .com hands it out, under ADDITIONAL
   dig +short ns1.weldhost.com A                                          # the zone agrees
   dig @ns1.weldhost.com SOA <a customer domain>                          # Hetzner answers through the brand
   ```

   Asking `.com` for `ns1.weldhost.com A` shows no glue: weldhost.com is
   delegated to Hetzner's own names, so `.com` refers the question to them.
   The glue only travels with a referral for a domain that uses the branded
   names.

What happens:

- Verifying an external domain's ownership makes the zone at Hetzner,
  named after the domain (`dns_zones.external_zone_id` holds the name),
  with the branded names as extra apex NS records. The wizard then shows
  the branded names as the nameservers to set at the registrar.
- Each zone carries the label `weldhost/workspace` with the workspace
  (`workspaces.id`) that proved the domain. WeldHost only reads or writes a
  zone whose label matches the caller's workspace, so a zone row pointed at
  someone else's zone gets nowhere. Don't remove or edit the label by hand; a
  zone made outside WeldHost needs it before WeldHost will touch it.
- The zone turns `active` once the registry delegates to the branded names,
  or to Hetzner's own. WeldHost reads Hetzner's delegation check, and when
  that hasn't caught up yet, the domain's NS records over DNS over HTTPS.
- Hetzner keeps its own three names in every zone's NS set and they can't be
  removed. `dig NS <domain>` lists them next to the branded ones. The
  registry, WHOIS and what customers type show only the branded names.
- Hetzner's Cloud API allows 3600 requests an hour per project, shared by
  every DNS change, sync and status poll. A record change costs three to
  five requests.

## Monitoring, alerts and logs

Three layers (`flux/infrastructure/monitoring`, `monitoring-config`,
`logging`; ADR OPS-021): Prometheus, Alertmanager and Grafana, what they
scrape, probe and alert on, and Loki with Fluent Bit. What each alert means
and what to check first: `flux/infrastructure/monitoring-config/ALERTS.md`.

1. **Settings** (`cluster-settings.yaml`): `ZITADEL_STAFF_ORG_ID`, the
   id of the Zitadel organisation whose users may open Grafana; `LOGS_S3_ENDPOINT`
   (a host name, no `https://`), `LOGS_S3_REGION` and `LOGS_BUCKET` for
   Loki. Give the bucket a lifecycle rule that deletes after 31 days (Loki
   deletes after 30) and a key limited to it.
2. **Grafana's sign-in.** In Zitadel's console, in the project of the
   organisation whose users sign in (WeldSuite's clusters: `WeldSuite Staff`,
   next to the admin console's app): a web application "Grafana" (code flow, PKCE, redirect
   `https://grafana.<domain>/login/generic_oauth`), with "User roles inside
   ID Token" and "User Info inside ID Token" on, the project's "Assert Roles on Authentication" on, and a
   role `grafana-admin` granted to whoever administers Grafana. Everyone
   else in the organisation gets Viewer; nobody outside it gets in. Tick
   "Use new Login UI" and leave its base URL empty, like the admin console's
   app ("Give every other application a login setting", section 7): without it Grafana's sign-in goes to the old
   Login V1, which refuses a security key or passkey registered on the new
   pages (`Errors.User.WebAuthN.BeginLoginFailed`, "Found no credentials for
   user" in Zitadel's log).
3. **Where alerts go.** The Secret `monitoring/alerting-receivers` holds three
   URLs by role and a token: `critical-url` (pages at any hour),
   `warning-url` (muted at night), `heartbeat-url` (pinged every minute by
   the always-firing Watchdog; a dead-man's switch such as a healthchecks.io
   check behind it alarms when the pings stop, which covers the cluster or
   its monitoring going away) and `token` (sent as a bearer token to the
   first two). For ntfy topics, `flux/scripts/ntfy-receiver-url.mjs`
   prints a URL with ntfy's message template. Any webhook works.
4. **Secrets**: `alerting-receivers`, `grafana-oidc` (the app's client id
   and secret), `grafana-admin` (the break-glass login) and `logging/loki-s3`,
   from the secrets layer's `monitoring` and `logging` components.
   `seed-secrets.mjs` puts their values in the store (`ALERT_*`,
   `GRAFANA_OIDC_*` and `LOGS_S3_*` in the environment; step 4).
5. **DNS**: `grafana.<domain>` (step 5).
6. **Layers**: `monitoring`, `monitoring-config` and `logging`, as in
   `flux/clusters/example/layers.yaml`.
7. **etcd and Talos's logs.** The Talos config (`hetzner/talos`) opens
   etcd's metrics on each control-plane node's private address and sends
   Talos's own logs to the node's Fluent Bit. Applying it to a running
   cluster restarts etcd on each control-plane node: `tofu apply
   -parallelism=1`, so they restart one at a time. Then patch the
   `monitoring` layer with the control-plane addresses:

   ```yaml
   - target:
       kind: HelmRelease
       name: kube-prometheus-stack
     patch: |
       apiVersion: helm.toolkit.fluxcd.io/v2
       kind: HelmRelease
       metadata:
         name: kube-prometheus-stack
       spec:
         values:
           kubeEtcd:
             enabled: true
             endpoints: [10.10.1.10, 10.10.1.11, 10.10.1.12]
           defaultRules:
             rules:
               etcd: true
   ```

Then, before relying on it, fire each critical alert once on purpose and
see it arrive (ALERTS.md, "Testing the alerts").

## Rate limits

Nothing sits in front of the load balancer: no CDN and no scrubbing proxy.
Hetzner filters volumetric network attacks (L3/L4) on its own network for
every server and load balancer; nothing in the cluster sets that up or can
see it. HTTP floods are the cluster's to handle, and Traefik does it with
rate limits per client address, as Middlewares in
`flux/infrastructure/controllers/values/traefik.yaml`:

| Middleware | Applies to | Per address |
|---|---|---|
| `client-ratelimit` | every request on 443 (the entry point) | 100 a second, bursts of 400 |
| `client-inflight` | every request on 443 | 400 open at once (WebSockets included) |
| `auth-ratelimit` | `auth.<domain>`: Zitadel's two Ingresses, or WeldID's | 20 a second, bursts of 200 |
| `signin-ratelimit` | `/api/sign-in` on `app.` and `api.` (`flux/apps/eu/sign-in-ingress.yaml`) | 30 a minute, bursts of 30 |

A request over a limit gets a 429; a lasting stream of them fires
`TraefikRateLimiting`. They depend on Traefik seeing the client's own
address, which the load balancer's PROXY protocol and the Service's
`externalTrafficPolicy: Local` give it: behind any other proxy, every client
would share one address's limits. IPv6 clients count by their /64. Each
Traefik pod counts on its own, so with two pods a client gets up to twice
these. The platform's API keeps its own per-workspace limit on `/v1`, and
WeldID its own on sign-in.

The limits are generous on purpose, since a whole office behind one NAT
address shares them, and so are callers that reach the cluster from a few
addresses: MCP clients run by a hosted assistant, and providers' webhooks.
If customers get 429s, raise that Middleware's numbers. What they don't stop
is a flood from thousands of addresses: that takes a scrubbing proxy in
front of the load balancer (an EU provider, to keep the edition's data in
the EU), with Traefik's `trustedIPs` and the chart's `trustedProxies` moved
to that proxy's addresses.

## Backups and restores

Every Postgres cluster archives WAL continuously and takes a nightly base
backup to the second provider (`postgres/*-backups` ObjectStores, 30 days).
Restore a cluster into a new `Cluster` with `bootstrap.recovery` from the
ObjectStore: a patch on the `configs` layer in your cluster's `layers.yaml`,
per Postgres cluster, that turns `initdb` off, recovers from the backups'
ObjectStore and `serverName`, and archives its own WAL under a new
`serverName` (or another ObjectStore), since barman refuses to archive into
a path that holds another server's WAL. For `master`:

```yaml
    - target:
        kind: Cluster
        name: master
      patch: |-
        apiVersion: postgresql.cnpg.io/v1
        kind: Cluster
        metadata:
          name: master
        spec:
          bootstrap:
            initdb: null
            recovery:
              source: previous
          externalClusters:
            - name: previous
              plugin:
                name: barman-cloud.cloudnative-pg.io
                parameters:
                  barmanObjectName: master-backups
                  serverName: master
          plugins:
            - name: barman-cloud.cloudnative-pg.io
              isWALArchiver: true
              parameters:
                barmanObjectName: master-backups
                serverName: master-2
```

This replays all the archived WAL. To stop at a moment instead (point-in-time
recovery), add a target under `recovery`; Postgres stops just before the
first transaction that committed after it:

```yaml
            recovery:
              source: previous
              recoveryTarget:
                targetTime: "2026-11-20 13:59:00+00"
```

Any moment inside the recovery window works: from the oldest base backup
still kept (30 days) until the last archived WAL, at most `archive_timeout`
(5 minutes) behind. The ObjectStore's status shows the window per
`serverName` (`kubectl -n postgres get objectstore master-backups -o
jsonpath='{.status.serverRecoveryWindow}'`).

The bootstrap only matters when the `Cluster` is created. Practise it: build
a throwaway cluster from the backups now and then, check the data, and tear
it down (WeldSuite does this monthly).

### Restoring one workspace

A tenant shard holds many workspaces, so recovering `tenants-1` to a moment
rolls all of them back. To take one workspace back, use
`flux/scripts/restore-workspace.sh`, from any machine with kubectl access to
the cluster:

```bash
S=rust/deploy/flux/scripts/restore-workspace.sh
$S list    --workspace ws_123                    # its databases and the recovery window
$S restore --workspace ws_123 --to 2026-11-20T13:59:00Z
$S swap    --workspace ws_123 --database ws_ws_123_pitr_20261120135900
$S drop    --workspace ws_123 --database ws_ws_123_pre_20261122093000
```

- `restore` recovers the workspace's shard to that time in a temporary
  `Cluster` (`<shard>-pitr-<time>`, one instance, archiving nothing), copies
  the workspace's database out of it into `ws_<id>_pitr_<time>` next to the
  live one (same owner, `PUBLIC` revoked, compared table for table), and
  deletes the temporary `Cluster`. The workspace keeps running on its live
  database: look at the copy, or copy rows back by hand if only a few
  records are missing.
- `swap` makes a copy the live database: one transaction renames the live
  database `ws_<id>_pre_<now>` and the copy `ws_<id>`, so the workspace's
  stored URL (role, name, pooler) still holds and nothing in the master
  changes. Then it runs `weldsuite migrate --tenants --only <id>` in the
  `weldsuite` Deployment, for migrations newer than the restored time. That
  workspace gets errors for a few seconds. Swapping the `_pre_` database
  back undoes it.
- `drop` drops a copy once you no longer need it; it never drops the live
  database. Copies stay until you drop them and take space on the shard.

What goes back is the tenant database only. The workspace's master rows
(members, plan, the settings kept there), its files in object storage and
anything already sent (mail, webhooks, events other modules consumed) stay
as they are.

The temporary `Cluster` copies the shard's image, storage size, resources
and node placement, so the Postgres nodes need room for one more instance of
the shard while it runs: CPU and memory as one shard instance, and free disk
for the shard's data (not just the workspace's). Recovery replays WAL from
the last nightly base backup before the target, so a target late in the day
takes longer. The copy streams through the machine the script runs on
(`pg_dump | pg_restore`); for a large workspace run it close to the cluster.
`--keep` leaves the temporary `Cluster` running, and a second restore to the
same time on the same shard reuses it.

### Logical dumps: `weldsuite backup` and `restore`

Besides the clusters' own backups, the `weldsuite` binary writes logical
dumps in WeldSuite's own format (ADR DATA-020): every table of the master
database and of each workspace's database as text, gzipped, with a manifest
of the release, each database's migration tag and every table's row count
and checksum. A dump doesn't depend on the Postgres version, so it is the
way to move an install or a workspace to another cluster; it is not a
replacement for point-in-time recovery (it is consistent per database, not
across them, and it takes as long as reading every row).

```bash
W="kubectl -n weldsuite exec deploy/weldsuite --"
$W weldsuite backup --to s3:backups               # into the private bucket, backups/backup-<UTC time>/
$W weldsuite backup --to s3:backups --list
$W weldsuite restore --from s3:backups --check     # the newest dump; --dump <id> for another
$W weldsuite workspace export acme --to s3:exports --as you@example.com --reason "to the new install"
$W weldsuite workspace import --from s3://<bucket>/exports --as you@example.com --reason "from the old install"
```

- **Before an upgrade.** The chart runs `weldsuite backup` as a
  `pre-upgrade` hook Job before the migrations (`upgrade.backup.*` values,
  target `s3:backups` by default), so a failed migration leaves a dump of
  the databases as they were. The EU values turn it off: there the clusters'
  WAL archive covers it, and a dump of every tenant would not fit the
  HelmRelease's timeout. Self-hosted installs keep it on; Helm's `--timeout`
  (default 5 minutes) then covers the backup and the migrations together, so
  give a large install more (`helm upgrade --timeout 60m`). A failed backup
  fails the upgrade before anything is migrated; `--set
  upgrade.backup.enabled=false` upgrades without one. Expire old dumps with
  a lifecycle rule on the `backups/` prefix: nothing deletes them.
- **Restore** goes into an empty install of the dump's release (installed
  as usual, migrated, no workspace yet): it refuses another release or
  migration level and an install that has a workspace. It loads the master
  database in one transaction, makes each workspace's database again on
  this install's shards, loads and migrates it, and leaves a workspace whose
  database failed or isn't in the dump `failed` with the reason.
- **Workspace export and import** move one workspace with its master rows
  and its files. The export makes the workspace read-only and waits five
  minutes (`--settle`) for every pod to see that before it reads; the import
  invites the members again by email, from the new install.
- **Keys.** A dump holds data, not keys: columns encrypted with
  `DATABASE_ENCRYPTION_KEY`(`_V2`) or `WELDPASS_ROOT_KEY` stay encrypted in
  it. Keep those keys (in the secret store) apart from the dumps: a restore
  or an import needs the same keys on the install it lands on; with other
  keys its encrypted values can't be read.

### Offsite copy

The files (the private and public buckets, WeldMail's spool, WeldPanel's
tables) live at one provider with no copy anywhere, and so do the Postgres
backups, at whichever provider `BACKUP_S3_ENDPOINT` names; if that is the
files' provider too, one provider's outage or one leaked key reaches both.
The opt-in `offsite-copy` layer (`flux/infrastructure/offsite-copy`) copies
the buckets you list to a bucket at another provider once a day: rclone in a
CronJob, each bucket in `OFFSITE_SOURCE_BUCKETS` to `OFFSITE_BUCKET/<bucket>/`,
after the nightly base backups. List the backup bucket when it is at the
files' provider, and the logs bucket if you want it. The copy is a day
behind at most: WAL archived since the last run isn't in it yet. The secret
store has backups of its own (`secret-store/README.md`).

1. **A bucket at another provider** (`OFFSITE_BUCKET`), with versioning on,
   and two keys: at the source, one that can list and read every listed
   bucket (and nothing more, where the store can limit a key); at the
   destination, one that can list, read and write `OFFSITE_BUCKET` and, in
   copy mode, not delete.
2. **Settings** (`cluster-settings.yaml`): `OFFSITE_SOURCE_S3_ENDPOINT` and
   `OFFSITE_SOURCE_S3_REGION` (the store the buckets are in, `https://…`),
   `OFFSITE_SOURCE_BUCKETS` (space-separated), `OFFSITE_S3_ENDPOINT`,
   `OFFSITE_S3_REGION` and `OFFSITE_BUCKET`. Optional: `OFFSITE_SCHEDULE`
   (cron, UTC; `0 5 * * *`), `OFFSITE_MODE` (`copy` or `sync`; `copy`) and
   `OFFSITE_RCLONE_FLAGS` (`--checksum --transfers 8 --checkers 16`).
3. **Keys** in the store's `weldsuite/offsite-copy`, which the secrets
   layer's `offsite-copy` component writes to the Secret
   `offsite-copy/offsite-copy-s3` (`source-access-key-id`,
   `source-secret-access-key`, `destination-access-key-id`,
   `destination-secret-access-key`):

   ```bash
   OFFSITE_SOURCE_S3_ACCESS_KEY_ID=… OFFSITE_SOURCE_S3_SECRET_ACCESS_KEY=… \
   OFFSITE_S3_ACCESS_KEY_ID=… OFFSITE_S3_SECRET_ACCESS_KEY=… \
     node rust/deploy/flux/scripts/seed-secrets.mjs   # SECRET_STORE_* as in step 4
   ```

4. **Layers**: `offsite-copy` in the secrets layer's `components`, and
   `offsite-copy.yaml` in the cluster's `kustomization.yaml`
   (`flux/clusters/example/offsite-copy.yaml`).
5. **The first copy by hand**, and watch it: it moves everything and can
   take more than a day; later runs move only what changed.

   ```bash
   kubectl -n offsite-copy create job --from=cronjob/offsite-copy offsite-copy-first
   kubectl -n offsite-copy logs -f job/offsite-copy-first
   ```

   `OffsiteCopyStale` warns when no run has copied every bucket for 26
   hours (`flux/infrastructure/monitoring-config/ALERTS.md`).

**Copy, never delete.** In copy mode (the default) nothing at the
destination is ever deleted: an object deleted at the source, by mistake, a
bug or someone holding the cluster's keys, stays in the copy, and the
destination key needs no right to delete. An object changed at the source
replaces its copy, which is what the destination's versioning is for. The
destination only grows, so prune it there, with lifecycle rules, which count
from the day an object reached the destination:

- the backup bucket's folder (`<backup bucket>/`): expire objects some days
  after the source's retention (30 days at the source, 45 here). WAL and
  base backups are written once, and barman deletes them at the source
  after 30 days. A lifecycle rule doesn't know whether the source still
  makes backups: if it stops, the copy's run out after 45 days too
  (`PostgresBackupStale` fires long before);
- versions an overwrite left behind (noncurrent versions): expire after 30
  days;
- no age rule on the file buckets' folders: their objects live for years,
  and the next run would copy an expired one straight back. What the source
  deleted stays in the copy until you switch to sync.

**Sync with a backup folder** (`OFFSITE_MODE: sync`): each bucket's folder
then matches the source, and what a run would delete or overwrite moves to
`OFFSITE_BUCKET/_replaced/<day>/<bucket>/` instead. A lifecycle rule that
expires `_replaced/` after N days gives N days to notice a mass deletion
before the copy loses it too. The destination key must be able to delete,
so the copy is only as safe as that key; add `--max-delete <n>` to
`OFFSITE_RCLONE_FLAGS` so that a run that would delete more than n objects
stops instead.

**What a run compares** (`OFFSITE_RCLONE_FLAGS`). `--checksum` (the
default) decides from the two listings alone, by size and the MD5 in each
object's ETag, with a HEAD only for objects uploaded in parts, whose ETag
isn't an MD5. Every run compares every object, so a copy that failed for
days catches up by itself. For buckets with millions of objects, `--max-age
72h --no-traverse` looks only at objects changed in the last three days,
without listing the destination; but a copy that fails for longer than
that misses objects for good, so keep a weekly full run too (a second
CronJob without those flags, in the layer's patches). `--fast-list` makes
fewer list requests for more memory; `--bwlimit 50M` spares the uplink.

**A Storage Box instead of a bucket.** The `storage-box` component sends the
copy to an SFTP server such as a Hetzner Storage Box, encrypted with rclone's
`crypt` before it leaves the cluster (contents; file and folder names stay
readable). A box in another location than the buckets survives the loss of
theirs, not of the Hetzner account. The component always runs in sync mode
and deletes the `_replaced/<day>/` folders older than `OFFSITE_KEEP_DAYS` (21)
itself, as SFTP has no lifecycle rules. It also adds the CronJob
`offsite-verify`, which reads the whole copy back every Sunday, decrypts it and
compares it with the originals (`OffsiteVerifyStale`).

1. Order the box in another location than the buckets, with SSH support on
   (port 23) and automatic snapshots: the cluster's key can delete the copy,
   but not the box's snapshots. What a customer deletes stays in the copy for
   `OFFSITE_KEEP_DAYS` plus as many days as the snapshots go back.
2. Settings: `OFFSITE_SOURCE_*` as above, `OFFSITE_BUCKET` (a folder on the
   box), `OFFSITE_SFTP_HOST` and `OFFSITE_SFTP_USER`; not `OFFSITE_S3_*`.
   Leave `OFFSITE_RCLONE_FLAGS` unset, or keep `--checksum` out of it: an
   encrypted copy has no checksums, so rclone would then compare sizes alone
   and miss a changed file of the same size.
3. Two Secrets in the namespace `offsite-copy`: `offsite-copy-s3` with only the
   two `source-*` keys, and `offsite-copy-sftp` with `ssh-key` (a private
   key without a passphrase, let into the box), `known_hosts` (the box's
   ED25519 key, `[<host>]:23 ssh-ed25519 …`), `crypt-password` and `crypt-salt`.
   The secrets layer's `offsite-copy` component doesn't write these. **Keep
   the password and salt outside the cluster too: without them nothing reads
   the copy.**
4. The layer as in `flux/clusters/example/offsite-copy.yaml`, with
   `components: [./storage-box]` under its `path`.

**Restoring from the copy.** From a Storage Box: rclone with a `crypt` remote
over the `sftp` one, set up as in the component's `destination.yaml`, then
`rclone copy`. From a bucket: Postgres: an ObjectStore on the copy, with the
destination's endpoint and a key that can read it, then `bootstrap.recovery`
from it as above. For `master`, a Secret with the key (`kubectl -n postgres
create secret generic offsite-s3 --from-literal=ACCESS_KEY_ID=…
--from-literal=ACCESS_SECRET_KEY=…`), and in your cluster's configs-extra:

```yaml
apiVersion: barmancloud.cnpg.io/v1
kind: ObjectStore
metadata:
  name: master-offsite
  namespace: postgres
spec:
  configuration:
    # The backups' own destinationPath, under the copy's bucket.
    destinationPath: s3://<OFFSITE_BUCKET>/<BACKUP_S3_BUCKET>/master
    endpointURL: <OFFSITE_S3_ENDPOINT>
    s3Credentials:
      accessKeyId: { name: offsite-s3, key: ACCESS_KEY_ID }
      secretAccessKey: { name: offsite-s3, key: ACCESS_SECRET_KEY }
    wal:
      compression: gzip
    data:
      compression: gzip
```

with `barmanObjectName: master-offsite` and `serverName: master` in the
patch's `externalClusters` above; it keeps archiving to `master-backups`
under a new `serverName`. Files: rclone back, from any machine, with the
destination key and one that can write where the files go (the original
buckets, or new ones at any provider that `FILES_S3_ENDPOINT` and the
`FILES_BUCKET_*` settings then name):

```bash
export RCLONE_CONFIG_OFFSITE_TYPE=s3 RCLONE_CONFIG_OFFSITE_PROVIDER=Other \
  RCLONE_CONFIG_OFFSITE_ENDPOINT=<OFFSITE_S3_ENDPOINT> RCLONE_CONFIG_OFFSITE_REGION=<OFFSITE_S3_REGION> \
  RCLONE_CONFIG_OFFSITE_ACCESS_KEY_ID=… RCLONE_CONFIG_OFFSITE_SECRET_ACCESS_KEY=…
export RCLONE_CONFIG_FILES_TYPE=s3 RCLONE_CONFIG_FILES_PROVIDER=Other \
  RCLONE_CONFIG_FILES_ENDPOINT=<FILES_S3_ENDPOINT> RCLONE_CONFIG_FILES_REGION=<FILES_S3_REGION> \
  RCLONE_CONFIG_FILES_ACCESS_KEY_ID=… RCLONE_CONFIG_FILES_SECRET_ACCESS_KEY=…
rclone copy offsite:<OFFSITE_BUCKET>/<bucket> files:<bucket> --checksum --transfers 16
```

To take the buckets back as they were before a bad night (objects
overwritten at the source, and so in the copy), also set
`RCLONE_CONFIG_OFFSITE_VERSION_AT="2026-11-20 03:00:00"`: rclone then reads
the copy's versions as of that time (on that remote only; it makes the remote
read-only, so never as a global `--s3-version-at`). In sync mode, older
objects are also in `_replaced/<day>/`.

## Cost

Estimates at Hetzner list prices: the default topology ≈ €310/month, ten
times its load ≈ €1,300/month.

LiveKit adds no servers at launch: it runs on two of the general workers. If
those two need more CPU, making them `cpx42` instead of `cpx32` costs about
€70/month more. Traffic stays within what the servers include (20 TB a month
each): a participant in a video call sends out about 9 MB a minute, so half a
million participant-minutes a month is about 4.5 TB.

Mail adds a small server per mail node (`cpx22` by default, one per pool to
start) and a primary IPv4 each; Haraka and the MTA's database run on what is
already there.

## Not yet: what's missing before production

Be clear about this before anyone signs a contract:

- **Modules.** The Rust backend serves what is marked ported
  (`RUST_PORTED_MODULES` in `packages/core/api-modules`): the core platform
  (team and settings, files and drive, search, custom objects, WeldApps,
  notifications, audit logs, API keys, credits, onboarding), WeldKnow,
  WeldSign, WeldPass, the calendar, CRM, Flow, Mail, Chat, Desk, Stash, Ads,
  Social, Data, HR, Call (on Telnyx), Host, Meet, Reach, Books,
  Docs, Panel, Sheets and Connect. Also external-api's `/v1` (not yet its
  mail, custom-object and WeldReach groups), the MCP server at
  `https://mcp.<domain>/mcp`, and the
  integration workers' webhooks and jobs. Not WeldAgent: there is no AI on
  this edition until there is an EU AI provider (ADR AI-011), and the other
  modules' AI features are listed unavailable. Docs and Sheets need the
  collab-rooms sidecar (`collabRooms`, ADR OPS-016). `/config.json` lists
  the offered modules, and the platform hides the rest (work package 4.F3).
- **Sign-in.** The server verifies Zitadel's tokens (`AUTH_PROVIDER=oidc`,
  step 7) and the platform signs in through Zitadel with its auth facade
  (OIDC with PKCE, from `/config.json`), on WeldSuite's own sign-in screens
  once step 7.7 is done. Invitations and member changes go
  through the Zitadel identity adapter; the identity sync (above) catches up
  on changes made in Zitadel within about a minute. No SAML connections
  (`sso-connections` is listed as unavailable).
- **Workspace lifecycle.** Signup, onboarding, provisioning, the identity
  sync and the deletion sweeps run (above). Not on this cluster: sample
  data and the default helpdesk workflows (their seeders aren't ported), the
  WeldMail domain of a new workspace, Stripe, and a reseller's entry point
  (partner onboarding runs on Global; only the provisioning job knows a
  partner workspace).
- **Frontends.** The server serves the platform SPA from its image at
  `app.<domain>` (it reads
  `/config.json` and calls the API on its own origin). The sign portal runs
  at `sign.<domain>` and calls the server's `/public/sign-portal/*` with the
  shared `SIGN_PORTAL_SECRET` (ADR FE-017); the server needs
  `SIGN_SESSION_SECRET` for signer sessions. `/config.json` carries the
  public settings in `config.publicEnv` (Mapbox, the portal URLs) and lists
  the `unavailableFeatures` the platform hides (billing, credit top-up,
  paid apps, the desktop app's Clerk sign-in ticket, analytics, the search
  reindex; the desktop app signs in through the browser instead, step 7
  item 2c). Not here yet:
  the help center and a CDN (Bunny.net) in front of `app.<domain>`.
- **Billing.** Plans and seats through Mollie (ADR BILL-014,
  `rust/README.md`, "Plan billing"), off until configured. To turn it on:
  a Mollie profile with recurring payments, cards and iDEAL (SEPA Direct
  Debit needs Mollie's approval); WeldSuite B.V.'s own workspace on this
  cluster with WeldBooks set up (the legal entity, its address, VAT number
  and invoice numbering); then `MOLLIE_API_KEY` in `weldsuite-env`,
  `config.billing` in the cluster values (`provider: mollie`,
  `issuerWorkspaceId` its `workspaces.id`), `cron.jobs.billing-renewals`
  enabled, and the paid `plans` rows priced in EUR (the admin console's Plans page)
  with `included_users = 0`. Mollie must reach
  `https://app.<domain>/api/webhooks/mollie`. Staff work:
  `weldsuite admin billing …`.
- **Other EU services** in the design: mail goes out through the cluster's
  own MTA (`mta`, ADR MAIL-011), system mail (`SMTP_URL`) and customer mail
  (`MAIL_SMTP_URL`) from separate IP pools, and comes in through the Haraka
  MX for WeldMail mailboxes and WeldReach replies (`mailInbound`, ADR
  MAIL-010), whose image the "Rust images" workflow publishes with the
  others; the EU values turn both on ("Mail" above). Neither sends a byte
  before the port 25 unblock, the DNS records and the warm-up. Not yet: IPv6
  sending, DANE, a queue admin UI. WeldMeet
  and WeldChat calls run on the in-cluster LiveKit (`config.video`, ADR
  MEET-007; "Video" above), without recording and transcripts. The
  semantic search index embeds on Mistral through `config.ai` ("AI (Mistral)"
  above).
- **Operations** (P5): the EU registry and signed images (5.4), observability
  and alerting (5.5), the drill runner (5.6), DNS failover between locations,
  object storage replication (the opt-in offsite copy, "Backups and
  restores", is a daily copy, not a replica to fail over to), HA for Valkey
  (Sentinel or replicas) and a three-node Restate cluster.
