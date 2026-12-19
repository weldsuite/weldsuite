/**
 * An owner's export of all of a workspace's data (Settings → Data export) is
 * ready to download, or could not be made. Sent to the owner who asked for
 * it. Never carries the download itself: the link opens the settings page,
 * where the owner signs in again to download.
 */

import { Actions, Button, EmailLayout, Heading, Kicker, LinkFallback, Paragraph } from '../../components';
import { accentOf } from '../../brand';
import { defineTemplate } from '../../define';
import { emailStrings, fill } from '../../i18n';

export interface WorkspaceExportEmailProps {
  workspaceName: string;
  /** The export failed: the email says so and asks to try again. */
  failed?: boolean | null;
  /** Settings → Data export in the workspace. */
  exportUrl: string;
}

export default defineTemplate<WorkspaceExportEmailProps>({
  defaultBrand: { kind: 'weldsuite' },

  subject: (props, { locale }) => {
    const t = emailStrings(locale).workspaceExport;
    return fill(props.failed ? t.failedSubject : t.readySubject, { workspace: props.workspaceName });
  },

  Component: (props) => {
    const { locale, brand } = props;
    const accent = accentOf(brand);
    const t = emailStrings(locale).workspaceExport;
    const failed = Boolean(props.failed);
    return (
      <EmailLayout
        brand={brand}
        locale={locale}
        preview={fill(failed ? t.failedPreview : t.readyPreview, { workspace: props.workspaceName })}
        footer={t.footer}
      >
        <Kicker>{t.kicker}</Kicker>
        <Heading>{props.workspaceName}</Heading>
        <Paragraph>{fill(failed ? t.failedBody : t.readyBody, { workspace: props.workspaceName })}</Paragraph>
        <Actions>
          <Button accent={accent} href={props.exportUrl}>{t.open}</Button>
        </Actions>
        <LinkFallback label={emailStrings(locale).layout.linkFallback} href={props.exportUrl} />
      </EmailLayout>
    );
  },

  previews: {
    default: {
      props: {
        workspaceName: 'Acme Studio',
        exportUrl: 'https://app.weldsuite.eu/settings/export',
      },
    },
    failed: {
      props: {
        workspaceName: 'Acme Studio',
        failed: true,
        exportUrl: 'https://app.weldsuite.eu/settings/export',
      },
    },
  },
});
