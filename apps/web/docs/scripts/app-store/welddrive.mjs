// WeldDrive's App Store images: Velvoort's drive, the technical drawings
// folder with a file's details, and sharing the Cargo C3 photos folder.
// Data from `./company.mjs`.
import { ME, member } from './company.mjs'
import { appShot, daysAgo, hoursAgo, minutesAgo, velvoort } from './shot.mjs'

const folder = (id, name, owner, created, extra = {}) => ({
  id,
  name,
  parentId: null,
  color: null,
  icon: null,
  createdById: owner,
  generalAccess: 'workspace_view',
  metadata: null,
  createdAt: created,
  updatedAt: created,
  deletedAt: null,
  accessRole: owner === ME.id ? 'owner' : 'editor',
  effectiveAccess: 'workspace_view',
  ...extra,
})

const folders = [
  folder('fld_c3photos', 'Cargo C3 photos', 'usr_chloe', hoursAgo(2)),
  folder('fld_drawings', 'Technical drawings', 'usr_lukas', daysAgo(1)),
  folder('fld_contracts', 'Dealer contracts', 'usr_joris', daysAgo(4)),
  folder('fld_marketing', 'Marketing assets', 'usr_ines', daysAgo(6)),
  folder('fld_finance', 'Finance 2026', 'usr_femke', daysAgo(9)),
]

const MIME = {
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  jpg: 'image/jpeg',
  png: 'image/png',
  mp4: 'video/mp4',
  zip: 'application/zip',
  csv: 'text/csv',
  step: 'model/step',
  dwg: 'image/vnd.dwg',
  dxf: 'image/vnd.dxf',
}

const TYPE = { pdf: 'pdf', xlsx: 'spreadsheet', csv: 'spreadsheet', docx: 'document', jpg: 'image', png: 'image', mp4: 'video', zip: 'archive' }

let fileCount = 0
/** A drive file; its type and MIME type follow the extension. */
const file = (name, size, updated, owner, extra = {}) => {
  const ext = name.split('.').pop()
  fileCount += 1
  return {
    id: `fil_${String(fileCount).padStart(3, '0')}`,
    name,
    fileType: TYPE[ext] ?? 'file',
    mimeType: MIME[ext] ?? 'application/octet-stream',
    fileSize: size,
    url: null,
    thumbnailUrl: null,
    source: 'drive',
    sourceLabel: 'My Drive',
    navigateTo: null,
    folderId: null,
    isStarred: false,
    createdAt: updated,
    updatedAt: updated,
    uploadedById: owner,
    isWeldDoc: false,
    entityType: null,
    description: null,
    accessRole: owner === ME.id ? 'owner' : 'editor',
    effectiveAccess: 'workspace_view',
    ...extra,
  }
}

/** A WeldSheets sheet or WeldDocs document kept in the drive. */
const appFile = (name, fileType, mimeType, size, updated, owner, navigateTo) =>
  file(name, size, updated, owner, { fileType, mimeType, navigateTo })

const FRAME_DRAWING = 'C3 frame, rev F.pdf'

const files = [
  // The top of the drive.
  file('Cargo C3 launch plan.pdf', 2_480_000, minutesAgo(18), 'usr_chloe', { isStarred: true }),
  appFile('Spring roadshow budget', 'spreadsheet', 'application/vnd.weldsuite.spreadsheet', 34_200, minutesAgo(52), 'usr_joris', '/weldsheets/sht_roadshow'),
  appFile('Dealer onboarding guide', 'document', 'application/vnd.weldsuite.doc+json', 61_800, hoursAgo(3), 'usr_amira', '/welddocs/doc_onboarding'),
  file('Price list 2027, dealers.xlsx', 418_000, hoursAgo(5), 'usr_femke', { isStarred: true }),
  file('Stad S8 assembly video.mp4', 182_400_000, hoursAgo(27), 'usr_mehmet'),
  file('Eurobike 2026 booth photos.zip', 96_300_000, daysAgo(2), 'usr_ines'),
  file('Battery safety datasheet PP625.pdf', 1_140_000, daysAgo(3), 'usr_lukas'),
  file('Warranty claims, November.csv', 48_600, daysAgo(5), 'usr_amira'),
  file('Velvoort logo pack.zip', 12_900_000, daysAgo(11), 'usr_ines'),

  // Cargo C3 photos
  ...[
    ['C3 studio, front three-quarter.jpg', 6_420_000, 2],
    ['C3 studio, side profile.jpg', 5_980_000, 2],
    ['C3 box open, two child seats.jpg', 7_110_000, 3],
    ['C3 on Oudegracht, morning light.jpg', 8_240_000, 26],
    ['C3 display close-up.jpg', 3_870_000, 26],
    ['C3 loading crates, bakery shoot.jpg', 7_560_000, 50],
    ['C3 rain cover fitted.jpg', 4_930_000, 51],
    ['C3 frame colours, sage and sand.png', 2_310_000, 73],
    ['C3 launch video rough cut.mp4', 412_000_000, 98],
  ].map(([name, size, hours]) => file(name, size, hoursAgo(hours), 'usr_chloe', { folderId: 'fld_c3photos' })),

  // Technical drawings
  ...[
    [FRAME_DRAWING, 3_320_000, 20, 'usr_lukas', 'Frame for the Cargo C3, revision F: longer box (+90 mm), new kickstand mount and cable ports for the 750 Wh battery. Signed off by Lukas and the frame supplier on 12 December.'],
    ['C3 frame, rev F.step', 28_700_000, 20, 'usr_lukas'],
    ['C3 box hinge detail.dwg', 1_960_000, 46, 'usr_lukas'],
    ['C3 kickstand mount.dxf', 412_000, 70, 'usr_lukas'],
    ['C3 battery cradle, 750 Wh.pdf', 1_270_000, 94, 'usr_ravi'],
    ['PowerPack 625 mount.pdf', 1_480_000, 200, 'usr_ravi'],
    ['Stad S8 wiring harness.pdf', 2_050_000, 410, 'usr_lukas'],
    ['Trek T10 rear rack, rev C.pdf', 890_000, 520, 'usr_lukas'],
    ['Speed S45 fork geometry.pdf', 1_120_000, 610, 'usr_lukas'],
    ['Torque specs, all models.xlsx', 96_000, 700, 'usr_mehmet'],
  ].map(([name, size, hours, owner, description]) =>
    file(name, size, hoursAgo(hours), owner, { folderId: 'fld_drawings', description: description ?? null, createdAt: daysAgo(30 + hours / 24) }),
  ),

  // Dealer contracts
  ...[
    ['Rad & Tour GmbH, dealer agreement 2027.pdf', 412_000, 4],
    ['Nordic Ride AB, dealer agreement.pdf', 398_000, 19],
    ['Fietshuis Amstel, dealer agreement.pdf', 377_000, 61],
    ['Pedal Point Antwerpen, dealer agreement.pdf', 402_000, 88],
    ['Dealer terms 2027, template.docx', 84_000, 9],
  ].map(([name, size, days]) => file(name, size, daysAgo(days), 'usr_joris', { folderId: 'fld_contracts' })),
]

