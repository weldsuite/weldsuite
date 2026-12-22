import { useId, useRef, useState, type FormEvent } from 'react';
import { Plus, X } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@weldsuite/ui/components/dialog';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { Textarea } from '@weldsuite/ui/components/textarea';
import { useI18n } from '@/lib/i18n/provider';
import { MAX_POLL_OPTION_LENGTH, MAX_POLL_OPTIONS, MIN_POLL_OPTIONS } from '../lib/message-poll';

export interface NewPoll {
  question: string;
  options: Array<{ text: string }>;
  multiple: boolean;
}

interface PollCreateDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreate: (poll: NewPoll) => void;
}

/** Only whitespace is not an answer, which `required` alone lets through. */
const NOT_BLANK = String.raw`.*\S.*`;

function PollForm({ onOpenChange, onCreate }: Readonly<Omit<PollCreateDialogProps, 'open'>>) {
  const { t, format } = useI18n();
  const strings = t.weldchat.poll;
  const id = useId();
  const nextKey = useRef(MIN_POLL_OPTIONS);
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState(() =>
    Array.from({ length: MIN_POLL_OPTIONS }, (_, key) => ({ key, text: '' })),
  );
  const [multiple, setMultiple] = useState(false);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    // The composer around the dialog has handlers of its own.
    event.stopPropagation();
    onCreate({ question: question.trim(), options: options.map(({ text }) => ({ text: text.trim() })), multiple });
    onOpenChange(false);
  };

  const addOption = () => {
    const key = nextKey.current++;
    setOptions((current) => [...current, { key, text: '' }]);
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor={`${id}-question`}>{strings.question}</Label>
        <Textarea
          id={`${id}-question`}
          name="question"
          rows={2}
          required
          autoFocus
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          // So `required` also catches a question of only spaces.
          onBlur={() => setQuestion((text) => text.trim())}
        />
      </div>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{strings.options}</legend>
        {options.map((option, index) => (
          <div key={option.key} className="flex items-center gap-2">
            <Input
              name="option"
              required
              pattern={NOT_BLANK}
              maxLength={MAX_POLL_OPTION_LENGTH}
              aria-label={format(strings.optionLabel, { number: index + 1 })}
              placeholder={format(strings.optionLabel, { number: index + 1 })}
              value={option.text}
              onChange={(event) => {
                const text = event.target.value;
                setOptions((current) => current.map((o) => (o.key === option.key ? { ...o, text } : o)));
              }}
            />
            {options.length > MIN_POLL_OPTIONS && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={format(strings.removeOption, { number: index + 1 })}
                onClick={() => setOptions((current) => current.filter((o) => o.key !== option.key))}
              >
                <X className="h-4 w-4" />
              </Button>
            )}
          </div>
        ))}
        {options.length < MAX_POLL_OPTIONS && (
          <Button type="button" variant="ghost" size="sm" onClick={addOption}>
            <Plus className="h-4 w-4" />
            {strings.addOption}
          </Button>
        )}
      </fieldset>
      <div className="flex items-center gap-2">
        <Checkbox id={`${id}-multiple`} checked={multiple} onCheckedChange={(checked) => setMultiple(checked === true)} />
        <Label htmlFor={`${id}-multiple`} className="font-normal">
          {strings.multiple}
        </Label>
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
          {strings.cancel}
        </Button>
        <Button type="submit">{strings.post}</Button>
      </DialogFooter>
    </form>
  );
}

/** Asks for a poll's question and options. The form starts empty each time it opens. */
export function PollCreateDialog({ open, onOpenChange, onCreate }: Readonly<PollCreateDialogProps>) {
  const { t } = useI18n();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t.weldchat.poll.create}</DialogTitle>
        </DialogHeader>
        <PollForm onOpenChange={onOpenChange} onCreate={onCreate} />
      </DialogContent>
    </Dialog>
  );
}
