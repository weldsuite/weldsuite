/**
 * The text block's editor: a contentEditable area with a small toolbar limited
 * to what the email renderer allows (bold, italic, underline, link, lists,
 * text colour, merge tags). What it reports is always run through
 * `sanitizeTextHtml`, so the document never holds markup outside the subset.
 *
 * Formatting goes through `runEditorCommand` (`@weldsuite/ui/lib/editor-commands`),
 * the one place the platform's editors use the deprecated `execCommand` from.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Bold, Italic, Link2, List, ListOrdered, Palette, Underline } from 'lucide-react';
import { useTranslations } from '@weldsuite/i18n/client';
import { Button } from '@weldsuite/ui/components/button';
import { ColorField } from '@weldsuite/ui/components/color-field';
import { Input } from '@weldsuite/ui/components/input';
import { Popover, PopoverContent, PopoverTrigger } from '@weldsuite/ui/components/popover';
import { cn } from '@weldsuite/ui/lib/utils';
import { isEditorCommandActive, runEditorCommand } from '@weldsuite/ui/lib/editor-commands';
import { mergeTagText, type MergeTag } from './document-ops';
import { MergeTagPicker } from './merge-tag-picker';
import { sanitizeTextHtml } from './sanitize';

type ToggleCommand = 'bold' | 'italic' | 'underline' | 'insertUnorderedList' | 'insertOrderedList';

const TOGGLES: ReadonlyArray<{ command: ToggleCommand; icon: typeof Bold; labelKey: string }> = [
  { command: 'bold', icon: Bold, labelKey: 'bold' },
  { command: 'italic', icon: Italic, labelKey: 'italic' },
  { command: 'underline', icon: Underline, labelKey: 'underline' },
  { command: 'insertUnorderedList', icon: List, labelKey: 'bulletList' },
  { command: 'insertOrderedList', icon: ListOrdered, labelKey: 'numberedList' },
];

/** `#rrggbb` for a finished hex code (`#` optional, `#rgb` too), or null while it is still being typed. */
export function completeHexColor(value: string): string | null {
  const digits = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim())?.[1];
  if (!digits) return null;
  const full = digits.length === 3 ? [...digits].map((digit) => digit + digit).join('') : digits;
  return `#${full.toLowerCase()}`;
}

interface RichTextFieldProps {
  /** The initial HTML. Later changes of the prop are ignored while the field is mounted: remount it (change `key`) to load another value. */
  value: string;
  onChange: (html: string) => void;
  /** Accessible name of the editing area. */
  label: string;
  disabled?: boolean;
  className?: string;
}

