variable "hcloud_token" {
  description = "Hetzner Cloud API token (read/write) of the project the cluster lives in."
  type        = string
  sensitive   = true
}

variable "cluster_name" {
  description = "Name of the cluster; prefixes every resource. The drill uses its own (weldsuite-drill)."
  type        = string
  default     = "weldsuite-eu"

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{2,30}$", var.cluster_name))
    error_message = "cluster_name: lowercase letters, digits and dashes, 3-31 characters."
  }
}

variable "domain" {
  description = "Base domain. The API is api.<domain>, sign-in auth.<domain>, the signer portal sign.<domain>."
  type        = string
}

variable "api_hostname" {
  description = "Hostname of the Kubernetes API in the kubeconfig. Empty: the API load balancer's IPv4."
  type        = string
  default     = ""
}

variable "talos_version" {
  description = "Talos release of the image and the machine configs."
  type        = string
  default     = "v1.14.3"
}

variable "kubernetes_version" {
  description = "Kubernetes version; empty uses the Talos release's default."
  type        = string
  default     = ""
}

variable "talos_image_selector" {
  description = "Label selector of the Talos snapshot made by scripts/upload-talos-image.sh."
  type        = string
  default     = "os=talos"
}

variable "network_zone" {
  description = "Hetzner network zone holding every location below."
  type        = string
  default     = "eu-central"
}

variable "network_cidr" {
  description = "Private network of the cluster. Nodes talk to each other, the load balancers and etcd over it."
  type        = string
  default     = "10.10.0.0/16"
}

variable "nodes_subnet_cidr" {
  type    = string
  default = "10.10.1.0/24"
}

variable "vswitch_id" {
  description = "ID of a Robot vSwitch to couple to the private network, so dedicated servers (or their VMs) on it join the cluster's network. Null: no coupling."
  type        = number
  default     = null
}

variable "vswitch_subnet_cidr" {
  description = "The vSwitch's side of the private network, inside network_cidr and apart from nodes_subnet_cidr. Hetzner takes its first address as the gateway to the cloud servers."
  type        = string
  default     = "10.10.2.0/24"
}

variable "pod_cidr" {
  type    = string
  default = "10.244.0.0/16"
}

variable "service_cidr" {
  type    = string
  default = "10.96.0.0/12"
}

variable "control_plane_locations" {
  description = "One control-plane node per entry. Two main locations and a Helsinki tie-breaker keep etcd quorum when one location fails."
  type        = list(string)
  default     = ["fsn1", "nbg1", "hel1"]

  validation {
    condition     = (length(var.control_plane_locations) + length([for node in values(var.external_nodes) : node if node.role == "controlplane"])) % 2 == 1
    error_message = "Use an odd number of control-plane nodes (etcd quorum), counting the control planes in external_nodes."
  }
}

variable "control_plane_type" {
  description = "Server type of the control-plane nodes. The drill falls back to control_plane_type_fallbacks when it is not available."
  type        = string
  default     = "cpx22"
}

variable "worker_locations" {
  description = "Locations of the general workers, round robin. Every stateless role runs at least two replicas in two locations."
  type        = list(string)
  default     = ["fsn1", "nbg1"]
}

variable "worker_count" {
  description = "General workers. 0 runs every workload on the control plane, ingress included: a small test cluster, not production."
  type        = number
  default     = 3

  validation {
    condition     = var.worker_count >= 0
    error_message = "worker_count can't be negative."
  }
}

variable "worker_type" {
  type    = string
  default = "cpx32"
}

variable "livekit_worker_count" {
  description = "General workers that also run LiveKit, WeldMeet's and WeldChat's media server, counted from worker-1, so the default two sit in both locations. They get the node.weldsuite.org/livekit label and the livekit firewall (WebRTC and TURN ports). 0, with no livekit_control_planes either: no video."
  type        = number
  default     = 2

  validation {
    condition     = var.livekit_worker_count >= 0 && var.livekit_worker_count <= var.worker_count
    error_message = "livekit_worker_count: between 0 and worker_count."
  }
}

# LiveKit on control-plane nodes, for a cluster without general workers,
# where the control planes take the workloads (as mail_pool_nodes does for
# mail): no extra server, at the price of sharing the node with etcd and the
# Kubernetes API.
variable "livekit_control_planes" {
  description = "Control-plane nodes that also run LiveKit (cp-1, cp-2), on a cluster without general workers (worker_count = 0). They get the node.weldsuite.org/livekit label and the livekit firewall, like the LiveKit workers. Where there are general workers, use livekit_worker_count: the control-plane nodes are tainted then. Empty: none."
  type        = list(string)
  default     = []

  validation {
    condition     = alltrue([for node in var.livekit_control_planes : can(regex("^cp-[0-9]+$", node))])
    error_message = "livekit_control_planes: control-plane node keys (cp-1, cp-2)."
  }

  validation {
    condition     = length(distinct(var.livekit_control_planes)) == length(var.livekit_control_planes)
    error_message = "livekit_control_planes: each node once."
  }
}

