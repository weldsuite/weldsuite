import { usePathname, useSearchParams } from '@/lib/router';
import { BreadcrumbHeader, type BreadcrumbSegment } from '@/components/breadcrumb-header';
import { useI18n } from '@/lib/i18n/provider';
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

  // Map URL segments to translated labels. Anything not in this map falls back
  // to title-casing the URL segment ("aged-receivables" → "Aged receivables").
  const segmentLabels: Record<string, string> = {
    weldbooks: th.weldbooks,
    invoices: th.invoices,
    'credit-notes': th.creditNotes,
    bills: th.bills,
    recurring: th.recurring,
    contacts: th.contacts,
    accounts: th.accounts,
    journal: th.journal,
    vat: th.vat,
    'eu-kor': t.weldbooksNl.euKor.statement.open,
    oss: t.weldbooksNl.oss.open,
    banking: th.banking,
    transactions: th.transactions,
    reconciliation: th.reconciliation,
    rules: th.rules,
    import: th.import,
    documents: th.documents,
    customers: th.customers,
    suppliers: th.suppliers,
    entities: th.entities,
    reports: th.reports,
    'profit-loss': th.profitLoss,
    'balance-sheet': th.balanceSheet,
    'trial-balance': th.trialBalance,
    'aged-receivables': th.agedReceivables,
    'aged-payables': th.agedPayables,
    'cash-flow': th.cashFlow,
    'general-ledger': th.generalLedger,
    settings: th.settings,
    dashboard: th.dashboard,
    add: th.add,
    edit: th.edit,
    new: th.new,
    'sales-tax': th.salesTax,
    agencies: th.agencies,
    certificates: th.certificates,
    nexus: th.nexus,
    returns: th.returns,
    'tax-calendar': th.taxCalendar,
    'form-1099': th.form1099,
    filings: th.filings,
    'payment-runs': th.paymentRuns,
    checks: th.checks,
    'check-register': th.checkRegister,
    'positive-pay': th.positivePay,
    deposits: th.deposits,
    statements: th.statements,
    report: th.report,
    feeds: th.feeds,
    'fixed-assets': th.fixedAssets,
    depreciation: th.depreciation,
    'tax-depreciation': th.taxDepreciation,
    payroll: th.payroll,
    connections: th.connections,
    'fiscal-periods': th.fiscalPeriods,
    'tax-worksheet': th.taxWorksheet,
    'tax-lines': th.taxLines,
    dimensions: th.dimensions,
    'received-nfe': t.navigation.moduleSidebar.weldbooks.receivedNfe,
    'to-process': t.weldbooksConnected.todo.title,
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

    const label = isId ? labelFor(parts[i - 1] ?? part) : labelFor(part);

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
