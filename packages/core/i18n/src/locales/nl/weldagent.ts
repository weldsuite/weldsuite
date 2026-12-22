/**
 * WeldAgent screens in the platform (app/agents) that are not part of common.agents.
 */
export const weldagent = {
  // Aantallen in de agentchat en de toegangsinstellingen; `plural()` kiest de vorm.
  toolsUsed: { one: '{count} tool gebruikt', other: '{count} tools gebruikt' },
  toolsUnlocked: { one: 'Deze rechten ontgrendelen {count} WeldSuite-tool.', other: 'Deze rechten ontgrendelen {count} WeldSuite-tools.' },
  // De eigen zoekacties van de assistent in de toollijst van een antwoord; andere tools tonen hun naam.
  toolNames: {
    searchHelp: 'Helpcentrum doorzoeken',
    readHelp: 'Een helpartikel lezen',
    findTools: 'De juiste tool zoeken',
  },
  toolFailed: 'mislukt',
  toolWaiting: 'wacht op je goedkeuring',
};
