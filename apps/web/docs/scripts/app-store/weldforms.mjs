// WeldForms' App Store images: Velvoort's forms. Riders book a test ride and
// register their warranty, dealers apply, and customers rate a service visit.
//
// The /preview/weldforms scenes answer the API in the browser from the
// platform's compiled-in help-docs fixtures (app/preview/weldforms/fixtures.ts),
// so a page.route on the API never sees those calls. These shots instead
// intercept that one module as the dev server sends it and append a wrapper
// around its `buildFixtures` that swaps in Velvoort's forms, folders, members
// and themes. The file on disk, and with it the help docs, stay as they are.
import { COMPANY, CUSTOMERS, TEAM } from './company.mjs'
import { appShot, velvoort } from './shot.mjs'

const year = new Date().getFullYear()

// ---------------------------------------------------------------------------
// The forms (definitions as the builder stores them; the engine fills defaults)
// ---------------------------------------------------------------------------

const choice = (id, label) => ({ id, label })
const BIKES = [
  choice('c_stad', 'Stad S8, city bike'),
  choice('c_trek', 'Trek T10, trekking bike'),
  choice('c_cargo', 'Cargo C2, cargo bike'),
  choice('c_fold', 'Fold F1, folding bike'),
  choice('c_speed', 'Speed S45, speed pedelec'),
]
const dealerName = (id) => CUSTOMERS.find((c) => c.id === id).name
const PLACES = [
  choice('c_utrecht', 'Velvoort studio, Utrecht'),
  choice('c_amstel', `${dealerName('cus_amstel')}, Amsterdam`),
  choice('c_pedal', `${dealerName('cus_pedalpoint')}`),
  choice('c_radtour', `${dealerName('cus_radtour')}, Köln`),
  choice('c_lumiere', `${dealerName('cus_velolumiere')}, Lyon`),
  choice('c_norrebro', `${dealerName('cus_norrebro')}, Copenhagen`),
  choice('c_nordic', `${dealerName('cus_nordicride')}, Stockholm`),
]
const not = (blockId, ids) => ({ op: 'and', conditions: [{ left: { type: 'field', id: blockId }, operator: 'none_of', right: { type: 'constant', value: ids } }] })
const anyOf = (blockId, ids) => ({ op: 'and', conditions: [{ left: { type: 'field', id: blockId }, operator: 'any_of', right: { type: 'constant', value: ids } }] })

const testRide = {
  presentation: { layout: 'conversational' },
  welcome: {
    title: 'Book a test ride',
    description: 'Try a Velvoort e-bike for an hour, at our studio in Utrecht or at a dealer near you. It is free, and we set the bike up for you.',
    buttonText: 'Choose a bike',
  },
  blocks: [
    { id: 'b_bike', ref: 'bike', type: 'multiple_choice', title: 'Which bike would you like to try?', required: true, properties: { choices: BIKES } },
    {
      id: 'b_carry',
      ref: 'carry',
      type: 'multiple_choice',
      title: 'What will you carry on the Cargo C2?',
      description: 'We bring the right box and seats to the test ride.',
      properties: {
        choices: [choice('c_kids', 'Children'), choice('c_shopping', 'Shopping'), choice('c_dog', 'A dog'), choice('c_work', 'Goods for work')],
        multiple: true,
      },
    },
    { id: 'b_place', ref: 'place', type: 'dropdown', title: 'Where would you like to ride?', required: true, properties: { choices: PLACES } },
    { id: 'b_day', ref: 'day', type: 'date', title: 'Which day suits you?', required: true, properties: { format: 'DMY' } },
    {
      id: 'b_time',
      ref: 'time',
      type: 'multiple_choice',
      title: 'And what time of day?',
      required: true,
      properties: { choices: [choice('c_morning', 'Morning, 9:00 to 12:00'), choice('c_afternoon', 'Afternoon, 13:00 to 17:00'), choice('c_evening', 'Evening, 17:00 to 19:00')] },
    },
    { id: 'b_height', ref: 'height', type: 'number', title: 'How tall are you, in cm?', description: 'So we can set up the right frame size.', properties: { min: 140, max: 215 } },
    { id: 'b_ebike', ref: 'ebike', type: 'yes_no', title: 'Do you ride an e-bike today?' },
    { id: 'b_you', ref: 'you', type: 'contact_info', title: 'Where can we send the confirmation?', required: true, properties: { fields: { company: { enabled: false, required: false } } } },
    { id: 'b_notes', ref: 'notes', type: 'long_text', title: 'Anything we should know?', properties: {} },
    { id: 'b_consent', ref: 'consent', type: 'legal', title: 'I agree that Velvoort keeps my details to arrange the test ride.', required: true },
  ],
  endings: [
    { id: 'e_booked', ref: 'booked', title: 'Your test ride is booked', description: 'You get a confirmation by email with the address and the time. See you soon!' },
    { id: 'e_speed', ref: 'booked_speed', title: 'Your Speed S45 ride is booked', description: 'The Speed S45 is a moped by law, so please bring your driving licence and a helmet.' },
  ],
  logic: [{ blockId: 'b_bike', jumps: [{ id: 'j_not_cargo', when: not('b_bike', ['c_cargo']), to: { type: 'block', id: 'b_place' } }] }],
  endingRules: [{ id: 'r_speed', when: anyOf('b_bike', ['c_speed']), endingId: 'e_speed' }],
}

