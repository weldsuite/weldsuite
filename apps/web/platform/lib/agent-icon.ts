import { isKnownLucideIcon } from '@weldsuite/ui/components/lucide-dynamic-icon';

/** What an agent's `icon` holds: a picture's address, an emoji, the Claude logo or the name of a Lucide icon. */
export type AgentIconKind = 'empty' | 'image' | 'emoji' | 'claude' | 'lucide' | 'fallback';

/** The icon of a connected Claude Code agent (`CONNECTED_ICON` in `rust/modules/agent/src/connected.rs`). */
const CLAUDE_ICON = 'Claude';

/** The address of a picture, as opposed to an agent's emoji or icon name. */
export function isImageUrl(value: string | null | undefined): value is string {
  return !!value && /^(https?:|data:|blob:|\/)/.test(value);
}

/** A glyph (emoji / ZWJ sequence), not a word like "Receipt". */
function isEmojiIcon(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 16) return false;
  if (/[A-Za-z0-9]/.test(trimmed)) return false;
  return /\p{Extended_Pictographic}/u.test(trimmed);
}

export function classifyAgentIcon(icon: string | null | undefined): AgentIconKind {
  if (!icon?.trim()) return 'empty';
  if (isImageUrl(icon)) return 'image';
  if (isEmojiIcon(icon)) return 'emoji';
  if (icon === CLAUDE_ICON) return 'claude';
  if (isKnownLucideIcon(icon)) return 'lucide';
  return 'fallback';
}
