import { useRef, type Ref } from 'react';
import { ChevronDown, Forward, Reply, ReplyAll, User } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import { MemberAvatar } from '@/components/member-avatar';
import { getTranslations } from '@/lib/i18n';
import { RecipientsRow, type RecipientsRowHandle } from '@/app/weldmail/components/compose-recipients';
import type { EmailComposeMode } from './email-thread';

export type { EmailComposeMode } from './email-thread';

/** WeldMail's field label width, so Cc's chips line up under To's. */
const LABEL = 'w-14 flex-shrink-0 text-sm text-muted-foreground';
/** The people suggestions open upwards: the box sits at the bottom of the pane. */
const SUGGESTIONS = 'left-14 top-auto bottom-full mt-0 mb-1 w-72';
const TOGGLE =
  'h-7 px-2 text-sm font-normal text-muted-foreground hover:text-foreground transition-colors whitespace-nowrap';

/** The reply's To: the customer, who every reply goes to, as WeldMail shows a recipient at rest. */
function CustomerRecipient({ customer }: Readonly<{ customer: { name: string | null; email: string } }>) {
  return (
    <span
      className="inline-flex h-[26px] min-w-0 max-w-full items-center gap-1.5 text-sm text-gray-700 dark:text-foreground"
      title={customer.email}
      data-testid="desk-email-reply-to"
    >
      <MemberAvatar
        email={customer.email}
        name={customer.name ?? customer.email}
        className="h-4 w-4 flex-shrink-0"
        fallbackClassName="bg-gray-200 dark:bg-muted-foreground/25"
        fallback={<User className="size-2.5" />}
        alt={customer.name ?? customer.email}
      />
      <span className="truncate">{customer.email}</span>
    </span>
  );
}

/** Reply, Reply all or Forward: the icon and arrow in the To row's label place, as in WeldMail's reply box. */
function ModeMenu({
  mode,
  canReplyAll,
  onChange,
}: Readonly<{ mode: EmailComposeMode; canReplyAll: boolean; onChange: (mode: EmailComposeMode) => void }>) {
  const tm = getTranslations('mail').compose;
  const modes = {
    reply: { Icon: Reply, label: tm.reply },
    replyAll: { Icon: ReplyAll, label: tm.replyAll },
    forward: { Icon: Forward, label: tm.forward },
  } as const;
  const { Icon, label } = modes[mode];
  const items: EmailComposeMode[] = canReplyAll ? ['reply', 'replyAll', 'forward'] : ['reply', 'forward'];
  // After a choice the box puts the caret where that mode starts (To for a forward, the text otherwise),
  // so the menu does not hand focus back to its button.
  const chose = useRef(false);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          type="button"
          title={label}
          aria-label={label}
          className="-ml-2 h-8 gap-1 px-2"
          data-testid="desk-email-mode"
        >
          <Icon className="size-4" />
          <ChevronDown className="size-3.5 text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="w-44"
        onCloseAutoFocus={(e) => {
          if (chose.current) e.preventDefault();
          chose.current = false;
        }}
      >
        {items.map((item) => {
          const { Icon: ItemIcon, label: itemLabel } = modes[item];
          return (
            <DropdownMenuItem
              key={item}
              onSelect={() => {
                chose.current = true;
                onChange(item);
              }}
              data-testid={`desk-email-mode-${item}`}
            >
              <ItemIcon /> {itemLabel}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export interface EmailRecipientsState {
  to: string[];
  toInput: string;
  cc: string[];
  ccInput: string;
  showCc: boolean;
}

/**
 * The To and Cc rows above the reply box's text. A reply goes to the
 * customer, with whoever is on Cc; a forward goes to whoever is typed in To.
 * The recipients are WeldMail's own field: chips, people suggestions, checks.
 */
export function EmailRecipients({
  mode,
  onModeChange,
  canReplyAll,
  customer,
  state,
  onChange,
  toError,
  toRef,
  ccRef,
}: Readonly<{
  mode: EmailComposeMode;
  onModeChange: (mode: EmailComposeMode) => void;
  canReplyAll: boolean;
  customer: { name: string | null; email: string } | null;
  state: EmailRecipientsState;
  onChange: (update: (state: EmailRecipientsState) => EmailRecipientsState) => void;
  /** Forward with nobody in To. */
  toError?: string;
  /** The rows' typing inputs, so a send that can't go out puts the caret where the fix is. */
  toRef?: Ref<RecipientsRowHandle>;
  ccRef?: Ref<RecipientsRowHandle>;
}>) {
  const tm = getTranslations('mail').compose;
  const ccToggle = !state.showCc && (
    <div className="flex h-9 flex-shrink-0 items-center -mr-1.5">
      <Button
        variant="ghost"
        type="button"
        onClick={() => onChange((s) => ({ ...s, showCc: true }))}
        className={TOGGLE}
        data-testid="desk-email-cc-toggle"
      >
        {tm.cc}
      </Button>
    </div>
  );
  const modeMenu = <ModeMenu mode={mode} canReplyAll={canReplyAll} onChange={onModeChange} />;

  return (
    // Edge to edge in the box, with a line under it; the text lines up with the reply's.
    <div
      className="-mx-[10px] -mt-1 mb-1 border-b border-gray-100 px-[20px] pb-1 dark:border-border/60"
      data-testid="desk-email-recipients"
    >
      {mode === 'forward' ? (
        <RecipientsRow
          key="forward-to"
          label={tm.to}
          recipients={state.to}
          setRecipients={(action) =>
            onChange((s) => ({ ...s, to: typeof action === 'function' ? action(s.to) : action }))
          }
          input={state.toInput}
          setInput={(toInput) => onChange((s) => ({ ...s, toInput }))}
          labelContent={modeMenu}
          labelClassName="w-14 flex-shrink-0"
          menuClassName={SUGGESTIONS}
          focusOnMount
          testId="desk-email-to-input"
          handleRef={toRef}
          error={toError}
          trailing={ccToggle}
        />
      ) : (
        <div className="flex min-h-9 items-center">
          <div className="flex h-9 w-14 flex-shrink-0 items-center">{modeMenu}</div>
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <span className="sr-only">{tm.to}</span>
            {customer && <CustomerRecipient customer={customer} />}
          </div>
          {ccToggle}
        </div>
      )}
      {state.showCc && (
        <RecipientsRow
          label={tm.cc}
          recipients={state.cc}
          setRecipients={(action) =>
            onChange((s) => ({ ...s, cc: typeof action === 'function' ? action(s.cc) : action }))
          }
          input={state.ccInput}
          setInput={(ccInput) => onChange((s) => ({ ...s, ccInput }))}
          labelClassName={LABEL}
          menuClassName={SUGGESTIONS}
          // Opened with the Cc button; reply all opens with it filled in, and the caret stays in the text.
          focusOnMount={mode !== 'replyAll'}
          testId="desk-email-cc-input"
          handleRef={ccRef}
        />
      )}
    </div>
  );
}
