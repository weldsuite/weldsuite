/**
 * A trigger made outside the editor (the API, an MCP client, a generated draft)
 * keeps its settings under `config`, where the engine reads them too. The panel
 * and the checklist read them flat, and showed such a trigger as not set up.
 * What is already flat wins, as it does in the engine.
 */
export function flattenTriggerConfig<T extends Record<string, unknown>>(trigger: T): T {
  const { config } = trigger;
  if (!config || typeof config !== 'object') return trigger;
  const flat: Record<string, unknown> = { ...trigger };
  for (const [key, value] of Object.entries(config)) flat[key] ??= value;
  return flat as T;
}
