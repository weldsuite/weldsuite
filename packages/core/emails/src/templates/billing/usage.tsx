/**
 * A usage meter (ADR BILL-017) reached 80% or 100% of what the plan includes
 * this month, to the billing owners (the billing email and the organization
 * admins). Sent once per meter and month by the Rust backend's billing
 * renewals job.
 *
 * - `full`: the allowance is used up; otherwise 80% of it is.
 * - `stops`: the plan stops at the allowance (Free) until it starts again;
 *   otherwise use past it is paid with credits.
 *
 * `meter` is the meter's name in the recipient's language, written mid-sentence
 * (`emails`, `workflow runs`): the sender takes it from `billingUsage.meters`.
 */

import { accentOf } from '../../brand';
import { Actions, Button, Details, EmailLayout, Heading, Kicker, LinkFallback, Paragraph } from '../../components';
import { defineTemplate } from '../../define';
import { emailStrings, fill } from '../../i18n';

export interface BillingUsageEmailProps {
  /** The allowance is used up; otherwise 80% of it is. */
  full: boolean;
  /** The plan stops at the allowance; otherwise use past it costs credits. */
  stops: boolean;
  workspaceName: string;
  /** The meter's name, mid-sentence (`emails`). */
  meter: string;
  /** Used this month, formatted by the sender (`800`). */
  used: string;
  /** What the plan includes this month, formatted by the sender (`1.000`). */
  allowance: string;
  /** When the allowance starts again, formatted by the sender (`1 januari 2027`). */
  resetsOn: string;
  /** The billing page, where the usage is listed. */
  url: string;
}

export default defineTemplate<BillingUsageEmailProps>({
  defaultBrand: { kind: 'weldsuite' },

  subject: (props, { locale }) => {
    const t = emailStrings(locale).billingUsage;
    return fill((props.full ? t.full : t.near).subject, { workspace: props.workspaceName, meter: props.meter });
  },

  Component: (props) => {
    const { locale, brand } = props;
    const t = emailStrings(locale).billingUsage;
    const copy = props.full ? t.full : t.near;
    const values = {
      workspace: props.workspaceName,
      meter: props.meter,
      used: props.used,
      allowance: props.allowance,
      date: props.resetsOn,
    };
    const rows = [
      { label: t.workspace, value: props.workspaceName },
      { label: t.used, value: fill(t.usedOf, values) },
      { label: t.resetsOn, value: props.resetsOn },
    ];
    return (
      <EmailLayout brand={brand} locale={locale} preview={fill(copy.preview, values)}>
        <Kicker>{t.kicker}</Kicker>
        <Heading>{copy.heading}</Heading>
        <Paragraph>{fill(props.stops ? copy.stops : copy.spends, values)}</Paragraph>
        <Details rows={rows} />
        <Paragraph muted>{t.note}</Paragraph>
        <Actions>
          <Button accent={accentOf(brand)} href={props.url}>
            {t.button}
          </Button>
        </Actions>
        <LinkFallback label={emailStrings(locale).layout.linkFallback} href={props.url} />
      </EmailLayout>
    );
  },

  previews: {
    nearSpends: {
      props: {
        full: false,
        stops: false,
        workspaceName: 'Acme Studio',
        meter: 'emails',
        used: '8,000',
        allowance: '10,000',
        resetsOn: '1 January 2027',
        url: 'https://app.weldsuite.eu/settings/billing',
      },
    },
    nearStops: {
      props: {
        full: false,
        stops: true,
        workspaceName: 'Acme Studio',
        meter: 'form responses',
        used: '80',
        allowance: '100',
        resetsOn: '1 January 2027',
        url: 'https://app.weldsuite.eu/settings/billing',
      },
    },
    fullSpends: {
      props: {
        full: true,
        stops: false,
        workspaceName: 'Acme Studio',
        meter: 'workflow runs',
        used: '3,000',
        allowance: '3,000',
        resetsOn: '1 January 2027',
        url: 'https://app.weldsuite.eu/settings/billing',
      },
    },
    fullStops: {
      props: {
        full: true,
        stops: true,
        workspaceName: 'Acme Studio',
        meter: 'signature requests',
        used: '3',
        allowance: '3',
        resetsOn: '1 January 2027',
        url: 'https://app.weldsuite.eu/settings/billing',
      },
    },
  },
});
