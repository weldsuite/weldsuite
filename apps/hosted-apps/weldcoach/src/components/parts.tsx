import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Flag, Mail, MessageSquare, Phone, Users } from "lucide-react";
import { Badge, Button, EmptyStateIllustration } from "@weldsuite/app-sdk/ui";
import { useCoach } from "../coach";
import { statusLabel } from "../i18n";
import type { PaymentStatus } from "../lib/fields";
import { initials } from "../lib/format";

/** Paid green, Unpaid red with a flag, Paused and Cancelled grey. */
export function StatusBadge({
  status,
}: Readonly<{ status: PaymentStatus | null }>) {
  const { t } = useCoach();
  if (status === "Unpaid") {
    return (
      <Badge variant="destructive" className="coach-status">
        <Flag aria-hidden className="coach-status__icon" />
        {statusLabel(t, status)}
      </Badge>
    );
  }
  return (
    <Badge
      variant={status === "Paid" ? "success" : "secondary"}
      className="coach-status"
    >
      {statusLabel(t, status)}
    </Badge>
  );
}

/** Rounded-square avatar: the photo, else the initials. */
export function Avatar({
  name,
  url,
  size = 36,
}: Readonly<{ name: string; url: string | null; size?: number }>) {
  return (
    <span
      className="coach-avatar"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.38) }}
      aria-hidden
    >
      {url ? <img src={url} alt="" /> : initials(name)}
    </span>
  );
}

export function LimitationChips({
  items,
}: Readonly<{ items: readonly string[] }>) {
  const { t } = useCoach();
  if (items.length === 0) return null;
  return (
    <span className="coach-chips">
      {items.map((item) => (
        <span key={item} className="coach-chip">
          {t.limitations[item] ?? item}
        </span>
      ))}
    </span>
  );
}

export function Counter({
  label,
  value,
  tone,
}: Readonly<{ label: string; value: ReactNode; tone?: "danger" }>) {
  return (
    <div
      className={`coach-counter${tone === "danger" ? " coach-counter--danger" : ""}`}
    >
      <span className="coach-counter__label">{label}</span>
      <span className="coach-counter__value">{value}</span>
    </div>
  );
}

export function Empty({
  title,
  body,
  action,
  icon = <Users aria-hidden className="coach-empty__icon" />,
}: Readonly<{
  title: string;
  body: string;
  action?: ReactNode;
  icon?: ReactNode;
}>) {
  return (
    <div className="coach-empty">
      <EmptyStateIllustration>{icon}</EmptyStateIllustration>
      <h2 className="coach-empty__title">{title}</h2>
      <p className="coach-empty__body">{body}</p>
      {action}
    </div>
  );
}

export function ErrorNotice({
  error,
  onRetry,
}: Readonly<{ error: unknown; onRetry?: () => void }>) {
  const { t } = useCoach();
  const message = error instanceof Error ? error.message : t.common.error;
  return (
    <div className="coach-error" role="alert">
      <p>{message}</p>
      {onRetry ? (
        <Button variant="outline" size="sm" onClick={onRetry}>
          {t.common.retry}
        </Button>
      ) : null}
    </div>
  );
}

export interface Loaded<T> {
  data: T | undefined;
  error: unknown;
  loading: boolean;
  reload: () => void;
  set: (value: T) => void;
}

/** Loads `load()` on mount and when `key` changes; `reload` runs it again. */
export function useLoaded<T>(load: () => Promise<T>, key: string): Loaded<T> {
  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    loadRef
      .current()
      .then((value) => {
        if (cancelled) return;
        setData(value);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [key, tick]);

  const reload = useCallback(() => setTick((n) => n + 1), []);
  return { data, error, loading, reload, set: setData };
}

/** One row of the list skeleton, shaped like a client row. */
export function RowsSkeleton({ rows = 6 }: Readonly<{ rows?: number }>) {
  return (
    <ul className="coach-rows" aria-busy="true">
      {Array.from({ length: rows }, (_, i) => (
        <li key={i} className="coach-row coach-row--skeleton">
          <span className="coach-skeleton coach-skeleton--avatar" />
          <span className="coach-skeleton coach-skeleton--line" />
        </li>
      ))}
    </ul>
  );
}

/** Tap to call, text or mail; each only when the client has the detail. */
export function ContactLinks({
  phone,
  email,
  compact = false,
}: Readonly<{
  phone: string | null;
  email: string | null;
  compact?: boolean;
}>) {
  const { t } = useCoach();
  const tel = phone?.replace(/[^\d+]/g, "") ?? "";
  const links: { href: string; label: string; icon: ReactNode }[] = [];
  if (tel) {
    links.push({
      href: `tel:${tel}`,
      label: t.client.call,
      icon: <Phone aria-hidden />,
    });
    links.push({
      href: `sms:${tel}`,
      label: t.client.text,
      icon: <MessageSquare aria-hidden />,
    });
  }
  if (email)
    links.push({
      href: `mailto:${email}`,
      label: t.client.email,
      icon: <Mail aria-hidden />,
    });
  return (
    <span className="coach-contact">
      {links.map((link) => (
        <a
          key={link.href}
          className={`coach-contact__link${compact ? " coach-contact__link--icon" : ""}`}
          href={link.href}
          target="_top"
          rel="noopener"
          aria-label={compact ? link.label : undefined}
          title={compact ? link.label : undefined}
        >
          {link.icon}
          {compact ? null : <span>{link.label}</span>}
        </a>
      ))}
    </span>
  );
}
