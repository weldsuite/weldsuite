/**
 * The card under a question the WeldKnow assistant passed on, in WeldChat: the
 * colleague answers in their own words, reads how it is written down, and says
 * yes. Who asked sees that it is answered, with the page.
 */
import { useState } from 'react';
import { BookOpen } from 'lucide-react';
import type { AnswerKnowQuestionInput, KnowQuestion } from '@weldsuite/app-api-client/schemas/know-assistant';
import { isKnowQuestion } from '@weldsuite/app-api-client/schemas/know-assistant';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { Textarea } from '@weldsuite/ui/components/textarea';
import { PickColleague, useMessageColleague } from '@/app/weldknow/assistant/ask-colleague';
import { useColleagues } from '@/app/weldknow/assistant/format';
import { AssistantMessage } from '@/components/weldagent/chat/chat-message';
import { fill } from '@/components/weldagent/visuals/fill';
import { useAnswerKnowQuestion, useKnowQuestion } from '@/hooks/queries/use-know-assistant-queries';
import { useUser } from '@/lib/auth';
import { isModuleOffered } from '@/lib/edition';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';

interface CardMessage {
  id: string;
  metadata?: unknown;
}

/** The question a message carries, when it carries one. */
export function knowQuestionOf(message: CardMessage): string | null {
  const { metadata } = message;
  if (!metadata || typeof metadata !== 'object') return null;
  const id = (metadata as { knowQuestion?: unknown }).knowQuestion;
  return typeof id === 'string' && id ? id : null;
}

/** What came of it, for both of them. */
function Settled({ question }: Readonly<{ question: KnowQuestion }>) {
  const copy = useI18n().t.weldknowAssistant.chat;
  const colleagues = useColleagues();
  const { outcome } = question;
  if (question.status === 'dropped' || !outcome) return <p className="text-muted-foreground">{copy.dropped}</p>;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p role="status">{question.askedBy && colleagues.knows(question.askedBy) ? fill(copy.keptBy, { name: colleagues.name(question.askedBy) }) : copy.kept}</p>
      {outcome.pageId ? (
        <Button asChild size="sm" variant="outline">
          <Link href={`/weldknow/page/${outcome.pageId}`}>{copy.open}</Link>
        </Button>
      ) : null}
    </div>
  );
}

function Answering({ question, onDone }: Readonly<{ question: KnowQuestion; onDone: () => void }>) {
  const { t, language } = useI18n();
  const copy = t.weldknowAssistant.chat;
  const answer = useAnswerKnowQuestion();
  const message = useMessageColleague();
  const [words, setWords] = useState('');
  // Their words as a page, to read before it is kept.
  const [written, setWritten] = useState<KnowQuestion | null>(null);
  const page = (written ?? question).page;

  const give = (input: AnswerKnowQuestionInput) =>
    answer.mutate(
      { id: question.id, input },
      {
        onSuccess: (result) => {
          if (isKnowQuestion(result)) {
            setWritten(result);
            setWords('');
            return;
          }
          if (input.how === 'ask' && input.to) void message(input.to, question.id, question.text);
          onDone();
        },
      },
    );
  const say = () => {
    const text = words.trim();
    if (text && !answer.isPending) give({ how: 'words', text, locale: language });
  };

  return (
    <div className="space-y-2.5">
      {page ? (
        <>
          <p className="text-[13px] text-muted-foreground">{copy.readBack}</p>
          <div className="max-h-56 overflow-y-auto rounded-lg border bg-background px-3 py-2">
            <p className="font-medium">{page.title}</p>
            <AssistantMessage content={page.body} />
          </div>
          <Button size="sm" disabled={answer.isPending} onClick={() => give({ how: 'yes' })}>
            {copy.keep}
          </Button>
        </>
      ) : null}
      <form
        className="space-y-2"
        onSubmit={(event) => {
          event.preventDefault();
          say();
        }}
      >
        <Textarea
          value={words}
          rows={2}
          maxLength={2000}
          aria-label={copy.placeholder}
          placeholder={copy.placeholder}
          className="min-h-0 resize-none [field-sizing:content]"
          onChange={(event) => setWords(event.target.value)}
          onKeyDown={(event) => {
            // Enter that ends a word in Japanese or Chinese is not "send".
            if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            say();
          }}
        />
        <div className="flex flex-wrap items-center gap-1.5">
          <Button type="submit" size="sm" variant={page ? 'outline' : 'default'} disabled={!words.trim() || answer.isPending}>
            {copy.send}
          </Button>
          <PickColleague label={copy.notMe} variant="ghost" disabled={answer.isPending} onPick={(to) => give({ how: 'ask', to })} />
        </div>
      </form>
      <p role="status" className="text-[13px] text-muted-foreground empty:hidden">
        {answer.isPending ? copy.writing : null}
      </p>
      {answer.error ? (
        <p role="alert" className="text-[13px] text-destructive">
          {answer.error.message || t.weldknowAssistant.questions.answerFailed}
        </p>
      ) : null}
    </div>
  );
}

function KnowCard({ id }: Readonly<{ id: string }>) {
  const { t } = useI18n();
  const copy = t.weldknowAssistant.chat;
  const { user } = useUser();
  const colleagues = useColleagues();
  const canAnswer = useCan('knowledge:update');
  const query = useKnowQuestion(id);
  const question = query.data;
  if (query.isLoading) return <Skeleton className="mt-2 h-20 w-full max-w-md rounded-xl" />;
  // Passed on to somebody else, or gone: the message alone says enough.
  if (!question) return null;
  const mine = question.userId === user?.id;
  let body = <p className="text-muted-foreground">{copy.waiting}</p>;
  if (question.status !== 'open') body = <Settled question={question} />;
  else if (mine && canAnswer) body = <Answering question={question} onDone={() => void query.refetch()} />;
  return (
    <div data-testid="message-know-question" className="mt-2 w-full max-w-md space-y-3 rounded-xl border bg-card p-3 text-sm text-card-foreground">
      <div className="flex items-start gap-2.5">
        <BookOpen className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="text-[13px] text-muted-foreground">
            {question.askedBy && question.askedBy !== user?.id ? fill(copy.card, { name: colleagues.name(question.askedBy) }) : copy.cardMine}
          </p>
          <p className="font-medium">{question.text}</p>
        </div>
      </div>
      {body}
    </div>
  );
}

/** The question under a message that carries one; nothing for any other message (no hooks run for it). */
export function MessageKnowQuestion({ message }: Readonly<{ message: CardMessage }>) {
  const id = knowQuestionOf(message);
  if (!id || !isModuleOffered('know')) return null;
  return <Gate id={id} />;
}

function Gate({ id }: Readonly<{ id: string }>) {
  return useCan('knowledge:read') ? <KnowCard id={id} /> : null;
}
