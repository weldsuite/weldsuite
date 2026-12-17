/**
 * Helpers for the App Store images (`./<app code>.mjs`), captured by
 * `../capture-app-store.mjs`.
 *
 * `appShot(app, n, alt, route, readySelector, options)` is image `n` of an
 * app's gallery: the real screen mounted under `/preview<route>` (the help
 * docs' preview routes, `apps/web/platform/src/routes/preview`), answered by
 * `options.mockRoutes(page, env)` and brought to the right state by
 * `options.steps(page)` once `readySelector` is visible. `alt` describes the
 * picture for the App Store; it is shown as written.
 */
import { fixtures, list, minutesAgo, hoursAgo, daysAgo, daysFromNow, PREVIEW_API_ORIGIN } from '../screenshots/shot.mjs'
import { COMPANY, ME, TEAM } from './company.mjs'

export { fixtures, list, minutesAgo, hoursAgo, daysAgo, daysFromNow, PREVIEW_API_ORIGIN }

export function appShot(app, n, alt, route, readySelector, options = {}) {
  return {
    app,
    n,
    alt,
    url: (env) => `${env.platformBase}/preview${route}`,
    // Some modules' preview shells mark the frame only for videos.
    selector: '[data-screenshot-frame], [data-video-frame]',
    readySelector,
    waitUntil: 'load',
    ...options,
  }
}

/** A workspace member in the `/api/team-members` shape. */
export function teamMember(m, index = 0) {
  return {
    id: `wm_${m.id.slice(4)}`,
    userId: m.id,
    email: m.email,
    firstName: m.first,
    lastName: m.last,
    name: m.name,
    fullName: m.name,
    displayName: m.name,
    imageUrl: null,
    avatarUrl: null,
    role: m.role,
    roleId: `role_${m.role.toLowerCase()}`,
    roleName: m.role === 'OWNER' ? 'Owner' : m.role === 'ADMIN' ? 'Admin' : 'Member',
    status: 'ACTIVE',
    title: m.title,
    jobTitle: m.title,
    department: m.department,
    joinedAt: daysAgo(700 - index * 37),
    createdAt: daysAgo(700 - index * 37),
    updatedAt: daysAgo(3),
    lastActiveAt: minutesAgo(5 + index * 11),
  }
}

export const TEAM_MEMBERS = TEAM.map(teamMember)

/**
 * The calls every screen's shell makes (the member list, the signed-in
 * profile), answered as Velvoort. Put them after an app's own handlers:
 * the first match wins.
 */
export const shellHandlers = [
  [/^GET \/api\/team-members$/, () => list(TEAM_MEMBERS)],
  [
    /^GET \/api\/settings\/profile$/,
    () => ({
      data: {
        id: ME.id,
        email: ME.email,
        firstName: ME.first,
        lastName: ME.last,
        fullName: ME.name,
        imageUrl: null,
        jobTitle: ME.title,
        timezone: 'Europe/Amsterdam',
        locale: 'en-GB',
      },
    }),
  ],
]

/** `fixtures` with the shell's handlers after the app's own. */
export const velvoort = (handlers) => fixtures([...handlers, ...shellHandlers])

export { COMPANY }
