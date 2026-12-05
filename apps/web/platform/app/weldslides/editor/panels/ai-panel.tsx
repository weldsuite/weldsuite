import { useState, useSyncExternalStore } from 'react';
import { Loader2, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { useMutation } from '@tanstack/react-query';
import type { PresentationAiAction } from '@weldsuite/app-api-client/schemas/presentations';
import { Button } from '@weldsuite/ui/components/button';
import { useAppApi } from '@/lib/api/use-app-api';
import { useI18n } from '@/lib/i18n/provider';
import type { SlidesController } from '../model/slides-controller';
import { FIELD, PanelSection, PanelShell } from './panel-ui';

/** Which target each action works on: the selected text, or the open slide, or new slides. */
const ACTIONS: { action: PresentationAiAction; target: 'elements' | 'slide' | 'deck' }[] = [
  { action: 'rewrite', target: 'elements' },
  { action: 'shorten', target: 'elements' },
  { action: 'expand', target: 'elements' },
  { action: 'notes', target: 'slide' },
  { action: 'design', target: 'slide' },
  { action: 'slides', target: 'deck' },
];

/**
 * "Help me create": the assistant works on the open deck. Its changes come
 * back as ops through the room, so they show up (and undo) like anyone's edit.
 */
export function AiPanel({ controller: ctl, deckId }: { controller: SlidesController; deckId: string }) {
  useSyncExternalStore(ctl.subscribe, ctl.getVersion);
  const { t, format } = useI18n();
  const ta = t.weldslides.ai;
  const api = useAppApi();
  const [instruction, setInstruction] = useState('');
  const [running, setRunning] = useState<PresentationAiAction | null>(null);
  const textSelection = ctl.textTargets().map((e) => e.id);

  const run = useMutation({
    mutationFn: (action: PresentationAiAction) =>
      api.presentations.ai(deckId, {
        action,
        ...(ctl.slideId ? { slideIds: [ctl.slideId] } : {}),
        ...(textSelection.length ? { elementIds: textSelection } : {}),
        ...(instruction.trim() ? { instruction: instruction.trim() } : {}),
      }),
    onMutate: (action) => setRunning(action),
    onSettled: () => setRunning(null),
    onSuccess: ({ data }, action) => toast.success(action === 'slides' ? format(ta.added, { count: data.slideIds.length }) : format(ta.changed, { count: data.slideIds.length })),
    onError: () => toast.error(ta.failed),
  });

  const ro = ctl.readOnly;
  return (
    <PanelShell title={ta.title} controller={ctl} width="w-80">
      <p className="text-xs text-muted-foreground">{ta.description}</p>
      <PanelSection title={ta.instruction}>
        <textarea
          className={`${FIELD} h-24 resize-y py-2`}
          aria-label={ta.instruction}
          placeholder={ta.placeholder}
          maxLength={2000}
          value={instruction}
          onChange={(e) => setInstruction(e.target.value)}
          onKeyDown={(e) => e.stopPropagation()}
        />
      </PanelSection>
      <PanelSection title={ta.actions}>
        <ul className="flex flex-col gap-2">
          {ACTIONS.map(({ action, target }) => {
            const needsText = target === 'elements' && textSelection.length === 0;
            const needsInstruction = action === 'slides' && !instruction.trim();
            return (
              <li key={action}>
                <Button
                  type="button"
                  variant="outline"
                  className="h-auto w-full justify-start gap-2 py-2 text-left"
                  disabled={ro || run.isPending || needsText || needsInstruction}
                  onClick={() => run.mutate(action)}
                >
                  {running === action ? <Loader2 className="size-4 shrink-0 animate-spin" /> : <Sparkles className="size-4 shrink-0" />}
                  <span className="flex min-w-0 flex-col">
                    <span className="text-sm font-medium">{ta.names[action]}</span>
                    <span className="text-xs font-normal text-muted-foreground">{needsText ? ta.selectText : needsInstruction ? ta.describeSlides : ta.hints[action]}</span>
                  </span>
                </Button>
              </li>
            );
          })}
        </ul>
      </PanelSection>
      <p className="text-xs text-muted-foreground" role="status" aria-live="polite">
        {run.isPending ? ta.working : ''}
      </p>
    </PanelShell>
  );
}
