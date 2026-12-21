locals {
  labels = merge(var.labels, {
    cluster    = var.cluster_name
    managed-by = "opentofu"
  })

  # Every location the cluster uses: one spread placement group each, so no
  # two nodes of a location share a physical host (or, mostly, a rack).
  locations = distinct(concat(
    var.control_plane_locations, var.worker_locations, var.postgres_locations,
    flatten([for pool in values(var.mail_pools) : pool.locations]),
  ))

  # LiveKit SIP's ports on the LiveKit nodes (the livekit firewall below).
  sip_rules = [
    { description = "SIP signalling over UDP (the carrier)", protocol = "udp", port = "5060" },
    { description = "SIP signalling over TCP (the carrier)", protocol = "tcp", port = "5060" },
    { description = "SIP signalling over TLS (the carrier)", protocol = "tcp", port = "5061" },
    { description = "Call audio, RTP (the carrier's media servers)", protocol = "udp", port = "10000-20000" },
  ]
}

resource "hcloud_network" "cluster" {
  name     = var.cluster_name
  ip_range = var.network_cidr
  labels   = local.labels
}

resource "hcloud_network_subnet" "nodes" {
  network_id   = hcloud_network.cluster.id
  type         = "cloud"
  network_zone = var.network_zone
  ip_range     = var.nodes_subnet_cidr
}

# Dedicated (Robot) servers on a vSwitch join the private network through a
# subnet of type vswitch (README.md, "Dedicated servers on a vSwitch"). Their
# addresses come from vswitch_subnet_cidr, on the vSwitch's VLAN with an MTU of
# 1400, and they reach the cloud servers through the subnet's gateway.
resource "hcloud_network_subnet" "vswitch" {
  count = var.vswitch_id == null ? 0 : 1

  network_id   = hcloud_network.cluster.id
  type         = "vswitch"
  network_zone = var.network_zone
  ip_range     = var.vswitch_subnet_cidr
  vswitch_id   = var.vswitch_id

  lifecycle {
    precondition {
      condition = (
        cidrcontains(var.network_cidr, var.vswitch_subnet_cidr)
        && !cidrcontains(var.nodes_subnet_cidr, cidrhost(var.vswitch_subnet_cidr, 0))
        && !cidrcontains(var.vswitch_subnet_cidr, cidrhost(var.nodes_subnet_cidr, 0))
      )
      error_message = "vswitch_subnet_cidr (${var.vswitch_subnet_cidr}) must lie inside network_cidr (${var.network_cidr}) and not overlap nodes_subnet_cidr (${var.nodes_subnet_cidr})."
    }
  }
}

resource "hcloud_placement_group" "spread" {
  for_each = toset(local.locations)

  name   = "${var.cluster_name}-${each.key}"
  type   = "spread"
  labels = local.labels
}

# The public interface only: traffic on the private network is not filtered
# by Hetzner firewalls. Ingress arrives through the load balancer over the
# private network, so no public HTTP port is open on any node.
resource "hcloud_firewall" "nodes" {
  name   = var.cluster_name
  labels = local.labels

  rule {
    description = "Kubernetes API"
    direction   = "in"
    protocol    = "tcp"
    port        = "6443"
    source_ips  = var.admin_cidrs
  }

  rule {
    description = "Talos API"
    direction   = "in"
    protocol    = "tcp"
    port        = "50000"
    source_ips  = var.admin_cidrs
  }

  rule {
    description = "ICMP"
    direction   = "in"
    protocol    = "icmp"
    source_ips  = ["0.0.0.0/0", "::/0"]
  }
}

# The LiveKit nodes' media ports (livekit_worker_count workers or the
# livekit_control_planes), on top of the firewall above. LiveKit runs on
# their host network (rust/deploy/flux/infrastructure/video) and
# hands clients the node's own public address, so these come straight in,
# not through a load balancer. The ports match its values/livekit.yaml.
# TURN over TLS needs nothing here: clients reach it on 443 through the
# ingress load balancer and Traefik. LiveKit's HTTP port (7880) and its
# plain TURN port behind Traefik (5349) stay closed on the public side, as
# does LiveKit SIP's health port (7885). LiveKit SIP's own ports open to the
# carrier only (below).
resource "hcloud_firewall" "livekit" {
  name   = "${var.cluster_name}-livekit"
  labels = local.labels

  rule {
    description = "WebRTC media (ICE over UDP, one muxed port)"
    direction   = "in"
    protocol    = "udp"
    port        = "7882"
    source_ips  = ["0.0.0.0/0", "::/0"]
  }

  rule {
    description = "WebRTC over TCP, when a network blocks UDP"
    direction   = "in"
    protocol    = "tcp"
    port        = "7881"
    source_ips  = ["0.0.0.0/0", "::/0"]
  }

  rule {
    description = "TURN over UDP (also the clients' STUN)"
    direction   = "in"
    protocol    = "udp"
    port        = "3478"
    source_ips  = ["0.0.0.0/0", "::/0"]
  }

  # LiveKit SIP (rust/deploy/flux/infrastructure/telephony, opt-in) on the
  # same nodes: the carrier's signalling and call audio, from its networks
  # only (sip_carrier_source_cidrs; none, no rules). Both directions need
  # them: inbound calls arrive as INVITEs from the carrier's signalling
  # addresses (which may differ from the ones outbound calls go to), and its
  # media servers send audio from addresses of their own; its in-call
  # requests (a hang-up) can come after the firewall has forgotten the call.
  # The ports match livekit-sip.yaml there; 5061 waits for SIP over TLS.
  dynamic "rule" {
    for_each = length(var.sip_carrier_source_cidrs) > 0 ? local.sip_rules : []
    content {
      description = rule.value.description
      direction   = "in"
      protocol    = rule.value.protocol
      port        = rule.value.port
      source_ips  = var.sip_carrier_source_cidrs
    }
  }

  lifecycle {
    precondition {
      condition     = alltrue([for node in var.livekit_control_planes : contains(keys(local.control_planes), node)])
      error_message = "livekit_control_planes: ${join(", ", var.livekit_control_planes)} must be this cluster's control-plane nodes (${join(", ", keys(local.control_planes))})."
    }
    # Control-plane nodes are tainted unless control_planes_schedulable (by
    # default: while the cluster has general workers; talos.tf), so LiveKit's
    # pods couldn't run there.
    precondition {
      condition     = length(var.livekit_control_planes) == 0 || local.control_planes_schedulable
      error_message = "livekit_control_planes: the control-plane nodes are tainted (worker_count > 0 without control_planes_schedulable), so LiveKit can't run there; use livekit_worker_count, or set control_planes_schedulable while LiveKit moves."
    }
  }
}
