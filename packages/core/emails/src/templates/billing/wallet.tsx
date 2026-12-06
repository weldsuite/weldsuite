/**
 * The workspace's credit wallet (ADR BILL-018), to the billing owners (the
 * billing email and the organization admins). Sent by the Rust backend's
 * billing renewals job:
 *
 * - `empty`: usage took the last credit, so what costs credits stops until
 *   more are bought.
 * - `planUsed`: usage took the last of the credits the plan includes this
 *   period; it now comes from bought credits until they renew (`renewsOn`).
 * - `autoTopUpFailed`: an automatic top-up of `credits` credits couldn't be
 *   charged to the payment method, so auto top-up is off.
 * - `numbersRenewal`: the bought credits won't cover the monthly renewal of
 *   the workspace's phone numbers (`credits` in total, on `renewsOn`); a number
 *   that can't be renewed is paused.
 */

import { accentOf } from '../../brand';
import { Actions, Button, Details, EmailLayout, Heading, Kicker, LinkFallback, Paragraph } from '../../components';
import { defineTemplate } from '../../define';
import { emailStrings, fill } from '../../i18n';

export type BillingWalletKind = 'empty' | 'planUsed' | 'autoTopUpFailed' | 'numbersRenewal';

export interface BillingWalletEmailProps {
  kind: BillingWalletKind;
  workspaceName: string;
  /** `planUsed`: when the plan's credits renew; `numbersRenewal`: when the phone numbers renew. Formatted by the sender (`1 januari 2027`). */
  renewsOn: string;
  /** `autoTopUpFailed`: the credits it tried to buy; `numbersRenewal`: the credits the numbers need. Formatted by the sender (`5.000`). */
  credits: string;
  /** The billing page. */
  url: string;
}

export default defineTemplate<BillingWalletEmailProps>({
  defaultBrand: { kind: 'weldsuite' },

  subject: (props, { locale }) =>
    fill(emailStrings(locale).billingWallet[props.kind].subject, { workspace: props.workspaceName }),

  Component: (props) => {
    const { locale, brand } = props;
    const t = emailStrings(locale).billingWallet;
    const copy = t[props.kind];
    const values = { workspace: props.workspaceName, date: props.renewsOn, credits: props.credits };
    const workspace = { label: t.workspace, value: props.workspaceName };
    const extra = {
      empty: [],
      planUsed: [{ label: t.renewsOn, value: props.renewsOn }],
      autoTopUpFailed: [{ label: t.credits, value: props.credits }],
      numbersRenewal: [
        { label: t.numbersRenewOn, value: props.renewsOn },
        { label: t.numbersCredits, value: props.credits },
      ],
    }[props.kind];
    const rows = [workspace, ...extra];
    return (
      <EmailLayout brand={brand} locale={locale} preview={fill(copy.preview, values)}>
        <Kicker>{t.kicker}</Kicker>
        <Heading>{copy.heading}</Heading>
        <Paragraph>{fill(copy.body, values)}</Paragraph>
        <Details rows={rows} />
        <Paragraph muted>{fill(copy.note, values)}</Paragraph>
        <Actions>
          <Button accent={accentOf(brand)} href={props.url}>
            {copy.button}
          </Button>
        </Actions>
        <LinkFallback label={emailStrings(locale).layout.linkFallback} href={props.url} />
      </EmailLayout>
    );
  },

  previews: {
    empty: {
      props: {
        kind: 'empty',
        workspaceName: 'Acme Studio',
        renewsOn: '',
        credits: '',
        url: 'https://app.weldsuite.eu/settings/billing',
      },
    },
    planUsed: {
      props: {
        kind: 'planUsed',
        workspaceName: 'Acme Studio',
        renewsOn: '1 January 2027',
        credits: '',
        url: 'https://app.weldsuite.eu/settings/billing',
      },
    },
    autoTopUpFailed: {
      props: {
        kind: 'autoTopUpFailed',
        workspaceName: 'Acme Studio',
        renewsOn: '',
        credits: '5,000',
        url: 'https://app.weldsuite.eu/settings/billing',
      },
    },
    numbersRenewal: {
      props: {
        kind: 'numbersRenewal',
        workspaceName: 'Acme Studio',
        renewsOn: '1 January 2027',
        credits: '350',
        url: 'https://app.weldsuite.eu/settings/billing',
      },
    },
  },
});
