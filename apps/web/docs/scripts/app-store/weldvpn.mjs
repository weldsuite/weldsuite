// WeldVPN's App Store images: the offices Velvoort's people can reach, the
// Utrecht workshop as its manager sees it, and a laptop waiting to be let in.
// Data from `./company.mjs`.
import { euRuntimeConfig } from '../eu-config.mjs'
import { ME, TEAM } from './company.mjs'
import { appShot, hoursAgo, minutesAgo, velvoort } from './shot.mjs'

const device = (id, name, system, address, extra = {}) => ({
  id,
  name,
  system,
  address,
  online: true,
  lastSeenAt: minutesAgo(1),
  userId: null,
  officeId: null,
  ...extra,
})

const utrechtGateways = [device('dev_gw_utrecht', 'utrecht-gateway', 'Ubuntu 24.04', '100.92.14.3', { officeId: 'net_utrecht' })]
const venloGateways = [device('dev_gw_venlo', 'venlo-gateway', 'Debian 12', '100.92.31.8', { officeId: 'net_venlo' })]

const mine = [
  device('dev_sanne_laptop', 'Sanne-Laptop', 'Windows 11', '100.92.7.21', { userId: ME.id }),
  device('dev_sanne_home', 'Sanne-iMac', 'macOS 15.2', '100.92.8.40', { userId: ME.id, online: false, lastSeenAt: hoursAgo(14) }),
]

const others = [
  device('dev_femke', 'Femke-MacBook', 'macOS 15.2', '100.92.3.12', { userId: 'usr_femke' }),
  device('dev_ravi', 'ravi-thinkpad', 'Ubuntu 24.04', '100.92.5.77', { userId: 'usr_ravi' }),
  device('dev_tomasz', 'Tomasz-PC', 'Windows 11', '100.92.9.6', { userId: 'usr_tomasz', online: false, lastSeenAt: hoursAgo(3) }),
  device('dev_noor', 'Noor-Laptop', 'Windows 11', '100.92.12.50', { userId: 'usr_noor' }),
  device('dev_pieter', 'Pieter-Laptop', 'Windows 11', '100.92.16.33', { userId: 'usr_pieter', online: false, lastSeenAt: hoursAgo(20) }),
]

const offices = [
  {
    id: 'net_utrecht',
    name: 'Utrecht workshop',
    addresses: '192.168.40.0/24',
    secondAddresses: '10.212.18.0/24',
    direct: true,
    online: true,
    people: ['usr_sanne', 'usr_femke', 'usr_noor', 'usr_ravi', 'usr_tomasz', 'usr_lukas'],
    gateways: utrechtGateways,
  },
  {
    id: 'net_venlo',
    name: 'Venlo warehouse',
    addresses: '192.168.60.0/24',
    secondAddresses: '10.214.7.0/24',
    direct: true,
    online: true,
    people: ['usr_sanne', 'usr_pieter'],
    gateways: venloGateways,
  },
]

const known = new Set(TEAM.map((m) => m.id))
for (const id of offices.flatMap((o) => o.people)) if (!known.has(id)) throw new Error(`No team member ${id}`)

const answers = velvoort([
  ['GET /api/vpn/mine', () => ({ data: { offices: offices.map(({ people: _people, gateways: _gateways, ...office }) => office), devices: mine } })],
  ['GET /api/vpn/offices', () => ({ data: offices })],
  ['GET /api/vpn/devices', () => ({ data: [...utrechtGateways, ...venloGateways, ...mine, ...others] })],
  [/^GET \/api\/vpn\/enrolments\/[A-Z0-9-]+$/, () => ({ data: { name: 'Sanne-Laptop' } })],
])

/** The screens as an install with WeldVPN shows them. */
const mockRoutes = async (page, env) => {
  await page.route(
    (url) => url.origin === new URL(env.platformBase).origin && url.pathname === '/config.json',
    (route) => route.fulfill({ json: { ...euRuntimeConfig, modules: [...new Set([...euRuntimeConfig.modules, 'vpn'])] } }),
  )
  await answers(page, env)
}

export default [
  appShot('weldvpn', 1, 'The Utrecht workshop and the Venlo warehouse, both online, and the two computers Sanne reaches them from', '/weldvpn', 'text=Venlo warehouse', { mockRoutes }),
  appShot('weldvpn', 2, 'Two offices with their addresses, the people who may reach them and the gateway inside each', '/weldvpn/offices', 'text=venlo-gateway', { mockRoutes }),
  appShot('weldvpn', 3, 'Every computer and gateway in the workspace, whose it is and whether it is online', '/weldvpn/devices', 'text=ravi-thinkpad', { mockRoutes }),
  appShot('weldvpn', 4, 'A laptop waiting to be let in: its name and its code, to compare with the one on its screen', '/weldvpn/connect?code=LADR-YG7P', 'text=LADR-YG7P', { mockRoutes }),
]
