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
    for name in concat(["app", "api", "mcp", "auth", "sign", "forms", "pay", "present", "admin", "widget", "grafana", "livekit", "turn", "collect", "shops"], var.mx_node_port > 0 ? ["mx"] : []) : "${name}.${var.domain}" => {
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
  description = "The LiveKit nodes' public IPv4 addresses: the carrier's inbound trunk sends calls to them, and its outbound trunk's allowed IPs are these."
  value       = sort([for key, node in local.nodes : hcloud_server.node[key].ipv4_address if node.livekit])
}

# The mail nodes (mail.tf) and what DNS needs of them (README.md, "Mail"):
# an A record for each name (its PTR is already set), the names as the
# bounce domain's MX, and the addresses in _spf.<domain>.
locals {
  # Every node that sends mail: the dedicated mail nodes (mail_pools) and the
  # cluster nodes that also send a pool's mail (mail_pool_nodes).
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
  )
}

output "mail_nodes" {
  description = "Each node that sends mail (mail_pools and mail_pool_nodes): pool, location, public IPv4 and the name its PTR (and the MTA's EHLO) carries."
  value       = local.mail_senders
}

output "mail_dns_records" {
  description = "The mail records to create at the EU DNS provider (README.md, \"Mail\"). Empty without mail_pools and mail_pool_nodes."
  value = length(local.mail_senders) == 0 ? {} : merge(
    { for key, node in local.mail_senders : node.name => { A = node.ipv4 } },
    {
      "_spf.${var.domain}" = {
        TXT = "v=spf1 ${join(" ", [for key in sort(keys(local.mail_senders)) : "ip4:${local.mail_senders[key].ipv4}"])} -all"
      }
    },
  )
}