const warranty = {
  presentation: { layout: 'classic' },
  welcome: null,
  blocks: [
    { id: 'b_owner', ref: 'owner', type: 'contact_info', title: 'Your details', required: true, properties: { fields: { company: { enabled: false, required: false } } } },
    { id: 'b_model', ref: 'model', type: 'dropdown', title: 'Which bike did you buy?', required: true, properties: { choices: BIKES } },
    {
      id: 'b_frame',
      ref: 'frame_number',
      type: 'short_text',
      title: 'Frame number',
      description: 'Seven characters, on the frame under the bottom bracket.',
      required: true,
    },
    { id: 'b_bought', ref: 'bought_on', type: 'date', title: 'When did you buy it?', required: true },
    { id: 'b_where', ref: 'bought_at', type: 'dropdown', title: 'Where did you buy it?', required: true, properties: { choices: [...PLACES.slice(1), choice('c_webshop', 'velvoort.eu webshop')] } },
    { id: 'b_receipt', ref: 'receipt', type: 'file_upload', title: 'Upload your receipt', properties: { accept: 'documents' } },
    { id: 'b_service', ref: 'first_service', type: 'yes_no', title: 'Shall we remind you of the free first service after six weeks?' },
    { id: 'b_consent', ref: 'consent', type: 'legal', title: 'I agree to the Velvoort warranty terms.', required: true },
  ],
  endings: [{ id: 'e_done', ref: 'registered', title: 'Your bike is registered', description: 'Your warranty covers the frame for ten years and the motor and battery for two.' }],
}

const service = {
  presentation: { layout: 'conversational' },
  welcome: null,
  blocks: [
    { id: 'b_nps', ref: 'recommend', type: 'nps', title: 'How likely are you to recommend Velvoort to a friend?', required: true },
    { id: 'b_repair', ref: 'repair', type: 'rating', title: 'How happy are you with the repair?', required: true, properties: { steps: 5 } },
    {
      id: 'b_work',
      ref: 'work',
      type: 'multiple_choice',
      title: 'What did we work on?',
      properties: {
        multiple: true,
        choices: [choice('c_brakes', 'Brakes'), choice('c_battery', 'Battery'), choice('c_motor', 'Motor'), choice('c_gears', 'Gears and chain'), choice('c_tyres', 'Tyres'), choice('c_display', 'Display error')],
      },
    },
    { id: 'b_better', ref: 'better', type: 'long_text', title: 'What could we do better?' },
  ],
  endings: [{ id: 'e_thanks', ref: 'thanks', title: 'Thank you!', description: 'Amira and the service team read every answer.' }],
}