# Phone calls on LiveKit SIP (the telephony layer, opt-in) beside LiveKit:
# the carrier's networks its SIP and call audio ports open to, on the LiveKit
# nodes (the livekit firewall, network.tf). DIDWW publishes its SIP and media
# addresses; take them from its documentation, not from memory.
variable "sip_carrier_source_cidrs" {
  description = "The carrier's SIP signalling and media networks (DIDWW publishes them), IPv4 or IPv6 CIDRs, for both directions: where its inbound INVITEs come from, where outbound calls go and where its media servers send audio from. LiveKit SIP's ports on the LiveKit nodes (UDP/TCP 5060, TCP 5061, UDP 10000-20000) open to these only. Empty: no SIP rules, so no phone calls. Customers' own phone systems come later and will need the signalling port open more widely."
  type        = list(string)
  default     = []

  validation {
    condition     = alltrue([for cidr in var.sip_carrier_source_cidrs : can(cidrhost(cidr, 0))])
    error_message = "sip_carrier_source_cidrs: CIDRs, such as 203.0.113.0/24 or 2001:db8::/32."
  }
}

# The MTA's IP pools (weldsuite-documentation/plans/eu-mail-service.md): `system` for the
# platform's own mail, `customer` for what people write. Each pool is its own
# servers, each with a primary IPv4 that outlives the server and its reverse
# DNS, round robin over the pool's locations. Private addresses: 10 per pool
# from .60, pools in name order, so a new pool whose name sorts before an
# existing one moves that one's addresses; name it to sort last.
variable "mail_pools" {
  description = "Mail node pools: pool name => { count, type, locations }. Nodes are mail<n>-<pool>.<domain>, labelled weldsuite.org/mail-pool=<pool> and tainted weldsuite.org/mail. Empty: no mail nodes."
  type = map(object({
    count     = number
    type      = optional(string, "cpx22")
    locations = list(string)
  }))
  default = {}

  validation {
    condition     = length(var.mail_pools) <= 4
    error_message = "mail_pools: at most 4 pools (private addresses .60-.99)."
  }

  validation {
    condition = alltrue([
      for name, pool in var.mail_pools :
      can(regex("^[a-z][a-z0-9]{0,15}$", name)) && pool.count >= 0 && pool.count <= 10 && length(pool.locations) > 0
    ])
    error_message = "mail_pools: names are lowercase letters and digits (they become MTA_SUBMISSION_PASSWORD_<POOL>), 0-10 nodes per pool, at least one location."
  }
}

# A pool can also send from a node the cluster already has, instead of a
# dedicated mail server: no extra server or address, at the price of sharing
# the node (and its address) with the node's other workloads.
variable "mail_pool_nodes" {
  description = "Mail pools on existing cluster nodes: pool name => node key (worker-1, or cp-2 on a cluster without general workers). The node sends from its own public IPv4, which gets the PTR mail1-<pool>.<domain>, the mail firewall (inbound 25) and the weldsuite.org/mail-pool label, but no taint, so its other workloads stay. Only untainted nodes: the MTA's DaemonSet tolerates the mail taint alone, so not the Postgres nodes, nor control-plane nodes while worker_count > 0. A pool is in mail_pools or here, not both. Empty: none."
  type        = map(string)
  default     = {}

  validation {
    condition = alltrue([
      for pool, node in var.mail_pool_nodes :
      can(regex("^[a-z][a-z0-9]{0,15}$", pool)) && can(regex("^(cp|worker)-[0-9]+$", node))
    ])
    error_message = "mail_pool_nodes: pool names are lowercase letters and digits; nodes are general workers (worker-1) or, on a cluster without them, control-plane nodes (cp-2). Not the Postgres nodes: they are tainted, and the MTA can't run there."
  }

  validation {
    condition     = length(distinct(values(var.mail_pool_nodes))) == length(var.mail_pool_nodes)
    error_message = "mail_pool_nodes: one pool per node (each pool needs its own address)."
  }
}

variable "postgres_locations" {
  description = "CloudNativePG nodes, one per entry: primary and synchronous replica in different locations."
  type        = list(string)
  default     = ["fsn1", "nbg1"]
}

variable "postgres_type" {
  description = "Server type of the Postgres pool: dedicated vCPU with local NVMe (CCX), so storage never depends on Cloud Volumes."
  type        = string
  default     = "ccx23"
}

