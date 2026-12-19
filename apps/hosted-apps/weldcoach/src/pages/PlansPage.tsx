import { useMemo, useState, type FormEvent } from "react";
import { ClipboardList, Plus } from "lucide-react";
import type { AppRecord } from "@weldsuite/app-sdk";
import { useWeldApi } from "@weldsuite/app-sdk/react";
import {
  Badge,
  Button,
  Form,
  FormActions,
  FormField,
  FormFieldRow,
  Input,
  Page,
  PageHeader,
  Select,
  Textarea,
} from "@weldsuite/app-sdk/ui";
import { useCoach } from "../coach";
import { listClients, savePlan, type Plan } from "../lib/data";
import { money } from "../lib/format";
import {
  Empty,
  ErrorNotice,
  RowsSkeleton,
  useLoaded,
} from "../components/parts";

const CURRENCIES = ["USD", "EUR", "GBP", "CAD", "AUD"];

interface Draft {
  name: string;
  price: string;
  currency: string;
  period: Plan["period"];
  description: string;
}

export function PlansPage() {
  const api = useWeldApi();
  const { t, locale, currency, plans, reloadPlans, toast } = useCoach();
  const clients = useLoaded(() => listClients(api), "plan-clients");
  const [editing, setEditing] = useState<AppRecord<Plan> | "new" | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loaded, setLoaded] = useState(plans.length > 0);
  const counts = useMemo(() => {
    const byName = new Map<string, number>();
    for (const client of clients.data ?? []) {
      if (client.plan && client.paymentStatus !== "Cancelled")
        byName.set(client.plan, (byName.get(client.plan) ?? 0) + 1);
    }
    return byName;
  }, [clients.data]);

  async function archive(plan: AppRecord<Plan>, active: boolean) {
    try {
      await savePlan(api, { ...plan.data, active }, plan.id);
      await reloadPlans();
    } catch (err) {
      setError(err);
    }
  }

  const addButton = (
    <Button onClick={() => setEditing("new")}>
      <Plus aria-hidden className="coach-icon" />
      {t.plans.add}
    </Button>
  );

  return (
    <Page className="coach-page">
      <PageHeader
        title={t.plans.title}
        description={t.plans.description}
        actions={editing ? null : addButton}
      />
      {editing ? (
        <PlanForm
          plan={editing === "new" ? null : editing}
          defaultCurrency={currency}
          onDone={async (saved) => {
            setEditing(null);
            if (saved) {
              toast(t.plans.saved);
              await reloadPlans();
              setLoaded(true);
            }
          }}
        />
      ) : null}
      {error ? <ErrorNotice error={error} /> : null}
      {!loaded && plans.length === 0 && clients.loading ? (
        <RowsSkeleton rows={3} />
      ) : null}
      {plans.length === 0 && !editing && !clients.loading ? (
        <Empty
          title={t.plans.emptyTitle}
          body={t.plans.emptyBody}
          action={addButton}
          icon={<ClipboardList aria-hidden className="coach-empty__icon" />}
        />
      ) : null}
      {plans.length > 0 ? (
        <ul className="coach-rows">
          {plans.map((plan) => (
            <li
              key={plan.id}
              className="coach-row coach-row--static coach-row--wrap"
            >
              <span className="coach-row__main">
                <span className="coach-row__title">
                  {plan.data.name}{" "}
                  {plan.data.active ? null : (
                    <Badge variant="secondary">{t.plans.archived}</Badge>
                  )}
                </span>
                <span className="coach-row__meta">
                  {money(plan.data.price, plan.data.currency, locale)} ·{" "}
                  {plan.data.period === "twice-monthly"
                    ? t.plans.twiceMonthly
                    : t.plans.monthly}{" "}
                  · {t.plans.clients}: {counts.get(plan.data.name) ?? 0}
                </span>
                {plan.data.description ? (
                  <span className="coach-row__body">
                    {plan.data.description}
                  </span>
                ) : null}
              </span>
              <span className="coach-row__actions">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setEditing(plan)}
                >
                  {t.common.edit}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => void archive(plan, !plan.data.active)}
                >
                  {plan.data.active ? t.plans.archive : t.plans.restore}
                </Button>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </Page>
  );
}

function PlanForm({
  plan,
  defaultCurrency,
  onDone,
}: Readonly<{
  plan: AppRecord<Plan> | null;
  defaultCurrency: string;
  onDone: (saved: boolean) => void;
}>) {
  const api = useWeldApi();
  const { t } = useCoach();
  const [draft, setDraft] = useState<Draft>({
    name: plan?.data.name ?? "",
    price: plan ? String(plan.data.price) : "",
    currency: plan?.data.currency ?? defaultCurrency,
    period: plan?.data.period ?? "monthly",
    description: plan?.data.description ?? "",
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const price = Number(draft.price.replace(",", "."));
    if (!draft.name.trim() || !Number.isFinite(price) || price < 0) {
      setError(new Error(t.plans.nameRequired));
      return;
    }
    setSaving(true);
    try {
      await savePlan(
        api,
        {
          name: draft.name.trim(),
          price,
          currency: draft.currency,
          period: draft.period,
          description: draft.description.trim() || null,
          active: plan?.data.active ?? true,
        },
        plan?.id,
      );
      onDone(true);
    } catch (err) {
      setError(err);
      setSaving(false);
    }
  }

  return (
    <Form onSubmit={(e) => void submit(e)} className="coach-card coach-form">
      <h2 className="coach-card__title">
        {plan ? t.plans.editTitle : t.plans.newTitle}
      </h2>
      <FormField label={t.plans.name} htmlFor="plan-name">
        <Input
          id="plan-name"
          value={draft.name}
          onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          required
        />
      </FormField>
      <FormFieldRow>
        <FormField label={t.plans.price} htmlFor="plan-price">
          <Input
            id="plan-price"
            inputMode="decimal"
            value={draft.price}
            onChange={(e) => setDraft({ ...draft, price: e.target.value })}
            required
          />
        </FormField>
        <FormField label={t.plans.currency} htmlFor="plan-currency">
          <Select
            id="plan-currency"
            value={draft.currency}
            onChange={(e) => setDraft({ ...draft, currency: e.target.value })}
          >
            {[...new Set([draft.currency, ...CURRENCIES])].map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label={t.plans.period} htmlFor="plan-period">
          <Select
            id="plan-period"
            value={draft.period}
            onChange={(e) =>
              setDraft({ ...draft, period: e.target.value as Plan["period"] })
            }
          >
            <option value="monthly">{t.plans.monthly}</option>
            <option value="twice-monthly">{t.plans.twiceMonthly}</option>
          </Select>
        </FormField>
      </FormFieldRow>
      <FormField label={t.plans.descriptionLabel} htmlFor="plan-description">
        <Textarea
          id="plan-description"
          rows={2}
          value={draft.description}
          onChange={(e) => setDraft({ ...draft, description: e.target.value })}
        />
      </FormField>
      {error ? <ErrorNotice error={error} /> : null}
      <FormActions>
        <Button type="button" variant="outline" onClick={() => onDone(false)}>
          {t.common.cancel}
        </Button>
        <Button type="submit" disabled={saving}>
          {saving ? t.common.saving : t.common.save}
        </Button>
      </FormActions>
    </Form>
  );
}
