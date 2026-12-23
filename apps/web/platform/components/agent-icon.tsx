import { Bot } from 'lucide-react';
import { LucideDynamicIcon } from '@weldsuite/ui/components/lucide-dynamic-icon';
import { ClaudeLogo } from '@/components/claude-logo';
import { cn } from '@/lib/utils';
import { classifyAgentIcon } from '@/lib/agent-icon';

interface AgentIconProps {
  /** The agent's `icon`, or the `authorAvatar` of a message it wrote. */
  icon: string | null | undefined;
  /** Sizes the drawn icon (`size-3`); an emoji takes the text size around it, a picture fills the tile. */
  className?: string;
}

/**
 * An agent's icon inside a tile or avatar: its picture, emoji, Claude logo or Lucide icon,
 * and a robot when it has none. Use it instead of the bare value, which can be
 * the name of an icon ("Terminal"). Decorative: the agent's name stands beside it.
 */
export function AgentIcon({ icon, className }: Readonly<AgentIconProps>) {
  const kind = classifyAgentIcon(icon);
  if (icon && kind === 'image') return <img src={icon} alt="" className="size-full rounded-[inherit] object-cover" />;
  if (icon && kind === 'emoji') return <span aria-hidden="true">{icon}</span>;
  if (kind === 'claude') return <ClaudeLogo className={className} />;
  const robot = <Bot aria-hidden="true" className={cn('text-muted-foreground', className)} />;
  if (icon && kind === 'lucide') {
    return <LucideDynamicIcon name={icon} className={cn('text-muted-foreground', className)} fallback={robot} />;
  }
  return robot;
}
