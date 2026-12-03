import { useId, type ComponentType, type ReactNode } from 'react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import { Avatar, AvatarFallback } from '@weldsuite/ui/components/avatar';
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from '@weldsuite/ui/components/sidebar';
import { Check, ChevronsUpDown, Plus } from 'lucide-react';
import { cn } from '@/lib/utils';
import { getAvatarColor } from '@/components/shared/conversation-list/utils';

export interface ScopeOption {
  id: string;
  name: string;
  /** Second line, e.g. "NL · EUR" or an email address. */
  description?: string;
  /** Shown in the rounded square instead of the name's initial. */
  icon?: ComponentType<{ className?: string }>;
  /** Names shown as two overlapping coloured squares, the first in front (e.g. "All accounts"). */
  stack?: string[];
  /**
   * Draws the avatar instead of the name's initial, e.g. a mail account's own
   * avatar, so it looks the same here as elsewhere in the module. Gets the
   * size and font-size classes for where it shows.
   */
  avatar?: (className: string) => ReactNode;
  /** Extra content at the end of the menu row (a badge, a default toggle). */
  trailing?: ReactNode;
}

interface SidebarScopeSwitcherProps {
  options: ScopeOption[];
  currentId: string | null | undefined;
  onSelect: (id: string) => void;
  /** Menu heading, e.g. "Legal entity". Left out, the menu starts with the options. */
  label?: string;
  /** Trigger text while nothing is selected. */
  placeholder: string;
  addLabel?: string;
  onAdd?: () => void;
}

/**
 * The first two names as overlapping rounded squares: the second behind at the
 * top right, the first in front at the bottom left. The gap between them is
 * cut out of the back square, so it reads on any background (hover, menu).
 */
type ScopeAvatarSize = 'sm' | 'lg' | 'xl';

const AVATAR_BOX: Record<ScopeAvatarSize, string> = { sm: 'h-5 w-5', lg: 'h-[25px] w-[25px]', xl: 'h-[28px] w-[28px]' };

function StackAvatar({ names, size }: { names: string[]; size: ScopeAvatarSize }) {
  const maskId = useId();
  const [front, back] = names;
  // The sidebar button shrinks a direct svg child to 16px, and the menu item any
  // svg without a size- class: hence the sized span and size-full.
  return (
    <span className={cn('flex shrink-0', AVATAR_BOX[size])}>
      <svg viewBox="0 0 28 28" aria-hidden="true" className="size-full">
        {back ? (
          <>
            <mask id={maskId}>
              <rect width="28" height="28" fill="white" />
              <rect x="-2" y="6" width="24" height="24" rx="9" fill="black" />
            </mask>
            <rect x="8" width="20" height="20" rx="7" fill={getAvatarColor(back)} mask={`url(#${maskId})`} />
          </>
        ) : null}
        <rect y="8" width="20" height="20" rx="7" fill={getAvatarColor(front)} />
        {size === 'sm' ? null : (
          <text
            x="10"
            y="18"
            textAnchor="middle"
            dominantBaseline="central"
            fill="white"
            className="text-[11px] font-semibold"
          >
            {front.trim().charAt(0).toUpperCase()}
          </text>
        )}
      </svg>
    </span>
  );
}

/** Letter (or icon) on a colour picked from the name, like the conversation-list avatars. */
function ScopeAvatar({ option, size }: { option: ScopeOption; size: ScopeAvatarSize }) {
  const Icon = option.icon;
  if (option.stack && option.stack.length > 0) {
    return <StackAvatar names={option.stack} size={size} />;
  }
  const fontSize = size === 'sm' ? 'text-[10px]' : 'text-xs';
  if (option.avatar) return option.avatar(cn(AVATAR_BOX[size], fontSize));
  return (
    <Avatar className={AVATAR_BOX[size]}>
      <AvatarFallback
        className={cn(fontSize, 'font-semibold text-white')}
        style={{ backgroundColor: getAvatarColor(option.name) }}
      >
        {Icon ? (
          <Icon className={size === 'sm' ? 'h-3 w-3' : 'h-4 w-4'} />
        ) : (
          option.name.trim().charAt(0).toUpperCase() || '?'
        )}
      </AvatarFallback>
    </Avatar>
  );
}

/**
 * The scope a module works in (WeldBooks entity, WeldMail account), shown as
 * the first row of the module sidebar: the stock shadcn sidebar switcher.
 */
export function SidebarScopeSwitcher({
  options,
  currentId,
  onSelect,
  label,
  placeholder,
  addLabel,
  onAdd,
}: Readonly<SidebarScopeSwitcherProps>) {
  const current = options.find((o) => o.id === currentId);

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton
              size="lg"
              className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground"
            >
              {current ? <ScopeAvatar option={current} size="lg" /> : null}
              <div className="grid flex-1 text-left text-sm leading-tight">
                <span className="truncate font-medium">{current ? current.name : placeholder}</span>
                {current?.description ? (
                  <span className="truncate text-xs text-muted-foreground">{current.description}</span>
                ) : null}
              </div>
              <ChevronsUpDown className="ml-auto h-4 w-4 text-muted-foreground" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            side="bottom"
            sideOffset={4}
            className="w-(--radix-dropdown-menu-trigger-width) min-w-[240px]"
          >
            {label ? (
              <>
                <DropdownMenuLabel>{label}</DropdownMenuLabel>
                <DropdownMenuSeparator />
              </>
            ) : null}
            {options.map((option) => (
              <DropdownMenuItem key={option.id} onClick={() => onSelect(option.id)}>
                <div className="flex items-center gap-2 w-full">
                  {/* A row with a second line gets a bigger avatar, to fill both lines. */}
                  <ScopeAvatar option={option} size={option.description ? 'xl' : 'sm'} />
                  <div className="flex-1 min-w-0">
                    <div className="font-medium truncate">{option.name}</div>
                    {option.description ? (
                      <div className="text-xs text-muted-foreground truncate">{option.description}</div>
                    ) : null}
                  </div>
                  {option.trailing}
                  {option.id === currentId ? <Check className="h-4 w-4 text-primary" /> : <span className="w-4" />}
                </div>
              </DropdownMenuItem>
            ))}
            {onAdd && addLabel ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={onAdd}>
                  <Plus className="h-4 w-4 mr-2" />
                  {addLabel}
                </DropdownMenuItem>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
