output "kubeconfig" {
  description = "Admin kubeconfig: tofu output -raw kubeconfig > kubeconfig"
  value       = talos_cluster_kubeconfig.cluster.kubeconfig_raw
  sensitive   = true
}

output "talosconfig" {
  description = "talosctl config: tofu output -raw talosconfig > talosconfig"
  value       = data.talos_client_configuration.cluster.talos_config
  sensitive   = true
}

output "api_endpoint" {
  value = local.cluster_endpoint
}

output "ingress_ipv4" {
  description = "Point the A records of app., api., auth., sign., forms., pay., livekit. and turn.<domain> here."
  value       = hcloud_load_balancer.ingress.ipv4
}

output "ingress_ipv6" {
  value = hcloud_load_balancer.ingress.ipv6
}

# livekit. is WeldMeet's signalling (WebSocket) and turn. its TURN over TLS,
# both through Traefik; media goes to the LiveKit nodes' own addresses, which
# LiveKit tells clients itself (no record). mx. is WeldMail's MX (Haraka)
# when mx_node_port is set.
output "dns_records" {
  description = "The records to create at the EU DNS provider (README.md, step 5)."
  value = {
    for name in concat(["app", "api", "mcp", "auth", "sign", "forms", "pay", "present", "meet", "book", "admin", "widget", "grafana", "livekit", "turn", "collect", "shops"], var.mx_node_port > 0 ? ["mx"] : []) : "${name}.${var.domain}" => {
      A    = hcloud_load_balancer.ingress.ipv4
      AAAA = hcloud_load_balancer.ingress.ipv6
    }
  }
}

# Not the subnet's `gateway` attribute: for a vSwitch subnet the API reports
# the network's gateway (10.10.0.1 by default), which servers on the vSwitch
# can't use. Hetzner answers on the vSwitch subnet's first address.
output "vswitch_gateway" {
  description = "With vswitch_id: the gateway on the vSwitch's side of the private network, the first address of vswitch_subnet_cidr. Servers on the vSwitch route network_cidr through it. Null without vswitch_id."
  value       = length(hcloud_network_subnet.vswitch) == 0 ? null : cidrhost(var.vswitch_subnet_cidr, 1)
}

output "nodes" {
  value = {
    for key, node in local.nodes : key => {
      location   = node.location
      pool       = node.pool
      livekit    = node.livekit
      private_ip = node.ip
      public_ip  = hcloud_server.node[key].ipv4_address
    }
  }
}

# Where phone calls come in and go out (README.md, "Telephony: LiveKit SIP
# and DIDWW"): LiveKit SIP runs on the LiveKit nodes' host network. These are
# the servers' own addresses, so a replaced node comes back with a new one,
# and the carrier's trunks must follow.
output "livekit_ipv4" {
  description = "The LiveKit nodes' public IPv4 addresses: the carrier's inbound trunk sends calls to them, and its outbound trunk's allowed IPs are these. External LiveKit nodes count with their public_ipv4."
  # distinct: an external node and its standby share a failover IP.
  value = distinct(sort(concat(
    [for key, node in local.nodes : hcloud_server.node[key].ipv4_address if node.livekit],
    [for key, node in local.external_nodes : node.public_ipv4 if node.livekit && node.public_ipv4 != ""],
  )))
}

# The mail nodes (mail.tf) and what DNS needs of them (README.md, "Mail"):
# an A record for each name (its PTR is already set), the names as the
# bounce domain's MX, and the addresses in _spf.<domain>.
locals {
  # Every node that sends mail: the dedicated mail nodes (mail_pools), the
  # cluster nodes that also send a pool's mail (mail_pool_nodes) and the
  # external nodes with a pool, whose PTR is set where their address lives.
  mail_senders = merge(
    {
      for key, node in local.mail_nodes : key => {
        name     = node.rdns
        pool     = node.mail
        location = node.location
        ipv4     = hcloud_primary_ip.mail[key].ip_address
      }
    },
    {
      for pool, key in var.mail_pool_nodes : key => {
        name     = "mail1-${pool}.${var.domain}"
        pool     = pool
        location = local.nodes[key].location
        ipv4     = hcloud_server.node[key].ipv4_address
      }
    },
    {
      for key, node in local.external_nodes : key => {
        name     = node.public_name
        pool     = node.mail
        location = node.location
        ipv4     = node.public_ipv4
      } if node.mail != ""
    },
  )
}

output "mail_nodes" {
  description = "Each node that sends mail (mail_pools, mail_pool_nodes and external_nodes with mail): pool, location, public IPv4 and the name its PTR (and the MTA's EHLO) carries."
  value       = local.mail_senders
}

output "mail_dns_records" {
  description = "The mail records to create at the EU DNS provider (README.md, \"Mail\"). Empty without mail_pools, mail_pool_nodes and external mail nodes."
  # An external node and its standby on the other server share a name and a
  # failover IP (variables.tf), so names and addresses are counted once.
  value = length(local.mail_senders) == 0 ? {} : merge(
    { for name, ipv4 in { for key, node in local.mail_senders : node.name => node.ipv4... } : name => { A = ipv4[0] } },
    {
      "_spf.${var.domain}" = {
        TXT = "v=spf1 ${join(" ", [for ipv4 in distinct([for key in sort(keys(local.mail_senders)) : local.mail_senders[key].ipv4]) : "ip4:${ipv4}"])} -all"
      }
    },
  )
}

# What a machine the module doesn't create needs to join (external.tf): its
# Talos machine config, which carries the cluster's secrets. Hand it over the
# way the machine boots, such as a cloud-init snippet on its hypervisor, and
# never into git.
output "external_machine_configs" {
  description = "external_nodes: node key => its Talos machine config."
  sensitive   = true
  value       = { for key in keys(local.external_nodes) : key => data.talos_machine_configuration.node[key].machine_configuration }
}
