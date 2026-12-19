import { useId, useState, type FormEvent, type KeyboardEvent } from "react";
import {
  Activity as ActivityIcon,
  ArrowLeft,
  CreditCard,
  ExternalLink,
  Pencil,
  Plus,
  StickyNote,
  Trash2,
} from "lucide-react";
import { useWeldApi, useWeldBreadcrumbs } from "@weldsuite/app-sdk/react";
import {
  Button,
  DescriptionItem,
  DescriptionList,
  Form,
  FormActions,
  FormField,
  FormFieldRow,
  Input,
  Page,
  Textarea,
} from "@weldsuite/app-sdk/ui";
import { useCoach } from "../coach";
import { fill } from "../i18n";
import { today } from "../lib/billing";
import {
  addMeasurement,
  addNote,
  deleteClient,
  getClient,
  isPayment,
  listActivities,
  listMeasurements,
  markPaid,
} from "../lib/data";
import type { Client } from "../lib/fields";
import { day, moment, money } from "../lib/format";
import {
  heightIn,
  heightOut,
  heightUnit,
  weightIn,
  weightOut,
  weightUnit,
} from "../lib/units";
import {
  Avatar,
  ContactLinks,
  Empty,
  ErrorNotice,
  LimitationChips,
  RowsSkeleton,
  StatusBadge,
  useLoaded,
} from "../components/parts";
import { WeightChart } from "../components/WeightChart";

type Tab = "overview" | "progress" | "payments" | "notes";
const TABS: Tab[] = ["overview", "progress", "payments", "notes"];

/** Records a cash payment of the client's plan price, after a confirm. */
export function useMarkPaid(): (client: Client) => Promise<Client | null> {
  const api = useWeldApi();
  const { t, locale, currency, confirm, toast } = useCoach();
  return async (client) => {
    if (client.planPrice === null) {
      toast(t.payments.noPlanPrice, "error");
      return null;
    }
    const amount = money(client.planPrice, currency, locale);
    const ok = await confirm({
      title: fill(t.payments.markPaidTitle, { name: client.name }),
      message: fill(t.payments.markPaidBody, { amount }),
      confirmLabel: t.payments.markPaid,
    });
    if (!ok) return null;
    try {
      const updated = await markPaid(api, client.id, {
        amount: client.planPrice,
        currency,
        method: "cash",
        subject: fill(t.payments.cashSubject, { amount }),
      });
      toast(t.payments.recorded);
      return updated;
    } catch (err) {
      toast(err instanceof Error ? err.message : t.common.error, "error");
      return null;
    }
  };
}

