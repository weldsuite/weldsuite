import type { Client, PaymentStatus } from "./fields";

/** Today's date as `YYYY-MM-DD` in the viewer's time zone. */
export function today(now: Date = new Date()): string {
  return isoDate(now);
}

export function isoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function parse(day: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1);
}

/** The first billing day (the 1st or the 15th) on or after `from`. */
export function nextBillingDate(from: string): string {
  const date = parse(from);
  const day = date.getDate();
  if (day === 1 || day === 15) return isoDate(date);
  if (day < 15)
    return isoDate(new Date(date.getFullYear(), date.getMonth(), 15));
  return isoDate(new Date(date.getFullYear(), date.getMonth() + 1, 1));
}

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  const ms = parse(to).getTime() - parse(from).getTime();
  return Math.round(ms / 86_400_000);
}

/** The 1st of the month `day` falls in. */
export function startOfMonth(day: string): string {
  const date = parse(day);
  return isoDate(new Date(date.getFullYear(), date.getMonth(), 1));
}

/** Sort rank: unpaid clients first, then paid, then the rest. */
const STATUS_RANK: Record<PaymentStatus, number> = {
  Unpaid: 0,
  Paid: 1,
  Paused: 2,
  Cancelled: 3,
};

export function statusRank(status: PaymentStatus | null): number {
  return status ? STATUS_RANK[status] : 1.5;
}

export interface Counters {
  active: number;
  unpaid: number;
  collectedThisMonth: number;
}

/**
 * The three counters on the Clients page. "Collected this month" adds up each
 * client's last payment when it fell in this month (one payment a period).
 */
export function counters(
  clients: readonly Client[],
  day: string = today(),
): Counters {
  const monthStart = startOfMonth(day);
  let active = 0;
  let unpaid = 0;
  let collected = 0;
  for (const client of clients) {
    if (
      client.paymentStatus !== "Cancelled" &&
      client.paymentStatus !== "Paused"
    )
      active += 1;
    if (client.paymentStatus === "Unpaid") unpaid += 1;
    if (
      client.lastPaidOn &&
      client.lastPaidOn >= monthStart &&
      client.lastPaidOn <= day
    ) {
      collected += client.lastPaidAmount ?? 0;
    }
  }
  return {
    active,
    unpaid,
    collectedThisMonth: Math.round(collected * 100) / 100,
  };
}

export type SortKey = "default" | "name" | "status" | "lastPaid";

export interface ClientFilter {
  search?: string;
  status?: PaymentStatus | "";
  plan?: string;
  limitation?: string;
}

function matchesSearch(client: Client, search: string): boolean {
  const needle = search.trim().toLowerCase();
  if (!needle) return true;
  const digits = needle.replace(/\D/g, "");
  return (
    client.name.toLowerCase().includes(needle) ||
    (client.email ?? "").toLowerCase().includes(needle) ||
    (digits.length >= 3 &&
      (client.phone ?? "").replace(/\D/g, "").includes(digits))
  );
}

export function filterClients(
  clients: readonly Client[],
  filter: ClientFilter,
): Client[] {
  return clients.filter(
    (client) =>
      matchesSearch(client, filter.search ?? "") &&
      (!filter.status || client.paymentStatus === filter.status) &&
      (!filter.plan || client.plan === filter.plan) &&
      (!filter.limitation || client.limitations.includes(filter.limitation)),
  );
}

export function sortClients(
  clients: readonly Client[],
  key: SortKey,
): Client[] {
  const byName = (a: Client, b: Client) => a.name.localeCompare(b.name);
  const sorted = [...clients];
  switch (key) {
    case "name":
      return sorted.sort(byName);
    case "status":
      return sorted.sort(
        (a, b) =>
          statusRank(a.paymentStatus) - statusRank(b.paymentStatus) ||
          byName(a, b),
      );
    case "lastPaid":
      return sorted.sort(
        (a, b) =>
          (b.lastPaidOn ?? "").localeCompare(a.lastPaidOn ?? "") ||
          byName(a, b),
      );
    default:
      // Unpaid first, then by name.
      return sorted.sort(
        (a, b) =>
          Number(b.paymentStatus === "Unpaid") -
            Number(a.paymentStatus === "Unpaid") || byName(a, b),
      );
  }
}
