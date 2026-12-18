/**
 * The App Store images' sample company: Velvoort Cycles, a Dutch e-bike maker.
 *
 * Every app's images show this one company, so the store reads as one
 * workspace: the same team, dealers, bikes and projects in every app. It is
 * made up, and separate from the help docs' sample data (Acme Studio): change
 * it here, not in `../screenshots`.
 *
 * Plain data, not API shapes: each app's file (`./<app code>.mjs`) builds the
 * rows its screens ask for from it.
 */

export const COMPANY = {
  name: 'Velvoort Cycles',
  legalName: 'Velvoort Cycles B.V.',
  domain: 'velvoort.eu',
  website: 'https://velvoort.eu',
  city: 'Utrecht',
  country: 'NL',
  address: { line1: 'Kanaalweg 48', city: 'Utrecht', postalCode: '3526 KM', country: 'NL' },
  phone: '+31 30 207 4410',
  vatNumber: 'NL862410395B01',
  kvk: '86241039',
  iban: 'NL42 INGB 0008 6241 03',
  currency: 'EUR',
  employees: 46,
  founded: 2018,
  tagline: 'E-bikes designed and built in Utrecht',
}

/** Workspace members. The first is the owner; `id`s are stable across apps. */
export const TEAM = [
  { id: 'usr_sanne', first: 'Sanne', last: 'de Wit', title: 'CEO & co-founder', department: 'Management', email: 'sanne@velvoort.eu', role: 'OWNER', color: '#0f766e' },
  { id: 'usr_joris', first: 'Joris', last: 'van Dam', title: 'Head of Sales', department: 'Sales', email: 'joris@velvoort.eu', role: 'ADMIN', color: '#1d4ed8' },
  { id: 'usr_amira', first: 'Amira', last: 'Haddad', title: 'Customer Care Lead', department: 'Customer care', email: 'amira@velvoort.eu', role: 'ADMIN', color: '#be185d' },
  { id: 'usr_lukas', first: 'Lukas', last: 'Brandt', title: 'Lead Engineer', department: 'Engineering', email: 'lukas@velvoort.eu', role: 'MEMBER', color: '#7c3aed' },
  { id: 'usr_ines', first: 'Inés', last: 'Morales', title: 'Marketing Manager', department: 'Marketing', email: 'ines@velvoort.eu', role: 'MEMBER', color: '#ea580c' },
  { id: 'usr_pieter', first: 'Pieter', last: 'Hoekstra', title: 'Operations Manager', department: 'Operations', email: 'pieter@velvoort.eu', role: 'MEMBER', color: '#4d7c0f' },
  { id: 'usr_femke', first: 'Femke', last: 'Jansen', title: 'Finance Manager', department: 'Finance', email: 'femke@velvoort.eu', role: 'ADMIN', color: '#b45309' },
  { id: 'usr_tomasz', first: 'Tomasz', last: 'Nowak', title: 'Frontend Developer', department: 'Engineering', email: 'tomasz@velvoort.eu', role: 'MEMBER', color: '#0369a1' },
  { id: 'usr_chloe', first: 'Chloé', last: 'Dubois', title: 'Product Designer', department: 'Product', email: 'chloe@velvoort.eu', role: 'MEMBER', color: '#c026d3' },
  { id: 'usr_ravi', first: 'Ravi', last: 'Menon', title: 'Backend Developer', department: 'Engineering', email: 'ravi@velvoort.eu', role: 'MEMBER', color: '#0891b2' },
  { id: 'usr_noor', first: 'Noor', last: 'Bakker', title: 'HR & Office Manager', department: 'People', email: 'noor@velvoort.eu', role: 'ADMIN', color: '#9333ea' },
  { id: 'usr_erik', first: 'Erik', last: 'Lindqvist', title: 'Dealer Account Manager, Nordics', department: 'Sales', email: 'erik@velvoort.eu', role: 'MEMBER', color: '#2563eb' },
  { id: 'usr_giulia', first: 'Giulia', last: 'Romano', title: 'Support Agent', department: 'Customer care', email: 'giulia@velvoort.eu', role: 'MEMBER', color: '#db2777' },
  { id: 'usr_mehmet', first: 'Mehmet', last: 'Yılmaz', title: 'Service Technician', department: 'Customer care', email: 'mehmet@velvoort.eu', role: 'MEMBER', color: '#65a30d' },
].map((m) => ({ ...m, name: `${m.first} ${m.last}` }))

/** The signed-in member the images are taken as. */
export const ME = TEAM[0]

export const member = (id) => {
  const found = TEAM.find((m) => m.id === id)
  if (!found) throw new Error(`No team member ${id}`)
  return found
}

