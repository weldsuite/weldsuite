import { useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { InlineSpinner } from '@weldsuite/ui/components/page-loader';
import { ListSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { SearchInput } from '@weldsuite/ui/components/search-input';
import { Button } from '@weldsuite/ui/components/button';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { Label } from '@weldsuite/ui/components/label';
import { Badge } from '@weldsuite/ui/components/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@weldsuite/ui/components/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@weldsuite/ui/components/select';
import { ArrowLeft, CheckCircle2, ClipboardCheck, Landmark, PanelRightOpen, XCircle } from 'lucide-react';
import { usePermissions } from '@weldsuite/permissions/react';
import { useObjectPanel, useObjectPanelUrlSync } from '@/components/object-panel';
import { useAccountingAccounts } from '@/hooks/queries/use-accounting-queries';
import { useDebounce } from '@/hooks/use-debounce';
import {
  useBankAccounts,
  useBankLine,
  useBankLineSuggestions,
  useInfiniteBankLines,
  useMatchBankLineToDeposit,
  useMatchBankLineToPayment,
} from '@/hooks/queries/use-weldbooks-banking-queries';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { accountingApi, type Account } from '@/lib/api/domains/weldbooks';
import type { BankLine, MatchSuggestion } from '@/lib/api/domains/weldbooks-banking';
import { useI18n } from '@/lib/i18n/provider';
import { useWeldbooksFormat } from '@/lib/weldbooks/use-weldbooks-format';
import { useCurrentJurisdiction } from '@/lib/weldbooks/use-jurisdiction';
import { isUsJurisdictionCode } from '@/lib/weldbooks/us-entity';
import { CategorizeBankTransactionPanel } from '@/components/accounting/categorize-bank-transaction-panel';
import { isFeatureAvailable } from '@/lib/edition';
import { AddBankAccountButton } from '../components/add-bank-account-button';
import { BankAccountOption } from '../components/bank-account-option';
import { MatchDocumentsPanel } from '../components/match-documents-panel';
import { SuggestionList } from '../components/suggestion-list';

/** "2 of 5 reconciled", or just the count when the server didn't send the lines it tried. */
function autoReconcileSummary(
  tbp: { autoReconciledOfTotal: string; autoReconciledCount: string },
  result: { reconciledCount?: number; results?: unknown[] } | undefined,
): string {
  const count = String(result?.reconciledCount ?? 0);
  return result?.results
    ? tbp.autoReconciledOfTotal.replace('{count}', count).replace('{total}', String(result.results.length))
    : tbp.autoReconciledCount.replace('{count}', count);
}

/** One unreconciled line in the list; the selected one is marked. */
function ReconcileLineButton({
  txn,
  selected,
  unknownLabel,
  amountLabel,
  dateLabel,
  checkNumberLabel,
  sourceLabel,
  onSelect,
}: {
  txn: BankLine;
  selected: boolean;
  unknownLabel: string;
  amountLabel: string;
  dateLabel: string;
  checkNumberLabel: string | null;
  sourceLabel: string | null;
  onSelect: () => void;
}) {
  // Without a counterparty the description is what tells lines apart.
  const title = txn.counterpartyName || txn.description || unknownLabel;
  const subtitle = txn.counterpartyName ? txn.description : null;
  return (
    <button
      type="button"
      aria-pressed={selected}
      data-testid={`reconcile-line-${txn.id}`}
      className={`block w-full text-left p-3 border-b border-l-4 cursor-pointer ${
        selected ? 'border-l-primary bg-primary/10' : 'border-l-transparent hover:bg-muted/50'
      }`}
      onClick={onSelect}
    >
      <span className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-sm font-medium">{title}</span>
        <span className={`text-sm font-semibold ${Number(txn.amount) >= 0 ? 'text-green-600' : 'text-red-600'}`}>
          {amountLabel}
        </span>
      </span>
      <span className="flex items-center justify-between mt-1 gap-2">
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{subtitle}</span>
        <span className="shrink-0 text-xs tabular-nums">{dateLabel}</span>
      </span>
      {checkNumberLabel || sourceLabel ? (
        <span className="mt-1 flex flex-wrap items-center gap-1.5">
          {checkNumberLabel ? <Badge variant="outline">{checkNumberLabel}</Badge> : null}
          {sourceLabel ? <Badge variant="secondary">{sourceLabel}</Badge> : null}
        </span>
      ) : null}
    </button>
  );
}

type SuggestionListProps = ComponentProps<typeof SuggestionList>;

/** The right-hand side: match suggestions for the selected line, the categorize box and the exclude button. */
function MatchSuggestionsCard({
  selectedTxnId,
  suggestions,
  formatAmount,
  matching,
  readOnly,
  onMatch,
  matchError,
  ledgerAccounts,
  moneyOut,
  categorizing,
  categorizeError,
  onCategorize,
  excludePending,
  onExclude,
  onOpenDetails,
  matchDocuments,
}: Readonly<{
  /** Searching any open document and matching several at once, where the edition offers it. */
  matchDocuments?: ReactNode;
  selectedTxnId: string | null;
  suggestions: SuggestionListProps['suggestions'];
  formatAmount: SuggestionListProps['formatAmount'];
  matching: boolean;
  readOnly: boolean;
  onMatch: SuggestionListProps['onMatch'];
  matchError: Error | null;
  ledgerAccounts: Account[];
  moneyOut: boolean;
  categorizing: boolean;
  categorizeError: string | null;
  onCategorize: (categoryAccountId: string) => void;
  excludePending: boolean;
  onExclude: () => void;
  /** Opens the selected line's panel, to see everything it is connected to. */
  onOpenDetails: () => void;
}>) {
  const { t } = useI18n();
  const tbp = t.accounting.bankingPages;
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
        <CardTitle className="text-base">
          {selectedTxnId ? tbp.matchSuggestions : tbp.selectTransaction}
        </CardTitle>
        {selectedTxnId ? (
          <Button variant="outline" size="sm" onClick={onOpenDetails} data-testid="open-line-details">
            <PanelRightOpen className="mr-1 h-4 w-4" />
            {t.accounting.bankTransactionPanel.actions.openDetails}
          </Button>
        ) : null}
      </CardHeader>
      <CardContent>
        {!selectedTxnId ? (
          <p className="text-sm text-muted-foreground">
            {tbp.clickToSeeSuggestions}
          </p>
        ) : (
          <div className="space-y-3">
            {suggestions.length === 0 ? (
              <p className="text-sm text-muted-foreground">{tbp.noMatchesFound}</p>
            ) : (
              <SuggestionList
                suggestions={suggestions}
                formatAmount={formatAmount}
                pending={matching}
                readOnly={readOnly}
                onMatch={onMatch}
              />
            )}
            {matchError ? (
              <p className="text-sm text-destructive" role="alert" data-testid="match-error">{matchError.message}</p>
            ) : null}
            {matchDocuments}
            <CategorizeBankTransactionPanel
              key={selectedTxnId}
              accounts={ledgerAccounts}
              includeLiabilities={moneyOut}
              pending={categorizing}
              errorMessage={categorizeError}
              labels={{
                title: moneyOut ? tbp.categorizeTitleOut : tbp.categorizeTitle,
                hint: moneyOut ? tbp.categorizeHintOut : tbp.categorizeHint,
                accountLabel: tbp.categorizeAccountLabel,
                accountPlaceholder: tbp.categorizeAccountPlaceholder,
                button: tbp.categorizeButton,
                examples: moneyOut ? tbp.categorizeExamplesOut : tbp.categorizeExamples,
              }}
              onCategorize={onCategorize}
            />
            <Button
              variant="outline"
              size="sm"
              onClick={onExclude}
              disabled={excludePending || readOnly}
            >
              <XCircle className="h-4 w-4 mr-1" />
              {tbp.excludeTransaction}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** The mutations of the page, and the errors they leave to show. */
function useReconcileActions(
  selectedAccountId: string,
  selectedTxnId: string | null,
  setSelectedTxnId: (id: string | null) => void,
) {
  const qc = useQueryClient();
  const reconcileMutation = useMutation({
    mutationFn: ({ txnId, data }: { txnId: string; data: Record<string, unknown> }) =>
      accountingApi.reconcileTransaction(txnId, data),
    onSuccess: () => {
      setSelectedTxnId(null);
      qc.invalidateQueries({ queryKey: ['accounting', 'bank-transactions'] });
      qc.invalidateQueries({ queryKey: ['accounting', 'journal-entries'] });
      qc.invalidateQueries({ queryKey: ['accounting', 'accounts'] });
    },
  });
  const matchPayment = useMatchBankLineToPayment();
  const matchDeposit = useMatchBankLineToDeposit();

  const excludeMutation = useMutation({
    mutationFn: (txnId: string) => accountingApi.excludeTransaction(txnId),
    onSuccess: () => {
      setSelectedTxnId(null);
      qc.invalidateQueries({ queryKey: ['accounting', 'bank-transactions'] });
    },
  });

  const autoReconcileMutation = useMutation({
    mutationFn: () => accountingApi.autoReconcile(selectedAccountId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['accounting', 'bank-transactions'] });
      qc.invalidateQueries({ queryKey: ['accounting', 'journal-entries'] });
      qc.invalidateQueries({ queryKey: ['accounting', 'reconciliation-rules'] });
    },
  });

  const matching = reconcileMutation.isPending || matchPayment.isPending || matchDeposit.isPending;
  // A refused categorize is shown in the categorize box, every other refusal under the suggestions: never both.
  const categorizeFailed = reconcileMutation.variables?.data?.categoryAccountId !== undefined;
  const categorizeError = categorizeFailed ? ((reconcileMutation.error as Error | null)?.message ?? null) : null;
  const matchError = (
    (categorizeFailed ? null : reconcileMutation.error) ??
    matchPayment.error ??
    matchDeposit.error
  ) as Error | null;

  const handleMatch = (s: MatchSuggestion) => {
    if (!selectedTxnId) return;
    if (s.type === 'payment') {
      matchPayment.mutate({ lineId: selectedTxnId, paymentId: s.id }, { onSuccess: () => setSelectedTxnId(null) });
    } else if (s.type === 'deposit') {
      matchDeposit.mutate({ lineId: selectedTxnId, depositId: s.id }, { onSuccess: () => setSelectedTxnId(null) });
    } else if (s.type === 'rule') {
      // The server applies the rule's account, tax rate and contact, as auto-reconcile does, and counts the match.
      reconcileMutation.mutate({ txnId: selectedTxnId, data: { type: 'manual', ruleId: s.id } });
    } else {
      reconcileMutation.mutate({ txnId: selectedTxnId, data: { type: s.type, entityId: s.id } });
    }
  };

  return { reconcileMutation, excludeMutation, autoReconcileMutation, matching, categorizeError, matchError, handleMatch };
}

/** The unreconciled lines: loading, empty, or the list with Load more. */
function TransactionList({
  transactions,
  isLoading,
  search,
  selectedTxnId,
  onSelect,
  totalCount,
  currency,
  linesQuery,
}: Readonly<{
  transactions: BankLine[];
  isLoading: boolean;
  search: string;
  selectedTxnId: string | null;
  onSelect: (id: string) => void;
  totalCount: number;
  currency: string | null | undefined;
  linesQuery: Pick<ReturnType<typeof useInfiniteBankLines>, 'hasNextPage' | 'isFetchingNextPage' | 'fetchNextPage'>;
}>) {
  const { t } = useI18n();
  const tbp = t.accounting.bankingPages;
  const tsl = t.accounting.statusLabels;
  const tl = t.weldbooksUs.banking.lines;
  const { formatMoney: fmt, formatDate } = useWeldbooksFormat();
  let transactionList: ReactNode;
  if (isLoading) {
    transactionList = <ListSkeleton rows={6} avatar={false} lines={2} />;
  } else if (transactions.length === 0) {
    transactionList = (
      <p className="p-4 text-sm text-muted-foreground">
        {search ? t.accounting.bankReconcileList.noSearchResults : tbp.allReconciled}
      </p>
    );
  } else {
    transactionList = (
      <div className="max-h-[60vh] overflow-y-auto" data-testid="reconcile-lines">
        {transactions.map((txn) => (
          <ReconcileLineButton
            key={txn.id}
            txn={txn}
            selected={selectedTxnId === txn.id}
            unknownLabel={tsl.counterpartyUnknown}
            amountLabel={fmt(txn.amount, currency)}
            dateLabel={formatDate(txn.date)}
            checkNumberLabel={txn.checkNumber ? tl.checkNumberBadge.replace('{number}', txn.checkNumber) : null}
            sourceLabel={txn.source ? tl.sources[txn.source] : null}
            onSelect={() => onSelect(txn.id)}
          />
        ))}
        {linesQuery.hasNextPage ? (
          <div className="flex flex-col items-center gap-1 p-3">
            <p className="text-xs text-muted-foreground" role="status">
              {t.accounting.bankReconcileList.shownOfTotal
                .replace('{shown}', String(transactions.length))
                .replace('{total}', String(totalCount))}
            </p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void linesQuery.fetchNextPage()}
              disabled={linesQuery.isFetchingNextPage}
              data-testid="reconcile-load-more"
            >
              {linesQuery.isFetchingNextPage ? <InlineSpinner className="mr-1" /> : null}
              {t.accounting.bankReconcileList.loadMore}
            </Button>
          </div>
        ) : null}
      </div>
    );
  }
  return transactionList;
}

export default function BankReconciliationPage() {
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as { accountId?: string; lineId?: string };
  const { data: bankAccountsData, isSuccess: accountsLoaded } = useBankAccounts();
  const bankAccounts = bankAccountsData?.data ?? [];
  const [selectedAccountId, setSelectedAccountId] = useState(search.accountId ?? '');

  // Nothing to choose with a single bank account.
  const onlyAccountId = bankAccounts.length === 1 ? bankAccounts[0].id : '';
  useEffect(() => {
    if (!selectedAccountId && onlyAccountId) setSelectedAccountId(onlyAccountId);
  }, [selectedAccountId, onlyAccountId]);
  // `?lineId=` comes from the bank transaction panel's Match: that line is selected on arrival.
  const [selectedTxnId, setSelectedTxnId] = useState<string | null>(search.lineId ?? null);
  const [lineSearch, setLineSearch] = useState('');
  const debouncedSearch = useDebounce(lineSearch.trim(), 300);
  // Lines open in the shared panel, synced to `?stack=`.
  const { open: openPanel } = useObjectPanel();
  useObjectPanelUrlSync('/weldbooks/banking/reconciliation');
  const { t } = useI18n();
  const tbp = t.accounting.bankingPages;
  const tr = t.weldbooksUs.banking.reconciliationPage;
  const { can } = usePermissions();
  const { code: jurisdictionCode } = useCurrentJurisdiction();
  const isUs = isUsJurisdictionCode(jurisdictionCode);
  const bankLinks = isFeatureAvailable('books-bank-links');
  const { formatMoney: fmt, currency: entityCurrency } = useWeldbooksFormat();

  // Every unreconciled line, page by page; the count is the server's total, not what has loaded.
  const linesQuery = useInfiniteBankLines(
    selectedAccountId
      ? { bankAccountId: selectedAccountId, status: 'unreconciled', search: debouncedSearch || undefined }
      : undefined,
  );
  const isLoading = linesQuery.isLoading;
  const { data: accountsData } = useAccountingAccounts();
  const ledgerAccounts = (accountsData?.data ?? []) as Account[];
  const transactions = linesQuery.data?.lines ?? [];
  const totalCount = linesQuery.data?.totalCount ?? 0;

  // Suggestions for the selected bank line
  const { data: suggestions = [] } = useBankLineSuggestions(selectedTxnId);
  const selectedAccount = bankAccounts.find((ba) => ba.id === selectedAccountId);
  // Money out is not a customer payment: the categorize box speaks of bank fees and tax, not of invoices.
  // The selected line may not be among the loaded pages (a link from its panel): read it by id.
  const listedTxn = transactions.find((txn) => txn.id === selectedTxnId);
  const { data: fetchedTxn } = useBankLine(selectedTxnId && !listedTxn ? selectedTxnId : undefined);
  const selectedTxn = listedTxn ?? fetchedTxn;
  useEffect(() => {
    if (!selectedAccountId && fetchedTxn) setSelectedAccountId(fetchedTxn.bankAccountId);
  }, [selectedAccountId, fetchedTxn]);
  const moneyOut = selectedTxn ? Number(selectedTxn.amount) < 0 : false;
  const displayCurrency = selectedAccount?.currency || entityCurrency;

  const {
    reconcileMutation,
    excludeMutation,
    autoReconcileMutation,
    matching,
    categorizeError,
    matchError,
    handleMatch,
  } = useReconcileActions(selectedAccountId, selectedTxnId, setSelectedTxnId);

  return (
    <div className="p-6 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="sm" onClick={() => navigate({ to: '/weldbooks/banking' })} aria-label={tbp.backToAccounts}>
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <h1 className="text-2xl font-semibold">{tbp.reconciliationTitle}</h1>
        </div>
        <div className="flex items-center gap-2">
          {isUs ? (
            <Button variant="outline" size="sm" asChild>
              <Link to="/weldbooks/banking/statements" search={selectedAccountId ? { accountId: selectedAccountId } : {}}>
                <ClipboardCheck className="h-4 w-4" />
                {tr.reconcileStatement}
              </Link>
            </Button>
          ) : null}
          {selectedAccountId && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => autoReconcileMutation.mutate()}
              disabled={autoReconcileMutation.isPending || !can('banking:update')}
            >
              {autoReconcileMutation.isPending ? tbp.running : tbp.autoReconcileAll}
            </Button>
          )}
        </div>
      </div>

      {accountsLoaded && bankAccounts.length === 0 ? (
        <EmptyState
          icon={Landmark}
          title={t.weldbooksConnected.processing.noAccounts}
          action={<AddBankAccountButton />}
        />
      ) : (
        <div className="space-y-2">
          <Label htmlFor="reconcile-account">{t.weldbooksConnected.processing.accountLabel}</Label>
          <Select value={selectedAccountId} onValueChange={(v) => { setSelectedAccountId(v); setSelectedTxnId(null); }}>
            <SelectTrigger id="reconcile-account" className="w-full sm:w-[28rem] sm:max-w-full">
              <SelectValue placeholder={tbp.selectBankAccount} />
            </SelectTrigger>
            <SelectContent>
              {bankAccounts.map((ba) => (
                <SelectItem key={ba.id} value={ba.id}>
                  <BankAccountOption account={ba} />
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      {autoReconcileMutation.isSuccess && (
        <div className="text-sm text-green-600 flex items-center gap-1">
          <CheckCircle2 className="h-4 w-4" />
          {autoReconcileSummary(tbp, autoReconcileMutation.data?.data)}
        </div>
      )}

      {selectedAccountId && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Left: Unreconciled transactions */}
          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                {tbp.unreconciledTransactions.replace('{count}', String(totalCount))}
              </CardTitle>
              <SearchInput
                type="search"
                aria-label={t.accounting.bankReconcileList.searchLabel}
                placeholder={t.accounting.bankReconcileList.searchPlaceholder}
                value={lineSearch}
                onChange={(event) => setLineSearch(event.target.value)}
                autoComplete="off"
                className="mt-2"
              />
            </CardHeader>
            <CardContent className="p-0">
              <TransactionList
                transactions={transactions}
                isLoading={isLoading}
                search={debouncedSearch}
                selectedTxnId={selectedTxnId}
                onSelect={setSelectedTxnId}
                totalCount={totalCount}
                currency={displayCurrency}
                linesQuery={linesQuery}
              />
            </CardContent>
          </Card>

          <MatchSuggestionsCard
            selectedTxnId={selectedTxnId}
            suggestions={suggestions}
            formatAmount={(amount) => fmt(amount, displayCurrency)}
            matching={matching}
            readOnly={!can('banking:update')}
            onMatch={handleMatch}
            matchError={matchError}
            ledgerAccounts={ledgerAccounts}
            moneyOut={moneyOut}
            categorizing={reconcileMutation.isPending}
            categorizeError={categorizeError}
            onCategorize={(categoryAccountId) => {
              if (selectedTxnId) reconcileMutation.mutate({ txnId: selectedTxnId, data: { type: 'manual', categoryAccountId } });
            }}
            excludePending={excludeMutation.isPending}
            onExclude={() => {
              if (selectedTxnId) excludeMutation.mutate(selectedTxnId);
            }}
            onOpenDetails={() => {
              if (selectedTxnId) openPanel({ type: 'bank_transaction', id: selectedTxnId });
            }}
            matchDocuments={
              bankLinks && selectedTxn ? (
                <MatchDocumentsPanel
                  key={selectedTxn.id}
                  lineId={selectedTxn.id}
                  lineAmount={selectedTxn.amount}
                  currency={displayCurrency}
                  ledgerAccounts={ledgerAccounts}
                  readOnly={!can('banking:update')}
                  onMatched={() => setSelectedTxnId(null)}
                />
              ) : null
            }
          />
        </div>
      )}
    </div>
  );
}
