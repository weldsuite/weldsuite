# The Talos snapshot uploaded by scripts/upload-talos-image.sh (Hetzner has
# no Talos image of its own). Not looked up for a cluster whose nodes are all
# external_nodes.
data "hcloud_image" "talos" {
  count = length(local.nodes) + length(local.mail_nodes) > 0 ? 1 : 0

  with_selector     = "${var.talos_image_selector},talos_version=${var.talos_version}"
  with_architecture = "x86"
  most_recent       = true
}

locals {
  # Fixed private addresses: 10-19 control plane, 20-39 workers, 40-59 Postgres,
  # 60-99 mail (mail.tf). On a cluster without general workers, the
  # livekit_control_planes also run LiveKit.
  control_planes = {
    for i, location in var.control_plane_locations : "cp-${i + 1}" => {
      location = location
      ip       = cidrhost(var.nodes_subnet_cidr, 10 + i)
      type     = var.control_plane_type
      role     = "controlplane"
      pool     = "control-plane"
      livekit  = contains(var.livekit_control_planes, "cp-${i + 1}")
      mail     = ""
    }
  }
  # The first livekit_worker_count workers also run LiveKit (round robin over
  # the locations, so the first two are in different ones).
  workers = {
    for i in range(var.worker_count) : "worker-${i + 1}" => {
      location = var.worker_locations[i % length(var.worker_locations)]
      ip       = cidrhost(var.nodes_subnet_cidr, 20 + i)
      type     = var.worker_type
      role     = "worker"
      pool     = "general"
      livekit  = i < var.livekit_worker_count
      mail     = ""
    }
  }
  postgres = {
    for i, location in var.postgres_locations : "pg-${i + 1}" => {
      location = location
      ip       = cidrhost(var.nodes_subnet_cidr, 40 + i)
      type     = var.postgres_type
      role     = "worker"
      pool     = "postgres"
      livekit  = false
      mail     = ""
    }
  }
  # A node that also sends a pool's mail (mail_pool_nodes) carries the pool
  # in `mail`: the mail-pool label, the port 25 setting and the mail firewall
  # follow from it, as on a dedicated mail node, without the taint.
  shared_mail = { for pool, node in var.mail_pool_nodes : node => pool }
  nodes = {
    for key, node in merge(local.control_planes, local.workers, local.postgres) :
    key => merge(node, { mail = lookup(local.shared_mail, key, node.mail) })
  }
  # Every node with a machine config: these and the mail nodes (mail.tf),
  # which are servers of their own.
  all_nodes = merge(local.nodes, local.mail_nodes)
}

resource "hcloud_server" "node" {
  for_each = local.nodes

  name               = "${var.cluster_name}-${each.key}"
  server_type        = each.value.type
  location           = each.value.location
  image              = data.hcloud_image.talos[0].id
  placement_group_id = hcloud_placement_group.spread[each.value.location].id
  firewall_ids = concat(
    [hcloud_firewall.nodes.id],
    each.value.livekit ? [hcloud_firewall.livekit.id] : [],
    each.value.mail != "" ? [hcloud_firewall.mail[0].id] : [],
  )
  # Talos reads its machine config from the Hetzner metadata service.
  user_data = data.talos_machine_configuration.node[each.key].machine_configuration

  labels = merge(local.labels, {
    role = each.value.role
    pool = each.value.pool
  })

  public_net {
    ipv4_enabled = true
    ipv6_enabled = true
  }

  network {
    network_id = hcloud_network.cluster.id
    ip         = each.value.ip
  }

  # A changed machine config is applied with talosctl (README.md), never by
  # replacing a running node; a new Talos release is an upgrade, not a rebuild.
  lifecycle {
    ignore_changes = [user_data, image]
  }

  depends_on = [hcloud_network_subnet.nodes]
}
