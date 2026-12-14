# Nodes the module doesn't create (variables.tf, external_nodes): VMs on a
# dedicated server behind a vSwitch, or bare-metal servers. They get machine
# configs like the cloud nodes (talos.tf) and sit behind the load balancers as
# IP targets on their private address, which Hetzner allows for a dedicated
# server in the load balancer's network, inside its vSwitch subnet.

locals {
  # A general worker anywhere moves ingress off the external control planes,
  # as worker_count does for the cloud ones (loadbalancer.tf).
  has_general_workers = length(local.workers) > 0 || anytrue([
    for node in values(var.external_nodes) : node.role == "worker" && coalesce(node.pool, "general") == "general"
  ])

  external_nodes = {
    for key, node in var.external_nodes : key => {
      role           = node.role
      ip             = node.ip
      location       = node.location
      pool           = coalesce(node.pool, node.role == "controlplane" ? "control-plane" : "general")
      livekit        = node.livekit
      mail           = node.mail
      public_ipv4    = node.public_ipv4
      public_name    = node.public_name != "" ? node.public_name : "${key}.${var.domain}"
      config_patches = node.config_patches
      ingress = node.ingress != null ? node.ingress : (
        node.role == "worker" ? coalesce(node.pool, "general") == "general" : !local.has_general_workers
      )
    }
  }

  external_control_planes = { for key, node in local.external_nodes : key => node if node.role == "controlplane" }
  external_ingress        = { for key, node in local.external_nodes : key => node if node.ingress }
}

resource "hcloud_load_balancer_target" "api_external" {
  for_each = local.external_control_planes

  load_balancer_id = hcloud_load_balancer.api.id
  type             = "ip"
  ip               = each.value.ip

  depends_on = [hcloud_load_balancer_network.api, hcloud_network_subnet.vswitch]
}

resource "hcloud_load_balancer_target" "ingress_external" {
  for_each = local.external_ingress

  load_balancer_id = hcloud_load_balancer.ingress.id
  type             = "ip"
  ip               = each.value.ip

  depends_on = [hcloud_load_balancer_network.ingress, hcloud_network_subnet.vswitch]
}