export function ClientPage({ id }: Readonly<{ id: string }>) {
  const api = useWeldApi();
  const { t, go, openPlatform, confirm, toast } = useCoach();
  const client = useLoaded(() => getClient(api, id), id);
  const [tab, setTab] = useState<Tab>("overview");
  const tabsId = useId();
  const tabId = (key: Tab) => `${tabsId}-${key}`;
  // Selection follows focus: the arrow keys, Home and End move between tabs.
  const onTabKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    const at = TABS.indexOf(tab);
    const targets: Record<string, number> = {
      ArrowRight: (at + 1) % TABS.length,
      ArrowLeft: (at - 1 + TABS.length) % TABS.length,
      Home: 0,
      End: TABS.length - 1,
    };
    const index = targets[event.key];
    if (index === undefined) return;
    const next = TABS[index];
    event.preventDefault();
    setTab(next);
    document.getElementById(tabId(next))?.focus();
  };
  const markClientPaid = useMarkPaid();
  useWeldBreadcrumbs(
    client.data
      ? [{ label: t.clients.title, path: "/" }, { label: client.data.name }]
      : [],
  );

  if (client.error) {
    return (
      <Page className="coach-page">
        <BackButton onClick={() => go("/")} />
        <ErrorNotice error={client.error} onRetry={client.reload} />
      </Page>
    );
  }
  const c = client.data;
  if (!c) {
    return (
      <Page className="coach-page">
        <RowsSkeleton rows={4} />
      </Page>
    );
  }

  async function remove(target: Client) {
    const ok = await confirm({
      title: fill(t.client.deleteTitle, { name: target.name }),
      message: t.client.deleteBody,
      confirmLabel: t.common.delete,
      destructive: true,
    });
    if (!ok) return;
    try {
      await deleteClient(api, target.id);
      toast(t.client.deleted);
      go("/");
    } catch (err) {
      toast(err instanceof Error ? err.message : t.common.error, "error");
    }
  }

  return (
    <Page className="coach-page">
      <header className="coach-client-header">
        <BackButton onClick={() => go("/")} />
        <Avatar name={c.name} url={c.avatarUrl} size={56} />
        <div className="coach-client-header__titles">
          <h1 className="coach-client-header__name">{c.name}</h1>
          <p className="coach-row__meta">
            {[c.email, c.phone, c.plan ?? t.form.noPlan]
              .filter(Boolean)
              .join(" · ")}
          </p>
          <div className="coach-client-header__badges">
            <StatusBadge status={c.paymentStatus} />
            <ContactLinks phone={c.phone} email={c.email} />
          </div>
        </div>
        <div className="coach-client-header__actions">
          {c.paymentStatus !== "Paid" && c.planPrice !== null ? (
            <Button
              variant="outline"
              onClick={async () => {
                const updated = await markClientPaid(c);
                if (updated) client.set(updated);
              }}
            >
              {t.payments.markPaid}
            </Button>
          ) : null}
          <Button variant="outline" onClick={() => go(`/clients/${c.id}/edit`)}>
            <Pencil aria-hidden className="coach-icon" />
            {t.common.edit}
          </Button>
          <Button
            variant="ghost"
            onClick={() =>
              openPlatform(
                `/weldcrm/people?stack=person:${encodeURIComponent(c.id)}`,
              )
            }
          >
            <ExternalLink aria-hidden className="coach-icon" />
            {t.client.openInCrm}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={t.common.delete}
            onClick={() => void remove(c)}
          >
            <Trash2 aria-hidden className="coach-icon" />
          </Button>
        </div>
      </header>

      <div className="coach-tabs" role="tablist" aria-label={c.name}>
        {TABS.map((key) => (
          <button
            key={key}
            id={tabId(key)}
            type="button"
            role="tab"
            aria-selected={tab === key}
            tabIndex={tab === key ? 0 : -1}
            className="coach-tab"
            onClick={() => setTab(key)}
            onKeyDown={onTabKey}
          >
            {t.client.tabs[key]}
          </button>
        ))}
      </div>

      <div role="tabpanel" aria-labelledby={tabId(tab)}>
        {tab === "overview" ? <Overview client={c} /> : null}
        {tab === "progress" ? (
          <Progress client={c} onSaved={client.reload} />
        ) : null}
        {tab === "payments" ? (
          <Payments
            client={c}
            onPaid={async () => {
              const updated = await markClientPaid(c);
              if (updated) client.set(updated);
              return updated !== null;
            }}
          />
        ) : null}
        {tab === "notes" ? <Notes client={c} /> : null}
      </div>
    </Page>
  );
}

function BackButton({ onClick }: Readonly<{ onClick: () => void }>) {
  const { t } = useCoach();
  return (
    <Button
      variant="ghost"
      size="icon"
      onClick={onClick}
      aria-label={t.common.back}
    >
      <ArrowLeft aria-hidden className="coach-icon" />
    </Button>
  );
}

/** "Dec 1, 2026 · $320.00", or just the date when no amount was recorded. */
function lastPayment(
  client: Client,
  currency: string,
  locale: string,
): string | null {
  const date = day(client.lastPaidOn, locale);
  if (!date) return null;
  if (client.lastPaidAmount === null) return date;
  return `${date} · ${money(client.lastPaidAmount, currency, locale)}`;
}

