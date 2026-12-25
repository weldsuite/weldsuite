/**
 * A parent or guardian invited a child under 16 to their private workspace,
 * and confirmed that they agree to it. Sent to them as the record of that,
 * with how to take it back. The text of what they confirmed is the invite
 * dialog's (`common.inviteMember.guardian`).
 */

import { Actions, Button, Details, EmailLayout, Heading, Kicker, LinkFallback, Paragraph } from '../../components';
import { accentOf } from '../../brand';
import { defineTemplate } from '../../define';
import { emailStrings, fill } from '../../i18n';

export interface WorkspaceGuardianConsentEmailProps {
  workspaceName: string;
  /** The child, as named in the invitation. */
  childName: string;
  childEmail: string;
  /** Settings › Team Members in the workspace. */
  teamUrl: string;
}

export default defineTemplate<WorkspaceGuardianConsentEmailProps>({
  defaultBrand: { kind: 'weldsuite' },

  subject: (props, { locale }) =>
    fill(emailStrings(locale).guardianConsent.subject, { child: props.childName, workspace: props.workspaceName }),

  Component: (props) => {
    const { locale, brand } = props;
    const t = emailStrings(locale).guardianConsent;
    const values = { child: props.childName, workspace: props.workspaceName };
    return (
      <EmailLayout brand={brand} locale={locale} preview={fill(t.preview, values)} footer={t.footer}>
        <Kicker>{t.kicker}</Kicker>
        <Heading>{fill(t.heading, values)}</Heading>
        <Paragraph>{fill(t.body, values)}</Paragraph>
        <Details
          rows={[
            { label: t.child, value: props.childName },
            { label: t.email, value: props.childEmail },
            { label: t.workspace, value: props.workspaceName },
          ]}
        />
        <Paragraph>{fill(t.privateFiles, values)}</Paragraph>
        <Paragraph>{fill(t.takeBack, values)}</Paragraph>
        <Actions>
          <Button accent={accentOf(brand)} href={props.teamUrl}>{t.button}</Button>
        </Actions>
        <LinkFallback label={emailStrings(locale).layout.linkFallback} href={props.teamUrl} />
      </EmailLayout>
    );
  },

  previews: {
    default: {
      props: {
        workspaceName: 'Familie de Vries',
        childName: 'Noor',
        childEmail: 'noor@example.com',
        teamUrl: 'https://app.weldsuite.eu/settings/team',
      },
    },
  },
});
