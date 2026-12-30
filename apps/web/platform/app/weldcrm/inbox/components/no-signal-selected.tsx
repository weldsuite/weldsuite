import { fillTemplate } from '@weldsuite/ui/lib/ui-text';
import { EmptyStateIllustration } from '@/components/entity-list';
import { useI18n } from '@/lib/i18n/provider';
import { RulesLink } from './inbox-filter';

/** Nothing chosen yet, nothing left to follow up, or a signal that is not in the list. */
export type NoSignalState = 'select' | 'empty' | 'missing';

export interface NoSignalSelectedProps {
  state: NoSignalState;
  /** How many signals wait, when that is worth saying. */
  waiting?: number;
}

/** What the page beside the list shows while no signal is open: WeldMail's "Select a message". */
export function NoSignalSelected({ state, waiting = 0 }: Readonly<NoSignalSelectedProps>) {
  const { t } = useI18n();
  const copy = t.crmInbox;
  const text = {
    select: { title: copy.selectSignal, hint: copy.subtitle },
    empty: { title: copy.title, hint: copy.empty.openHint },
    missing: copy.notFound,
  }[state];
  return (
    <div className="hidden h-full w-full flex-col items-center justify-center px-6 text-center md:flex">
      <EmptyStateIllustration>
        {/* WeldCRM's logo as a mask, so it takes the theme colour */}
        <span
          aria-hidden="true"
          className="block size-16 bg-muted-foreground/20 [mask:url(/assets/images/weldcrm/icon.svg)_center/contain_no-repeat]"
        />
      </EmptyStateIllustration>
      <h2 className="mb-1.5 text-[15px] font-semibold text-foreground">{text.title}</h2>
      <p className="max-w-[340px] text-sm leading-relaxed text-muted-foreground">
        {text.hint} <RulesLink />
      </p>
      {waiting > 0 && <p className="mt-4 text-sm font-medium text-foreground">{fillTemplate(copy.badge, { count: waiting })}</p>}
    </div>
  );
}