const dealer = {
  presentation: { layout: 'classic' },
  welcome: null,
  blocks: [
    { id: 'b_store', ref: 'store', type: 'contact_info', title: 'Your store', required: true, properties: { fields: { company: { enabled: true, required: true } } } },
    { id: 'b_city', ref: 'city', type: 'short_text', title: 'City and country', required: true },
    { id: 'b_sells', ref: 'sells', type: 'multiple_choice', title: 'What do you sell today?', properties: { multiple: true, choices: [choice('c_city', 'City bikes'), choice('c_cargo2', 'Cargo bikes'), choice('c_mtb', 'Mountain bikes'), choice('c_road', 'Road bikes'), choice('c_kids2', 'Kids bikes')] } },
    { id: 'b_volume', ref: 'volume', type: 'number', title: 'How many e-bikes do you sell a year?' },
    { id: 'b_workshop', ref: 'workshop', type: 'yes_no', title: 'Do you have your own workshop?' },
    { id: 'b_why', ref: 'why', type: 'long_text', title: 'Why Velvoort?' },
  ],
  endings: [{ id: 'e_thanks', ref: 'thanks', title: 'Thanks for applying', description: 'Joris or one of the dealer managers calls you within a week.' }],
}

const roadshow = {
  presentation: { layout: 'classic' },
  welcome: null,
  blocks: [
    { id: 'b_who', ref: 'who', type: 'contact_info', title: 'Who is coming?', required: true },
    { id: 'b_stop', ref: 'stop', type: 'dropdown', title: 'Which stop?', required: true, properties: { choices: [choice('c_munich', 'Munich, 14 March'), choice('c_vienna', 'Vienna, 21 March'), choice('c_milan', 'Milan, 28 March')] } },
  ],
  endings: [{ id: 'e_done', ref: 'done', title: 'See you on the road', description: '' }],
}

const c3survey = {
  presentation: { layout: 'conversational' },
  welcome: null,
  blocks: [
    { id: 'b_interest', ref: 'interest', type: 'opinion_scale', title: 'How interested are you in a three-wheel Cargo C3?', required: true, properties: { start: 1, end: 10 } },
    { id: 'b_price', ref: 'price', type: 'multiple_choice', title: 'What would you pay for it?', properties: { choices: [choice('c_p1', 'Under €5,000'), choice('c_p2', '€5,000 to €6,000'), choice('c_p3', 'Over €6,000')] } },
  ],
  endings: [{ id: 'e_thanks', ref: 'thanks', title: 'Thanks!', description: '' }],
}

// ---------------------------------------------------------------------------
// How the answers are made up: weights for choices, ranges for the rest
// ---------------------------------------------------------------------------

const RIDER_FIRST = ['Joost', 'Marloes', 'Kasper', 'Hanneke', 'Pim', 'Fleur', 'Wessel', 'Maaike', 'Jelle', 'Ines', 'Thijmen', 'Lotte', 'Stijn', 'Charlotte', 'Matthias', 'Elise', 'Bastiaan', 'Annika', 'Lukas', 'Margot', 'Niels', 'Femke', 'Olivier', 'Sigrid', 'Rutger', 'Amélie', 'Tobias', 'Saskia']
const RIDER_LAST = ['van Rijn', 'Dekkers', 'Hoogland', 'Verhagen', 'de Lange', 'Wouters', 'Claessens', 'Schröder', 'Brinkman', 'Lambert', 'van Beek', 'Postma', 'Kuiper', 'Nielsen', 'Dubois', 'Engel', 'Timmermans', 'Hansen', 'Wagner', 'de Bruijn']
const MAIL = ['mail.example', 'posteo.example', 'hey.example', 'proton.example', 'kpn.example', 'web.example']

const NOTES = [
  'I am 1.94 m, so I hope you have the large frame.',
  'We would like to try it with our two kids in the box.',
  'My partner wants to try the Fold F1 at the same time.',
  'Is there somewhere to park near the studio?',
  'I commute 22 km each way, so I mainly want to feel the range.',
  'Can I try it on a hill? I live in Arnhem.',
  'I have a bad knee, so a low step-through frame would help.',
  'Could I bring my own child seat?',
  'Looking at this for my bakery deliveries.',
  'Saturday mornings are best for me.',
]
const BETTER = [
  'The bike was ready a day later than promised.',
  'A text when the bike is ready would be nice.',
  'Nothing, the technician explained everything clearly.',
  'The display error came back after a week.',
  'Longer opening hours on Saturday.',
  'Great service, and the loan bike was a nice touch.',
]
const WHY = [
  'Our customers ask for cargo bikes we can service ourselves.',
  'We like that the bikes are built in Utrecht and parts arrive quickly.',
  'The Speed S45 fills a gap in our range for commuters.',
  'We met your team at Eurobike and liked the dealer terms.',
]

