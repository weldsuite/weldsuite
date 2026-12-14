# Nodes the module doesn't create (variables.tf, external_nodes): VMs on a
# dedicated server behind a vSwitch, or bare-metal servers. They get machine
# configs like the cloud nodes (talos.tf) and sit behind the load balancers as
# IP targets on their private address, which Hetzner allows for a dedicated
# server in the load balancer's network, inside its vSwitch subnet.

locals {
  # A worker that takes ingress moves it off the control planes, cloud and
  # external (loadbalancer.tf): a cloud worker (worker_count), or a general
  # external worker unless its ingress is false. That exception lets workers
  # join a running cluster while ingress stays where its controller runs,
  # and move it with one change later.
  has_ingress_workers = length(local.workers) > 0 || anytrue([
    for node in values(var.external_nodes) : node.role == "worker" && coalesce(node.pool, "general") == "general" && node.ingress != false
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
        node.role == "worker" ? coalesce(node.pool, "general") == "general" : !local.has_ingress_workers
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

  lifecycle {
    # As for livekit_control_planes (network.tf): a tainted control plane
    # would be in livekit_ipv4, and the carrier's trunk with it, without
    # LiveKit's pods ever running there.
    precondition {
      condition     = !each.value.livekit || local.control_planes_schedulable
      error_message = "external_nodes: ${each.key} is a control plane with livekit, but the control planes are tainted (the cluster has workers and control_planes_schedulable isn't true), so LiveKit can't run there; put livekit on a worker, or set control_planes_schedulable while LiveKit moves."
    }
  }
}

resource "hcloud_load_balancer_target" "ingress_external" {
  for_each = local.external_ingress

  load_balancer_id = hcloud_load_balancer.ingress.id
  type             = "ip"
  ip               = each.value.ip

  depends_on = [hcloud_load_balancer_network.ingress, hcloud_network_subnet.vswitch]
}
