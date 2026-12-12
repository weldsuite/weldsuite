/**
 * A new workspace's card trial (ADR BILL-020). Sent to the billing owners
 * (the billing email and the organization admins) by the Rust backend:
 *
 * - `ending`: the trial ends in seven days, and then the card added at its
 *   start is charged for the plan, seats and cycle the trial has. Card
 *   networks ask for this notice before a trial turns into a charge.
 * - `deletion`: the plan ended (a cancelled trial, a first charge left
 *   unpaid, or a later plan that ended), and the workspace needs a paid plan:
 *   it is deleted on `date` unless someone chooses one. `trial` when the plan
 *   ended during its trial.
 */

import { accentOf } from '../../brand';
import { Actions, Button, Details, EmailLayout, Heading, Kicker, LinkFallback, Paragraph } from '../../components';
import { defineTemplate } from '../../define';
import { emailStrings, fill, type EmailLocale } from '../../i18n';

export type BillingTrialKind = 'ending' | 'deletion';

export interface BillingTrialEmailProps {
  kind: BillingTrialKind;
  workspaceName: string;
  planName: string;
  /** `ending`: the seats the first charge bills, formatted by the sender (`3`). */
  seats: string;
  /** `ending`: billed yearly; otherwise monthly. */
  yearly?: boolean;
  /** `ending`: the first charge, VAT included, formatted by the sender (`€ 90,75`). */
  amount: string;
  /**
   * Formatted by the sender (`24 december 2026`): for `ending`, when the trial
   * ends and the payment method is charged; for `deletion`, when the workspace is deleted.
   */
  date: string;
  /** Settings › Billing. */
  url: string;
  /** `deletion`: the plan ended during its trial. */
  trial?: boolean;
}

/** The copy of one email. */
function copyOf(locale: EmailLocale, props: Pick<BillingTrialEmailProps, 'kind' | 'trial'>) {
  const t = emailStrings(locale).billingTrial;
  if (props.kind === 'ending') return t.ending;
  return props.trial ? t.deletionTrial : t.deletion;
}

export default defineTemplate<BillingTrialEmailProps>({
  defaultBrand: { kind: 'weldsuite' },

  subject: (props, { locale }) =>
    fill(copyOf(locale, props).subject, {
      workspace: props.workspaceName,
      plan: props.planName,
      date: props.date,
    }),

  Component: (props) => {
    const { locale, brand } = props;
    const t = emailStrings(locale).billingTrial;
    const copy = copyOf(locale, props);
    const values = {
      workspace: props.workspaceName,
      plan: props.planName,
      amount: props.amount,
      date: props.date,
    };
    return (
      <EmailLayout brand={brand} locale={locale} preview={fill(copy.preview, values)}>
        <Kicker>{t.kicker}</Kicker>
        <Heading>{fill(copy.heading, values)}</Heading>
        <Paragraph>{fill(copy.body, values)}</Paragraph>
        {props.kind === 'ending' ? (
          <Details
            rows={[
              { label: t.workspace, value: props.workspaceName },
              { label: t.plan, value: props.planName },
              { label: t.seats, value: props.seats },
              { label: t.cycle, value: props.yearly ? t.yearly : t.monthly },
              { label: t.amount, value: props.amount },
              { label: t.chargedOn, value: props.date },
            ]}
          />
        ) : null}
        <Paragraph muted>{fill(copy.note, values)}</Paragraph>
        <Actions>
          <Button accent={accentOf(brand)} href={props.url}>{copy.button}</Button>
        </Actions>
        <LinkFallback label={emailStrings(locale).layout.linkFallback} href={props.url} />
      </EmailLayout>
    );
  },

  previews: {
    ending: {
      props: {
        kind: 'ending',
        workspaceName: 'Acme Studio',
        planName: 'Business',
        seats: '3',
        amount: '€ 90,75',
        date: '24 december 2026',
        url: 'https://app.weldsuite.eu/settings/billing',
      },
    },
    endingYearly: {
      props: {
        kind: 'ending',
        workspaceName: 'Acme Studio',
        planName: 'Starter',
        seats: '5',
        yearly: true,
        amount: '€ 907,50',
        date: '24 december 2026',
        url: 'https://app.weldsuite.eu/settings/billing',
      },
    },
    deletion: {
      props: {
        kind: 'deletion',
        workspaceName: 'Acme Studio',
        planName: 'Business',
        seats: '',
        amount: '',
        date: '23 januari 2027',
        url: 'https://app.weldsuite.eu/settings/billing',
      },
    },
    deletionTrial: {
      props: {
        kind: 'deletion',
        workspaceName: 'Acme Studio',
        planName: 'Business',
        seats: '',
        amount: '',
        date: '23 januari 2027',
        url: 'https://app.weldsuite.eu/settings/billing',
        trial: true,
      },
    },
  },
});