/** The bikes and accessories Velvoort sells, prices in euros including VAT. */
export const PRODUCTS = [
  { sku: 'VV-STAD-S8', name: 'Velvoort Stad S8', kind: 'City e-bike', price: 2499, stock: 142, category: 'City' },
  { sku: 'VV-TREK-T10', name: 'Velvoort Trek T10', kind: 'Trekking e-bike', price: 3199, stock: 88, category: 'Trekking' },
  { sku: 'VV-CARGO-C2', name: 'Velvoort Cargo C2', kind: 'Cargo e-bike', price: 4890, stock: 37, category: 'Cargo' },
  { sku: 'VV-FOLD-F1', name: 'Velvoort Fold F1', kind: 'Folding e-bike', price: 1999, stock: 64, category: 'Folding' },
  { sku: 'VV-SPEED-S45', name: 'Velvoort Speed S45', kind: 'Speed pedelec (45 km/h)', price: 5490, stock: 21, category: 'Speed pedelec' },
  { sku: 'VV-BAT-625', name: 'PowerPack 625 Wh battery', kind: 'Battery', price: 699, stock: 230, category: 'Parts' },
  { sku: 'VV-LOCK-FR', name: 'Frame lock with chain', kind: 'Accessory', price: 89, stock: 410, category: 'Accessories' },
  { sku: 'VV-PANNIER', name: 'Waterproof pannier set', kind: 'Accessory', price: 129, stock: 175, category: 'Accessories' },
  { sku: 'VV-CARGO-RAIN', name: 'Cargo C2 rain cover', kind: 'Accessory', price: 119, stock: 58, category: 'Accessories' },
  { sku: 'VV-SEAT-KID', name: 'Child seat, rear', kind: 'Accessory', price: 149, stock: 96, category: 'Accessories' },
  { sku: 'VV-HELMET-AERO', name: 'Aero commuter helmet', kind: 'Accessory', price: 79, stock: 320, category: 'Accessories' },
  { sku: 'VV-SERVICE-PLUS', name: 'Service Plus, 2 years', kind: 'Service plan', price: 249, stock: null, category: 'Services' },
]

/**
 * Dealers and business customers, each with a main contact.
 * `owner` is the team member who looks after the account.
 */
export const CUSTOMERS = [
  { id: 'cus_amstel', name: 'Fietshuis Amstel', kind: 'Dealer', city: 'Amsterdam', country: 'NL', domain: 'fietshuisamstel.nl', owner: 'usr_joris', revenue: 184200, contact: { first: 'Bram', last: 'Visser', title: 'Owner', email: 'bram@fietshuisamstel.nl', phone: '+31 20 615 3302' } },
  { id: 'cus_radtour', name: 'Rad & Tour GmbH', kind: 'Dealer', city: 'Köln', country: 'DE', domain: 'radundtour.de', owner: 'usr_joris', revenue: 236800, contact: { first: 'Katrin', last: 'Hofmann', title: 'Purchasing Manager', email: 'k.hofmann@radundtour.de', phone: '+49 221 4709 2210' } },
  { id: 'cus_velolumiere', name: 'Vélo Lumière', kind: 'Dealer', city: 'Lyon', country: 'FR', domain: 'velolumiere.fr', owner: 'usr_joris', revenue: 97400, contact: { first: 'Julien', last: 'Mercier', title: 'Store Manager', email: 'julien@velolumiere.fr', phone: '+33 4 78 62 19 40' } },
  { id: 'cus_norrebro', name: 'Cykelværkstedet Nørrebro', kind: 'Dealer', city: 'Copenhagen', country: 'DK', domain: 'cykelnorrebro.dk', owner: 'usr_erik', revenue: 128900, contact: { first: 'Mette', last: 'Sørensen', title: 'Co-owner', email: 'mette@cykelnorrebro.dk', phone: '+45 35 36 21 80' } },
  { id: 'cus_turia', name: 'Bicicletas Turia', kind: 'Dealer', city: 'Valencia', country: 'ES', domain: 'bicicletasturia.es', owner: 'usr_joris', revenue: 64300, contact: { first: 'Lucía', last: 'Navarro', title: 'Director', email: 'lucia@bicicletasturia.es', phone: '+34 963 51 77 20' } },
  { id: 'cus_pedalpoint', name: 'Pedal Point Antwerpen', kind: 'Dealer', city: 'Antwerp', country: 'BE', domain: 'pedalpoint.be', owner: 'usr_joris', revenue: 112600, contact: { first: 'Wout', last: 'Peeters', title: 'Owner', email: 'wout@pedalpoint.be', phone: '+32 3 226 40 18' } },
  { id: 'cus_alpenrad', name: 'Alpenrad Innsbruck', kind: 'Dealer', city: 'Innsbruck', country: 'AT', domain: 'alpenrad.at', owner: 'usr_erik', revenue: 71800, contact: { first: 'Lena', last: 'Gruber', title: 'Sales Lead', email: 'lena.gruber@alpenrad.at', phone: '+43 512 57 13 90' } },
  { id: 'cus_ciclo', name: 'Ciclofficina Milano', kind: 'Dealer', city: 'Milan', country: 'IT', domain: 'ciclofficinamilano.it', owner: 'usr_joris', revenue: 58200, contact: { first: 'Marco', last: 'Ferri', title: 'Workshop Manager', email: 'marco@ciclofficinamilano.it', phone: '+39 02 3651 4470' } },
  { id: 'cus_nordicride', name: 'Nordic Ride AB', kind: 'Dealer', city: 'Stockholm', country: 'SE', domain: 'nordicride.se', owner: 'usr_erik', revenue: 143500, contact: { first: 'Anna', last: 'Lindgren', title: 'Head of Purchasing', email: 'anna.lindgren@nordicride.se', phone: '+46 8 410 238 60' } },
  { id: 'cus_stadsbezorging', name: 'Stadsbezorging Utrecht', kind: 'Fleet customer', city: 'Utrecht', country: 'NL', domain: 'stadsbezorging.nl', owner: 'usr_joris', revenue: 89600, contact: { first: 'Yara', last: 'Mulder', title: 'Fleet Manager', email: 'yara@stadsbezorging.nl', phone: '+31 30 744 9021' } },
  { id: 'cus_bloom', name: 'Bloom Bakery', kind: 'Fleet customer', city: 'Rotterdam', country: 'NL', domain: 'bloombakery.nl', owner: 'usr_erik', revenue: 24450, contact: { first: 'Daan', last: 'Smit', title: 'Operations', email: 'daan@bloombakery.nl', phone: '+31 10 340 5512' } },
  { id: 'cus_greenline', name: 'Greenline Logistics', kind: 'Fleet customer', city: 'Hamburg', country: 'DE', domain: 'greenline-logistics.de', owner: 'usr_joris', revenue: 152000, contact: { first: 'Felix', last: 'Krause', title: 'Head of Last Mile', email: 'f.krause@greenline-logistics.de', phone: '+49 40 3008 6410' } },
]

