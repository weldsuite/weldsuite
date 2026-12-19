import { useEffect, useState, type FormEvent } from "react";
import { ArrowLeft } from "lucide-react";
import type { AppRecord } from "@weldsuite/app-sdk";
import { useWeldApi, useWeldDirty } from "@weldsuite/app-sdk/react";
import {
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
import { fill, statusLabel } from "../i18n";
import { createClient, getClient, updateClient, type Plan } from "../lib/data";
import {
  FIELD,
  LIMITATIONS,
  PAYMENT_STATUSES,
  splitName,
  type Client,
  type PaymentStatus,
} from "../lib/fields";
import {
  heightIn,
  heightOut,
  heightUnit,
  weightIn,
  weightOut,
  weightUnit,
  type Units,
} from "../lib/units";
import { nextBillingDate, today } from "../lib/billing";
import { ErrorNotice, useLoaded } from "../components/parts";

interface Draft {
  name: string;
  email: string;
  phone: string;
  plan: string;
  planStart: string;
  height: string;
  weight: string;
  limitations: string[];
  limitationNotes: string;
  paymentStatus: PaymentStatus | "";
  consent: string;
}

const EMPTY: Draft = {
  name: "",
  email: "",
  phone: "",
  plan: "",
  planStart: "",
  height: "",
  weight: "",
  limitations: [],
  limitationNotes: "",
  paymentStatus: "",
  consent: "",
};

function numberOrNull(raw: string): number | null {
  if (raw.trim() === "") return null;
  const value = Number(raw.replace(",", "."));
  return Number.isFinite(value) ? value : null;
}

/**
 * The plan, payment and consent fields the form writes. A new plan starts
 * today and is billed from today; a new client on a plan starts unpaid.
 */
function planFields(
  draft: Draft,
  picked: AppRecord<Plan> | undefined,
  previous: Client | null | undefined,
  isNew: boolean,
): Record<string, unknown> {
  const startsToday = Boolean(draft.plan) && !previous?.planStart;
  const fields: Record<string, unknown> = {
    [FIELD.plan]: draft.plan || null,
    [FIELD.planStart]: draft.planStart || (startsToday ? today() : null),
    [FIELD.healthConsentOn]: draft.consent || null,
  };
  if (picked) fields[FIELD.planPrice] = picked.data.price;
  if (!draft.plan) fields[FIELD.planPrice] = null;
  if (draft.paymentStatus) fields[FIELD.paymentStatus] = draft.paymentStatus;
  else if (isNew && draft.plan) fields[FIELD.paymentStatus] = "Unpaid";
  if (draft.plan && !previous?.nextBillingDate)
    fields[FIELD.nextBillingDate] = nextBillingDate(today());
  return fields;
}

/** The health fields, converted from the units the form shows. */
function healthFields(draft: Draft, units: Units): Record<string, unknown> {
  const height = numberOrNull(draft.height);
  const weight = numberOrNull(draft.weight);
  return {
    [FIELD.heightCm]: height === null ? null : heightIn(height, units),
    [FIELD.weightKg]: weight === null ? null : weightIn(weight, units),
    [FIELD.limitations]: draft.limitations,
    [FIELD.limitationNotes]: draft.limitationNotes || null,
  };
}

/** New client (`id` absent) or edit an existing one. */
export function ClientFormPage({ id }: Readonly<{ id?: string }>) {
  const api = useWeldApi();
  const { t, units, plans, go, toast } = useCoach();
  const existing = useLoaded<Client | null>(
    () => (id ? getClient(api, id) : Promise.resolve(null)),
    id ?? "new",
  );
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>(null);
  useWeldDirty(dirty && !saving);

  useEffect(() => {
    const client = existing.data;
    if (!client) return;
    setDraft({
      name: client.name,
      email: client.email ?? "",
      phone: client.phone ?? "",
      plan: client.plan ?? "",
      planStart: client.planStart ?? "",
      height:
        client.heightCm !== null
          ? String(heightOut(client.heightCm, units))
          : "",
      weight:
        client.weightKg !== null
          ? String(weightOut(client.weightKg, units))
          : "",
      limitations: client.limitations,
      limitationNotes: client.limitationNotes ?? "",
      paymentStatus: client.paymentStatus ?? "",
      consent: client.healthConsentOn ?? "",
    });
  }, [existing.data, units]);

  const update = (patch: Partial<Draft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setDirty(true);
  };
  const healthLocked = !draft.consent;
  const activePlans = plans.filter(
    (p) => p.data.active || p.data.name === draft.plan,
  );

  async function submit(event: FormEvent) {
    event.preventDefault();
    const { firstName, lastName } = splitName(draft.name);
    if (!firstName) {
      setError(new Error(t.form.nameRequired));
      return;
    }
    setSaving(true);
    setError(null);
    const picked = plans.find((p) => p.data.name === draft.plan);
    const customFields = {
      ...planFields(draft, picked, existing.data, !id),
      // Health details stay as they are until the client has consented.
      ...(healthLocked ? {} : healthFields(draft, units)),
    };
    const input = {
      firstName,
      lastName,
      email: draft.email.trim(),
      phone: draft.phone.trim(),
      customFields,
    };
    try {
      const saved = id
        ? await updateClient(api, id, input)
        : await createClient(api, input);
      setDirty(false);
      toast(id ? t.form.saved : t.form.created);
      go(`/clients/${saved.id}`);
    } catch (err) {
      setError(err);
      setSaving(false);
    }
  }

  const back = () => go(id ? `/clients/${id}` : "/");
  if (id && existing.error)
    return <ErrorNotice error={existing.error} onRetry={existing.reload} />;

  return (
    <Page className="coach-page">
      <PageHeader
        title={
          <span className="coach-title-with-back">
            <Button
              variant="ghost"
              size="icon"
              onClick={back}
              aria-label={t.common.back}
            >
              <ArrowLeft aria-hidden className="coach-icon" />
            </Button>
            {id ? t.form.editTitle : t.form.newTitle}
          </span>
        }
      />
      <Form onSubmit={(e) => void submit(e)} className="coach-form">
        <FormField label={t.form.name} htmlFor="name">
          <Input
            id="name"
            value={draft.name}
            onChange={(e) => update({ name: e.target.value })}
            autoComplete="off"
            required
          />
        </FormField>
        <FormFieldRow>
          <FormField label={t.form.email} htmlFor="email">
            <Input
              id="email"
              type="email"
              value={draft.email}
              onChange={(e) => update({ email: e.target.value })}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
            />
          </FormField>
          <FormField label={t.form.phone} htmlFor="phone">
            <Input
              id="phone"
              type="tel"
              value={draft.phone}
              onChange={(e) => update({ phone: e.target.value })}
              autoComplete="off"
            />
          </FormField>
        </FormFieldRow>
        <FormFieldRow>
          <FormField label={t.form.plan} htmlFor="plan">
            <Select
              id="plan"
              value={draft.plan}
              onChange={(e) => update({ plan: e.target.value })}
            >
              <option value="">{t.form.noPlan}</option>
              {activePlans.map((p) => (
                <option key={p.id} value={p.data.name}>
                  {p.data.name}
                </option>
              ))}
              {draft.plan &&
              !activePlans.some((p) => p.data.name === draft.plan) ? (
                <option value={draft.plan}>{draft.plan}</option>
              ) : null}
            </Select>
          </FormField>
          <FormField label={t.form.planStart} htmlFor="planStart">
            <Input
              id="planStart"
              type="date"
              value={draft.planStart}
              onChange={(e) => update({ planStart: e.target.value })}
            />
          </FormField>
        </FormFieldRow>
        {id ? (
          <FormField label={t.form.paymentStatus} htmlFor="paymentStatus">
            <Select
              id="paymentStatus"
              value={draft.paymentStatus}
              onChange={(e) =>
                update({ paymentStatus: e.target.value as PaymentStatus | "" })
              }
            >
              <option value="">{t.status.none}</option>
              {PAYMENT_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {statusLabel(t, s)}
                </option>
              ))}
            </Select>
          </FormField>
        ) : null}
        <FormField
          label={t.form.consent}
          htmlFor="consent"
          hint={t.form.consentHint}
        >
          <Input
            id="consent"
            type="date"
            value={draft.consent}
            onChange={(e) => update({ consent: e.target.value })}
          />
        </FormField>
        {healthLocked ? (
          <p className="coach-warning">{t.client.consentMissing}</p>
        ) : null}
        <fieldset className="coach-fieldset" disabled={healthLocked}>
          <legend>{t.client.health}</legend>
          <FormFieldRow>
            <FormField
              label={fill(t.form.height, { unit: heightUnit(units) })}
              htmlFor="height"
            >
              <Input
                id="height"
                inputMode="decimal"
                value={draft.height}
                onChange={(e) => update({ height: e.target.value })}
              />
            </FormField>
            <FormField
              label={fill(t.form.weight, { unit: weightUnit(units) })}
              htmlFor="weight"
            >
              <Input
                id="weight"
                inputMode="decimal"
                value={draft.weight}
                onChange={(e) => update({ weight: e.target.value })}
              />
            </FormField>
          </FormFieldRow>
          <div className="coach-field">
            <span className="coach-field__label">{t.form.limitations}</span>
            <div className="coach-checks">
              {LIMITATIONS.map((item) => (
                <label key={item} className="coach-check">
                  <input
                    type="checkbox"
                    checked={draft.limitations.includes(item)}
                    onChange={(e) =>
                      update({
                        limitations: e.target.checked
                          ? [...draft.limitations, item]
                          : draft.limitations.filter((l) => l !== item),
                      })
                    }
                  />
                  {t.limitations[item] ?? item}
                </label>
              ))}
            </div>
          </div>
          <FormField label={t.form.limitationNotes} htmlFor="limitationNotes">
            <Textarea
              id="limitationNotes"
              rows={3}
              value={draft.limitationNotes}
              onChange={(e) => update({ limitationNotes: e.target.value })}
            />
          </FormField>
        </fieldset>
        {error ? <ErrorNotice error={error} /> : null}
        <FormActions>
          <Button type="button" variant="outline" onClick={back}>
            {t.common.cancel}
          </Button>
          <Button
            type="submit"
            disabled={saving || (Boolean(id) && existing.loading)}
          >
            {saving ? t.common.saving : t.common.save}
          </Button>
        </FormActions>
      </Form>
    </Page>
  );
}
