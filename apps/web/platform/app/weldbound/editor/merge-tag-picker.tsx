import { Braces } from 'lucide-react';
import { useTranslations } from '@weldsuite/i18n/client';
import { Button } from '@weldsuite/ui/components/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import { MERGE_TAGS, type MergeTag } from './document-ops';

const PERSONAL_TAGS = MERGE_TAGS.filter((tag) => tag.startsWith('contact.'));
const CONTEXT_TAGS = MERGE_TAGS.filter((tag) => tag.startsWith('workspace.') || tag.startsWith('campaign.'));
const LINK_TAGS = MERGE_TAGS.filter((tag) => tag.startsWith('links.'));

/** Translation key suffix of a tag: `contact.first_name` becomes `contact_first_name`. */
export function mergeTagKey(tag: MergeTag): string {
  return tag.replace('.', '_');
}

interface MergeTagPickerProps {
  onPick: (tag: MergeTag) => void;
  /** Tags left out of the menu (the link tags in a subject line, for example). */
  exclude?: readonly MergeTag[];
  disabled?: boolean;
  size?: 'xs' | 'sm';
  /** Shows only the icon (with the label as its accessible name). */
  iconOnly?: boolean;
  className?: string;
}

/** A menu of the merge tags WeldBound knows; picking one hands its tag to `onPick`. */
/** The button's size: `size`, or its square icon variant when the button shows only the icon. */
function buttonSize(size: 'xs' | 'sm', iconOnly: boolean): 'xs' | 'sm' | 'icon-xs' | 'icon-sm' {
  if (!iconOnly) return size;
  return size === 'xs' ? 'icon-xs' : 'icon-sm';
}

export function MergeTagPicker({ onPick, exclude = [], disabled, size = 'sm', iconOnly = false, className }: Readonly<MergeTagPickerProps>) {
  const t = useTranslations();
  const groups = [
    { id: 'contact', tags: PERSONAL_TAGS },
    { id: 'context', tags: CONTEXT_TAGS },
    { id: 'links', tags: LINK_TAGS },
  ]
    .map((group) => ({ ...group, tags: group.tags.filter((tag) => !exclude.includes(tag)) }))
    .filter((group) => group.tags.length > 0);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size={buttonSize(size, iconOnly)}
          disabled={disabled}
          className={className}
          aria-label={iconOnly ? t('weldbound.editor.mergeTags.insert') : undefined}
          title={iconOnly ? t('weldbound.editor.mergeTags.insert') : undefined}
          // Keep the text selection of an editor next to the button.
          onMouseDown={(event) => event.preventDefault()}
        >
          <Braces aria-hidden />
          {!iconOnly && t('weldbound.editor.mergeTags.insert')}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        {groups.map((group, index) => (
          <div key={group.id}>
            {index > 0 && <DropdownMenuSeparator />}
            <DropdownMenuLabel className="text-xs text-muted-foreground">
              {t(`weldbound.editor.mergeTags.groups.${group.id}`)}
            </DropdownMenuLabel>
            {group.tags.map((tag) => (
              <DropdownMenuItem key={tag} onSelect={() => onPick(tag)} className="flex flex-col items-start gap-0">
                <span>{t(`weldbound.editor.mergeTags.names.${mergeTagKey(tag)}`)}</span>
                <code className="text-xs text-muted-foreground">{`{{ ${tag} }}`}</code>
              </DropdownMenuItem>
            ))}
          </div>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
