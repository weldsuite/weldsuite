/**
 * The workflow editor's AI, as the island at the bottom centre of the canvas
 * (the shared `AgentIsland`, as in the mail composer and on the whiteboard):
 * describe the automation and AI drafts a trigger and steps.
 *
 * Single-shot prompt → draft: `POST /api/workflows/generate` returns a full
 * workflow draft that is never saved on the server. The island hands it to
 * `onApply`; the editor loads it as unsaved changes and asks first when it
 * would replace a trigger or steps that are already there.
 *
 * Not offered for helpdesk workflows.
 */
import { toast } from 'sonner';
import { AgentIsland, AgentIslandIdeas } from '@/components/weldagent/agent-island';
import { useAiCreditsToast } from '@/hooks/use-ai-credits-toast';
import { useGenerateWorkflow, type GeneratedWorkflowDraft } from '@/hooks/queries/use-automation-queries';
import { useI18n } from '@/lib/i18n/provider';

/** The longest prompt the generate endpoint takes. */
const PROMPT_MAX = 2000;

export function WorkflowAiIsland({
  onApply,
}: Readonly<{
  /** Loads the draft into the editor; `warnings` are what the AI's review flagged. */
  onApply: (workflow: GeneratedWorkflowDraft, warnings: string[]) => void;
}>) {
  const { t } = useI18n();
  const tg = t.weldconnect.generateWithAi;
  const tbc = t.weldconnect.builderChat;
  const credits = useAiCreditsToast();
  const generate = useGenerateWorkflow();

  // Resolves to whether a draft was loaded, which is when the island folds back.
  const submit = async (prompt: string): Promise<boolean> => {
    try {
      const res = await generate.mutateAsync(prompt.slice(0, PROMPT_MAX));
      onApply(res.data.workflow, res.data.warnings);
      return true;
    } catch (err) {
      if (!credits(err)) {
        const message = err instanceof Error ? err.message : '';
        toast.error(/permission/i.test(message) ? tg.errors.permission.body : tbc.errors.default.body);
      }
      return false;
    }
  };

  return (
    <AgentIsland
      label={tg.button}
      placeholder={tbc.placeholderDescribe}
      busy={generate.isPending}
      testIdPrefix="weldconnect"
      onSubmit={submit}
      startActions={(controls) => (
        <AgentIslandIdeas
          controls={controls}
          label={tg.examplesLabel}
          ideas={[tg.examples.newLead, tg.examples.urgentTicket, tg.examples.weeklyDigest]}
          disabled={generate.isPending}
        />
      )}
    />
  );
}