variable "admin_cidrs" {
  description = "Addresses allowed to reach the Kubernetes (6443) and Talos (50000) APIs. Keep it to the operators and the drill runner."
  type        = list(string)
}

variable "ingress_lb_type" {
  type    = string
  default = "lb11"
}

variable "api_lb_type" {
  type    = string
  default = "lb11"
}

# A load balancer's address is in DNS and every kubeconfig and talosconfig, and
# changing its location replaces it. These keep one where it is when the nodes
# move to another location.
variable "api_lb_location" {
  description = "Location of the API load balancer. Empty: the first control-plane location."
  type        = string
  default     = ""
}

variable "ingress_lb_location" {
  description = "Location of the ingress load balancer. Empty: the first worker location."
  type        = string
  default     = ""
}

variable "ingress_node_ports" {
  description = "NodePorts of the ingress controller's HTTP and HTTPS ports (Traefik in rust/deploy/flux)."
  type = object({
    http  = number
    https = number
  })
  default = {
    http  = 30080
    https = 30443
  }
}

variable "mx_node_port" {
  description = "NodePort of WeldMail's MX (Haraka, the chart's mailInbound with service type NodePort). Set: the ingress load balancer also forwards port 25 there, with the PROXY protocol, and mx.<domain> joins dns_records. 0: no MX."
  type        = number
  default     = 0

  validation {
    condition     = var.mx_node_port == 0 || (var.mx_node_port >= 30000 && var.mx_node_port <= 32767)
    error_message = "mx_node_port: 0, or a NodePort (30000-32767)."
  }
}

variable "ingress_health_check" {
  description = "An HTTP check that decides which targets of the ingress load balancer take HTTP and HTTPS: the load balancer asks for path on this NodePort of each target and counts a 2xx as healthy. For a gate that opens one site at a time, and answers 2xx only on a node of the open site where a ready Traefik pod runs (README, \"A gate for the health checks\"). The MX's port 25 keeps its TCP check on mx_node_port. null: HTTP and HTTPS check their own NodePorts over TCP."
  type = object({
    port = number
    path = optional(string, "/")
  })
  default = null

  validation {
    condition     = var.ingress_health_check == null || (try(var.ingress_health_check.port, 0) >= 30000 && try(var.ingress_health_check.port, 0) <= 32767)
    error_message = "ingress_health_check.port: a NodePort (30000-32767)."
  }

  validation {
    condition     = var.ingress_health_check == null || startswith(try(var.ingress_health_check.path, "/"), "/")
    error_message = "ingress_health_check.path starts with /."
  }
}

variable "labels" {
  description = "Extra labels on every resource."
  type        = map(string)
  default     = {}
}