export const customer = (id) => {
  const found = CUSTOMERS.find((c) => c.id === id)
  if (!found) throw new Error(`No customer ${id}`)
  return found
}

/** Riders who bought a bike online and write to customer care. */
export const RIDERS = [
  { first: 'Eva', last: 'Kuipers', email: 'eva.kuipers@hey.example', city: 'Haarlem', bike: 'Velvoort Stad S8' },
  { first: 'Thomas', last: 'Weber', email: 'thomas.weber@posteo.example', city: 'Berlin', bike: 'Velvoort Trek T10' },
  { first: 'Sophie', last: 'Laurent', email: 'sophie.laurent@orange.example', city: 'Lille', bike: 'Velvoort Fold F1' },
  { first: 'Matteo', last: 'Ricci', email: 'matteo.ricci@libero.example', city: 'Bologna', bike: 'Velvoort Speed S45' },
  { first: 'Freya', last: 'Andersen', email: 'freya.andersen@mail.example', city: 'Aarhus', bike: 'Velvoort Cargo C2' },
  { first: 'Jan', last: 'Novák', email: 'jan.novak@seznam.example', city: 'Brno', bike: 'Velvoort Trek T10' },
  { first: 'Lotte', last: 'Vos', email: 'lotte.vos@ziggo.example', city: 'Utrecht', bike: 'Velvoort Cargo C2' },
  { first: 'Aoife', last: 'Byrne', email: 'aoife.byrne@eircom.example', city: 'Dublin', bike: 'Velvoort Stad S8' },
].map((r) => ({ ...r, name: `${r.first} ${r.last}` }))

/** What the company is working on this season: projects, launches, campaigns. */
export const PROJECTS = [
  { key: 'C3', name: 'Cargo C3 launch', lead: 'usr_chloe', due: 'March 2027', summary: 'The new cargo bike: longer box, 750 Wh battery, launch at the spring dealer days.' },
  { key: 'DP', name: 'Dealer portal v2', lead: 'usr_tomasz', due: 'February 2027', summary: 'Dealers order stock, book service slots and download marketing material.' },
  { key: 'RIDE', name: 'Velvoort Ride app 3.0', lead: 'usr_lukas', due: 'April 2027', summary: 'Ride stats, theft alerts and over-the-air display updates.' },
  { key: 'TOUR', name: 'Spring dealer roadshow', lead: 'usr_joris', due: 'March 2027', summary: 'Test-ride days at eight dealers in five countries.' },
  { key: 'WEB', name: 'Webshop checkout revamp', lead: 'usr_ravi', due: 'January 2027', summary: 'Faster checkout, iDEAL and Bancontact, delivery slots.' },
]

/** Recurring things that make the images read true: order and ticket numbers, error codes. */
export const REFERENCES = {
  orderPrefix: 'VV-',
  firstOrder: 10482,
  invoicePrefix: 'VV-2026-',
  displayErrors: { E21: 'Speed sensor not detected', E30: 'Battery communication lost', E07: 'Motor temperature high' },
  repos: ['velvoort/ride-app', 'velvoort/webshop', 'velvoort/display-firmware', 'velvoort/dealer-portal'],
  domains: ['velvoort.eu', 'velvoort.nl', 'velvoort.de', 'velvoortcargo.eu', 'ride.velvoort.eu'],
  channels: ['general', 'cargo-c3-launch', 'customer-care', 'engineering', 'dealer-roadshow', 'random'],
}

/** Initials for an avatar: "Sanne de Wit" → "SW". */
export const initials = (name) =>
  name
    .split(/\s+/)
    .filter((part) => part && part[0] === part[0].toUpperCase())
    .map((part) => part[0])
    .slice(0, 2)
    .join('')
