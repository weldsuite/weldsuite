locals {
  api_endpoint     = var.api_hostname != "" ? var.api_hostname : hcloud_load_balancer.api.ipv4
  cluster_endpoint = "https://${local.api_endpoint}:6443"

  # etcd is bootstrapped on cp-1, or on the first external control plane when
  # the module creates none.
  all_control_planes = merge(local.control_planes, local.external_control_planes)
  first_cp           = length(local.control_planes) > 0 ? "cp-1" : sort(keys(local.external_control_planes))[0]

  # Without control_planes_schedulable the control planes take workloads only
  # while the cluster has no general workers of its own (worker_count = 0).
  control_planes_schedulable = var.control_planes_schedulable != null ? var.control_planes_schedulable : length(local.workers) == 0

  # Every node with a machine config, in one shape: the module's servers
  # (with the private_mtu patch) and the external nodes (with their own
  # patches). A node's kubelet and etcd addresses are picked from its subnet:
  # the cloud subnet, or an external node's own address.
  machine_nodes = merge(
    {
      for key, node in local.all_nodes : key => {
        role     = node.role
        ip       = node.ip
        location = node.location
        pool     = node.pool
        livekit  = node.livekit
        mail     = node.mail
        subnet   = var.nodes_subnet_cidr
        patches = var.private_mtu == null ? [] : [
          yamlencode({
            apiVersion = "v1alpha1"
            kind       = "LinkConfig"
            name       = "eth1"
            mtu        = var.private_mtu
          }),
          # Talos runs its default DHCP only on links the config doesn't name,
          # and Hetzner hands out the private address by DHCP: without this,
          # the LinkConfig leaves eth1 with no address.
          yamlencode({
            apiVersion = "v1alpha1"
            kind       = "DHCPv4Config"
            name       = "eth1"
          }),
        ]
      }
    },
    {
      for key, node in local.external_nodes : key => {
        role     = node.role
        ip       = node.ip
        location = node.location
        pool     = node.pool
        livekit  = node.livekit
        mail     = node.mail
        subnet   = "${node.ip}/32"
        patches  = node.config_patches
      }
    },
  )
}

resource "talos_machine_secrets" "cluster" {
  talos_version = var.talos_version
}

# One machine config per node: the role's base config plus the node's
# location as its topology zone, so CloudNativePG, NATS and the API spread
# across locations (topology.kubernetes.io/zone), and the pool labels and
# taints.
data "talos_machine_configuration" "node" {
  for_each = local.machine_nodes

  cluster_name       = var.cluster_name
  cluster_endpoint   = local.cluster_endpoint
  machine_type       = each.value.role
  machine_secrets    = talos_machine_secrets.cluster.machine_secrets
  talos_version      = var.talos_version
  kubernetes_version = var.kubernetes_version != "" ? var.kubernetes_version : null
  docs               = false
  examples           = false

  config_patches = concat(
    [
      templatefile("${path.module}/talos/common.yaml.tftpl", {
        hostname     = "${var.cluster_name}-${each.key}"
        location     = each.value.location
        region       = var.network_zone
        pool         = each.value.pool
        livekit      = each.value.livekit
        mail_pool    = each.value.mail
        nodes_subnet = each.value.subnet
        pod_cidr     = var.pod_cidr
        service_cidr = var.service_cidr
      }),
    ],
    each.value.role == "controlplane" ? [
      templatefile("${path.module}/talos/controlplane.yaml.tftpl", {
        cert_sans        = compact([hcloud_load_balancer.api.ipv4, local.api_lb_private_ip, var.api_hostname])
        node_ip          = each.value.ip
        nodes_subnet     = each.value.subnet
        private_gateway  = cidrhost(var.network_cidr, 1)
        allow_scheduling = local.control_planes_schedulable
      }),
    ] : [],
    each.value.pool == "postgres" ? [file("${path.module}/talos/postgres.yaml")] : [],
    each.value.mail != "" ? [file("${path.module}/talos/mail.yaml")] : [],
    each.value.pool == "mail" ? [file("${path.module}/talos/mail-dedicated.yaml")] : [],
    each.value.patches,
  )
}

# talosctl, the bootstrap and the kubeconfig go through the API load balancer,
# which reaches the control plane over the private network; nodes are named by
# their private address. A node's own public address only answers
# admin_cidrs, and the Hetzner firewall can see an operator's traffic from
# another address than the operator does (the first apply's bootstrap timed
# out that way).
data "talos_client_configuration" "cluster" {
  cluster_name         = var.cluster_name
  client_configuration = talos_machine_secrets.cluster.client_configuration
  endpoints            = [local.api_endpoint]
  nodes                = [for node in local.all_control_planes : node.ip]
}

# etcd is bootstrapped once, on the first control-plane node.
resource "talos_machine_bootstrap" "cluster" {
  endpoint             = local.api_endpoint
  node                 = local.all_control_planes[local.first_cp].ip
  client_configuration = talos_machine_secrets.cluster.client_configuration

  depends_on = [hcloud_load_balancer_target.api, hcloud_load_balancer_target.api_external]
}

resource "talos_cluster_kubeconfig" "cluster" {
  endpoint             = local.api_endpoint
  node                 = local.all_control_planes[local.first_cp].ip
  client_configuration = talos_machine_secrets.cluster.client_configuration

  depends_on = [talos_machine_bootstrap.cluster]
}
