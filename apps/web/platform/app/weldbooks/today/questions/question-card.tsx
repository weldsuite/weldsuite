/**
 * One question about a bank line. "Yes" books what the books already know;
 * everything else (an account, private, a transfer, the person's own words)
 * is one step further. The card holds no booking logic: it hands the answer
 * to the page.
 */
import { useId, useMemo, useState, type FormEvent } from 'react';
import { Loader2, Sparkles } from 'lucide-react';
import { Autocomplete, type AutocompleteOption } from '@weldsuite/ui/components/autocomplete';
import { Button } from '@weldsuite/ui/components/button';
import { Card, CardContent, CardFooter } from '@weldsuite/ui/components/card';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import type { Account, TaxRate } from '@/lib/api/domains/weldbooks';
import type { AnswerInput, AssistantAccount, AssistantQuestion, Thought } from '@/lib/api/domains/weldbooks-assistant';
import { getLocale } from '@/lib/i18n';
import { plural } from '@/lib/i18n/plural';
import { useI18n } from '@/lib/i18n/provider';
import { taxRateLabel, taxRatesFor } from '@/lib/weldbooks/tax-rate-options';
import { useWeldbooksFormat } from '@/lib/weldbooks/use-weldbooks-format';
import { categoryAccountsFor, rateDirectionOf } from '../../banking/process/category-form';
import { categoryInput, counterparty, fill, isMoneyIn, questionText, understood, yesInput, yesLabel } from '../question-model';
import { QuestionEvidence } from './question-evidence';

const NO_VAT = '__none__';

export interface QuestionCardProps {
  question: AssistantQuestion;
  accounts: readonly Account[];
  taxRates: readonly TaxRate[];
  /** What the AI thinks an unknown payment is. */
  idea: Thought | null;
  ideaPending: boolean;
  /** Whether the person can answer in their own words (the install has AI). */
  canThink: boolean;
  think: (text: string) => Promise<Thought>;
  readOnly: boolean;
  pending: boolean;
  /** Why the last answer was not booked. */
  error: string | null;
  /** Whether this member may turn an answer into a rule. */
  canRemember: boolean;
  canAskSomeone: boolean;
  /** Names of the members the question was meant for, when it has waited too long for them. */
  waitedFor: string | null;
  onAnswer: (input: AnswerInput, accountName: string | null) => void;
  onLater: () => void;
  onAskSomeone: () => void;
}