export function RichTextField({ value, onChange, label, disabled = false, className }: Readonly<RichTextFieldProps>) {
  const t = useTranslations();
  const editorRef = useRef<HTMLDivElement>(null);
  const savedRange = useRef<Range | null>(null);
  const [active, setActive] = useState<ReadonlySet<ToggleCommand>>(new Set());
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('https://');
  const [colorOpen, setColorOpen] = useState(false);
  const [color, setColor] = useState('#111827');

  // The initial content is written once; afterwards the browser owns the text.
  useEffect(() => {
    if (editorRef.current) editorRef.current.innerHTML = sanitizeTextHtml(value);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- see the `value` prop: loaded once per mount
  }, []);

  // Remember the selection inside the editor, and which formats it has.
  useEffect(() => {
    const onSelectionChange = () => {
      const editor = editorRef.current;
      const selection = document.getSelection();
      if (!editor || !selection || selection.rangeCount === 0) return;
      const range = selection.getRangeAt(0);
      if (!editor.contains(range.commonAncestorContainer)) return;
      savedRange.current = range.cloneRange();
      const next = new Set<ToggleCommand>();
      for (const { command } of TOGGLES) if (isEditorCommandActive(command)) next.add(command);
      setActive(next);
    };
    document.addEventListener('selectionchange', onSelectionChange);
    return () => document.removeEventListener('selectionchange', onSelectionChange);
  }, []);

  const emit = useCallback(() => {
    const editor = editorRef.current;
    if (editor) onChange(sanitizeTextHtml(editor.innerHTML));
  }, [onChange]);

  /**
   * Focuses the editor, puts the selection back where it was, and runs `action`.
   *
   * Formats are written as tags (`<b>`, `<i>`, `<u>`): an email's text has no
   * other markup for them. Only a colour has to be a style (`css`). The mode
   * belongs to the document, not to one command, so it always goes back to tags:
   * Ctrl+B in the text uses whatever was set last.
   */
  const withEditor = useCallback(
    (action: () => void, css = false) => {
      const editor = editorRef.current;
      if (!editor || disabled) return;
      editor.focus();
      const range = savedRange.current;
      if (range) {
        const selection = document.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
      }
      runEditorCommand('styleWithCSS', String(css));
      action();
      if (css) runEditorCommand('styleWithCSS', 'false');
      emit();
    },
    [disabled, emit],
  );

  /** The link the caret or the selection is in. */
  const currentLink = (): HTMLAnchorElement | null => {
    const node = savedRange.current?.commonAncestorContainer;
    const element = node instanceof Element ? node : node?.parentElement;
    const link = element?.closest('a') ?? null;
    return link && editorRef.current?.contains(link) ? link : null;
  };

  /**
   * Selects all of the link the caret is in, so a link command changes that
   * link: with only a caret, `createLink` writes the address into the text.
   */
  const selectCurrentLink = () => {
    const link = currentLink();
    if (!link) return;
    const range = document.createRange();
    range.selectNodeContents(link);
    savedRange.current = range;
  };

  const handleLinkOpenChange = (open: boolean) => {
    if (open) setLinkUrl(currentLink()?.getAttribute('href') || 'https://');
    setLinkOpen(open);
  };

  const applyLink = () => {
    const url = linkUrl.trim();
    setLinkOpen(false);
    if (!url) return;
    selectCurrentLink();
    withEditor(() => runEditorCommand('createLink', url));
  };

  // Applied once, when the person is done: colouring the text moves the focus into it,
  // so doing that on every key would type the rest of the code over the selected words.
  const finishedColor = completeHexColor(color);
  const applyColor = () => {
    if (!finishedColor) return;
    setColor(finishedColor);
    setColorOpen(false);
    withEditor(() => runEditorCommand('foreColor', finishedColor), true);
  };

  return (
    // Its own toolbar: no "Ask Agent" bubble over the selected text, or over the popovers.
    <div
      data-has-selection-toolbar
      className={cn('rounded-md border bg-background', disabled && 'opacity-60', className)}
    >
      <div role="toolbar" aria-label={t('weldbound.editor.text.toolbar')} className="flex flex-wrap items-center gap-1 border-b p-1">
        {TOGGLES.map(({ command, icon: Icon, labelKey }) => (
          <Button
            key={command}
            type="button"
            variant={active.has(command) ? 'secondary' : 'ghost'}
            size="icon-sm"
            disabled={disabled}
            aria-pressed={active.has(command)}
            aria-label={t(`weldbound.editor.text.${labelKey}`)}
            title={t(`weldbound.editor.text.${labelKey}`)}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => withEditor(() => runEditorCommand(command))}
          >
            <Icon aria-hidden />
          </Button>
        ))}
        <Popover open={linkOpen} onOpenChange={handleLinkOpenChange}>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              disabled={disabled}
              aria-label={t('weldbound.editor.text.link')}
              title={t('weldbound.editor.text.link')}
              onMouseDown={(event) => event.preventDefault()}
            >
              <Link2 aria-hidden />
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-72 space-y-2" align="start">
            <label htmlFor="weldbound-link-url" className="text-sm font-medium">
              {t('weldbound.editor.text.linkUrl')}
            </label>
            <Input
              id="weldbound-link-url"
              type="url"
              inputMode="url"
              value={linkUrl}
              onChange={(event) => setLinkUrl(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  // Enter that confirms an IME conversion must not apply the link (keyCode 229 covers Safari's event order).
                  if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                  applyLink();
                }
              }}
            />
            <div className="flex justify-between gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setLinkOpen(false);
                  selectCurrentLink();
                  withEditor(() => runEditorCommand('unlink'));
                }}
              >
                {t('weldbound.editor.text.removeLink')}
              </Button>
              <Button type="button" size="sm" onClick={applyLink}>
                {t('weldbound.editor.text.applyLink')}
              </Button>
            </div>
          </PopoverContent>
        </Popover>
        <Popover open={colorOpen} onOpenChange={setColorOpen}>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              disabled={disabled}
              aria-label={t('weldbound.editor.text.color')}
              title={t('weldbound.editor.text.color')}
              onMouseDown={(event) => event.preventDefault()}
            >
              <Palette aria-hidden />
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-56 space-y-2" align="start">
            <ColorField
              value={color}
              onValueChange={setColor}
              swatchLabel={t('weldbound.editor.text.color')}
              aria-label={t('weldbound.editor.text.colorHex')}
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return;
                event.preventDefault();
                applyColor();
              }}
            />
            <div className="flex justify-end">
              <Button type="button" size="sm" disabled={!finishedColor} onClick={applyColor}>
                {t('weldbound.editor.text.applyLink')}
              </Button>
            </div>
          </PopoverContent>
        </Popover>
        <span className="mx-1 h-5 w-px bg-border" aria-hidden />
        <MergeTagPicker
          size="xs"
          disabled={disabled}
          onPick={(tag: MergeTag) => withEditor(() => runEditorCommand('insertText', mergeTagText(tag)))}
        />
      </div>
      <div
        ref={editorRef}
        role="textbox"
        aria-multiline="true"
        aria-label={label}
        aria-disabled={disabled || undefined}
        contentEditable={!disabled}
        suppressContentEditableWarning
        spellCheck
        onFocus={() => runEditorCommand('styleWithCSS', 'false')}
        onInput={emit}
        onBlur={emit}
        className="prose-sm max-h-72 min-h-28 overflow-y-auto p-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50 [&_a]:text-primary [&_a]:underline [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-1 [&_ul]:list-disc [&_ul]:pl-5"
      />
    </div>
  );
}