/** What to answer per block, per form. */
const ANSWERS = {
  testride: {
    b_bike: { weights: { c_stad: 30, c_trek: 16, c_cargo: 26, c_fold: 10, c_speed: 9 } },
    b_carry: { weights: { c_kids: 6, c_shopping: 3, c_dog: 1, c_work: 2 }, multi: 0.4 },
    b_place: { weights: { c_utrecht: 34, c_amstel: 18, c_pedal: 9, c_radtour: 12, c_lumiere: 6, c_norrebro: 7, c_nordic: 5 } },
    b_day: { daysAhead: [2, 24] },
    b_time: { weights: { c_morning: 9, c_afternoon: 11, c_evening: 7 } },
    b_height: { range: [158, 198], skip: 0.15 },
    b_ebike: { yes: 0.38 },
    b_you: { contact: true },
    b_notes: { texts: NOTES, skip: 0.55 },
    b_consent: { legal: true },
  },
  warranty: {
    b_owner: { contact: true },
    b_model: { weights: { c_stad: 40, c_trek: 22, c_cargo: 18, c_fold: 12, c_speed: 8 } },
    b_frame: { frame: true },
    b_bought: { daysBack: [1, 40] },
    b_where: { weights: { c_amstel: 16, c_pedal: 8, c_radtour: 14, c_lumiere: 6, c_norrebro: 7, c_nordic: 6, c_webshop: 30 } },
    b_service: { yes: 0.82 },
    b_consent: { legal: true },
  },
  service: {
    b_nps: { weights: { 10: 30, 9: 24, 8: 14, 7: 9, 6: 5, 5: 3, 4: 2, 3: 1 }, number: true },
    b_repair: { weights: { 5: 46, 4: 30, 3: 12, 2: 4, 1: 2 }, number: true },
    b_work: { weights: { c_brakes: 10, c_battery: 8, c_motor: 4, c_gears: 9, c_tyres: 11, c_display: 5 }, multi: 0.35 },
    b_better: { texts: BETTER, skip: 0.5 },
  },
  dealer: {
    b_store: { contact: true, company: ['Velo Atelier Gent', 'Fahrradladen Freiburg', 'Cykelhuset Aarhus', 'Bici Verde Torino', 'Rowerownia Gdańsk', 'Fietsplus Zwolle', 'Cycles du Port Nantes', 'Pyöräpaja Tampere'] },
    b_city: { texts: ['Gent, Belgium', 'Freiburg, Germany', 'Aarhus, Denmark', 'Turin, Italy', 'Gdańsk, Poland', 'Zwolle, Netherlands', 'Nantes, France', 'Tampere, Finland'] },
    b_sells: { weights: { c_city: 9, c_cargo2: 5, c_mtb: 4, c_road: 3, c_kids2: 3 }, multi: 0.6 },
    b_volume: { range: [60, 420] },
    b_workshop: { yes: 0.85 },
    b_why: { texts: WHY },
  },
  c3: {
    b_interest: { weights: { 10: 8, 9: 10, 8: 12, 7: 9, 6: 5, 5: 3, 4: 2 }, number: true },
    b_price: { weights: { c_p1: 12, c_p2: 15, c_p3: 5 } },
  },
}

const VELVOORT_THEME = {
  id: 'thm_velvoort',
  name: 'Velvoort teal',
  tokens: { font: 'rounded', colors: { background: '#f0fdfa', question: '#134e4a', answer: '#0f766e', button: '#0f766e', buttonText: '#ffffff' }, radius: 'large' },
}
const VELVOORT_NIGHT = {
  id: 'thm_velvoort_night',
  name: 'Velvoort night',
  tokens: { font: 'grotesk', colors: { background: '#0b1f1d', question: '#ecfdf5', answer: '#5eead4', button: '#14b8a6', buttonText: '#042f2e' }, radius: 'medium' },
}

