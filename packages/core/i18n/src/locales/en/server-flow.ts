/**
 * WeldFlow text the server writes: the project portal's name in its sign-in
 * mail and the published lessons-learned page. Exported by `pnpm rust:i18n`.
 */
export const serverStrings = {
  portalName: '{workspace} project portal',
  lessons: {
    category: {
      wentWell: 'Went well',
      wentBadly: "Didn't go well",
      doDifferently: 'Do differently',
    },
    votes: { one: '{count} vote', other: '{count} votes' },
    title: 'Lessons learned: {project}',
  },
};
