/**
 * WeldFlow daily task digest: overdue, due today and due this week. Carries
 * the workspace's logo and color, like the digest always has; the sender adds
 * the List-Unsubscribe header. Sent by the Rust backend's hourly
 * `flow-digest-sweep` (`rust/modules/flow/src/digest_sweep.rs`) from the
 * export in `rust/catalogs/emails` (`pnpm rust:emails`).
 */

import { Actions, Button, EmailLayout, Heading, Kicker, List, Paragraph, TextLink } from '../../components';
import { accentOf } from '../../brand';
import { defineTemplate } from '../../define';
import { formatDate, zoneOr } from '../../format';
import { emailStrings, fill, intlLocale, type EmailLocale } from '../../i18n';

export interface DigestTask {
  title: string;
  projectName?: string | null;
  /** Personal (standalone) task rather than a project task. */
  personal?: boolean;
  /** ISO date-time: every task in the digest is listed by its due date. */
  dueDate: string;
  /** Absolute link that opens the task (`/weldflow/task/{id}`). */
  url: string;
}

export interface FlowDigestEmailProps {
  firstName: string;
  workspaceName: string;
  overdue: DigestTask[];
  dueToday: DigestTask[];
  dueThisWeek: DigestTask[];
  /** IANA zone of the workspace; dates are shown in it. */
  timezone?: string | null;
  /** The digest's date (ISO). Defaults to now. */
  date?: string | null;
  tasksUrl: string;
  /** Where the member turns the digest off (Settings → Notifications). */
  settingsUrl: string;
}

/**
 * "Oct 5, 2026" / "5 okt 2026": a task's due date, as the medium date the
 * Rust backend writes (`format.date.medium`).
 */
export function digestDueDate(iso: string, locale: EmailLocale, timeZone: string): string {
  return new Intl.DateTimeFormat(intlLocale(locale), { year: 'numeric', month: 'short', day: 'numeric', timeZone }).format(
    new Date(iso),
  );
}

export default defineTemplate<FlowDigestEmailProps>({
  defaultBrand: { kind: 'weldsuite', module: 'WeldFlow' },

  subject: (props, { locale }) => {
    const t = emailStrings(locale).digest;
    const total = props.overdue.length + props.dueToday.length + props.dueThisWeek.length;
    return props.overdue.length > 0
      ? fill(t.subject.overdue, { count: props.overdue.length })
      : fill(t.subject.upcoming, { count: total });
  },

  Component: (props) => {
    const { locale, brand } = props;
    const accent = accentOf(brand);
    const t = emailStrings(locale).digest;
    const zone = zoneOr(props.timezone);
    const items = (tasks: DigestTask[]) =>
      tasks.map((task) => ({
        primary: task.title,
        href: task.url,
        secondary: task.projectName?.trim() || (task.personal ? t.personal : undefined),
        aside: digestDueDate(task.dueDate, locale, zone),
      }));
    const section = (label: string, tasks: DigestTask[]) => `${label} · ${tasks.length}`;

    return (
      <EmailLayout
        brand={brand}
        locale={locale}
        preview={fill(t.preview, {
          overdue: props.overdue.length,
          today: props.dueToday.length,
          week: props.dueThisWeek.length,
        })}
        footer={fill(t.footer, { workspace: props.workspaceName })}
      >
        <Kicker>{fill(t.kicker, { date: formatDate(props.date ?? new Date().toISOString(), locale, zone) })}</Kicker>
        <Heading>{t.heading}</Heading>
        <Paragraph>{fill(t.intro, { name: props.firstName })}</Paragraph>
        <List title={section(t.overdue, props.overdue)} items={items(props.overdue)} />
        <List title={section(t.today, props.dueToday)} items={items(props.dueToday)} />
        <List title={section(t.week, props.dueThisWeek)} items={items(props.dueThisWeek)} />
        <Actions>
          <Button accent={accent} href={props.tasksUrl}>{t.viewAll}</Button>
        </Actions>
        <Paragraph muted>
          <TextLink href={props.settingsUrl} muted>{t.manage}</TextLink>
        </Paragraph>
      </EmailLayout>
    );
  },

  previews: {
    default: {
      brand: { kind: 'workspace', name: 'Acme Studio', accentColor: '#2563eb' },
      props: {
        firstName: 'Tom',
        workspaceName: 'Acme Studio',
        timezone: 'Europe/Amsterdam',
        date: '2026-10-05T06:00:00.000Z',
        overdue: [
          {
            title: 'Send invoice to Globex',
            projectName: 'Finance',
            dueDate: '2026-10-02T15:00:00.000Z',
            url: 'https://app.weldsuite.eu/w/ws_acme/weldflow/task/tsk_1',
          },
        ],
        dueToday: [
          {
            title: 'Review homepage copy',
            projectName: 'Website relaunch',
            dueDate: '2026-10-05T15:00:00.000Z',
            url: 'https://app.weldsuite.eu/w/ws_acme/weldflow/task/tsk_2',
          },
          {
            title: 'Book dentist',
            personal: true,
            dueDate: '2026-10-05T09:00:00.000Z',
            url: 'https://app.weldsuite.eu/w/ws_acme/weldflow/task/tsk_3',
          },
        ],
        dueThisWeek: [
          {
            title: 'Prepare Q4 budget review',
            projectName: 'Finance',
            dueDate: '2026-10-09T15:00:00.000Z',
            url: 'https://app.weldsuite.eu/w/ws_acme/weldflow/task/tsk_4',
          },
        ],
        tasksUrl: 'https://app.weldsuite.eu/w/ws_acme/weldflow/my-tasks',
        settingsUrl: 'https://app.weldsuite.eu/w/ws_acme/settings/notifications',
      },
    },
    // Nothing overdue: the subject counts everything due, and the section is left out.
    upcoming: {
      brand: { kind: 'workspace', name: 'Acme Studio', accentColor: '#2563eb', logoUrl: 'https://cdn.example.com/acme-logo.png' },
      props: {
        firstName: 'Sanne',
        workspaceName: 'Acme Studio',
        timezone: 'UTC',
        date: '2026-10-05T06:00:00.000Z',
        overdue: [],
        dueToday: [
          {
            title: 'Call the printer',
            projectName: '  ',
            dueDate: '2026-10-05T11:00:00.000Z',
            url: 'https://app.weldsuite.eu/w/ws_acme/weldflow/task/tsk_5',
          },
        ],
        dueThisWeek: [],
        tasksUrl: 'https://app.weldsuite.eu/w/ws_acme/weldflow/my-tasks',
        settingsUrl: 'https://app.weldsuite.eu/w/ws_acme/settings/notifications',
      },
    },
  },
});