# Machines that join the cluster without this module creating them: VMs on a
# dedicated server coupled through a vSwitch (vswitch_id), or a bare-metal
# server. The module renders their machine configs and targets them from the
# load balancers by private IP; whoever creates the machine hands it its
# config (external_machine_configs) and its network (config_patches). The
# Hetzner firewalls don't reach them: their own host's firewall does.
variable "external_nodes" {
  description = <<-EOT
    Nodes this module doesn't create: node key => {
      role: controlplane or worker;
      ip: its private IPv4, inside network_cidr but not nodes_subnet_cidr (on a vSwitch, inside vswitch_subnet_cidr);
      location: its topology zone (fsn1, hel1), and where the API load balancer goes if no cloud control plane decides it;
      pool: control-plane, general, postgres or mail (default: control-plane for a control plane, general for a worker);
      livekit: runs LiveKit (the node.weldsuite.org/livekit label);
      mail: the mail pool it sends for (the weldsuite.org/mail-pool label; pool = mail also taints it like a dedicated mail node);
      public_ipv4 and public_name: the address it sends mail (or LiveKit) from and the name its PTR carries, for mail_nodes, mail_dns_records and livekit_ipv4 (default name: <key>.<domain>); two nodes may share an address that moves between servers (a failover IP: a node and its cold standby on the other server, only one of them running), with the same mail, public_name and livekit;
      ingress: target it from the ingress load balancer (default: general workers, and control planes while no worker takes ingress; false on a general worker keeps ingress on the control planes while it joins);
      config_patches: more Talos config documents, such as its network (LinkConfig).
    }
    The key becomes the hostname <cluster_name>-<key>. Empty: none.
  EOT
  type = map(object({
    role           = string
    ip             = string
    location       = string
    pool           = optional(string)
    livekit        = optional(bool, false)
    mail           = optional(string, "")
    public_ipv4    = optional(string, "")
    public_name    = optional(string, "")
    ingress        = optional(bool)
    config_patches = optional(list(string), [])
  }))
  default = {}

  validation {
    condition = alltrue([
      for key, node in var.external_nodes :
      can(regex("^[a-z][a-z0-9-]{0,30}$", key)) && !can(regex("^(cp|worker|pg)-[0-9]+$", key)) && !can(regex("^mail-[a-z0-9]+-[0-9]+$", key))
    ])
    error_message = "external_nodes: keys are lowercase letters, digits and dashes (up to 31), and not shaped like the module's own node names (cp-N, worker-N, pg-N, mail-<pool>-N)."
  }

  validation {
    condition     = alltrue([for node in values(var.external_nodes) : contains(["controlplane", "worker"], node.role)])
    error_message = "external_nodes: role is controlplane or worker."
  }

  validation {
    condition = alltrue([
      for node in values(var.external_nodes) :
      can(cidrhost("${node.ip}/32", 0)) && cidrcontains(var.network_cidr, node.ip) && !cidrcontains(var.nodes_subnet_cidr, node.ip)
    ])
    error_message = "external_nodes: ip is an IPv4 address inside network_cidr and outside nodes_subnet_cidr (the cloud servers' subnet)."
  }

  validation {
    condition     = length(distinct([for node in values(var.external_nodes) : node.ip])) == length(var.external_nodes)
    error_message = "external_nodes: each node needs its own ip."
  }

  validation {
    condition = alltrue([
      for node in values(var.external_nodes) :
      node.pool == null || contains(["control-plane", "general", "postgres", "mail"], coalesce(node.pool, "general"))
    ])
    error_message = "external_nodes: pool is control-plane, general, postgres or mail."
  }

  validation {
    condition = alltrue([
      for node in values(var.external_nodes) :
      node.mail == "" ? node.pool != "mail" : can(regex("^[a-z][a-z0-9]{0,15}$", node.mail)) && node.role == "worker" && node.public_ipv4 != ""
    ])
    error_message = "external_nodes: a node with mail is a worker with public_ipv4 (the address it sends from), and the pool name is lowercase letters and digits; pool = mail needs mail."
  }

  # LiveKit's pods tolerate neither the Postgres nor the mail taint.
  validation {
    condition     = alltrue([for node in values(var.external_nodes) : !node.livekit || !contains(["postgres", "mail"], coalesce(node.pool, "general"))])
    error_message = "external_nodes: a livekit node can't be in the postgres or mail pool, whose taints keep LiveKit's pods off it."
  }

  validation {
    condition     = alltrue([for node in values(var.external_nodes) : node.public_ipv4 == "" || can(cidrhost("${node.public_ipv4}/32", 0))])
    error_message = "external_nodes: public_ipv4 is an IPv4 address."
  }

  # One address has one PTR and one job: nodes that share it (a failover IP,
  # routed to whichever server runs the node) are copies of one node.
  validation {
    condition = alltrue(flatten([
      for a in values(var.external_nodes) : [
        for b in values(var.external_nodes) :
        a.public_ipv4 == "" || a.public_ipv4 != b.public_ipv4 || (a.mail == b.mail && a.public_name == b.public_name && a.livekit == b.livekit)
      ]
    ]))
    error_message = "external_nodes: nodes that share a public_ipv4 (a node and its standby behind a failover IP) need the same mail, public_name and livekit."
  }
}

variable "control_planes_schedulable" {
  description = "Whether workloads run on the control-plane nodes. Null: only on a cluster without general workers (worker_count = 0), as before. True keeps them schedulable while workers join (external_nodes, say), so LiveKit or a mail pool on a control plane can stay until it moves; false taints them."
  type        = bool
  default     = null
}

# Hetzner gives the cloud servers' private interface an MTU of 1450, and a
# vSwitch carries 1400. Flannel's VXLAN takes 50 bytes off the interface's
# MTU, so a cloud node would send 1450-byte packets that don't fit the
# vSwitch to nodes behind it. This sets every cloud node's private interface
# (eth1 on Hetzner's Talos servers) instead; the external nodes set theirs in
# their own config_patches.
variable "private_mtu" {
  description = "MTU of the cloud nodes' private interface (eth1). Null: Hetzner's 1450. Set 1400 when nodes join over a vSwitch (vswitch_id, external_nodes). A running node keeps its config until it is applied with talosctl, one node at a time (README.md)."
  type        = number
  default     = null

  validation {
    condition     = var.private_mtu == null || (coalesce(var.private_mtu, 1400) >= 1280 && coalesce(var.private_mtu, 1400) <= 1450)
    error_message = "private_mtu: 1280-1450, or null."
  }
}
