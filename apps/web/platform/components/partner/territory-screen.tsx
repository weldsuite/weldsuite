/**
 * "WeldSuite in {country} is provided by {partner}": shown when creating a
 * workspace (or starting a subscription) from a country a partner serves.
 * The person can contact the partner or leave a request that lands in the
 * partner's portal. Laid out like the other signup screens: a centred title,
 * the form, then the partner's contact links.
 */

import { Fragment, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { useUser } from '@/lib/auth';
import { Check, Loader2 } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { Textarea } from '@weldsuite/ui/components/textarea';
import type { PartnerPublicInfo, PartnerTerritoryErrorDetails } from '@weldsuite/app-api-client/schemas/partners';
import { useSubmitPartnerRequest } from '@/hooks/queries/use-partner-queries';
import { COUNTRIES } from '@/lib/constants/countries';
import { apiErrorCode } from '@/lib/partner/api-errors';
import { useI18n } from '@/lib/i18n/provider';
import { safeHttpUrl } from '@/lib/partner/safe-url';
import { supportMailto } from './partner-contact';

const requestSchema = z.object({
  companyName: z.string().trim().min(1).max(255),
  message: z.string().trim().max(2000),
});
type RequestValues = z.infer<typeof requestSchema>;

/** The country's name in the user's language, falling back to the English list. */
export function useCountryName() {
  const { language } = useI18n();
  return (code: string): string => {
    try {
      const name = new Intl.DisplayNames([language], { type: 'region' }).of(code);
      if (name && name !== code) return name;
    } catch {
      // Intl.DisplayNames unavailable or code rejected — use the static list.
    }
    return COUNTRIES.find((c) => c.code === code)?.name ?? code;
  };
}

interface TerritoryScreenProps {
  details: PartnerTerritoryErrorDetails;
  /** Pre-filled company, e.g. the workspace name the person typed. */
  defaultCompany?: string;
  /** Apps chosen before the request, passed on to the partner. */
  selectedApps?: string[];
  /** Back to the form the person came from (the create dialog). Omit when there is none. */
  onBack?: () => void;
  onClose: () => void;
  /** Shown as a whole page (onboarding): the title is the page's h1, a size larger. */
  page?: boolean;
}

interface ContactLink {
  key: string;
  href: string;
  label: string;
  external: boolean;
}

/** "Or contact them: website · email · support page", for whichever the partner has. */
function PartnerContactLine({ partner }: Readonly<{ partner: PartnerPublicInfo }>) {
  const { t } = useI18n();
  const tt = t.partner.territory;
  const website = safeHttpUrl(partner.websiteUrl);
  const support = safeHttpUrl(partner.supportUrl);
  const links: ContactLink[] = [];
  if (website) links.push({ key: 'website', href: website, label: tt.websiteLink, external: true });
  if (partner.supportEmail) {
    links.push({ key: 'email', href: supportMailto(partner.supportEmail), label: partner.supportEmail, external: false });
  }
  if (support) links.push({ key: 'support', href: support, label: tt.supportPageLink, external: true });
  if (links.length === 0) return null;

  return (
    <p className="mt-6 text-center text-sm break-words text-muted-foreground">
      {tt.contactLead}{' '}
      {links.map((link, i) => (
        <Fragment key={link.key}>
          {i > 0 && ' · '}
          <a
            href={link.href}
            {...(link.external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
            className="font-medium text-foreground underline-offset-2 hover:underline"
          >
            {link.label}
          </a>
        </Fragment>
      ))}
    </p>
  );
}

export function TerritoryScreen({
  details,
  defaultCompany = '',
  selectedApps = [],
  onBack,
  onClose,
  page = false,
}: Readonly<TerritoryScreenProps>) {
  const { t, format } = useI18n();
  const tt = t.partner.territory;
  const countryName = useCountryName();
  const submit = useSubmitPartnerRequest();
  const { user } = useUser();
  const email = user?.primaryEmailAddress?.emailAddress ?? '';
  const [sent, setSent] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const { partner } = details;
  const Heading = page ? 'h1' : 'h2';
  const headingClass = `${page ? 'text-2xl' : 'text-xl'} font-semibold tracking-tight text-foreground`;

  const form = useForm<RequestValues>({
    resolver: zodResolver(requestSchema),
    defaultValues: { companyName: defaultCompany, message: '' },
  });

  const onSubmit = form.handleSubmit(async (values) => {
    setFailure(null);
    try {
      await submit.mutateAsync({
        companyName: values.companyName,
        country: details.country,
        selectedApps,
        ...(values.message ? { message: values.message } : {}),
      });
      setSent(true);
    } catch (err) {
      // The daily request limit has its own, more useful message.
      setFailure(apiErrorCode(err) === 'RATE_LIMITED' && err instanceof Error ? err.message : tt.failed);
    }
  });

  if (sent) {
    return (
      <div className="text-center" role="status">
        <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-primary/15">
          <Check aria-hidden strokeWidth={2.5} className="size-6 text-primary" />
        </div>
        <Heading className={`mt-6 ${headingClass}`}>{tt.sentTitle}</Heading>
        <p className="mt-2 text-sm text-muted-foreground">{format(tt.sentDescription, { partner: partner.name, email })}</p>
        <Button onClick={onClose} className="mt-8">
          {tt.done}
        </Button>
      </div>
    );
  }

  return (
    <div>
      <div className="text-center">
        <Heading className={headingClass}>
          {format(tt.title, { country: countryName(details.country), partner: partner.name })}
        </Heading>
        <p className="mt-2 text-sm text-muted-foreground">{format(tt.description, { partner: partner.name })}</p>
      </div>

      <form onSubmit={onSubmit} className="mt-8 space-y-4" noValidate>
        <div className="grid gap-1.5">
          <Label htmlFor="territory-company">{tt.company}</Label>
          <Input
            id="territory-company"
            placeholder={tt.companyPlaceholder}
            disabled={submit.isPending}
            aria-invalid={Boolean(form.formState.errors.companyName)}
            {...form.register('companyName')}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="territory-message">{tt.message}</Label>
          <Textarea
            id="territory-message"
            rows={3}
            placeholder={tt.messagePlaceholder}
            disabled={submit.isPending}
            {...form.register('message')}
          />
        </div>
        {failure && (
          <p role="alert" className="text-sm text-destructive">
            {failure}
          </p>
        )}
        <Button type="submit" className="w-full" disabled={submit.isPending}>
          {submit.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />}
          {submit.isPending ? tt.submitting : tt.submit}
        </Button>
      </form>

      {onBack && (
        <Button type="button" variant="outline" className="mt-3 w-full" onClick={onBack} disabled={submit.isPending}>
          {tt.back}
        </Button>
      )}

      <PartnerContactLine partner={partner} />
    </div>
  );
}

/** The same screen as a standalone dialog (checkout and plan pages). */
export function TerritoryDialog({
  open,
  onOpenChange,
  details,
}: Readonly<{ open: boolean; onOpenChange: (open: boolean) => void; details: PartnerTerritoryErrorDetails | null }>) {
  const { t, format } = useI18n();
  const countryName = useCountryName();
  if (!details) return null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader className="sr-only">
          <DialogTitle>
            {format(t.partner.territory.title, { country: countryName(details.country), partner: details.partner.name })}
          </DialogTitle>
          <DialogDescription>{format(t.partner.territory.description, { partner: details.partner.name })}</DialogDescription>
        </DialogHeader>
        <TerritoryScreen details={details} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}