const owner = TEAM.find((m) => m.id === 'usr_ines')
const DATA = {
  owner: { userId: owner.id, name: `${owner.first} ${owner.last}`, email: owner.email },
  members: TEAM.map((m, i) => ({
    id: `mem_${m.id.slice(4)}`,
    userId: m.id,
    name: `${m.first} ${m.last}`,
    email: m.email,
    imageUrl: null,
    picture: null,
    role: i === 0 ? 'OWNER' : m.role ?? 'MEMBER',
    status: 'active',
    memberType: 'member',
  })),
  folders: [
    ['fld_riders', 'Riders'],
    ['fld_dealers', 'Dealers'],
    ['fld_events', 'Events'],
  ],
  themes: [VELVOORT_THEME, VELVOORT_NIGHT],
  senderName: COMPANY.name,
  riders: { first: RIDER_FIRST, last: RIDER_LAST, mail: MAIL },
  forms: [
    // [id, key, title, definition, folder, theme, status, publicId, count, days, seed, created, updated, published, editors]
    { id: 'frm_vv_testride', key: 'testride', title: 'Book a test ride', definition: testRide, folderId: 'fld_riders', themeId: 'thm_velvoort', status: 'published', publicId: 'vvRide26', count: 64, days: 21, seed: 61, created: 48, updated: 0.1, published: 40, collectPartial: true, editors: [['usr_amira', 'editor'], ['usr_joris', 'results']] },
    { id: 'frm_vv_warranty', key: 'warranty', title: 'Warranty registration', definition: warranty, folderId: 'fld_riders', themeId: 'thm_velvoort', status: 'published', publicId: 'vvWarr24', count: 142, days: 60, seed: 62, created: 300, updated: 3, published: 290, editors: [['usr_amira', 'editor']] },
    { id: 'frm_vv_service', key: 'service', title: 'Service visit feedback', definition: service, folderId: 'fld_riders', themeId: 'thm_velvoort', status: 'published', publicId: 'vvServ25', count: 86, days: 30, seed: 63, created: 120, updated: 6, published: 110, editors: [] },
    { id: 'frm_vv_dealer', key: 'dealer', title: 'Become a Velvoort dealer', definition: dealer, folderId: 'fld_dealers', themeId: 'thm_velvoort_night', status: 'published', publicId: 'vvDeal27', count: 18, days: 45, seed: 64, created: 90, updated: 9, published: 85, editors: [['usr_joris', 'editor'], ['usr_erik', 'editor']] },
    { id: 'frm_vv_c3', key: 'c3', title: 'Cargo C3 concept survey', definition: c3survey, folderId: null, themeId: 'thm_velvoort', status: 'closed', publicId: 'vvC3cnpt', count: 35, days: 20, seed: 65, created: 70, updated: 22, published: 50, editors: [] },
    { id: 'frm_vv_roadshow', key: 'roadshow', title: `Spring roadshow ${year + 1} sign-up`, definition: roadshow, folderId: 'fld_events', themeId: 'thm_velvoort', status: 'draft', publicId: null, count: 0, days: 1, seed: 66, created: 2, updated: 0.02, published: null, editors: [] },
  ],
  answers: ANSWERS,
}

/**
 * Runs in the browser, inside fixtures.ts as the dev server sends it: replaces
 * the help-docs forms with Velvoort's. `lib` holds that module's own imports
 * and exports; `data` is DATA above.
 */