/** Answering in your own words: the words are read, and the person says yes to what was understood. */
function OwnWords({
  question,
  think,
  pending,
  onAnswer,
}: Readonly<Pick<QuestionCardProps, 'question' | 'think' | 'pending' | 'onAnswer'>>) {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.questions;
  const id = useId();
  const [text, setText] = useState('');
  const [thinking, setThinking] = useState(false);
  const [thought, setThought] = useState<Thought | null>(null);
  const [failed, setFailed] = useState(false);
  const reading = thought ? understood(thought, question, copy) : null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const words = text.trim();
    if (!words || thinking) return;
    setThinking(true);
    setThought(null);
    setFailed(false);
    try {
      setThought(await think(words));
    } catch {
      setFailed(true);
    } finally {
      setThinking(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-2">
      <Label htmlFor={id}>{copy.ownWords}</Label>
      <div className="flex gap-2">
        <Input
          id={id}
          value={text}
          maxLength={500}
          autoComplete="off"
          placeholder={copy.ownWordsPlaceholder}
          onChange={(event) => setText(event.target.value)}
        />
        <Button type="submit" variant="outline" disabled={!text.trim() || thinking}>
          {thinking ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
          {copy.ownWordsAction}
        </Button>
      </div>
      <div role="status" className="space-y-2 text-sm empty:hidden">
        {thinking ? <p className="text-muted-foreground">{copy.thinking}</p> : null}
        {failed || (thought && !reading) ? <p>{copy.notUnderstood}</p> : null}
        {reading ? (
          <div className="flex flex-wrap items-center gap-2 rounded-md border p-3">
            <p className="min-w-0 flex-1 basis-60">{reading.text}</p>
            <Button type="button" size="sm" disabled={pending} onClick={() => onAnswer(reading.input, thought?.answer?.name ?? null)}>
              {copy.confirm}
            </Button>
          </div>
        ) : null}
      </div>
    </form>
  );
}

/** Any account of the books, with the VAT that belongs on it. */
function PickAccount({
  question,
  accounts,
  taxRates,
  pending,
  remember,
  onAnswer,
}: Readonly<Pick<QuestionCardProps, 'question' | 'accounts' | 'taxRates' | 'pending' | 'onAnswer'> & { remember: boolean }>) {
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
    <div className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,12rem)_auto]">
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
        disabled={!accountId || pending}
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

/** The accounts worth a button: the AI's idea first, then what fits this kind of payment. */
export function choicesOf(question: AssistantQuestion, idea: Thought | null): AssistantAccount[] {
  const out: AssistantAccount[] = [];
  const add = (account: AssistantAccount | null) => {
    if (account && !out.some((known) => known.accountId === account.accountId)) out.push(account);
  };
  if (idea?.action === 'category') add(idea.answer);
  // A "no" to the usual account should not offer it again.
  for (const choice of question.choices) if (choice.accountId !== question.answer?.accountId) add(choice);
  return out.slice(0, 5);
}

interface AnswersProps {
  card: QuestionCardProps;
  yes: AnswerInput | null;
  remember: boolean;
}

/** Yes, or not this. */
function YesOrNo({ card, yes, remember, onOther }: Readonly<Omit<AnswersProps, 'yes'> & { yes: AnswerInput; onOther: () => void }>) {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.questions;
  const { question, pending, onAnswer } = card;
  return (
    <div className="flex flex-wrap gap-2">
      <Button disabled={pending} onClick={() => onAnswer(withRemember(yes, remember), question.answer?.name ?? null)}>
        {pending ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
        {yesLabel(question, copy)}
      </Button>
      <Button variant="outline" disabled={pending} onClick={onOther}>
        {copy.no}
      </Button>
    </div>
  );
}

/** What the AI thinks the payment is, and why. */
function Idea({ idea, account }: Readonly<{ idea: Thought; account: AssistantAccount }>) {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.questions;
  return (
    <p className="flex items-start gap-2 text-sm">
      <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span>
        <span className="font-medium">{fill(idea.sure ? copy.ideaSure : copy.idea, { account: account.name })}</span>
        {idea.why ? <span className="block text-muted-foreground">{idea.why}</span> : null}
      </span>
    </p>
  );
}

/** Every other answer: an account, private, a transfer, or the person's own words. */
function OtherAnswers({ card, remember }: Readonly<Omit<AnswersProps, 'yes'>>) {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.questions;
  const { question, idea, pending, onAnswer } = card;
  const ideaAccount = idea?.action === 'category' ? idea.answer : null;
  return (
    <div className="space-y-5">
      {card.ideaPending ? (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          {copy.thinking}
        </p>
      ) : null}
      {idea && ideaAccount ? <Idea idea={idea} account={ideaAccount} /> : null}
      <div className="flex flex-wrap gap-2">
        {choicesOf(question, idea).map((choice) => (
          <Button
            key={choice.accountId}
            variant={choice.accountId === ideaAccount?.accountId ? 'default' : 'outline'}
            size="sm"
            disabled={pending}
            onClick={() => onAnswer(categoryInput(question, choice, remember), choice.name)}
          >
            {choice.name}
          </Button>
        ))}
        <Button
          variant="outline"
          size="sm"
          disabled={pending}
          onClick={() => onAnswer({ how: 'private', alsoLineIds: question.alsoLineIds }, null)}
        >
          {copy.private}
        </Button>
        {question.kind === 'transfer' ? null : (
          <Button variant="outline" size="sm" disabled={pending} onClick={() => onAnswer({ how: 'transfer' }, null)}>
            {copy.transferAnswer}
          </Button>
        )}
      </div>
      <PickAccount
        question={question}
        accounts={card.accounts}
        taxRates={card.taxRates}
        pending={pending}
        remember={remember}
        onAnswer={onAnswer}
      />
      {card.canThink ? <OwnWords question={question} think={card.think} pending={pending} onAnswer={onAnswer} /> : null}
    </div>
  );
}

/** "Always do this for …": the answer becomes a rule. */
function RememberAnswer({
  question,
  checked,
  onChange,
}: Readonly<{ question: AssistantQuestion; checked: boolean; onChange: (next: boolean) => void }>) {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.questions;
  const id = useId();
  return (
    <div className="flex items-start gap-2">
      <Checkbox id={id} checked={checked} aria-describedby={`${id}-hint`} onCheckedChange={(next) => onChange(next === true)} />
      <div className="space-y-0.5">
        <Label htmlFor={id}>{fill(copy.remember, { name: counterparty(question, copy) })}</Label>
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {copy.rememberHint}
        </p>
      </div>
    </div>
  );
}

/** What a member who may book can do with the question. */
function Answers({
  card,
  yes,
  open,
  remember,
  onRemember,
  onOther,
}: Readonly<AnswersProps & { open: boolean; onRemember: (next: boolean) => void; onOther: () => void }>) {
  const rememberable = card.question.canRemember && card.canRemember && (open || yes?.how === 'category');
  return (
    <>
      {yes && !open ? (
        <YesOrNo card={card} yes={yes} remember={remember} onOther={onOther} />
      ) : (
        <OtherAnswers card={card} remember={remember} />
      )}
      {rememberable ? <RememberAnswer question={card.question} checked={remember} onChange={onRemember} /> : null}
    </>
  );
}

export function QuestionCard(props: Readonly<QuestionCardProps>) {
  const { question, readOnly, error } = props;
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.questions;
  const { formatMoney, formatDate } = useWeldbooksFormat();
  const yes = yesInput(question);
  const [other, setOther] = useState(false);
  const [remember, setRemember] = useState(false);
  const open = other || !yes;
  const locale = getLocale();

  return (
    <Card data-testid="question-card">
      <CardContent className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-5">
          <div className="space-y-1">
            <h2 className="text-lg font-semibold leading-snug text-balance" tabIndex={-1} data-question-heading>
              {questionText(question, copy, { money: (amount, currency) => formatMoney(amount, currency), date: formatDate })}
            </h2>
            {question.alsoLineIds.length > 0 ? (
              <p className="text-sm text-muted-foreground">{plural(question.alsoLineIds.length, copy.also, locale)}</p>
            ) : null}
            {props.waitedFor ? <p className="text-sm text-muted-foreground">{fill(copy.waitedFor, { name: props.waitedFor })}</p> : null}
          </div>

          {readOnly ? <p className="text-sm text-muted-foreground">{copy.readOnly}</p> : null}

          {readOnly ? null : (
            <Answers
              card={props}
              yes={yes}
              open={open}
              remember={remember}
              onRemember={setRemember}
              onOther={() => setOther(true)}
            />
          )}

          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {copy.failed}: {error}
            </p>
          ) : null}
        </div>
        <QuestionEvidence question={question} />
      </CardContent>
      <CardFooter className="flex flex-wrap -mb-2 gap-2 border-t">
        {other && yes ? (
          <Button variant="ghost" size="sm" onClick={() => setOther(false)}>
            {copy.back}
          </Button>
        ) : null}
        <Button variant="ghost" size="sm" onClick={props.onLater}>
          {copy.later}
        </Button>
        {props.canAskSomeone ? (
          <Button variant="ghost" size="sm" onClick={props.onAskSomeone}>
            {copy.someoneElse}
          </Button>
        ) : null}
      </CardFooter>
    </Card>
  );
}

/** Only an answer that books to an account can become a rule. */
function withRemember(input: AnswerInput, remember: boolean): AnswerInput {
  return input.how === 'category' && remember ? { ...input, remember: true } : input;
}
