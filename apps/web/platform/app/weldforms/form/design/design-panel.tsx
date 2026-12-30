/**
 * How the form looks (a workspace theme, customised in place or saved as a new
 * one) and how it behaves (layout, language, progress bar, question numbers,
 * back button). The Design tab shows it beside its preview, the Create tab
 * while nothing is selected.
 */

import { useMemo, useState } from 'react';
import { Check, Paintbrush, Star } from 'lucide-react';
import { toast } from 'sonner';
import { useCan } from '@weldsuite/permissions/react';
import { formThemeTokensSchema, type FormLanguage, type FormLayout, type FormThemeTokens } from '@weldsuite/forms-engine';
import { Button } from '@weldsuite/ui/components/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@weldsuite/ui/components/dialog';
import { Input } from '@weldsuite/ui/components/input';
import { cn } from '@/lib/utils';
import { useI18n } from '@/lib/i18n/provider';
import { useCreateFormTheme, useUpdateFormTheme } from '@/hooks/queries/use-weldforms-queries';
import { OptionSelect, PropSection, ToggleRow } from '../../components/prop-controls';
import { ThemeSwatch, ThemeTokensEditor } from '../../components/theme-tokens-editor';
import { THEME_PRESET_IDS, THEME_PRESETS } from '../../lib/theme-presets';
import { useEffectiveTheme } from '../../lib/use-effective-theme';
import { useFormEditor } from '../editor-context';

const DEFAULT_TOKENS = formThemeTokensSchema.parse({});

/** Tokens being customised, not saved yet, and the stored theme they started from, if any. */
interface Customising {
  tokens: FormThemeTokens;
  themeId: string | null;
}

/**
 * The look of the open form. The page holds it, not the panel: the preview
 * shows what is being customised, and it stays while the panel is away.
 */
export function useFormDesign() {
  const editor = useFormEditor();
  const themeState = useEffectiveTheme(editor.draft.themeId);
  const [customising, setCustomising] = useState<Customising | null>(null);
  const baseTokens = themeState.tokens ?? DEFAULT_TOKENS;
  return { themeState, baseTokens, customising, setCustomising, tokens: customising?.tokens ?? baseTokens };
}

export type FormDesign = ReturnType<typeof useFormDesign>;

