/**
 * Nobody has used a workspace on the free plan for private people for months:
 * it is deleted on `date` unless somebody signs in before then. Sent to every
 * member, 60 days before that date and once more (`last`) 14 days before it.
 */

import { Actions, Button, EmailLayout, Heading, Kicker, LinkFallback, Paragraph } from '../../components';
import { accentOf } from '../../brand';
import { defineTemplate } from '../../define';
import { emailStrings, fill } from '../../i18n';

export interface WorkspaceUnusedEmailProps {
  workspaceName: string;
  /** When the workspace is deleted, formatted by the sender (`24 december 2026`). */
  date: string;
  /** The second and last warning. */
  last?: boolean | null;
  /** The platform, where signing in keeps the workspace. */
  url: string;
}

export default defineTemplate<WorkspaceUnusedEmailProps>({
  defaultBrand: { kind: 'weldsuite' },

  subject: (props, { locale }) => {
    const t = emailStrings(locale).workspaceUnused;
    return fill(props.last ? t.lastSubject : t.subject, { workspace: props.workspaceName, date: props.date });
  },

  Component: (props) => {
    const { locale, brand } = props;
    const t = emailStrings(locale).workspaceUnused;
    const values = { workspace: props.workspaceName, date: props.date };
    return (
      <EmailLayout brand={brand} locale={locale} preview={fill(t.preview, values)} footer={fill(t.footer, values)}>
        <Kicker>{props.last ? t.lastKicker : t.kicker}</Kicker>
        <Heading>{fill(t.heading, values)}</Heading>
        <Paragraph>{fill(t.body, values)}</Paragraph>
        <Paragraph>{fill(t.keep, values)}</Paragraph>
        <Actions>
          <Button accent={accentOf(brand)} href={props.url}>{t.button}</Button>
        </Actions>
        <LinkFallback label={emailStrings(locale).layout.linkFallback} href={props.url} />
      </EmailLayout>
    );
  },

  previews: {
    default: {
      props: { workspaceName: 'Sanne de Vries', date: '24 december 2026', url: 'https://app.weldsuite.eu' },
    },
    last: {
      props: { workspaceName: 'Sanne de Vries', date: '24 december 2026', last: true, url: 'https://app.weldsuite.eu' },
    },
  },
});
