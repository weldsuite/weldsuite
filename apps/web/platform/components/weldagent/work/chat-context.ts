import type { AiChatContext } from '@weldsuite/app-api-client/schemas/ai';
import type { EntityContext } from '@/components/weldagent-wrapper';

/** A string field of the page context, cut to what the chat request accepts. */
function contextText(data: Record<string, unknown> | undefined, key: string, max: number): string | undefined {
  const value = data?.[key];
  return typeof value === 'string' && value ? value.slice(0, max) : undefined;
}

/** The spreadsheet open next to the chat (WeldSheets publishes it, with the cells selected), for the agent to work on. */
export function chatContextOf(entity: EntityContext | null | undefined): AiChatContext | undefined {
  if (entity?.type !== 'sheet' || !entity.id) return undefined;
  return {
    sheet: {
      id: entity.id,
      name: entity.title?.slice(0, 255),
      tab: contextText(entity.data, 'tab', 200),
      selection: contextText(entity.data, 'selection', 200),
    },
  };
}
