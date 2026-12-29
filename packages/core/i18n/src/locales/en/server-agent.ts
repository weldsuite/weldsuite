/**
 * What a connected agent (Claude Code on its owner's computer) says in a chat by
 * itself. The words `approve`, `reject` and `stop` are what it understands in
 * every language. Exported by `pnpm rust:i18n`.
 */
export const serverStrings = {
  connected: {
    onlyOwner: "I run on {name}'s computer, so only {name} can give me work.",
    anOwner: "my owner",
    notFromApi: "I only take work written in WeldChat itself, not through the API or a connected assistant.",
    severalApprovals: "Several things wait for your approval. Use the buttons to say which one.",
    paused: "I'm paused. Activate me under Agents to give me work.",
    offline: "I'm not connected right now. I'll start on this when `weld agent connect` runs on your computer.",
    stopped: "Stopped.",
    nothingToStop: "I wasn't working on anything here.",
    interrupted: "I was interrupted before I finished this. Ask me again to continue.",
    approval: "I need your approval for this:",
    approvalHow: "Approve or reject it here, or answer `approve` or `reject`.",
    done: "Done.",
    failed: "Sorry, I could not finish this: {reason}",
    tooLong: "(The rest of this reply was too long to post.)",
  },
  // The agent every workspace has from the start.
  defaultAgent: {
    name: "Assistant",
    description: "Helps everyone in the workspace: looks things up, answers questions and makes or changes records, spreadsheets and presentations when you ask.",
  },
};
