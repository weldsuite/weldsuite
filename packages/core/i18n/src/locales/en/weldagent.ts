/**
 * WeldAgent screens in the platform (app/agents) that are not part of common.agents.
 */
export const weldagent = {
  // Counts shown by the agent chat and the access settings; `plural()` picks the form.
  toolsUsed: { one: 'Used {count} tool', other: 'Used {count} tools' },
  toolsUnlocked: { one: 'These grants unlock {count} WeldSuite tool.', other: 'These grants unlock {count} WeldSuite tools.' },
  // The assistant's own lookups in a reply's tool list; other tools show their name.
  toolNames: {
    searchHelp: 'Search the help center',
    readHelp: 'Read a help guide',
    findTools: 'Find the right tool',
  },
  toolFailed: 'failed',
  toolWaiting: 'waiting for your approval',
};
