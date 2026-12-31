// WeldDrive: My Drive (welddrive/index.md) and its New menu (welddrive/manage-files.md).
import { daysAgo, fixtures, hoursAgo, minutesAgo, moduleShot } from './shot.mjs'

const folder = (id, name, created, updated = created) => ({
  id,
  name,
  parentId: null,
  color: null,
  icon: null,
  createdById: 'usr_alex',
  generalAccess: 'workspace_view',
  metadata: null,
  createdAt: created,
  updatedAt: updated,
  deletedAt: null,
  accessRole: 'owner',
  effectiveAccess: 'workspace_view',
})

const folders = [
  folder('fld_contracts', 'Contracts', daysAgo(120), daysAgo(3)),
  folder('fld_finance', 'Finance 2026', daysAgo(340), daysAgo(1)),
  folder('fld_marketing', 'Marketing', daysAgo(200), hoursAgo(5)),
  folder('fld_photos', 'Product photos', daysAgo(90), daysAgo(9)),
]

const file = (id, name, fileType, mimeType, fileSize, updated, extra = {}) => ({
  id,
  name,
  fileType,
  mimeType,
  fileSize,
  url: null,
  thumbnailUrl: null,
  source: 'drive',
  sourceLabel: 'My Drive',
  navigateTo: null,
  folderId: null,
  isStarred: false,
  createdAt: updated,
  updatedAt: updated,
  uploadedById: 'usr_alex',
  isWeldDoc: false,
  entityType: null,
  description: null,
  accessRole: 'owner',
  effectiveAccess: 'workspace_view',
  ...extra,
})

const files = [
  file('fil_proposal', 'Website relaunch proposal', 'document', 'application/vnd.weldsuite.doc+json', 48_200, minutesAgo(25), { navigateTo: '/welddocs/doc_proposal' }),
  file('fil_budget', 'Event budget 2027', 'spreadsheet', 'application/vnd.weldsuite.spreadsheet', 21_400, minutesAgo(40), { navigateTo: '/weldsheets/sht_budget' }),
  file('fil_brand', 'Brand guidelines 2027.pdf', 'pdf', 'application/pdf', 4_820_000, hoursAgo(3), { isStarred: true }),
  file('fil_floor', 'Office floor plan.png', 'image', 'image/png', 1_240_000, hoursAgo(26)),
  file('fil_board', 'Spring campaign brainstorm', 'whiteboard', 'application/vnd.weldsuite.board+json', 36_900, daysAgo(2), { navigateTo: '/weldboard/brd_campaign' }),
  file('fil_sales', 'Q4 sales report.xlsx', 'spreadsheet', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 312_000, daysAgo(3)),
  file('fil_demo', 'Product demo.mp4', 'video', 'video/mp4', 58_400_000, daysAgo(6)),
  file('fil_prices', 'Supplier price list.csv', 'spreadsheet', 'text/csv', 18_700, daysAgo(8)),
  file('fil_team', 'Team outing, September.jpg', 'image', 'image/jpeg', 3_610_000, daysAgo(12)),
  file('fil_logos', 'Logo pack.zip', 'archive', 'application/zip', 9_150_000, daysAgo(20)),
]

const pagination = (rows) => ({ page: 1, pageSize: 50, totalCount: rows.length, totalPages: 1, hasMore: false })

export const driveHandlers = [
  [/^GET \/api\/files$/, () => ({ success: true, data: files, pagination: pagination(files) })],
  [/^GET \/api\/folders$/, ({ url }) => ({ success: true, data: url.searchParams.get('parentId') ? [] : folders })],
  ['GET /api/drive/trash', () => ({ data: { files: [], folders: [] } })],
]

export const mockRoutes = fixtures(driveHandlers)

const ready = 'text=Website relaunch proposal'

export default [
  moduleShot('welddrive-my-drive.png', '/welddrive', ready, { mockRoutes }),
  moduleShot('welddrive-new-menu.png', '/welddrive', ready, {
    mockRoutes,
    steps: async (page) => {
      await page.getByRole('button', { name: 'New', exact: true }).click()
      await page.getByRole('menuitem').first().waitFor()
      await page.waitForTimeout(400)
    },
  }),
]
