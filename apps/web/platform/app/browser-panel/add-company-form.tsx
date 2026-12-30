import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { replyToPlainText } from '@weldsuite/app-api-client/schemas/chat-visuals';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { Textarea } from '@weldsuite/ui/components/textarea';
import { useCreateCompany } from '@/components/objects/company/use-company-data';
import { useWeldAgentChat } from '@/hooks/queries/use-ai-chat';
import { useI18n } from '@/lib/i18n/provider';
import { DETAILS_QUESTION, detailsFromPage, detailsFromReply, hostOf, type CompanyDetails } from './lib';
import { PanelRowsSkeleton } from './skeletons';
import { usePageText, type PageReading, type PanelPage } from './use-panel';

interface AddCompanyFormProps {
  page: PanelPage;
  onCancel: () => void;
  onAdded: () => void;
}

/** "Add to WeldCRM": the company with what its website says, for the person to check first. */
export function AddCompanyForm({ page, onCancel, onAdded }: Readonly<AddCompanyFormProps>) {
  const reading = usePageText(page);
  // The form keeps the page it was opened on: a click on the site doesn't
  // take away what was typed.
  const [first, setFirst] = useState<PageReading | null>(null);
  if (!first && reading.status !== 'loading') setFirst(reading);
  if (!first) return <PanelRowsSkeleton rows={5} />;
  return <DetailsForm page={page} reading={first} onCancel={onCancel} onAdded={onAdded} />;
}

const FIELDS = [
  { key: 'name', max: 255, type: 'text' },
  { key: 'website', max: 500, type: 'text' },
  { key: 'email', max: 255, type: 'email' },
  { key: 'phone', max: 50, type: 'tel' },
  { key: 'vatNumber', max: 50, type: 'text' },
  { key: 'street', max: 200, type: 'text' },
  { key: 'postalCode', max: 20, type: 'text' },
  { key: 'city', max: 100, type: 'text' },
  { key: 'country', max: 100, type: 'text' },
] as const satisfies readonly { key: keyof CompanyDetails; max: number; type: string }[];

const NO_STAGE = 'none';
const STAGES = ['lead', 'customer'] as const;

function DetailsForm({ page, reading, onCancel, onAdded }: Readonly<AddCompanyFormProps & { reading: PageReading }>) {
  const { t, format } = useI18n();
  const texts = t.browserPanel.customer.form;
  const text = reading.status === 'read' ? reading.page : null;
  const create = useCreateCompany();
  const [details, setDetails] = useState(() => detailsFromPage(text, page.url));
  // What the person typed themselves stays when WeldAgent fills in the rest.
  const [typed, setTyped] = useState<ReadonlySet<keyof CompanyDetails>>(new Set());
  const [stage, setStage] = useState<string>('lead');

  const set = (key: keyof CompanyDetails, value: string) => {
    setDetails((before) => ({ ...before, [key]: value }));
    setTyped((before) => new Set(before).add(key));
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const given = Object.fromEntries(Object.entries(details).map(([key, value]) => [key, value.trim()])) as unknown as CompanyDetails;
    if (!hostOf(given.website)?.includes('.')) {
      toast.error(texts.invalidWebsite);
      return;
    }
    const address = { line1: given.street, postalCode: given.postalCode, city: given.city, country: given.country };
    create.mutate(
      {
        name: given.name,
        website: given.website,
        email: given.email || undefined,
        phone: given.phone || undefined,
        vatNumber: given.vatNumber || undefined,
        description: given.description || undefined,
        lifecycleStage: STAGES.find((each) => each === stage),
        ...(Object.values(address).some(Boolean) && { primaryAddress: address }),
      },
      {
        // A failure has its own message in the hook.
        onSuccess: () => {
          toast.success(format(texts.added, { name: given.name }));
          onAdded();
        },
      },
    );
  };

  return (
    <form className="space-y-4" onSubmit={submit}>
      <div className="space-y-1">
        <h3 className="text-sm font-medium">{texts.title}</h3>
        <p className="text-xs text-muted-foreground">{texts.hint}</p>
      </div>
      {text && (
        <FillWithAgent
          page={text}
          onFound={(found) =>
            setDetails((before) => ({
              ...before,
              ...Object.fromEntries(Object.entries(found).filter(([key]) => !typed.has(key as keyof CompanyDetails))),
            }))
          }
        />
      )}
      {FIELDS.map(({ key, max, type }) => (
        <div key={key} className="space-y-1.5">
          <Label htmlFor={`company-${key}`}>{texts[key]}</Label>
          <Input
            id={`company-${key}`}
            type={type}
            maxLength={max}
            required={key === 'name' || key === 'website'}
            autoComplete="off"
            value={details[key]}
            onChange={(event) => set(key, event.target.value)}
          />
        </div>
      ))}
      <div className="space-y-1.5">
        <Label htmlFor="company-description">{texts.description}</Label>
        <Textarea
          id="company-description"
          rows={3}
          maxLength={5000}
          value={details.description}
          onChange={(event) => set('description', event.target.value)}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="company-stage">{texts.stage}</Label>
        <Select value={stage} onValueChange={setStage}>
          <SelectTrigger id="company-stage" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {STAGES.map((each) => (
              <SelectItem key={each} value={each}>
                {texts[each]}
              </SelectItem>
            ))}
            <SelectItem value={NO_STAGE}>{texts.noStage}</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onCancel} disabled={create.isPending}>
          {texts.cancel}
        </Button>
        <Button type="submit" disabled={create.isPending}>
          {texts.title}
        </Button>
      </div>
    </form>
  );
}

/** Asks WeldAgent for the details on the page. It only fills in the form: the person checks and saves. */
function FillWithAgent({
  page,
  onFound,
}: Readonly<{
  page: { url: string; title: string; text: string };
  onFound: (details: Partial<CompanyDetails>) => void;
}>) {
  const { t } = useI18n();
  const texts = t.browserPanel.customer.form;
  const chatTexts = t.common.ai.chat;
  const onFoundRef = useRef(onFound);
  onFoundRef.current = onFound;
  const { sendMessage, reset, isSending, error } = useWeldAgentChat({
    context: { pages: [{ url: page.url, title: page.title, text: page.text }] },
    onAssistantMessage: (reply) => {
      const found = detailsFromReply(replyToPlainText(reply));
      if (found) onFoundRef.current(found);
      else toast.error(texts.fillFailed);
    },
  });
  useEffect(() => {
    if (error) toast.error(error === 'credits' ? chatTexts.insufficientCredits : texts.fillFailed);
  }, [error, chatTexts, texts]);
  // Leaving the form stops the question.
  const resetRef = useRef(reset);
  resetRef.current = reset;
  useEffect(() => () => resetRef.current(), []);

  const [asked, setAsked] = useState(false);
  // One question at a time, each with a clean history.
  useEffect(() => {
    if (!asked) return;
    setAsked(false);
    sendMessage(DETAILS_QUESTION);
  }, [asked, sendMessage]);

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="w-full"
      disabled={isSending}
      onClick={() => {
        reset();
        setAsked(true);
      }}
    >
      <Sparkles />
      {isSending ? texts.filling : texts.fillIn}
    </Button>
  );
}
