/**
 * A workspace's storage is filling up: once at 80% and, with what takes up
 * the most space (`almostFull`), once at 95%. Sent by the Rust backend's
 * storage job: to every member on a plan for private people, and to the owners
 * and admins on a plan for work (`work`), who can buy more.
 */

import { Actions, Button, Details, EmailLayout, Heading, Kicker, LinkFallback, Paragraph } from '../../components';
import { accentOf } from '../../brand';
import { defineTemplate } from '../../define';
import { emailStrings, fill } from '../../i18n';

export interface WorkspaceStorageEmailProps {
  workspaceName: string;
  /** The second email, at 95%; otherwise the first, at 80%. */
  almostFull?: boolean | null;
  /** On a plan for work, where new mail is never turned away. */
  work?: boolean | null;
  /** What is in use, formatted by the sender (`4.1 GB`). */
  used: string;
  /** What the plan gives, formatted by the sender (`5 GB`). */
  limit: string;
  /**
   * What takes the space, the most first, for the whole workspace: a kind in
   * the recipient's language (the sender takes it from
   * `workspaceStorage.kinds`) and its size. Never whose or which files.
   */
  kinds: Array<{ kind: string; size: string }>;
  /** Where there is something to delete, or (`work`) storage to buy. */
  url: string;
}

export default defineTemplate<WorkspaceStorageEmailProps>({
  defaultBrand: { kind: 'weldsuite' },

  subject: (props, { locale }) => {
    const t = emailStrings(locale).workspaceStorage;
    return fill((props.almostFull ? t.almostFull : t.filling).subject, { used: props.used, limit: props.limit });
  },

  Component: (props) => {
    const { locale, brand } = props;
    const t = emailStrings(locale).workspaceStorage;
    const values = { workspace: props.workspaceName, used: props.used, limit: props.limit };
    const copy = props.almostFull ? t.almostFull : t.filling;
    return (
      <EmailLayout brand={brand} locale={locale} preview={fill(t.preview, values)} footer={fill(props.work ? t.footerAdmin : t.footer, values)}>
        <Kicker>{t.kicker}</Kicker>
        <Heading>{copy.heading}</Heading>
        <Paragraph>{fill(copy.body, values)}</Paragraph>
        <Details rows={props.kinds.map((row) => ({ label: row.kind, value: row.size }))} />
        <Paragraph>{t.makeSpace}</Paragraph>
        {props.work ? <Paragraph>{t.moreSpace}</Paragraph> : null}
        {props.almostFull && !props.work ? <Paragraph muted>{t.mail}</Paragraph> : null}
        <Actions>
          <Button accent={accentOf(brand)} href={props.url}>{props.work ? t.billingButton : t.button}</Button>
        </Actions>
        <LinkFallback label={emailStrings(locale).layout.linkFallback} href={props.url} />
      </EmailLayout>
    );
  },

  previews: {
    default: {
      props: {
        workspaceName: 'Sanne de Vries',
        used: '4.1 GB',
        limit: '5 GB',
        kinds: [],
        url: 'https://app.weldsuite.eu/welddrive',
      },
    },
    almostFull: {
      props: {
        workspaceName: 'Sanne de Vries',
        almostFull: true,
        used: '4.8 GB',
        limit: '5 GB',
        kinds: [
          { kind: 'Photos', size: '2.9 GB' },
          { kind: 'Mail and attachments', size: '1.4 GB' },
          { kind: 'Other files', size: '512 MB' },
        ],
        url: 'https://app.weldsuite.eu/welddrive',
      },
    },
    work: {
      props: {
        workspaceName: 'Acme BV',
        work: true,
        used: '205 GB',
        limit: '250 GB',
        kinds: [],
        url: 'https://app.weldsuite.eu/settings/billing',
      },
    },
    workAlmostFull: {
      props: {
        workspaceName: 'Acme BV',
        almostFull: true,
        work: true,
        used: '241 GB',
        limit: '250 GB',
        kinds: [
          { kind: 'Other files', size: '180 GB' },
          { kind: 'Mail and attachments', size: '61 GB' },
        ],
        url: 'https://app.weldsuite.eu/settings/billing',
      },
    },
  },
});
