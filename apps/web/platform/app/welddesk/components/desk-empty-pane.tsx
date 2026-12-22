import { EmptyStateIllustration } from '@/components/entity-list';

/** WeldMail's empty reading pane, with the WeldDesk mark: what a split page shows before a row is picked. */
export function DeskEmptyPane({ title, description }: Readonly<{ title: string; description: string }>) {
  return (
    <div className="hidden h-full flex-col items-center justify-center px-6 text-center md:flex">
      <EmptyStateIllustration>
        <span
          aria-hidden="true"
          className="block aspect-[669/732] w-14 bg-muted-foreground/20 [mask:url(/assets/images/welddesk/icon.svg)_center/contain_no-repeat]"
        />
      </EmptyStateIllustration>
      <h3 className="mb-1.5 text-[15px] font-semibold text-foreground">{title}</h3>
      <p className="max-w-[320px] text-sm leading-relaxed text-muted-foreground">{description}</p>
    </div>
  );
}