function velvoortForms(fx, now, lib, data) {
  const DAY = 86400000
  const iso = (t) => new Date(t).toISOString()
  const ago = (days) => iso(now.getTime() - days * DAY)

  Object.assign(lib.PREVIEW_OWNER, { userId: data.owner.userId, name: data.owner.name, email: data.owner.email, imageUrl: null })
  const ref = (userId) => {
    const m = data.members.find((x) => x.userId === userId)
    return { userId: m.userId, name: m.name, email: m.email, imageUrl: null }
  }

  const themes = data.themes.map((t) => ({ id: t.id, name: t.name, tokens: lib.formThemeTokensSchema.parse(t.tokens), isDefault: t.id === data.themes[0].id, createdAt: ago(200), updatedAt: ago(30) }))
  fx.themes = [...themes, ...fx.themes.map((t) => ({ ...t, isDefault: false }))]
  fx.settings.defaultThemeId = themes[0].id
  fx.settings.senderName = data.senderName
  fx.members = data.members

  const records = []
  for (const form of data.forms) {
    const parsed = lib.parseDefinition(form.definition)
    if (!parsed.ok) throw new Error(`Velvoort form ${form.id} is not a valid definition: ${JSON.stringify(parsed.errors ?? parsed).slice(0, 400)}`)
    const definition = parsed.definition
    const rng = lib.seededRng(form.seed)
    const pick = (items) => items[Math.floor(rng() * items.length)]
    const weighted = (weights) => {
      const entries = Object.entries(weights)
      const total = entries.reduce((s, [, w]) => s + w, 0)
      let roll = rng() * total
      for (const [k, w] of entries) {
        roll -= w
        if (roll <= 0) return k
      }
      return entries[entries.length - 1][0]
    }
    const int = (min, max) => min + Math.floor(rng() * (max - min + 1))
    const plan = data.answers[form.key] ?? {}
    const versionId = `ver_${form.id.slice(4)}_1`
    const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())

    const times = Array.from({ length: form.count }, () => {
      const back = Math.min(form.days - 1, Math.floor(Math.pow(rng(), 1.5) * form.days))
      const at = today - back * DAY + int(7, 21) * 3600000 + int(0, 59) * 60000
      return at < now.getTime() - 12 * 60000 ? at : now.getTime() - int(15, 420) * 60000
    }).sort((a, b) => a - b)

    // The answers below draw from `rng` in the same order as before, so the
    // made-up responses stay the same from run to run.
    const contactAnswer = (how, { first, last, email, index }) => {
      const value = { firstName: first, lastName: last, email, phone: `+31 6 ${int(1000, 9999)} ${int(1000, 9999)}` }
      if (how.company) value.company = how.company[index % how.company.length]
      return value
    }
    const choiceAnswer = (how) => {
      if (how.number) return Number(weighted(how.weights))
      const ids = new Set([weighted(how.weights)])
      if (how.multi && rng() < how.multi) ids.add(weighted(how.weights))
      return { choiceIds: [...ids] }
    }
    const isoDay = (at) => new Date(at).toISOString().slice(0, 10)
    // One block's answer, as `plan` describes it; undefined leaves it out.
    const answerFor = (how, who) => {
      const { index, submitted } = who
      if (how.skip && rng() < how.skip) return undefined
      if (how.contact) return contactAnswer(how, who)
      if (how.weights) return choiceAnswer(how)
      if (how.daysAhead) return isoDay(submitted + int(how.daysAhead[0], how.daysAhead[1]) * DAY)
      if (how.daysBack) return isoDay(submitted - int(how.daysBack[0], how.daysBack[1]) * DAY)
      if (how.range) return int(how.range[0], how.range[1])
      if (how.yes !== undefined) return rng() < how.yes
      if (how.texts) return how.company ? how.texts[index % how.texts.length] : pick(how.texts)
      if (how.frame) return `VV${int(1, 9)}${pick(['K', 'M', 'R', 'T'])}${int(1, 9)}${pick(['A', 'C', 'P', 'X'])}${int(1, 9)}`
      if (how.legal) return true
      return undefined
    }

    const responses = []
    const activity = []
    times.forEach((submitted, index) => {
      const first = pick(data.riders.first)
      const last = pick(data.riders.last)
      const email = `${first}.${last}`.toLowerCase().normalize('NFD').replace(/[^a-z.]/g, '') + '@' + pick(data.riders.mail)
      const raw = {}
      for (const [blockId, how] of Object.entries(plan)) {
        const value = answerFor(how, { first, last, email, index, submitted })
        if (value !== undefined) raw[blockId] = value
      }
      const result = lib.evaluateSubmission(definition, { answers: raw })
      const durationMs = int(40000, 260000)
      const source = weighted({ link: 5, embed: 4, email: 2, qr: 1 })
      const [browser, os] = pick([
        ['Safari', 'iOS'],
        ['Chrome', 'Android'],
        ['Chrome', 'Windows'],
        ['Safari', 'macOS'],
        ['Firefox', 'Windows'],
        ['Chrome', 'macOS'],
      ])
      const id = `rsp_${form.id.slice(4)}_${String(index + 1).padStart(3, '0')}`
      responses.push({
        id,
        formId: form.id,
        versionId,
        versionNumber: 1,
        number: index + 1,
        status: 'completed',
        answers: result.answers,
        hidden: {},
        variables: {},
        score: null,
        endingId: result.endingId,
        respondentEmail: email,
        respondent: null,
        personId: null,
        invitationId: null,
        lastBlockId: result.path[result.path.length - 1] ?? null,
        answeredCount: Object.keys(result.answers).length,
        abandoned: false,
        metadata: { source, device: os === 'iOS' || os === 'Android' ? 'phone' : 'desktop', browser, os, country: pick(['NL', 'NL', 'NL', 'BE', 'DE', 'DE', 'FR', 'DK', 'SE']) },
        files: [],
        startedAt: iso(submitted - durationMs),
        submittedAt: iso(submitted),
        durationMs,
        updatedAt: iso(submitted),
      })
      activity.push({ at: iso(submitted - durationMs), source, completed: true, path: result.path, exitBlockId: null, responseId: id })
    })
    const topLevel = definition.blocks.filter((b) => b.type !== 'page_break').map((b) => b.id)
    for (let i = 0; i < Math.round(form.count * 0.3); i += 1) {
      const back = Math.min(form.days - 1, Math.floor(Math.pow(rng(), 1.5) * form.days))
      const exit = Math.min(topLevel.length - 1, Math.floor(Math.pow(rng(), 1.8) * topLevel.length))
      activity.push({ at: iso(Math.min(today - back * DAY + int(8, 20) * 3600000, now.getTime() - 20 * 60000)), source: weighted({ link: 5, embed: 4, email: 2, qr: 1 }), completed: false, path: topLevel.slice(0, exit + 1), exitBlockId: topLevel[exit], responseId: null })
    }
    activity.sort((a, b) => a.at.localeCompare(b.at))

    const publishedAt = form.published === null ? null : ago(form.published)
    const detail = lib.buildFormDetail({
      id: form.id,
      title: form.title,
      definition,
      folderId: form.folderId,
      themeId: form.themeId,
      status: form.status,
      publicId: form.publicId,
      createdAt: ago(form.created),
      updatedAt: ago(form.updated),
      publishedAt,
      revision: 4 + (form.seed % 7),
      hasUnpublishedChanges: false,
      versionId: publishedAt ? versionId : null,
      responseCount: responses.length,
      lastResponseAt: responses[responses.length - 1]?.submittedAt ?? null,
      settings: form.collectPartial ? { collectPartial: true, sendReceipt: true } : {},
    })
    const tokens = themes.find((t) => t.id === form.themeId)?.tokens ?? null
    records.push({
      detail,
      versions: publishedAt ? [{ id: versionId, number: 1, publishedAt, publishedBy: lib.PREVIEW_OWNER, responseCount: responses.length, definition, theme: tokens }] : [],
      access: form.editors.map(([userId, role]) => ({ user: ref(userId), role })),
      responses,
      activity,
      invitations: [],
      integrations: [],
      subscription: 'instant',
    })
  }
  fx.records = records
  fx.folders = data.folders.map(([id, name], position) => ({ id, name, position, formCount: records.filter((r) => r.detail.folderId === id).length, createdAt: ago(300), updatedAt: ago(30) }))
  fx.usage.used = records.reduce((s, r) => s + r.responses.filter((x) => Date.parse(x.submittedAt) >= Date.parse(fx.usage.periodStart)).length, 0)
  fx.usage.limit = 2500
  return fx
}

