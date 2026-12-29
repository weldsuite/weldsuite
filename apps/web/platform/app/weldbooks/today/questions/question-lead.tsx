/**
 * The agent over the payments: the question, what "Yes" books, the other
 * answers, and a field for the person's own words. It holds no booking logic:
 * it hands the answer to the page.
 */
import { useId, useMemo, useState } from 'react';
import { Autocomplete, type AutocompleteOption } from '@weldsuite/ui/components/autocomplete';
import { Button } from '@weldsuite/ui/components/button';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import { Label } from '@weldsuite/ui/components/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { LeadIsland, type LeadAction, type LeadSteps } from '@/components/weldagent/work/lead-island';
import type { Account, TaxRate } from '@/lib/api/domains/weldbooks';
import type { AnswerInput, AssistantAccount, AssistantQuestion, Thought } from '@/lib/api/domains/weldbooks-assistant';
import { getLocale } from '@/lib/i18n';
import { plural } from '@/lib/i18n/plural';
import { useI18n } from '@/lib/i18n/provider';
import { taxRateLabel, taxRatesFor } from '@/lib/weldbooks/tax-rate-options';
import { useWeldbooksFormat } from '@/lib/weldbooks/use-weldbooks-format';
import { categoryAccountsFor, rateDirectionOf } from '../../banking/process/category-form';
import { categoryInput, counterparty, fill, isMoneyIn, questionText, understood, yesInput, yesLabel, type AssistantCopy } from '../question-model';

const NO_VAT = '__none__';
/** Accounts worth a button; the rest is one search away. */
const MOST_CHOICES = 3;

export interface QuestionLeadProps {
  question: AssistantQuestion;
  steps: LeadSteps;
  accounts: readonly Account[];
  taxRates: readonly TaxRate[];
  /** What the AI thinks an unknown payment is. */
  idea: Thought | null;
  ideaPending: boolean;
  /** Reads the person's own words; absent when the install has no AI. */
  think?: (text: string) => Promise<Thought>;
  readOnly: boolean;
  pending: boolean;
  /** Why the last answer was not booked, or not taken back. */
  error: string | null;
  /** Whether this member may turn an answer into a rule. */
  canRemember: boolean;
  /** Names of the members the question was meant for, when it has waited too long for them. */
  waitedFor: string | null;
  /** The colleague who was asked, and what they said back when they did. */
  asked?: { name: string; reply: string | null } | null;
  onAnswer: (input: AnswerInput, accountName: string | null) => void;
  /** Absent where colleagues cannot be asked. */
  onAskSomeone?: () => void;
}