export function DesignPanel({ design }: Readonly<{ design: FormDesign }>) {
  const { t } = useI18n();
  const td = t.weldforms.design;
  const editor = useFormEditor();
  const { definition, canEdit } = editor;
  const canManage = useCan('forms:manage');
  const { themeState, baseTokens, customising, setCustomising } = design;
  const createTheme = useCreateFormTheme();
  const updateTheme = useUpdateFormTheme();
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');

  const presentation = definition.presentation;
  const patchPresentation = (patch: Partial<typeof presentation>) => editor.editDefinition((d) => ({ ...d, presentation: { ...d.presentation, ...patch } }));

  const selectedId = editor.draft.themeId ?? (themeState.theme?.id ?? null);
  const selectedIsDefaultFallback = editor.draft.themeId === null;

  const presetNames = td.presets as Record<string, string>;

  async function saveToTheme() {
    if (!customising?.themeId) return;
    try {
      await updateTheme.mutateAsync({ id: customising.themeId, tokens: customising.tokens });
      toast.success(td.themeSaved);
      setCustomising(null);
    } catch {
      toast.error(td.themeSaveFailed);
    }
  }

  async function saveAsNew() {
    if (!customising || name.trim() === '') return;
    try {
      const created = await createTheme.mutateAsync({ name: name.trim(), tokens: customising.tokens });
      editor.editDraft((d) => ({ ...d, themeId: created.data.id }));
      toast.success(td.themeCreated);
      setCustomising(null);
      setNaming(false);
      setName('');
    } catch {
      toast.error(td.themeSaveFailed);
    }
  }

  async function makeDefault(id: string) {
    try {
      await updateTheme.mutateAsync({ id, isDefault: true });
      toast.success(td.defaultSet);
    } catch {
      toast.error(td.themeSaveFailed);
    }
  }

  const themeName = useMemo(() => themeState.themes.find((x) => x.id === customising?.themeId)?.name, [themeState.themes, customising?.themeId]);

  return (
    <>
      <PropSection title={td.theme}>
        <ul className="space-y-1">
          <li>
            <button
              type="button"
              disabled={!canEdit}
              onClick={() => {
                editor.editDraft((d) => ({ ...d, themeId: null }));
                setCustomising(null);
              }}
              className={cn('flex w-full items-center gap-2 rounded-md border px-2 py-1.5 text-left text-sm', selectedIsDefaultFallback ? 'border-primary/50 bg-primary/5' : 'hover:bg-accent/60')}
            >
              <ThemeSwatch tokens={themeState.themes.find((x) => x.id === themeState.defaultThemeId)?.tokens ?? DEFAULT_TOKENS} />
              <span className="flex-1 truncate">{td.useDefault}</span>
              {selectedIsDefaultFallback && <Check className="size-4 text-primary" aria-hidden />}
            </button>
          </li>
          {themeState.themes.map((theme) => (
            <li key={theme.id} className="flex items-center gap-1">
              <button
                type="button"
                disabled={!canEdit}
                onClick={() => {
                  editor.editDraft((d) => ({ ...d, themeId: theme.id }));
                  setCustomising(null);
                }}
                className={cn('flex min-w-0 flex-1 items-center gap-2 rounded-md border px-2 py-1.5 text-left text-sm', !selectedIsDefaultFallback && selectedId === theme.id ? 'border-primary/50 bg-primary/5' : 'hover:bg-accent/60')}
              >
                <ThemeSwatch tokens={theme.tokens} />
                <span className="min-w-0 flex-1 truncate">{theme.name}</span>
                {theme.id === themeState.defaultThemeId && <span className="shrink-0 text-xs text-muted-foreground">{td.defaultBadge}</span>}
                {!selectedIsDefaultFallback && selectedId === theme.id && <Check className="size-4 shrink-0 text-primary" aria-hidden />}
              </button>
              {canManage && theme.id !== themeState.defaultThemeId && (
                <Button type="button" variant="ghost" size="icon-xs" onClick={() => void makeDefault(theme.id)} aria-label={td.makeDefault} title={td.makeDefault}>
                  <Star />
                </Button>
              )}
            </li>
          ))}
        </ul>

        {canEdit && (
          <>
            <div>
              <div className="pb-1 text-xs font-medium text-muted-foreground">{td.startFrom}</div>
              <div className="flex flex-wrap gap-1.5">
                {THEME_PRESET_IDS.map((id) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setCustomising({ tokens: THEME_PRESETS[id], themeId: null })}
                    className="flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs hover:bg-accent/60"
                  >
                    <ThemeSwatch tokens={THEME_PRESETS[id]} className="inline-flex h-4 w-9 overflow-hidden rounded border" />
                    {presetNames[id]}
                  </button>
                ))}
              </div>
            </div>
            {!customising && (
              <Button type="button" variant="outline" size="sm" onClick={() => setCustomising({ tokens: baseTokens, themeId: selectedId })}>
                <Paintbrush className="size-4" />
                {td.customise}
              </Button>
            )}
          </>
        )}
      </PropSection>

      {customising && (
        <PropSection title={td.customiseTitle}>
          <ThemeTokensEditor tokens={customising.tokens} onChange={(tokens) => setCustomising({ ...customising, tokens })} disabled={!canEdit} />
          <div className="flex flex-wrap gap-2 pt-1">
            {customising.themeId && (
              <Button type="button" size="sm" onClick={() => void saveToTheme()} disabled={!canManage || updateTheme.isPending}>
                {themeName ? td.saveToTheme.replace('{name}', themeName) : td.saveToThemeShort}
              </Button>
            )}
            <Button type="button" size="sm" variant={customising.themeId ? 'outline' : 'default'} onClick={() => setNaming(true)} disabled={!canManage}>
              {td.saveAsNew}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setCustomising(null)}>
              {t.common.actions.cancel}
            </Button>
          </div>
          {!canManage && <p className="text-xs text-muted-foreground">{td.needManage}</p>}
          {customising.themeId && <p className="text-xs text-muted-foreground">{td.sharedWarning}</p>}
        </PropSection>
      )}

      <PropSection title={td.presentation}>
        <OptionSelect
          label={td.layout}
          value={presentation.layout}
          disabled={!canEdit}
          options={[
            { value: 'conversational', label: t.weldforms.editor.conversational },
            { value: 'classic', label: t.weldforms.editor.classic },
          ]}
          helpText={presentation.layout === 'conversational' ? td.layoutConversationalHelp : td.layoutClassicHelp}
          onChange={(layout: FormLayout) => patchPresentation({ layout })}
        />
        <OptionSelect
          label={td.language}
          value={presentation.language}
          disabled={!canEdit}
          options={[
            { value: 'en', label: 'English' }, // i18n-ignore: language name in its own language
            { value: 'nl', label: 'Nederlands' }, // i18n-ignore: language name in its own language
            { value: 'es', label: 'Español' }, // i18n-ignore: language name in its own language
            { value: 'fr', label: 'Français' }, // i18n-ignore: language name in its own language
          ]}
          helpText={td.languageHelp}
          onChange={(language: FormLanguage) => patchPresentation({ language })}
        />
        <OptionSelect
          label={td.progressBar}
          value={presentation.progressBar}
          disabled={!canEdit}
          options={[
            { value: 'percentage', label: td.progress.percentage },
            { value: 'proportion', label: td.progress.proportion },
            { value: 'none', label: td.progress.none },
          ]}
          onChange={(progressBar) => patchPresentation({ progressBar })}
        />
        <ToggleRow id="design-numbers" label={td.questionNumbers} checked={presentation.showQuestionNumbers} disabled={!canEdit} onCheckedChange={(showQuestionNumbers) => patchPresentation({ showQuestionNumbers })} />
        <ToggleRow id="design-back" label={td.allowBack} description={td.allowBackHelp} checked={presentation.allowBack} disabled={!canEdit} onCheckedChange={(allowBack) => patchPresentation({ allowBack })} />
      </PropSection>

      <Dialog open={naming} onOpenChange={setNaming}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{td.saveAsNew}</DialogTitle>
            <DialogDescription>{td.saveAsNewDescription}</DialogDescription>
          </DialogHeader>
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && name.trim() !== '' && !createTheme.isPending && void saveAsNew()}
            maxLength={255}
            placeholder={td.themeNamePlaceholder}
            aria-label={td.themeName}
            autoFocus
          />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setNaming(false)}>
              {t.common.actions.cancel}
            </Button>
            <Button type="button" onClick={() => void saveAsNew()} disabled={name.trim() === '' || createTheme.isPending}>
              {t.common.actions.save}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
