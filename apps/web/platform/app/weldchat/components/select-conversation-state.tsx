import { EmptyStateIllustration } from '@/components/entity-list';
import { useI18n } from '@/lib/i18n/provider';

/** The chat area with no conversation open, drawn as WeldMail's is with no message open. */
export function SelectConversationState() {
  const { t } = useI18n();
  return (
    <div className="flex h-full flex-col items-center justify-center px-6 text-center">
      <EmptyStateIllustration>
        {/* The WeldChat logo as a mask, so it takes the theme colour. */}
        <span
          aria-hidden="true"
          className="block size-20 bg-muted-foreground/20 [mask:url(/assets/images/weldchat/icon.svg)_center/contain_no-repeat]"
        />
      </EmptyStateIllustration>
      <h3 className="mb-1.5 text-[15px] font-semibold text-foreground">{t.weldchat.dm.selectTitle}</h3>
      <p className="max-w-[320px] text-sm leading-relaxed text-muted-foreground">{t.weldchat.dm.selectDescription}</p>
    </div>
  );
}