const pagination = (rows) => ({ page: 1, pageSize: 50, totalCount: rows.length, totalPages: 1, hasMore: false })

const person = (id) => {
  const m = member(id)
  return { userId: m.id, name: m.name, email: m.email, picture: null }
}

const shares = (rows, by) =>
  rows.map(([id, role, days]) => ({ ...person(id), role, sharedBy: by, createdAt: daysAgo(days) }))

/** The C3 photos folder: the launch team edits, sales may look. */
const photoSharing = {
  owner: person('usr_chloe'),
  generalAccess: 'restricted',
  effectiveGeneralAccess: 'restricted',
  accessRole: 'editor',
  shares: shares([
    ['usr_ines', 'editor', 40],
    ['usr_sanne', 'editor', 40],
    ['usr_lukas', 'editor', 31],
    ['usr_joris', 'viewer', 12],
    ['usr_erik', 'viewer', 12],
  ], 'usr_chloe'),
  inherited: [],
}

/** The technical drawings: engineering edits, service may look. */
const drawingSharing = {
  owner: person('usr_lukas'),
  generalAccess: 'workspace_view',
  effectiveGeneralAccess: 'workspace_view',
  accessRole: 'editor',
  shares: shares([
    ['usr_ravi', 'editor', 120],
    ['usr_chloe', 'editor', 64],
    ['usr_mehmet', 'viewer', 30],
  ], 'usr_lukas'),
  inherited: [],
}

const handlers = [
  [/^GET \/api\/files$/, () => ({ success: true, data: files, pagination: pagination(files) })],
  [
    /^GET \/api\/folders$/,
    ({ url }) => {
      if (url.searchParams.get('all')) return { success: true, data: folders }
      const parentId = url.searchParams.get('parentId')
      return { success: true, data: folders.filter((f) => (f.parentId ?? null) === (parentId ?? null)) }
    },
  ],
  [/^GET \/api\/folders\/[^/]+\/shares$/, () => ({ data: photoSharing })],
  [/^GET \/api\/files\/[^/]+\/shares$/, () => ({ data: drawingSharing })],
  [/^GET \/api\/files\/[^/]+\/public-link$/, () => ({ data: { allowed: true, linkable: false, configured: true, link: null } })],
  [/^GET \/api\/audit-logs/, () => ({ data: [], pagination: { totalCount: 0, hasMore: false, cursor: null } })],
  ['GET /api/drive/trash', () => ({ data: { files: [], folders: [] } })],
]

// The mouse rests in the empty part of the app menu, away from any row's hover buttons.
const restMouse = async (page) => page.mouse.move(200, 700)

/** The share dialog's in-app link, as a weldsuite.eu workspace shows it (not the local dev host). */
const showHostedLinks = async (page) =>
  page.evaluate(() => {
    for (const input of document.querySelectorAll('[role="dialog"] input[readonly]')) {
      input.value = input.value.replace(window.location.origin, 'https://app.weldsuite.eu')
    }
  })

export default [
  appShot('welddrive', 1, "Velvoort's drive: team folders, launch plans, price lists and videos in one list", '/welddrive', 'text=Cargo C3 launch plan', {
    mockRoutes: velvoort(handlers),
    steps: restMouse,
  }),
  appShot('welddrive', 2, "The technical drawings folder, with a frame drawing's details and who can open it", '/welddrive?folderId=fld_drawings', `text=${FRAME_DRAWING}`, {
    mockRoutes: velvoort(handlers),
    steps: async (page) => {
      await page.getByText(FRAME_DRAWING, { exact: true }).click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'Details' }).click()
      await page.getByText('Erik Lindqvist').or(page.getByText('Mehmet Yılmaz')).first().waitFor()
      await restMouse(page)
    },
  }),
  appShot('welddrive', 3, 'Sharing the Cargo C3 photos folder: the launch team can edit, sales can view', '/welddrive', 'text=Cargo C3 photos', {
    mockRoutes: velvoort(handlers),
    steps: async (page) => {
      await page.getByText('Cargo C3 photos', { exact: true }).click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'Share' }).click()
      await page.getByRole('dialog').getByText('Erik Lindqvist').waitFor()
      await showHostedLinks(page)
      await restMouse(page)
    },
  }),
]
