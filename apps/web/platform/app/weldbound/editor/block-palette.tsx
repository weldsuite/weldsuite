import { useTranslations } from '@weldsuite/i18n/client';
import type { BoundBlockType } from '@weldsuite/app-api-client/schemas/bound';
import { Button } from '@weldsuite/ui/components/button';
import { cn } from '@weldsuite/ui/lib/utils';
import { BLOCK_META } from './block-meta';

interface BlockPaletteProps {
  onAdd: (type: BoundBlockType) => void;
  /** No room left (200 blocks) or a read-only document. */
  disabled?: boolean;
  className?: string;
}

/** The block types, one button each; a click adds the block after the selected one. */
export function BlockPalette({ onAdd, disabled = false, className }: Readonly<BlockPaletteProps>) {
  const t = useTranslations();
  return (
    <section aria-labelledby="weldbound-palette-title" className={cn('space-y-2', className)}>
      <h2 id="weldbound-palette-title" className="text-sm font-semibold">
        {t('weldbound.editor.palette.title')}
      </h2>
      <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-2">
        {BLOCK_META.map(({ type, icon: Icon }) => (
          <li key={type}>
            <Button
              type="button"
              variant="outline"
              disabled={disabled}
              onClick={() => onAdd(type)}
              className="h-auto w-full flex-col gap-1 px-2 py-3 text-xs font-normal"
            >
              <Icon className="size-5" aria-hidden />
              {t(`weldbound.editor.blocks.${type}`)}
            </Button>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">{t('weldbound.editor.palette.hint')}</p>
    </section>
  );
}
