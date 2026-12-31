/** The question that is up, in the island over what it is about: the answers as buttons, and the person's own words. */
import { useId } from 'react';
import type { AnswerKnowQuestionInput, KnowQuestion } from '@weldsuite/app-api-client/schemas/know-assistant';
import { usePermissions } from '@weldsuite/permissions/react';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { fill } from '@/components/weldagent/visuals/fill';
import { LeadIsland, type LeadAction, type LeadSteps } from '@/components/weldagent/work/lead-island';
import { isKnowAssistantAiAvailable } from '@/hooks/queries/use-know-assistant-queries';
import { useKnowledgeSpaces } from '@/hooks/queries/use-knowledge-queries';
import { useI18n } from '@/lib/i18n/provider';
import type { TranslationsType } from '@/lib/i18n/types';
import { PickColleague } from '../assistant/ask-colleague';
import { byPage } from './question-view';

type Copy = TranslationsType['weldknowAssistant']['questions'];
export type GiveAnswer = (question: KnowQuestion, input: AnswerKnowQuestionInput) => void;

/** One sentence under the question. */
export function questionDetail(question: KnowQuestion, copy: Copy): string {
  if (question.kind === 'change') return fill(copy.detail.change, { title: question.sources[0]?.title ?? '' });
  if (question.kind === 'conflict') {
    return fill(copy.detail.conflict, { a: question.edits[1]?.title ?? '', b: question.edits[0]?.title ?? '' });
  }
  if (question.kind === 'gap') return question.page ? copy.detail.gapRead : copy.detail.gap;
  return copy.detail[question.kind];
}

/** The answers that fit in a button. */
export function answersTo(question: KnowQuestion, copy: Copy, give: (input: AnswerKnowQuestionInput) => void): LeadAction[] {
  const yes = (label: string, input: Partial<AnswerKnowQuestionInput> = {}): LeadAction => ({ label, onSelect: () => give({ how: 'yes', ...input }) });
  const no = (label: string): LeadAction => ({ label, plain: true, onSelect: () => give({ how: 'no' }) });
  const later: LeadAction = { label: copy.notNow, plain: true, onSelect: () => give({ how: 'later' }) };
  switch (question.kind) {
    case 'conflict':
      return [
        { label: fill(copy.pageA, { title: question.edits[1]?.title ?? '' }), plain: true, onSelect: () => give({ how: 'a' }) },
        { label: fill(copy.pageA, { title: question.edits[0]?.title ?? '' }), plain: true, onSelect: () => give({ how: 'b' }) },
      ];
    case 'gap':
      return question.page ? [yes(copy.keep), no(copy.throwAway)] : [later];
    case 'draft':
      return [yes(copy.keep), no(copy.throwAway)];
    default: {
      if (question.page) return [yes(copy.keep), no(copy.throwAway)];
      const pages = byPage(question.edits);
      if (pages.length < 2) return [yes(copy.yesChange), no(copy.noChange)];
      const only = pages[0]![0]!;
      return [
        yes(pages.length === 2 ? copy.yesBoth : copy.yesAll),
        { label: fill(copy.onlyThis, { title: only.title }), plain: true, onSelect: () => give({ how: 'yes', pages: [only.pageId] }) },
        no(copy.noChange),
      ];
    }
  }
}

function Place({ value, onChange }: Readonly<{ value: string; onChange: (id: string) => void }>) {
  const { t } = useI18n();
  const id = useId();
  const spaces = useKnowledgeSpaces().data?.data.filter((space) => space.canWrite) ?? [];
  if (spaces.length < 2) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <label htmlFor={id} className="text-muted-foreground">{t.weldknowAssistant.questions.place}</label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} size="sm" className="w-56">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {spaces.map((space) => (
            <SelectItem key={space.id} value={space.id}>
              {space.kind === 'personal' ? t.weldknow.space.privateSpaceName : space.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export function QuestionLead({
  question,
  steps,
  busy,
  spaceId,
  onSpaceChange,
  onAnswer,
}: Readonly<{
  question: KnowQuestion;
  steps?: LeadSteps;
  busy: boolean;
  /** Where the page goes, when the person chose another place. */
  spaceId: string | null;
  onSpaceChange: (id: string) => void;
  onAnswer: GiveAnswer;
}>) {
  const { t, language } = useI18n();
  const copy = t.weldknowAssistant.questions;
  const { can } = usePermissions();
  const canAnswer = can('knowledge:update');
  const ai = isKnowAssistantAiAvailable();
  const place = spaceId ?? question.page?.spaceId ?? '';
  const give = (input: AnswerKnowQuestionInput) =>
    onAnswer(question, input.how === 'yes' && question.page && place ? { ...input, spaceId: place } : input);
  // Without AI their words are still a page; a line needs a model to change.
  const canSay = canAnswer && (ai || question.kind === 'gap' || question.kind === 'draft');
  return (
    <LeadIsland
      key={`${question.id}:${question.page?.body ?? ''}`}
      headline={question.text}
      detail={canAnswer ? questionDetail(question, copy) : copy.readOnly}
      actions={canAnswer ? answersTo(question, copy, give) : []}
      steps={steps}
      busy={busy}
      onSay={canSay ? (text) => give({ how: 'words', text, locale: language }) : undefined}
      sayPlaceholder={copy.say[question.kind]}
      foldOnPhone={false}
    >
      {canAnswer ? (
        <div className="flex flex-wrap items-center gap-2">
          {question.page ? <Place value={place} onChange={onSpaceChange} /> : null}
          {question.kind === 'tell' ? null : (
            <PickColleague label={copy.askSomebody} variant="ghost" onPick={(to) => give({ how: 'ask', to })} />
          )}
        </div>
      ) : null}
    </LeadIsland>
  );
}
