/**
 * Hoe systeemmails datums en tijden in het Nederlands schrijven. Zie
 * `../en/server-email-format.ts`.
 */
export const serverStrings = {
  date: {
    long: '{weekday} {d} {month} {y}',
  },
  time: {
    pattern: '{hh}:{mm}',
    am: 'a.m.',
    pm: 'p.m.',
  },
  when: {
    joiner: 'om',
  },
  zone: {
    column: '1',
  },
};