function Overview({ client }: Readonly<{ client: Client }>) {
  const { t, locale, units, currency } = useCoach();
  const none = t.common.none;
  return (
    <div className="coach-overview">
      {!client.healthConsentOn ? (
        <p className="coach-warning">{t.client.consentMissing}</p>
      ) : null}
      <section className="coach-card">
        <h2 className="coach-card__title">{t.client.health}</h2>
        <DescriptionList>
          <DescriptionItem term={t.client.height}>
            {client.heightCm !== null
              ? `${heightOut(client.heightCm, units)} ${heightUnit(units)}`
              : none}
          </DescriptionItem>
          <DescriptionItem term={t.client.weight}>
            {client.weightKg !== null
              ? `${weightOut(client.weightKg, units)} ${weightUnit(units)}`
              : none}
          </DescriptionItem>
          <DescriptionItem term={t.client.limitations}>
            {client.limitations.length > 0 ? (
              <LimitationChips items={client.limitations} />
            ) : (
              t.client.noLimitations
            )}
          </DescriptionItem>
          {client.limitationNotes ? (
            <DescriptionItem term={t.form.limitationNotes}>
              <span className="coach-prewrap">{client.limitationNotes}</span>
            </DescriptionItem>
          ) : null}
          <DescriptionItem term={t.client.consent}>
            {day(client.healthConsentOn, locale) ?? none}
          </DescriptionItem>
        </DescriptionList>
      </section>
      <section className="coach-card">
        <h2 className="coach-card__title">{t.client.plan}</h2>
        <DescriptionList>
          <DescriptionItem term={t.client.plan}>
            {client.plan ?? t.form.noPlan}
          </DescriptionItem>
          <DescriptionItem term={t.client.price}>
            {client.planPrice !== null
              ? money(client.planPrice, currency, locale)
              : none}
          </DescriptionItem>
          <DescriptionItem term={t.client.planStart}>
            {day(client.planStart, locale) ?? none}
          </DescriptionItem>
        </DescriptionList>
      </section>
      <section className="coach-card">
        <h2 className="coach-card__title">{t.client.payment}</h2>
        <DescriptionList>
          <DescriptionItem term={t.form.paymentStatus}>
            <StatusBadge status={client.paymentStatus} />
          </DescriptionItem>
          <DescriptionItem term={t.client.lastPaid}>
            {lastPayment(client, currency, locale) ?? none}
          </DescriptionItem>
          <DescriptionItem term={t.client.nextBilling}>
            {day(client.nextBillingDate, locale) ?? none}
          </DescriptionItem>
        </DescriptionList>
      </section>
    </div>
  );
}

