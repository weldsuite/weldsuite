/**
 * A private person's order of a plan, from the confirmation to its end (the
 * EU rules for consumers; business workspaces never get these). Sent to the
 * billing owners by the Rust backend (`core-billing/src/consumer.rs`):
 *
 * - `trialStarted`: they ordered a plan and its trial runs. Confirms the
 *   order: the price, the first payment, how to cancel, and the right of
 *   withdrawal with its form.
 * - `subscribed`: the same for a plan paid at the checkout.
 * - `withdrawn`: we received their withdrawal; what goes back, if anything.
 * - `stopped`: they stopped a yearly plan after its first year.
 * - `renewal`: a yearly plan renews in a month.
 * - `extraOrdered`: they added an extra (storage, a member) to their plan;
 *   the order's confirmation, with its own right of withdrawal.
 * - `extraWithdrawn`: we received their withdrawal from an extra; the plan
 *   goes on.
 *
 * The texts follow a draft under legal review: they live in `emails.ts`, under
 * `billingOrder`.
 */

import { accentOf } from '../../brand';
import {
  Actions,
  Button,
  Details,
  EmailLayout,
  Heading,
  Kicker,
  LinkFallback,
  MultilineText,
  Paragraph,
  Quote,
  Strong,
  TextLink,
} from '../../components';
import { defineTemplate } from '../../define';
import { emailStrings, fill } from '../../i18n';

/** The company that sells the plans to private people, with its postal address. */
const SELLER = 'WeldReach B.V., Hoofdweg 76, 6744 WN Ederveen, NL';

export type BillingOrderKind =
  | 'trialStarted'
  | 'subscribed'
  | 'withdrawn'
  | 'stopped'
  | 'renewal'
  | 'extraOrdered'
  | 'extraWithdrawn';

/** About an extra on the plan, not the plan itself. */
const EXTRA: ReadonlySet<BillingOrderKind> = new Set(['extraOrdered', 'extraWithdrawn']);
/** An order, with the right of withdrawal. */
const ORDERED: ReadonlySet<BillingOrderKind> = new Set(['trialStarted', 'subscribed', 'extraOrdered']);
/** The end of one, with what goes back. */
const LEFT: ReadonlySet<BillingOrderKind> = new Set(['withdrawn', 'stopped', 'extraWithdrawn']);

export interface BillingOrderEmailProps {
  kind: BillingOrderKind;
  workspaceName: string;
  /** The plan; for `extraOrdered` and `extraWithdrawn`, the extra. */
  planName: string;
  /** Billed yearly; otherwise monthly. */
  yearly?: boolean;
  /**
   * The price of a period, VAT included; for `withdrawn`, `stopped` and
   * `extraWithdrawn`, what goes back. Formatted by the sender (`€ 90,75`).
   */
  amount: string;
  /** `extraOrdered`: what was paid for the rest of the month, formatted. */
  paid?: string;
  /** `withdrawn`, `stopped` and `extraWithdrawn`: `amount` goes back; otherwise nothing was paid. */
  refund?: boolean;
  /** When the plan was ordered, formatted (`24 december 2026`). */
  orderedOn: string;
  /** The first payment, the renewal, or the day the plan ended, formatted. */
  date: string;
  /** `trialStarted`, `subscribed` and `extraOrdered`: the last day to withdraw, formatted. */
  withdrawUntil: string;
  /** Settings › Billing. */
  url: string;
  /** Where a withdrawal can be emailed to. */
  contact: string;
  /** The terms ordered under, when they have a page. */
  termsUrl?: string | null;
}

