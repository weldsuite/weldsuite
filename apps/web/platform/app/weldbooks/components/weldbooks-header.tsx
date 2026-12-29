import { usePathname, useSearchParams } from '@/lib/router';
import { BreadcrumbHeader, type BreadcrumbSegment } from '@/components/breadcrumb-header';
import { useI18n } from '@/lib/i18n/provider';
import { useCurrentJurisdiction } from '@/lib/weldbooks/use-jurisdiction';
import { isSupplierContactForm } from '../hooks/use-weldbooks-sidebar-items';

interface WeldbooksHeaderProps {
  onWeldAgentToggle?: (isOpen: boolean) => void;
  onCalendarToggle?: (isOpen: boolean) => void;
  onNotificationsToggle?: (isOpen: boolean) => void;
}

/** Parts of an address that are no page of their own: their crumb is text, not a link. */
const PATHS_WITHOUT_PAGE = new Set(['/weldbooks/purchases', '/weldbooks/time']);

function isIdLike(segment: string): boolean {
  return (
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(segment) ||
    /^[a-z]{1,5}_[a-z0-9]+$/i.test(segment) ||
    /^\d+$/.test(segment)
  );
}

export function WeldbooksHeader({
  onWeldAgentToggle,
  onCalendarToggle,
  onNotificationsToggle,
}: Readonly<WeldbooksHeaderProps>) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { t } = useI18n();
  const th = t.accounting.header;
  const nav = t.navigation.moduleSidebar.weldbooks;
  const { terminology } = useCurrentJurisdiction();

  // Map URL segments to translated labels. A page of the menu has the menu's name (`nav`), so the
  // trail and the menu never call one page two things. Anything not in this map falls back
  // to title-casing the URL segment ("aged-receivables" → "Aged receivables").
  const segmentLabels: Record<string, string> = {
    weldbooks: th.weldbooks,
    invoices: nav.invoices,
    'credit-notes': th.creditNotes,
    bills: nav.billsAndReceipts,
    recurring: nav.recurring,
    contacts: nav.contacts,
    accounts: nav.chartOfAccounts,
    journal: nav.journalEntries,
    vat: nav.taxNav[terminology.tax],
    purchases: t.navigation.moduleSidebar.groups.purchases,
    pay: nav.payBills,
    questions: nav.questions,
    'annual-reports': nav.annualReports,
    quotes: nav.quotes,
    'eu-kor': t.weldbooksNl.euKor.statement.open,
    oss: t.weldbooksNl.oss.open,
    banking: th.banking,
    transactions: th.transactions,
    reconciliation: th.reconciliation,
    rules: nav.rules,
    import: th.import,
    documents: nav.inbox,
    customers: th.customers,
    suppliers: th.suppliers,
    entities: th.entities,
    reports: th.reports,
    'profit-loss': nav.profitLoss,
    'balance-sheet': nav.balanceSheet,
    'trial-balance': nav.trialBalance,
    'aged-receivables': nav.agedReceivables,
    'aged-payables': nav.agedPayables,
    'cash-flow': nav.cashFlow,
    'general-ledger': nav.generalLedger,
    settings: th.settings,
    dashboard: nav.overview,
    add: th.add,
    edit: th.edit,
    new: th.new,
    'sales-tax': nav.salesTaxCenter,
    agencies: th.agencies,
    certificates: th.certificates,
    nexus: th.nexus,
    returns: th.returns,
    'tax-calendar': nav.taxCalendar,
    'form-1099': th.form1099,
    filings: th.filings,
    'payment-runs': nav.paymentRuns,
    checks: th.checks,
    'check-register': th.checkRegister,
    'positive-pay': th.positivePay,
    deposits: nav.deposits,
    statements: th.statements,
    report: th.report,
    feeds: nav.bankFeeds,
    'fixed-assets': nav.fixedAssets,
    depreciation: th.depreciation,
    'tax-depreciation': th.taxDepreciation,
    payroll: nav.payroll,
    connections: th.connections,
    'fiscal-periods': nav.fiscalPeriods,
    'tax-worksheet': nav.taxWorksheet,
    'tax-lines': th.taxLines,
    dimensions: nav.dimensions,
    'received-nfe': nav.receivedNfe,
    'to-process': t.weldbooksConnected.todo.title,
    today: t.weldbooksAssistant.menu.today,
    done: t.weldbooksAssistant.menu.done,
    process: t.weldbooksConnected.processing.tabs.toProcess,
    builder: th.builder,
    'invoice-templates': th.invoiceTemplates,
    callback: th.callback,
  };

  function labelFor(segment: string): string {
    if (segmentLabels[segment]) return segmentLabels[segment];
    // Title-case, replace dashes with spaces
    return segment
      .replace(/-/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase());
  }

  /** "Questions" under Today are the assistant's, not the accountant's list of the same address part. */
  function pageLabel(parts: readonly string[], index: number, isId: boolean): string {
    if (parts[index - 1] === 'today' && parts[index] === 'questions') return t.weldbooksAssistant.menu.questions;
    return labelFor(isId ? (parts[index - 1] ?? parts[index]) : parts[index]);
  }

  // Build breadcrumbs from the URL — same pattern as CommerceHeader.
  const segments: BreadcrumbSegment[] = [
    { label: th.weldbooks, href: '/weldbooks' },
  ];

  const parts = pathname.split('/').filter(Boolean);
  // The new-supplier form is the customers route with `?role=supplier`: its trail is Suppliers › New.
  if (isSupplierContactForm(pathname, searchParams.get('role'))) parts[1] = 'suppliers';
  // parts[0] === 'weldbooks'; start from index 1
  for (let i = 1; i < parts.length; i++) {
    const part = parts[i];
    const href = '/' + parts.slice(0, i + 1).join('/');
    const isLast = i === parts.length - 1;
    const isId = isIdLike(part);

    // Skip an ID segment entirely if it's followed by more segments (e.g. the
    // entity id in /weldbooks/banking/ba_abc/transactions) — keep only the
    // human-readable segment names in the trail.
    if (isId && !isLast) continue;

    const label = pageLabel(parts, i, isId);

    if (isLast || isId || PATHS_WITHOUT_PAGE.has(href)) {
      segments.push({ label: isId ? th.detail : label });
    } else {
      segments.push({ label, href });
    }
  }

  return (
    <BreadcrumbHeader
      segments={segments}
      onWeldAgentToggle={onWeldAgentToggle}
      onCalendarToggle={onCalendarToggle}
      onNotificationsToggle={onNotificationsToggle}
      moduleKey="weldbooks"
    />
  );
}
