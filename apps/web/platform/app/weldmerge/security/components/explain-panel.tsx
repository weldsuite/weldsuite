import { useState } from 'react';
import { Loader2, Sparkles, Wrench } from 'lucide-react';
import { isApiError } from '@weldsuite/api-client';
import { Button } from '@weldsuite/ui/components/button';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { SectionCard } from '@weldsuite/ui/components/section-card';
import type { MergeExplainMode, MergeFindingDetail } from '@weldsuite/app-api-client/schemas/weldmerge-security';
import { useExplainMergeFinding } from '@/hooks/queries/use-merge-security-queries';
import { useI18n } from '@/lib/i18n/provider';
import { fill } from '../../lib/format';
import { MarkdownBody } from '../../components/primitives';

/**
 * *Explain* and *Suggest a fix* for a finding. The answer is AI-written
 * Markdown (rendered without raw HTML) and every answer is charged in credits,
 * which the panel says before the first click. Secrets never go to AI, so a
 * secret finding gets the notice instead of the buttons.
 */
export function ExplainPanel({ finding }: Readonly<{ finding: MergeFindingDetail }>) {
  const { t } = useI18n();
  const ta = t.weldmerge.security.detail.ai;
  const explain = useExplainMergeFinding();
  const [mode, setMode] = useState<MergeExplainMode | null>(null);

  const run = (next: MergeExplainMode) => {
    setMode(next);
    explain.mutate({ id: finding.id, input: { mode: next } });
  };

  let error: string | null = null;
  if (explain.isError) {
    const status = isApiError(explain.error) ? explain.error.status : 0;
    if (status === 402) error = ta.outOfCredits;
    else if (status === 503) error = ta.unavailable;
    else error = ta.failed;
  }

  if (finding.kind === 'secret') {
    return (
      <SectionCard title={ta.title}>
        <p className="text-sm text-muted-foreground">{ta.secretsNever}</p>
      </SectionCard>
    );
  }

  return (
    <SectionCard title={ta.title} description={ta.cost}>
      <div className="space-y-4">
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => run('explain')} disabled={explain.isPending}>
            {explain.isPending && mode === 'explain' ? <Loader2 className="animate-spin" /> : <Sparkles />}
            {ta.explain}
          </Button>
          <Button size="sm" variant="outline" onClick={() => run('fix')} disabled={explain.isPending}>
            {explain.isPending && mode === 'fix' ? <Loader2 className="animate-spin" /> : <Wrench />}
            {ta.fix}
          </Button>
        </div>
        <div aria-live="polite">
          {explain.isPending && <p className="text-sm text-muted-foreground">{ta.working}</p>}
          {error && <InfoBanner variant="danger">{error}</InfoBanner>}
          {explain.data && !explain.isPending && (
            <div className="space-y-2">
              <MarkdownBody untrusted>{explain.data.text}</MarkdownBody>
              <p className="text-xs text-muted-foreground">{fill(ta.model, { model: explain.data.model })}</p>
            </div>
          )}
        </div>
      </div>
    </SectionCard>
  );
}
