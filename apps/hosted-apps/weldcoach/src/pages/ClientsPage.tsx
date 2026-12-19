import { useMemo, useState } from "react";
import { Plus, Search } from "lucide-react";
import { useWeldApi } from "@weldsuite/app-sdk/react";
import { Button, Input, Page, PageHeader, Select } from "@weldsuite/app-sdk/ui";
import { useCoach } from "../coach";
import { fill, statusLabel } from "../i18n";
import {
  counters,
  filterClients,
  sortClients,
  type SortKey,
} from "../lib/billing";
import { listClients } from "../lib/data";
import {
  LIMITATIONS,
  PAYMENT_STATUSES,
  type PaymentStatus,
} from "../lib/fields";
import { day, money } from "../lib/format";
import { weightOut, weightUnit } from "../lib/units";
import {
  Avatar,
  Counter,
  Empty,
  ErrorNotice,
  LimitationChips,
  RowsSkeleton,
  StatusBadge,
  useLoaded,
} from "../components/parts";

export function ClientsPage() {
  const api = useWeldApi();
  const { t, locale, units, currency, plans, missingFields, go } = useCoach();
  const clients = useLoaded(() => listClients(api), "clients");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<PaymentStatus | "">("");
  const [plan, setPlan] = useState("");
  const [limitation, setLimitation] = useState("");
  const [sort, setSort] = useState<SortKey>("default");

  const all = useMemo(() => clients.data ?? [], [clients.data]);
  const shown = useMemo(
    () =>
      sortClients(
        filterClients(all, { search, status, plan, limitation }),
        sort,
      ),
    [all, search, status, plan, limitation, sort],
  );
  const totals = useMemo(() => counters(all), [all]);
  const planNames = useMemo(() => {
    const names = new Set(plans.map((p) => p.data.name));
    for (const client of all) if (client.plan) names.add(client.plan);
    return [...names].sort((a, b) => a.localeCompare(b));
  }, [plans, all]);

  const addButton = (
    <Button onClick={() => go("/clients/new")}>
      <Plus aria-hidden className="coach-icon" />
      {t.clients.add}
    </Button>
  );

  return (
    <Page className="coach-page">
      <PageHeader
        title={t.clients.title}
        description={t.clients.description}
        actions={addButton}
      />
      {missingFields.length > 0 ? (
        <p className="coach-warning" role="status">
          {fill(t.clients.setupMissing, { fields: missingFields.join(", ") })}
        </p>
      ) : null}

      <section className="coach-counters" aria-label={t.clients.title}>
        <Counter
          label={t.clients.active}
          value={clients.loading ? "…" : totals.active}
        />
        <Counter
          label={t.clients.unpaid}
          value={clients.loading ? "…" : totals.unpaid}
          tone={totals.unpaid > 0 ? "danger" : undefined}
        />
        <Counter
          label={t.clients.collected}
          value={
            clients.loading
              ? "…"
              : money(totals.collectedThisMonth, currency, locale)
          }
        />
      </section>

      <div className="coach-toolbar">
        <label className="coach-search">
          <Search aria-hidden className="coach-icon" />
          <Input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t.clients.search}
            aria-label={t.clients.search}
          />
        </label>
        <Select
          value={status}
          onChange={(e) => setStatus(e.target.value as PaymentStatus | "")}
          aria-label={t.clients.allStatuses}
        >
          <option value="">{t.clients.allStatuses}</option>
          {PAYMENT_STATUSES.map((s) => (
            <option key={s} value={s}>
              {statusLabel(t, s)}
            </option>
          ))}
        </Select>
        <Select
          value={plan}
          onChange={(e) => setPlan(e.target.value)}
          aria-label={t.clients.allPlans}
        >
          <option value="">{t.clients.allPlans}</option>
          {planNames.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </Select>
        <Select
          value={limitation}
          onChange={(e) => setLimitation(e.target.value)}
          aria-label={t.clients.allLimitations}
        >
          <option value="">{t.clients.allLimitations}</option>
          {LIMITATIONS.map((l) => (
            <option key={l} value={l}>
              {t.limitations[l] ?? l}
            </option>
          ))}
        </Select>
        <Select
          value={sort}
          onChange={(e) => setSort(e.target.value as SortKey)}
          aria-label={t.clients.sort}
        >
          <option value="default">{t.clients.sortDefault}</option>
          <option value="name">{t.clients.sortName}</option>
          <option value="status">{t.clients.sortStatus}</option>
          <option value="lastPaid">{t.clients.sortLastPaid}</option>
        </Select>
      </div>

      {clients.error ? (
        <ErrorNotice error={clients.error} onRetry={clients.reload} />
      ) : null}
      {clients.loading && !clients.data ? <RowsSkeleton /> : null}
      {!clients.loading && !clients.error && all.length === 0 ? (
        <Empty
          title={t.clients.emptyTitle}
          body={t.clients.emptyBody}
          action={addButton}
        />
      ) : null}
      {all.length > 0 && shown.length === 0 ? (
        <p className="coach-muted">{t.clients.noMatches}</p>
      ) : null}

      {shown.length > 0 ? (
        <ul className="coach-rows">
          {shown.map((client) => (
            <li key={client.id}>
              <button
                type="button"
                className="coach-row"
                onClick={() => go(`/clients/${client.id}`)}
              >
                <Avatar name={client.name} url={client.avatarUrl} />
                <span className="coach-row__main">
                  <span className="coach-row__title">{client.name}</span>
                  <span className="coach-row__meta">
                    {client.plan ?? t.form.noPlan}
                    {client.lastPaidOn
                      ? ` · ${t.clients.lastPaid} ${day(client.lastPaidOn, locale)}`
                      : ""}
                    {client.weightKg !== null
                      ? ` · ${weightOut(client.weightKg, units)} ${weightUnit(units)}`
                      : ""}
                  </span>
                  <LimitationChips items={client.limitations} />
                </span>
                <StatusBadge status={client.paymentStatus} />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </Page>
  );
}