/** Serves fixtures.ts with the Velvoort wrapper appended. */
async function mockRoutes(page, env) {
  await velvoort([])(page, env)
  await page.route(/\/app\/preview\/weldforms\/fixtures\.ts(\?.*)?$/, async (route) => {
    const response = await route.fetch()
    const source = await response.text()
    const patch = `
;{
  const __helpDocsFixtures = buildFixtures;
  buildFixtures = function (now = new Date()) {
    const fx = __helpDocsFixtures(now);
    return (${velvoortForms.toString()})(fx, now, { parseDefinition, evaluateSubmission, buildFormDetail, seededRng, PREVIEW_OWNER, formThemeTokensSchema }, ${JSON.stringify(DATA)});
  };
}
`
    const headers = Object.fromEntries(Object.entries(response.headers()).filter(([name]) => name !== 'content-length' && name !== 'etag'))
    await route.fulfill({ status: 200, body: `${source}\n${patch}`, headers: { ...headers, 'content-type': 'text/javascript' } })
  })
}

/** Folds the module's own menu (it only holds "Forms"), so the editor gets the room. */
const foldModuleMenu = async (page) => {
  await page.locator('[data-sidebar="trigger"]').first().click()
  await page.waitForTimeout(400)
}

/** Parks the mouse on the empty part of the top bar, so nothing shows its hover state. */
const restMouse = async (page) => page.mouse.move(700, 30)

