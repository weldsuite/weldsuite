import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"
import { getLocale } from "@weldsuite/i18n"
import { localeConfig } from "@weldsuite/i18n/locales"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export function formatCurrency(amount: number, currency = "USD"): string {
  return new Intl.NumberFormat(currentIntlLocale(), {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount)
}

export function formatPercentage(value: number): string {
  return `${(value * 100).toFixed(2)}%`
}

/** BCP 47 tag of the UI language (stored locale), `en-US` when unset. */
function currentIntlLocale(): string {
  return localeConfig[getLocale()]?.intlLocale ?? "en-US"
}

export function formatDate(date: string | Date): string {
  const d = typeof date === "string" ? new Date(date) : date
  return new Intl.DateTimeFormat(currentIntlLocale(), {
    year: "numeric",
    month: "short",
    day: "numeric",
  }).format(d)
}

/** Day and month without the year ("Dec 25", "25 dec."), for dates a few weeks away. */
export function formatDayMonth(date: string | Date): string {
  const d = typeof date === "string" ? new Date(date) : date
  return new Intl.DateTimeFormat(currentIntlLocale(), { month: "short", day: "numeric" }).format(d)
}

/** BCP 47 tag of a language code (every language `@weldsuite/i18n` ships); any other value is taken as a tag. */
function intlTagOf(locale: string): string {
  return localeConfig[locale as keyof typeof localeConfig]?.intlLocale ?? locale
}

/**
 * Calendar date for an ISO timestamp, pinned to UTC so a midnight `Z` value stays on that day. `locale` is a
 * language code or BCP 47 tag; it defaults to the UI language.
 */
export function formatIsoDate(
  date: string | Date | null | undefined,
  locale?: string,
): string {
  if (date == null || date === "") return "—"
  const d = typeof date === "string" ? new Date(date) : date
  if (Number.isNaN(d.getTime())) return "—"
  return new Intl.DateTimeFormat(locale ? intlTagOf(locale) : currentIntlLocale(), {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(d)
}

export function formatDateTime(date: string | Date): string {
  const d = typeof date === "string" ? new Date(date) : date
  return new Intl.DateTimeFormat(currentIntlLocale(), {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d)
}

export function formatNumber(num: number): string {
  return new Intl.NumberFormat(currentIntlLocale()).format(num)
}

export function calculateDaysOverdue(dueDate: Date | string): number {
  const due = typeof dueDate === "string" ? new Date(dueDate) : dueDate
  const today = new Date()
  const diff = today.getTime() - due.getTime()
  return Math.max(0, Math.floor(diff / (1000 * 60 * 60 * 24)))
}

export function getAccountTypeColor(type: string): string {
  const colors: Record<string, string> = {
    ASSET: "bg-blue-100 text-blue-800",
    LIABILITY: "bg-yellow-100 text-yellow-800",
    EQUITY: "bg-purple-100 text-purple-800",
    REVENUE: "bg-green-100 text-green-800",
    EXPENSE: "bg-red-100 text-red-800",
  }
  return colors[type] || "bg-gray-100 text-gray-800"
}

export function getStatusColor(status: string): string {
  const colors: Record<string, string> = {
    DRAFT: "bg-gray-100 text-gray-800",
    PENDING: "bg-yellow-100 text-yellow-800",
    APPROVED: "bg-blue-100 text-blue-800",
    POSTED: "bg-green-100 text-green-800",
    VOID: "bg-red-100 text-red-800",
    PAID: "bg-green-100 text-green-800",
    OVERDUE: "bg-red-100 text-red-800",
    CANCELLED: "bg-gray-100 text-gray-800",
  }
  return colors[status] || "bg-gray-100 text-gray-800"
}

export { stripTags } from "@weldsuite/text"
