import { useWorkspaceTemplates } from '@/hooks/queries/use-presentation-queries';
import { useI18n } from '@/lib/i18n/provider';
import { TEMPLATES, templateCategoryLabel, templateName, type TemplateInfo } from './templates';
import type { DeckMeta } from './store/use-slide-store';
import { toMeta } from './store/api-slide-directory';

const CARD = 'group flex w-44 shrink-0 flex-col items-stretch gap-1.5 text-left';

/** A template's colours as a miniature slide: its background, a heading line in the text colour and an accent bar. */
function Swatch({ info }: { info: TemplateInfo }) {
  const { background, text, accent } = info.preview;
  return (
    <span className="relative block aspect-video w-full overflow-hidden rounded-md border" style={{ backgroundColor: `#${background}` }} aria-hidden>
      <span className="absolute left-[10%] top-[28%] h-[10%] w-[50%] rounded-sm" style={{ backgroundColor: `#${text}` }} />
      <span className="absolute left-[10%] top-[46%] h-[5%] w-[34%] rounded-sm opacity-60" style={{ backgroundColor: `#${text}` }} />
      <span className="absolute bottom-0 left-0 h-[8%] w-full" style={{ backgroundColor: `#${accent}` }} />
    </span>
  );
}

/**
 * The template cards in the "start" strip, after Blank presentation and Import
 * a file: the built-in ones (from the engine, in the workspace's brand colours
 * when it has a brand kit), then the decks the workspace marked as templates.
 */
export function TemplateCards({
  onPick,
  onPickWorkspace,
  workspaceEnabled,
}: Readonly<{
  onPick: (id: string) => void;
  onPickWorkspace: (deck: DeckMeta) => void;
  workspaceEnabled: boolean;
}>) {
  const { t } = useI18n();
  const th = t.weldslides.home;
  const workspace = useWorkspaceTemplates();
  const workspaceDecks = workspaceEnabled ? (workspace.data ?? []).map(toMeta) : [];

  return (
    <>
      {TEMPLATES.map((info) => (
        <button key={info.id} type="button" onClick={() => onPick(info.id)} className={CARD}>
          <span className="rounded-lg transition group-hover:ring-2 group-hover:ring-primary">
            <Swatch info={info} />
          </span>
          <span className="truncate text-sm font-medium">{templateName(t.weldslides, info)}</span>
          <span className="truncate text-xs text-muted-foreground">{templateCategoryLabel(t.weldslides, info.category)}</span>
        </button>
      ))}
      {workspaceDecks.map((deck) => (
        <button key={deck.id} type="button" onClick={() => onPickWorkspace(deck)} className={CARD}>
          <span className="flex aspect-video items-center justify-center rounded-lg border bg-muted/40 text-xs text-muted-foreground transition group-hover:border-primary">{th.useTemplate}</span>
          <span className="truncate text-sm font-medium">{deck.name}</span>
        </button>
      ))}
    </>
  );
}