export default defineTemplate<BillingOrderEmailProps>({
  defaultBrand: { kind: 'weldsuite' },

  subject: (props, { locale }) =>
    fill(emailStrings(locale).billingOrder[props.kind].subject, {
      workspace: props.workspaceName,
      plan: props.planName,
      date: props.date,
    }),

  Component: (props) => {
    const { locale, brand, kind } = props;
    const t = emailStrings(locale).billingOrder;
    const copy = t[kind];
    const values = {
      workspace: props.workspaceName,
      plan: props.planName,
      amount: props.amount,
      paid: props.paid ?? '',
      ordered: props.orderedOn,
      date: props.date,
      until: props.withdrawUntil,
      contact: props.contact,
      seller: SELLER,
    };
    const extra = EXTRA.has(kind);
    const ordered = ORDERED.has(kind);
    const left = LEFT.has(kind);
    const planCancel = props.yearly ? t.cancelYearly : t.cancelMonthly;
    const about = extra
      ? { label: t.extra, cancel: t.cancelExtra, withdraw: t.withdrawExtraBody }
      : { label: t.plan, cancel: planCancel, withdraw: t.withdrawBody };
    return (
      <EmailLayout brand={brand} locale={locale} preview={fill(copy.preview, values)} footer={t.footer}>
        <Kicker>{t.kicker}</Kicker>
        <Heading>{fill(copy.heading, values)}</Heading>
        <Paragraph>{fill(copy.body, values)}</Paragraph>
        {left ? <Paragraph>{fill(props.refund ? t.refund : t.noRefund, values)}</Paragraph> : null}
        <Details
          labelWidth={150}
          rows={[
            { label: t.workspace, value: props.workspaceName },
            { label: about.label, value: props.planName },
            { label: t.seller, value: ordered ? SELLER : null },
            { label: t.orderedOn, value: ordered ? props.orderedOn : null },
            { label: props.yearly ? t.pricePerYear : t.pricePerMonth, value: left ? null : props.amount },
            { label: 'dateLabel' in copy ? copy.dateLabel : '', value: 'dateLabel' in copy ? props.date : null },
          ]}
        />
        {left ? null : <Paragraph>{about.cancel}</Paragraph>}
        {ordered ? (
          <>
            <Paragraph>
              <Strong>{t.withdrawTitle}</Strong>
            </Paragraph>
            <Paragraph>{fill(about.withdraw, values)}</Paragraph>
            <Quote label={fill(t.formLabel, values)}>
              <MultilineText text={fill(t.form, values)} />
            </Quote>
          </>
        ) : null}
        {ordered && props.termsUrl ? (
          <Paragraph muted>
            <TextLink href={props.termsUrl}>{t.terms}</TextLink>
          </Paragraph>
        ) : null}
        <Actions>
          <Button accent={accentOf(brand)} href={props.url}>{t.button}</Button>
        </Actions>
        <LinkFallback label={emailStrings(locale).layout.linkFallback} href={props.url} />
      </EmailLayout>
    );
  },

  previews: {
    trialStarted: { props: { ...sample(), kind: 'trialStarted' } },
    trialStartedYearly: {
      props: { ...sample(), kind: 'trialStarted', yearly: true, termsUrl: 'https://weldsuite.eu/terms' },
    },
    subscribed: { props: { ...sample(), kind: 'subscribed', date: '24 januari 2027' } },
    withdrawn: { props: { ...sample(), kind: 'withdrawn', date: '2 januari 2027', withdrawUntil: '', amount: '' } },
    withdrawnRefund: {
      props: { ...sample(), kind: 'withdrawn', date: '2 januari 2027', withdrawUntil: '', refund: true },
    },
    stopped: {
      props: { ...sample(), kind: 'stopped', yearly: true, date: '2 maart 2028', withdrawUntil: '', refund: true },
    },
    extraOrdered: {
      props: { ...sample(), kind: 'extraOrdered', planName: '100 GB extra opslag', amount: '€ 2,00', paid: '€ 1,35' },
    },
    extraWithdrawn: {
      props: {
        ...sample(),
        kind: 'extraWithdrawn',
        planName: '100 GB extra opslag',
        amount: '€ 1,35',
        withdrawUntil: '',
        refund: true,
      },
    },
    renewal: { props: { ...sample(), kind: 'renewal', yearly: true, date: '8 januari 2028', withdrawUntil: '' } },
  },
});

function sample(): Omit<BillingOrderEmailProps, 'kind'> {
  return {
    workspaceName: 'Familie de Vries',
    planName: 'Family',
    amount: '€ 12,34',
    orderedOn: '24 december 2026',
    date: '8 januari 2027',
    withdrawUntil: '7 januari 2027',
    url: 'https://app.weldsuite.eu/settings/billing',
    contact: 'support@weldsuite.eu',
  };
}