/** Scrolls the page's scroll area so `text` sits `offset` px below its top. */
const scrollTo = (text, offset) => async (page) => {
  await page
    .getByText(text, { exact: true })
    .first()
    .evaluate((el, gap) => {
      let scroller = el.parentElement
      while (scroller && !(scroller.scrollHeight > scroller.clientHeight && ['auto', 'scroll'].includes(getComputedStyle(scroller).overflowY))) {
        scroller = scroller.parentElement
      }
      scroller.scrollTop += el.getBoundingClientRect().top - scroller.getBoundingClientRect().top - gap
    }, offset)
}

/** Fills the date range with the form's last three weeks, so the inputs show dates, not a placeholder. */
const lastThreeWeeks = async (page) => {
  const iso = (days) => new Date(Date.now() - days * 86400000).toISOString().slice(0, 10)
  const inputs = page.locator('input[aria-haspopup="dialog"]')
  await inputs.nth(0).fill(iso(20))
  await inputs.nth(1).fill(iso(0))
  await page.locator('body').click({ position: { x: 1000, y: 200 } }).catch(() => {})
}

export default [
  appShot('weldforms', 1, 'The builder with the "Book a test ride" form: the questions, a live preview and the settings of the selected question', '/weldforms/frm_vv_testride/edit', 'text=Which bike would you like to try?', {
    mockRoutes,
    steps: async (page) => {
      await foldModuleMenu(page)
      await page.getByText('Which bike would you like to try?').first().click()
      await page.waitForTimeout(800)
      await restMouse(page)
    },
  }),
  appShot('weldforms', 2, 'The dealer application form in the dark Velvoort theme, with all questions on one page', '/weldforms/frm_vv_dealer/design', 'text=Velvoort night', {
    mockRoutes,
    steps: async (page) => {
      await foldModuleMenu(page)
      await page.getByText('Why Velvoort?').first().waitFor()
      await page.waitForTimeout(600)
      await restMouse(page)
    },
  }),
  appShot('weldforms', 3, 'Results of the service feedback form: the recommendation score, how happy riders are with the repair and what was fixed', '/weldforms/frm_vv_service/results?tab=summary', 'text=What did we work on?', {
    mockRoutes,
    steps: async (page) => {
      await scrollTo('How likely are you to recommend Velvoort to a friend?', 24)(page)
      await restMouse(page)
    },
  }),
  appShot('weldforms', 4, 'Insights for the test ride form: views, starts, completions and activity by day', '/weldforms/frm_vv_testride/results?tab=insights', 'text=Where people drop off', {
    mockRoutes,
    steps: async (page) => {
      await lastThreeWeeks(page)
      await page.waitForTimeout(600)
      await restMouse(page)
    },
  }),
]
