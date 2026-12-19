import { useMemo } from "react";
import { CircleCheck } from "lucide-react";
import { useWeldApi } from "@weldsuite/app-sdk/react";
import { Button, Page, PageHeader } from "@weldsuite/app-sdk/ui";
import { useCoach } from "../coach";
import { fill } from "../i18n";
import { daysBetween, today } from "../lib/billing";
import { listClients, loadLastBillingCheck } from "../lib/data";
import { day, money } from "../lib/format";
import {
  Avatar,
  ContactLinks,
  Empty,
  ErrorNotice,
  RowsSkeleton,
  useLoaded,
} from "../components/parts";
import { useMarkPaid } from "./ClientPage";

export function UnpaidPage() {
  const api = useWeldApi();
  const { t, locale, currency, go } = useCoach();
  const clients = useLoaded(() => listClients(api), "unpaid");
  const lastCheck = useLoaded(
    () => loadLastBillingCheck(api).catch(() => null),
    "last-check",
  );
  const markPaid = useMarkPaid();
  const unpaid = useMemo(
    () =>
      (clients.data ?? [])
        .filter((c) => c.paymentStatus === "Unpaid")
        .sort(
          (a, b) =>
            (a.nextBillingDate ?? "").localeCompare(b.nextBillingDate ?? "") ||
            a.name.localeCompare(b.name),
        ),
    [clients.data],
  );
  const now = today();
  const check = lastCheck.data;

  return (
    <Page className="coach-page">
      <PageHeader title={t.unpaid.title} description={t.unpaid.description} />
      <p className="coach-muted" role="status">
        {check
          ? fill(t.unpaid.lastCheck, {
              date: day(check.ranOn, locale) ?? check.ranOn,
              count: check.flagged,
            })
          : t.unpaid.noCheck}
      </p>
      {clients.error ? (
        <ErrorNotice error={clients.error} onRetry={clients.reload} />
      ) : null}
      {clients.loading && !clients.data ? <RowsSkeleton rows={4} /> : null}
      {!clients.loading && !clients.error && unpaid.length === 0 ? (
        <Empty
          title={t.unpaid.emptyTitle}
          body={t.unpaid.emptyBody}
          icon={<CircleCheck aria-hidden className="coach-empty__icon" />}
        />
      ) : null}
      {unpaid.length > 0 ? (
        <ul className="coach-rows">
          {unpaid.map((client) => {
            const overdue = client.nextBillingDate
              ? daysBetween(client.nextBillingDate, now)
              : null;
            return (
              <li
                key={client.id}
                className="coach-row coach-row--static coach-row--wrap"
              >
                <button
                  type="button"
                  className="coach-row__link"
                  onClick={() => go(`/clients/${client.id}`)}
                >
                  <Avatar name={client.name} url={client.avatarUrl} />
                  <span className="coach-row__main">
                    <span className="coach-row__title">{client.name}</span>
                    <span className="coach-row__meta">
                      {client.plan ?? t.form.noPlan}
                      {client.planPrice !== null
                        ? ` · ${t.unpaid.due} ${money(client.planPrice, currency, locale)}`
                        : ""}
                      {overdue !== null && overdue > 0
                        ? ` · ${fill(t.unpaid.daysOverdue, { days: overdue })}`
                        : ""}
                      {overdue === 0 ? ` · ${t.unpaid.dueToday}` : ""}
                      {client.lastPaidOn
                        ? ` · ${t.clients.lastPaid} ${day(client.lastPaidOn, locale)}`
                        : ""}
                    </span>
                  </span>
                </button>
                <span className="coach-row__actions">
                  <ContactLinks
                    phone={client.phone}
                    email={client.email}
                    compact
                  />
                  <Button
                    size="sm"
                    onClick={async () => {
                      if (await markPaid(client)) clients.reload();
                    }}
                  >
                    {t.payments.markPaid}
                  </Button>
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}
    </Page>
  );
}