function Progress({
  client,
  onSaved,
}: Readonly<{ client: Client; onSaved: () => void }>) {
  const api = useWeldApi();
  const { t, locale, units, toast } = useCoach();
  const measurements = useLoaded(
    () => listMeasurements(api, client.id),
    `m:${client.id}`,
  );
  const blank = () => ({
    date: today(),
    weight: "",
    bodyFat: "",
    waist: "",
    note: "",
  });
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState(blank);
  const [saving, setSaving] = useState(false);
  const locked = !client.healthConsentOn;
  const close = () => {
    setAdding(false);
    setForm(blank());
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    const weight = Number(form.weight.replace(",", "."));
    if (!form.weight || !Number.isFinite(weight)) {
      toast(t.progress.needsWeight, "error");
      return;
    }
    setSaving(true);
    try {
      const optional = (raw: string) =>
        raw.trim() === "" ? null : Number(raw.replace(",", "."));
      const waist = optional(form.waist);
      await addMeasurement(api, {
        personId: client.id,
        recordedOn: form.date,
        weightKg: weightIn(weight, units),
        heightCm: client.heightCm,
        bodyFatPct: optional(form.bodyFat),
        waistCm: waist === null ? null : heightIn(waist, units),
        note: form.note.trim() || null,
        source: "trainer",
      });
      toast(t.progress.saved);
      close();
      measurements.reload();
      onSaved();
    } catch (err) {
      toast(err instanceof Error ? err.message : t.common.error, "error");
    } finally {
      setSaving(false);
    }
  }

  const rows = measurements.data ?? [];
  return (
    <div className="coach-stack">
      <div className="coach-section-actions">
        {!adding && !locked ? (
          <Button onClick={() => setAdding(true)}>
            <Plus aria-hidden className="coach-icon" />
            {t.progress.addCheckIn}
          </Button>
        ) : null}
      </div>
      {adding ? (
        <Form
          onSubmit={(e) => void submit(e)}
          className="coach-card coach-form"
        >
          <FormFieldRow>
            <FormField label={t.progress.date} htmlFor="ci-date">
              <Input
                id="ci-date"
                type="date"
                value={form.date}
                max={today()}
                onChange={(e) => setForm({ ...form, date: e.target.value })}
                required
              />
            </FormField>
            <FormField
              label={fill(t.form.weight, { unit: weightUnit(units) })}
              htmlFor="ci-weight"
            >
              <Input
                id="ci-weight"
                inputMode="decimal"
                value={form.weight}
                onChange={(e) => setForm({ ...form, weight: e.target.value })}
                required
              />
            </FormField>
          </FormFieldRow>
          <FormFieldRow>
            <FormField label={t.progress.bodyFat} htmlFor="ci-fat">
              <Input
                id="ci-fat"
                inputMode="decimal"
                value={form.bodyFat}
                onChange={(e) => setForm({ ...form, bodyFat: e.target.value })}
              />
            </FormField>
            <FormField
              label={fill(t.progress.waist, { unit: heightUnit(units) })}
              htmlFor="ci-waist"
            >
              <Input
                id="ci-waist"
                inputMode="decimal"
                value={form.waist}
                onChange={(e) => setForm({ ...form, waist: e.target.value })}
              />
            </FormField>
          </FormFieldRow>
          <FormField label={t.progress.note} htmlFor="ci-note">
            <Textarea
              id="ci-note"
              rows={2}
              value={form.note}
              onChange={(e) => setForm({ ...form, note: e.target.value })}
            />
          </FormField>
          <FormActions>
            <Button type="button" variant="outline" onClick={close}>
              {t.common.cancel}
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? t.common.saving : t.common.save}
            </Button>
          </FormActions>
        </Form>
      ) : null}
      {measurements.error ? (
        <ErrorNotice error={measurements.error} onRetry={measurements.reload} />
      ) : null}
      {measurements.loading && !measurements.data ? (
        <RowsSkeleton rows={3} />
      ) : null}
      {!measurements.loading && rows.length === 0 ? (
        <Empty
          title={t.progress.emptyTitle}
          body={t.progress.emptyBody}
          icon={<ActivityIcon aria-hidden className="coach-empty__icon" />}
        />
      ) : null}
      {rows.length > 0 ? (
        <>
          <section className="coach-card">
            <WeightChart
              measurements={rows}
              units={units}
              locale={locale}
              title={t.progress.chartTitle}
            />
          </section>
          <ul className="coach-rows">
            {rows.map((m) => (
              <li key={m.id} className="coach-row coach-row--static">
                <span className="coach-row__main">
                  <span className="coach-row__title">
                    {m.data.weightKg !== null
                      ? `${weightOut(m.data.weightKg, units)} ${weightUnit(units)}`
                      : t.common.none}
                    {typeof m.data.bodyFatPct === "number"
                      ? ` · ${m.data.bodyFatPct}%`
                      : ""}
                    {typeof m.data.waistCm === "number"
                      ? ` · ${heightOut(m.data.waistCm, units)} ${heightUnit(units)}`
                      : ""}
                  </span>
                  <span className="coach-row__meta">
                    {day(m.data.recordedOn, locale)} ·{" "}
                    {m.data.source === "team-app"
                      ? t.progress.fromTeamApp
                      : t.progress.fromTrainer}
                    {m.data.note ? ` · ${m.data.note}` : ""}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}

function Payments({
  client,
  onPaid,
}: Readonly<{ client: Client; onPaid: () => Promise<boolean> }>) {
  const api = useWeldApi();
  const { t, locale } = useCoach();
  const activities = useLoaded(
    () => listActivities(api, client.id),
    `a:${client.id}`,
  );
  const payments = (activities.data ?? []).filter(isPayment);
  return (
    <div className="coach-stack">
      <div className="coach-section-actions">
        {client.paymentStatus !== "Paid" ? (
          <Button
            onClick={async () => {
              if (await onPaid()) activities.reload();
            }}
          >
            {t.payments.markPaid}
          </Button>
        ) : null}
      </div>
      {activities.error ? (
        <ErrorNotice error={activities.error} onRetry={activities.reload} />
      ) : null}
      {activities.loading && !activities.data ? (
        <RowsSkeleton rows={3} />
      ) : null}
      {!activities.loading && !activities.error && payments.length === 0 ? (
        <Empty
          title={t.payments.emptyTitle}
          body={t.payments.emptyBody}
          icon={<CreditCard aria-hidden className="coach-empty__icon" />}
        />
      ) : null}
      {payments.length > 0 ? (
        <ul className="coach-rows">
          {payments.map((a) => (
            <li key={a.id} className="coach-row coach-row--static">
              <span className="coach-row__main">
                <span className="coach-row__title">{a.subject}</span>
                <span className="coach-row__meta">
                  {moment(a.createdAt, locale)}
                </span>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function Notes({ client }: Readonly<{ client: Client }>) {
  const api = useWeldApi();
  const { t, locale, toast } = useCoach();
  const activities = useLoaded(
    () => listActivities(api, client.id),
    `n:${client.id}`,
  );
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const notes = (activities.data ?? []).filter((a) => !isPayment(a));

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!text.trim()) return;
    setSaving(true);
    try {
      await addNote(api, client.id, text.trim());
      setText("");
      toast(t.notes.added);
      activities.reload();
    } catch (err) {
      toast(err instanceof Error ? err.message : t.common.error, "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="coach-stack">
      <Form onSubmit={(e) => void submit(e)} className="coach-card coach-form">
        <Textarea
          rows={3}
          value={text}
          placeholder={t.notes.placeholder}
          aria-label={t.notes.placeholder}
          onChange={(e) => setText(e.target.value)}
        />
        <FormActions>
          <Button type="submit" disabled={saving || !text.trim()}>
            {saving ? t.common.saving : t.notes.add}
          </Button>
        </FormActions>
      </Form>
      {activities.error ? (
        <ErrorNotice error={activities.error} onRetry={activities.reload} />
      ) : null}
      {activities.loading && !activities.data ? (
        <RowsSkeleton rows={3} />
      ) : null}
      {!activities.loading && !activities.error && notes.length === 0 ? (
        <Empty
          title={t.notes.emptyTitle}
          body={t.notes.emptyBody}
          icon={<StickyNote aria-hidden className="coach-empty__icon" />}
        />
      ) : null}
      {notes.length > 0 ? (
        <ul className="coach-rows">
          {notes.map((a) => (
            <li key={a.id} className="coach-row coach-row--static">
              <span className="coach-row__main">
                <span className="coach-row__title">{a.subject}</span>
                {a.description && a.description !== a.subject ? (
                  <span className="coach-prewrap coach-row__body">
                    {a.description}
                  </span>
                ) : null}
                <span className="coach-row__meta">
                  {moment(a.createdAt, locale)}
                </span>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