/** Any account of the books, with the VAT that belongs on it. */
function PickAccount({
  question,
  accounts,
  taxRates,
  remember,
  onAnswer,
}: Readonly<Pick<QuestionLeadProps, 'question' | 'accounts' | 'taxRates' | 'onAnswer'> & { remember: boolean }>) {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.questions;
  const ids = { account: useId(), vat: useId() };
  const direction = isMoneyIn(question.line.amount) ? 'in' : 'out';
  const [accountId, setAccountId] = useState('');
  const [taxRateId, setTaxRateId] = useState(NO_VAT);

  const options = useMemo<AutocompleteOption[]>(
    () => categoryAccountsFor(accounts, direction).map((account) => ({ value: account.id, label: `${account.code} ${account.name}` })),
    [accounts, direction],
  );
  const rates = useMemo(() => taxRatesFor(taxRates, rateDirectionOf(direction)), [taxRates, direction]);

  return (
    <div className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,10rem)_auto]">
      <div className="space-y-1.5">
        <Label htmlFor={ids.account}>{copy.choose}</Label>
        <Autocomplete id={ids.account} options={options} value={accountId} onValueChange={setAccountId} placeholder={copy.choosePlaceholder} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={ids.vat}>{copy.vat}</Label>
        <Select value={taxRateId} onValueChange={setTaxRateId}>
          <SelectTrigger id={ids.vat}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NO_VAT}>{copy.noVat}</SelectItem>
            {rates.map((rate) => (
              <SelectItem key={rate.id} value={rate.id}>
                {taxRateLabel(rate)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <Button
        type="button"
        disabled={!accountId}
        onClick={() =>
          onAnswer(
            categoryInput(question, { accountId, taxRateId: taxRateId === NO_VAT ? null : taxRateId }, remember),
            accounts.find((account) => account.id === accountId)?.name ?? null,
          )
        }
      >
        {copy.book}
      </Button>
    </div>
  );
}

/** "Always do this for …": the answer becomes a rule. */
function RememberAnswer({ name, checked, onChange }: Readonly<{ name: string; checked: boolean; onChange: (next: boolean) => void }>) {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.questions;
  const id = useId();
  return (
    <div className="flex items-center gap-2">
      <Checkbox id={id} checked={checked} onCheckedChange={(next) => onChange(next === true)} />
      <Label htmlFor={id} className="font-normal" title={copy.rememberHint}>
        {fill(copy.remember, { name })}
      </Label>
    </div>
  );
}

/** The accounts worth a button: the AI's idea first, then what fits this kind of payment. */
function choicesOf(question: AssistantQuestion, idea: Thought | null): AssistantAccount[] {
  const out: AssistantAccount[] = [];
  const add = (account: AssistantAccount | null) => {
    if (account && !out.some((known) => known.accountId === account.accountId)) out.push(account);
  };
  if (idea?.action === 'category') add(idea.answer);
  // A "no" to the usual account should not offer it again.
  for (const choice of question.choices) if (choice.accountId !== question.answer?.accountId) add(choice);
  return out.slice(0, MOST_CHOICES);
}

/** What the AI thinks, in one line under the question. */
function ideaText(idea: Thought | null, copy: AssistantCopy['questions']): string | null {
  if (idea?.action !== 'category' || !idea.answer) return null;
  return [`${fill(idea.sure ? copy.ideaSure : copy.idea, { account: idea.answer.name })}.`, idea.why].filter(Boolean).join(' ');
}

/** What the person typed, while it is read and once it is. */
function useOwnWords(think: QuestionLeadProps['think']) {
  const [thinking, setThinking] = useState(false);
  const [thought, setThought] = useState<Thought | null>(null);
  const [failed, setFailed] = useState(false);
  const clear = () => {
    setThought(null);
    setFailed(false);
  };
  const say = async (text: string) => {
    if (!think) return;
    clear();
    setThinking(true);
    try {
      setThought(await think(text));
    } catch {
      setFailed(true);
    } finally {
      setThinking(false);
    }
  };
  return { thinking, thought, failed, say, clear };
}

type Step = 'readOnly' | 'reading' | 'yesOrNo' | 'other';

function stepFor(readOnly: boolean, reading: boolean, other: boolean): Step {
  if (readOnly) return 'readOnly';
  if (reading) return 'reading';
  return other ? 'other' : 'yesOrNo';
}

/** The line under the question: what the agent understood, could not read, or guesses. */
function useDetail(step: Step, props: Readonly<QuestionLeadProps>, words: ReturnType<typeof useOwnWords>, reading: string | null) {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.questions;
  if (step === 'readOnly') return copy.readOnly;
  if (step === 'reading') return reading;
  if (words.failed || words.thought) return copy.notUnderstood;
  if (step === 'yesOrNo') return null;
  return props.ideaPending ? copy.thinking : ideaText(props.idea, copy);
}

function askedText(asked: NonNullable<QuestionLeadProps['asked']>, copy: AssistantCopy['questions']): string {
  return asked.reply ? fill(copy.said, { name: asked.name, text: asked.reply }) : fill(copy.askedNoAnswer, { name: asked.name });
}

/** The detail, then what else to know before answering, a line each. */
function Notes({ lines }: Readonly<{ lines: readonly string[] }>) {
  return lines.map((line) => (
    <span key={line} className="block">
      {line}
    </span>
  ));
}

/** What to know before answering, a line each. */
function notesOf({ question, asked, waitedFor }: Readonly<QuestionLeadProps>, detail: string | null | undefined, copy: AssistantCopy['questions']): string[] {
  const waited = question.away ? copy.waitedAway : copy.waitedFor;
  return [
    asked ? askedText(asked, copy) : null,
    detail,
    question.alsoLineIds.length > 0 ? plural(question.alsoLineIds.length, copy.also, getLocale()) : null,
    waitedFor ? fill(waited, { name: waitedFor }) : null,
  ].filter((line): line is string => Boolean(line));
}

/** A colleague's reply is read like the person's own words: it becomes an answer to confirm. */
function withReply(
  actions: LeadAction[],
  reply: string | null | undefined,
  say: (text: string) => void,
  copy: AssistantCopy['questions'],
): LeadAction[] {
  if (!reply) return actions;
  return [{ label: copy.useAnswer, onSelect: () => say(reply) }, ...actions.map((action) => ({ ...action, plain: true }))];
}

export function QuestionLead(props: Readonly<QuestionLeadProps>) {
  const { question, onAnswer, think, asked } = props;
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.questions;
  const { formatMoney, formatDate } = useWeldbooksFormat();
  const words = useOwnWords(think);
  const [other, setOther] = useState(false);
  const [picking, setPicking] = useState(false);
  const [remember, setRemember] = useState(false);
  const yes = yesInput(question);
  const reading = words.thought ? understood(words.thought, question, copy) : null;

  const step = stepFor(props.readOnly, reading !== null, other || !yes);
  const detail = useDetail(step, props, words, reading?.text ?? null);
  const lines = notesOf(props, detail, copy);

  let actions: LeadAction[] = [];
  if (step === 'reading' && reading) {
    actions = [
      { label: copy.confirm, onSelect: () => onAnswer(reading.input, words.thought?.answer?.name ?? null) },
      { label: copy.back, onSelect: words.clear },
    ];
  } else if (step === 'yesOrNo' && yes) {
    actions = [
      { label: yesLabel(question, copy), onSelect: () => onAnswer(withRemember(yes, remember), question.answer?.name ?? null) },
      { label: copy.no, onSelect: () => setOther(true) },
    ];
  } else if (step === 'other') {
    actions = otherAnswers({ props, copy, remember, picking, onPick: () => setPicking(true), onBack: yes ? () => setOther(false) : null });
  }

  const untouched = (step === 'yesOrNo' || step === 'other') && !words.failed && !words.thought;
  if (think && untouched) actions = withReply(actions, asked?.reply, (text) => void words.say(text), copy);

  return (
    <LeadIsland
      headline={questionText(question, copy, { money: (amount, currency) => formatMoney(amount, currency), date: formatDate })}
      detail={lines.length > 0 ? <Notes lines={lines} /> : undefined}
      actions={actions}
      steps={props.steps}
      busy={props.pending || words.thinking}
      onSay={think && !props.readOnly ? (text) => void words.say(text) : undefined}
      sayPlaceholder={copy.ownWordsPlaceholder}
    >
      <Extras
        {...props}
        picking={picking && step === 'other'}
        // Only an answer that books to an account can become a rule.
        rememberable={step === 'other' || (step === 'yesOrNo' && yes?.how === 'category')}
        remember={remember}
        onRemember={setRemember}
      />
    </LeadIsland>
  );
}

/** Under the answers: what went wrong, any other account, "Always do this for …" and "Ask someone else". */
function Extras({
  question,
  accounts,
  taxRates,
  error,
  canRemember,
  onAnswer,
  onAskSomeone,
  picking,
  rememberable,
  remember,
  onRemember,
}: Readonly<QuestionLeadProps & { picking: boolean; rememberable: boolean; remember: boolean; onRemember: (next: boolean) => void }>) {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.questions;
  return (
    <div className="space-y-3.5">
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {picking ? <PickAccount question={question} accounts={accounts} taxRates={taxRates} remember={remember} onAnswer={onAnswer} /> : null}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        {rememberable && canRemember && question.canRemember ? (
          <RememberAnswer name={counterparty(question, copy)} checked={remember} onChange={onRemember} />
        ) : (
          <span />
        )}
        {onAskSomeone ? (
          <Button variant="link" size="sm" className="h-auto p-0 text-muted-foreground" onClick={onAskSomeone}>
            {copy.someoneElse}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/** Every answer but "Yes": the accounts that fit, private, a transfer, or any other account. */
function otherAnswers({
  props,
  copy,
  remember,
  picking,
  onPick,
  onBack,
}: {
  props: Readonly<QuestionLeadProps>;
  copy: AssistantCopy['questions'];
  remember: boolean;
  picking: boolean;
  onPick: () => void;
  onBack: (() => void) | null;
}): LeadAction[] {
  const { question, idea, onAnswer } = props;
  const ideaId = idea?.action === 'category' ? idea.answer?.accountId : undefined;
  const actions: LeadAction[] = choicesOf(question, idea).map((choice) => ({
    label: choice.name,
    plain: choice.accountId !== ideaId,
    onSelect: () => onAnswer(categoryInput(question, choice, remember), choice.name),
  }));
  actions.push({ label: copy.private, plain: true, onSelect: () => onAnswer({ how: 'private', alsoLineIds: question.alsoLineIds }, null) });
  if (question.kind !== 'transfer') {
    actions.push({ label: copy.transferAnswer, plain: true, onSelect: () => onAnswer({ how: 'transfer' }, null) });
  }
  if (!picking) actions.push({ label: copy.otherAccount, plain: true, onSelect: onPick });
  if (onBack) actions.push({ label: copy.back, onSelect: onBack });
  return actions;
}

/** Only an answer that books to an account can become a rule. */
function withRemember(input: AnswerInput, remember: boolean): AnswerInput {
  return input.how === 'category' && remember ? { ...input, remember: true } : input;
}
