/** Names the server's action and trigger catalogs in the user's language; the API has them in English only. */

type Named = Readonly<{ id: string; name: string; description: string }>;
type Labels = Readonly<Record<string, { name?: string; description?: string } | undefined>>;

function localize<T extends Named>(entry: T, label: Labels[string]): T {
  if (!label) return entry;
  return { ...entry, name: label.name ?? entry.name, description: label.description ?? entry.description };
}

/** `labels` is `t.weldconnect.addNodePanel.actions`. An action without a translation keeps the API's text. */
export function localizeActionTypes<T extends Named>(actions: readonly T[], labels: Labels): T[] {
  return actions.map((action) => localize(action, labels[action.id]));
}

/** `labels` is `t.weldconnect.triggers.types`. A trigger without its own translation takes its category's. */
export function localizeTriggerTypes<T extends Named & { category: string }>(triggers: readonly T[], labels: Labels): T[] {
  return triggers.map((trigger) => localize(trigger, labels[trigger.id] ?? labels[trigger.category]));
}
