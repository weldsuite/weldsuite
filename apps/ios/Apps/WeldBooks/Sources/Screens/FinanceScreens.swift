import SwiftUI
import UIKit
import WeldCore
import WeldUI

// Banking, reconciliation, reports and VAT returns (Android `ui/FinanceScreens.kt`).

/// A US bank account type in words, or the code itself.
private func bankAccountTypeLabel(_ type: String) -> String {
    switch type {
    case "checking": return BooksStrings.bankAccountTypesChecking
    case "savings": return BooksStrings.bankAccountTypesSavings
    case "credit_card": return BooksStrings.bankAccountTypesCreditCard
    case "money_market": return BooksStrings.bankAccountTypesMoneyMarket
    case "line_of_credit": return BooksStrings.bankAccountTypesLineOfCredit
    default: return type
    }
}

/// "Chase · Checking ••••1234", else the IBAN or the bank's name.
private func bankSubtitle(_ account: BankAccount) -> String? {
    Payments.accountSubtitle(account, typeLabel: bankAccountTypeLabel)
}

// MARK: - Bank accounts

/// Balances across every bank account; a total only when they share a currency.
struct BankAccountsView: View {
    @Environment(Books.self) private var books
    @State private var loaded = Loaded<[BankAccount]>()

    init() {}

    var body: some View {
        LoadedContent(loaded, loadError: BooksStrings.bankLoadError) {
            try await books.store.bankAccounts()
        } content: { accounts in
            FinanceBankAccountsList(accounts: accounts)
        }
        .realtimeRefresh(books.env, topics: BooksTopics.banking) { await loaded.load() }
        .navigationTitle(BooksStrings.bankTitle)
    }
}

private struct FinanceBankAccountsList: View {
    let accounts: [BankAccount]

    @Environment(Books.self) private var books

    /// The sum of the balances, when every account is in the same currency.
    private var total: String? {
        guard let first = accounts.first, accounts.allSatisfy({ $0.currency == first.currency }) else { return nil }
        let sum = accounts.reduce(Decimal(0)) { $0 + $1.balance }
        return books.money(sum, currency: first.currency)
    }

    var body: some View {
        List {
            if let total {
                AmountHeader(label: BooksStrings.bankTotalBalance, amount: total, tag: "bank-total")
                    .messageRow()
            }
            ForEach(accounts) { account in
                NavigationLink(value: Route.bankAccount(id: account.id)) {
                    RecordRow(
                        title: account.name,
                        subtitle: bankSubtitle(account),
                        amount: books.money(account.balance, currency: account.currency),
                        amountColor: account.balance < 0 ? Tokens.Status.danger : nil
                    ) { BankMark(account: account) }
                }
                .navigationLinkIndicatorVisibility(.hidden)
                .platformRow(last: account.id == accounts.last?.id)
                .tagged("bank-account-row")
            }
        }
        .platformList()
        .overlay {
            if accounts.isEmpty {
                BooksEmptyState(icon: "lucide-landmark", title: BooksStrings.bankEmptyTitle, description: BooksStrings.bankEmptyDescription)
            }
        }
        .tagged("bank-accounts")
    }

}

/// An account's tile: a bank, or a piggy bank for savings, in the bank's colour.
private struct BankMark: View {
    let account: BankAccount
    var size: CGFloat = IconTile.side

    var body: some View {
        let savings = account.accountType == "savings" || account.name.containsMatch("spaar|saving|sparkonto|epargne|ahorro", ignoringCase: true)
        SoftTile(
            icon: savings ? "lucide-piggy-bank" : "lucide-landmark",
            color: PlatformColors.avatarHex(account.bankName ?? account.name), size: size
        )
    }
}

private struct FinanceBankPage {
    var account: BankAccount
    var transactions: [BankTransaction]
}

/// One bank account: its balance and the 50 latest transactions, filtered by status.
struct BankAccountView: View {
    let id: String

    @Environment(Books.self) private var books
    @State private var loaded = Loaded<FinanceBankPage>()
    @State private var filter = "all"

    init(id: String) {
        self.id = id
    }

    var body: some View {
        let account = loaded.data?.account
        LoadedContent(loaded, loadError: BooksStrings.bankDetailLoadError, id: id) {
            let result = try await books.store.bankAccount(id: id)
            return FinanceBankPage(account: result.account, transactions: result.transactions)
        } content: { page in
            FinanceBankAccountDetail(account: page.account, transactions: page.transactions, filter: filter)
        }
        .realtimeRefresh(books.env, topics: BooksTopics.banking) { await loaded.load() }
        .navigationTitle("")
        .toolbarRole(.editor)
        .toolbar {
            if let account {
                RecordIdentityItem(name: account.name, tag: "bank-account-name", placement: .principal) { BankMark(account: account, size: 30) }
                ToolbarItem(placement: .topBarTrailing) {
                    FilterMenu(choices: [Choice("all", BooksStrings.commonAll)] + transactionGroups, selected: $filter)
                }
            }
        }
    }
}

/// The statuses a bank line is grouped under.
private var transactionGroups: [Choice] {
    [
        Choice("unreconciled", BooksStrings.groupsUnreconciled),
        Choice("reconciled", BooksStrings.groupsReconciled),
        Choice("excluded", BooksStrings.groupsExcluded),
    ]
}

private struct FinanceBankAccountDetail: View {
    let account: BankAccount
    let transactions: [BankTransaction]
    let filter: String

    @Environment(Books.self) private var books

    var body: some View {
        List {
            balance
                .messageRow()
            if transactions.isEmpty {
                BooksEmptyState(
                    icon: "lucide-arrow-left-right",
                    title: BooksStrings.bankDetailEmptyTitle,
                    description: BooksStrings.bankDetailEmptyDescription
                )
                .messageRow()
            }
            // Grouped by status like the platform's transaction list.
            ForEach(transactionGroups.filter { filter == "all" || $0.key == filter }) { group in
                let rows = transactions.filter { transactionGroup($0) == group.key }
                if !rows.isEmpty {
                    Section {
                        ForEach(rows) { line in
                            FinanceTransactionRow(line: line, currency: account.currency)
                                .platformRow(last: line.id == rows.last?.id)
                        }
                    } header: {
                        GroupHeader(label: group.label, count: rows.count)
                            .groupHeaderInsets()
                    }
                }
            }
        }
        .platformList()
        .tagged("bank-account")
    }

    private func transactionGroup(_ line: BankTransaction) -> String {
        line.status == "reconciled" || line.status == "excluded" ? line.status : "unreconciled"
    }

    /// The balance and when it was last imported, then what identifies the account.
    private var balance: some View {
        VStack(alignment: .leading, spacing: 0) {
            AmountHeader(
                label: BooksStrings.bankDetailCurrentBalance,
                amount: books.money(account.balance, currency: account.currency),
                note: account.lastImportDate.map { BooksStrings.bankLastImport(date: books.date($0)) } ?? BooksStrings.bankNeverImported,
                tag: "bank-balance"
            )
            if account.routingNumber != nil || account.accountNumberLast4 != nil {
                FieldList {
                    if let type = account.accountType, Payments.bankAccountTypes.contains(type) {
                        FieldRow(BooksStrings.bankDetailAccountType, bankAccountTypeLabel(type))
                    }
                    if let routing = account.routingNumber {
                        FieldRow(BooksStrings.bankDetailRoutingNumber, routing)
                    }
                    if let number = Payments.masked(account.accountNumberLast4) {
                        FieldRow(BooksStrings.bankDetailAccountNumber, number)
                    }
                }
            } else if let subtitle = bankSubtitle(account) {
                FieldList { FieldRow(BooksStrings.bankDetailAccountNumber, subtitle) }
            }
        }
    }
}

private struct FinanceTransactionRow: View {
    let line: BankTransaction
    let currency: String?

    @Environment(Books.self) private var books

    /// Money in or out as its tile, the description, the counterparty and the
    /// date, the amount (green coming in). Its group says how it stands.
    var body: some View {
        let incoming = line.amount >= 0
        let amountColor: Color? = incoming ? Tones.positive : nil
        RecordRow(
            title: line.description ?? line.counterpartyName ?? BooksStrings.bankDetailTransaction,
            subtitle: line.description != nil ? line.counterpartyName : line.reference,
            meta: books.shortDate(line.date),
            amount: books.money(line.amount, currency: currency),
            amountColor: amountColor,
            tag: "transaction-row"
        ) { DirectionTile(incoming: incoming) }
    }
}

/// Money coming in, or going out.
private struct DirectionTile: View {
    let incoming: Bool

    var body: some View {
        IconTile(
            icon: incoming ? "lucide-arrow-down-left" : "lucide-arrow-up-right",
            color: incoming ? TileColors.green : TileColors.amber
        )
    }
}

// MARK: - Reconciliation

private struct FinanceReconciliationPage {
    var stats: ReconciliationStats
    var lines: [UnmatchedTransaction]
    var hasBankAccount: Bool
}

/// Bank reconciliation: each open line with the invoices and bills it may pay;
/// a tap on one reconciles it. The confidence shows so a weak suggestion reads
/// as a guess.
struct ReconciliationView: View {
    @Environment(Books.self) private var books
    @Environment(Toaster.self) private var toaster
    @State private var loaded = Loaded<FinanceReconciliationPage>()
    @State private var matching: String?

    init() {}

    var body: some View {
        LoadedContent(loaded, loadError: BooksStrings.reconciliationLoadError) {
            let store = books.store
            let stats = try await store.reconciliationStats()
            let lines = try await store.unmatchedTransactions(limit: 20)
            let accounts = try await store.bankAccounts()
            return FinanceReconciliationPage(stats: stats, lines: lines, hasBankAccount: !accounts.isEmpty)
        } content: { page in
            FinanceReconciliationBody(page: page, matching: matching) { line, suggestion in
                match(line, suggestion)
            }
        }
        .realtimeRefresh(books.env, topics: BooksTopics.banking) { await loaded.load() }
        .navigationTitle(BooksStrings.reconciliationTitle)
    }

    private func match(_ line: UnmatchedTransaction, _ suggestion: MatchSuggestion) {
        let store = books.store
        matching = line.id
        Task {
            do {
                try await store.reconcile(transactionId: line.transaction.id, suggestion: suggestion)
                toaster.show(BooksStrings.reconciliationMatched)
                // Drop it here so the list doesn't jump while the counts refresh.
                loaded.update { page in
                    var next = page
                    next.lines.removeAll { $0.id == line.id }
                    next.stats.unmatched = max(next.stats.unmatched - 1, 0)
                    next.stats.matched += 1
                    next.stats.pendingAmount = max(next.stats.pendingAmount - line.transaction.amount.magnitude, 0)
                    return next
                }
            } catch {
                toaster.show(ErrorTexts.describe(error, fallback: BooksStrings.reconciliationMatchFailed))
            }
            matching = nil
        }
    }
}

private struct FinanceReconciliationBody: View {
    let page: FinanceReconciliationPage
    let matching: String?
    let onMatch: (UnmatchedTransaction, MatchSuggestion) -> Void

    @Environment(Books.self) private var books

    var body: some View {
        ScrollView {
            VStack(spacing: 0) {
                // Without a bank account there is nothing to reconcile: "everything reconciled" would be a lie.
                if !page.hasBankAccount {
                    BooksEmptyState(icon: "lucide-landmark", title: BooksStrings.bankEmptyTitle, description: BooksStrings.bankEmptyDescription)
                } else {
                    statsRow
                    if page.lines.isEmpty {
                        BooksEmptyState(
                            icon: "lucide-circle-check",
                            title: BooksStrings.reconciliationEmptyTitle,
                            description: BooksStrings.reconciliationEmptyDescription
                        )
                    }
                    ForEach(page.lines) { line in
                        FinanceUnmatchedLine(line: line, busy: matching == line.id) { suggestion in
                            onMatch(line, suggestion)
                        }
                    }
                }
            }
            .padding(.bottom, Tokens.Spacing.xl)
        }
        .groupedBackground()
        .tagged("reconciliation")
    }

    /// The money still to match, then what is open and what is done.
    private var statsRow: some View {
        VStack(spacing: 0) {
            AmountHeader(label: BooksStrings.reconciliationPending, amount: books.money(page.stats.pendingAmount), tag: "stat-pending")
            SideBySide {
                KpiCard(
                    label: BooksStrings.reconciliationUnmatched, value: String(page.stats.unmatched),
                    icon: "lucide-circle-dot", color: TileColors.amber, tag: "stat-unmatched"
                )
                KpiCard(
                    label: BooksStrings.reconciliationReconciled, value: String(page.stats.matched),
                    icon: "lucide-circle-check", color: TileColors.green, tag: "stat-reconciled"
                )
            }
            .padding(.horizontal, Tokens.Spacing.l)
            .padding(.top, Tokens.Spacing.xs)
            .padding(.bottom, Tokens.Spacing.l)
            if !page.lines.isEmpty { RowLine() }
        }
    }
}

/// An open bank line, and under it what it may have paid: a tap on one reconciles it.
private struct FinanceUnmatchedLine: View {
    let line: UnmatchedTransaction
    let busy: Bool
    let onMatch: (MatchSuggestion) -> Void

    @Environment(Books.self) private var books

    var body: some View {
        let tx = line.transaction
        let incoming = tx.amount >= 0
        VStack(alignment: .leading, spacing: Tokens.Spacing.m) {
            RecordRow(
                title: tx.description ?? tx.counterpartyName ?? BooksStrings.reconciliationTransaction,
                subtitle: line.suggestions.isEmpty ? nil : tx.counterpartyName,
                meta: books.shortDate(tx.date),
                amount: books.money(tx.amount),
                amountColor: incoming ? Tones.positive : nil
            ) { DirectionTile(incoming: incoming) }
            if line.suggestions.isEmpty {
                HintText(BooksStrings.reconciliationNoSuggestions)
            } else {
                VStack(spacing: Tokens.Spacing.s) {
                    ForEach(line.suggestions) { suggestion in
                        suggestionRow(suggestion)
                    }
                }
                .accessibilityElement(children: .contain)
                .accessibilityLabel(BooksStrings.reconciliationSuggestedMatches)
            }
        }
        .padding(.bottom, 5)
        .pageRow(last: false)
        .accessibilityElement(children: .contain)
        .tagged("unmatched-transaction")
    }

    private func suggestionRow(_ suggestion: MatchSuggestion) -> some View {
        let kind = suggestion.type == "invoice" ? BooksStrings.reconciliationInvoice : BooksStrings.reconciliationBill
        let parts: [String?] = [kind, suggestion.number, suggestion.contactName]
        let description = parts.compactMap { $0 }.joined(separator: " · ")
        let percent = Int(suggestion.confidence * 100)
        let tone: Color
        if suggestion.confidence >= 0.8 {
            tone = Tones.green
        } else if suggestion.confidence >= 0.6 {
            tone = Tones.amber
        } else {
            tone = Tones.gray
        }
        let shape = RoundedRectangle(cornerRadius: 12, style: .continuous)
        return Button {
            onMatch(suggestion)
        } label: {
            HStack(spacing: Tokens.Spacing.s) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(suggestion.contactName ?? description)
                        .font(.inter(size: 15, weight: .medium))
                        .foregroundStyle(Tokens.Palette.foreground)
                    Text([kind, suggestion.number, books.money(suggestion.amount)].compactMap { $0 }.joined(separator: " · "))
                        .font(.inter(size: 13))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                }
                .lineLimit(2)
                .frame(maxWidth: .infinity, alignment: .leading)
                StatusBadge("\(percent)%", color: tone)
                LucideIcon(name: "lucide-check", size: 18)
                    .foregroundStyle(Tokens.Palette.foreground)
            }
            .padding(.horizontal, Tokens.Spacing.m)
            .padding(.vertical, 6)
            .frame(minHeight: 56)
            .background(Tokens.Palette.card, in: shape)
            .overlay { shape.strokeBorder(Tokens.Palette.mutedForeground.opacity(0.35), lineWidth: 1) }
            .contentShape(shape)
        }
        .buttonStyle(FormPressStyle())
        .disabled(busy)
        .accessibilityLabel(BooksStrings.reconciliationMatchWith(description: description))
        .tagged("match-suggestion")
    }
}

// MARK: - Reports

private struct FinanceReport: Identifiable {
    let title: String
    let subtitle: String
    let icon: String
    let color: Color
    let route: Route
    let tag: String

    var id: String { tag }
}

/// The reports there are on a phone: profit and loss, and the balance sheet.
struct ReportsView: View {
    init() {}

    private var reports: [FinanceReport] {
        [
            FinanceReport(
                title: BooksStrings.reportsProfitLoss, subtitle: BooksStrings.reportsProfitLossSub,
                icon: "lucide-chart-column", color: TileColors.green, route: .profitLoss, tag: "report-profit-loss"
            ),
            FinanceReport(
                title: BooksStrings.reportsBalanceSheet, subtitle: BooksStrings.reportsBalanceSheetSub,
                icon: "lucide-scale", color: TileColors.violet, route: .balanceSheet, tag: "report-balance-sheet"
            ),
        ]
    }

    var body: some View {
        List {
            ForEach(reports) { report in
                NavigationLink(value: report.route) {
                    RecordRow(title: report.title, subtitle: report.subtitle) { IconTile(icon: report.icon, color: report.color) }
                }
                .platformRow(last: report.id == reports.last?.id)
                .tagged(report.tag)
            }
        }
        .platformList()
        .tagged("reports")
        .navigationTitle(BooksStrings.reportsTitle)
    }
}

/// Profit and loss for this month or this year; the margin is worked out here, 0% without revenue.
struct ProfitLossView: View {
    @Environment(Books.self) private var books
    @State private var period = "month"
    @State private var loaded = Loaded<ProfitLoss>()

    init() {}

    private var range: (from: Day, to: Day) {
        let days = period == "year" ? Days.yearRange() : Days.monthRange()
        return (from: days.0, to: days.1)
    }

    var body: some View {
        let dates = range
        LoadedContent(loaded, loadError: BooksStrings.profitLossLoadError, id: period) {
            try await books.store.profitLoss(from: dates.from.iso, to: dates.to.iso)
        } content: { data in
            FinanceProfitLossBody(data: data, dates: "\(books.date(dates.from.iso)) – \(books.date(dates.to.iso))")
        }
        .groupedBackground()
        .realtimeRefresh(books.env, topics: BooksTopics.reports) { await loaded.load() }
        .navigationTitle(BooksStrings.profitLossTitle)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                FilterMenu(
                    choices: [Choice("month", BooksStrings.profitLossThisMonth), Choice("year", BooksStrings.profitLossThisYear)],
                    selected: $period
                )
            }
        }
    }
}

private struct FinanceProfitLossBody: View {
    let data: ProfitLoss
    /// "1 Dec 2026 – 31 Dec 2026".
    let dates: String

    @Environment(Books.self) private var books

    var body: some View {
        let profitable = data.netProfit >= 0
        let net = profitable ? BooksStrings.profitLossNetProfit : BooksStrings.profitLossNetLoss
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                AmountHeader(
                    label: "\(net) · \(dates)",
                    amount: books.money(data.netProfit),
                    note: BooksStrings.profitLossMargin(percent: "\(books.typed(Amounts.plain(data.margin)))%"),
                    amountColor: profitable ? Tones.positive : Tokens.Status.danger,
                    tag: "net-profit"
                )
                VStack(spacing: 0) {
                    line(BooksStrings.profitLossRevenue, data.revenue, icon: "lucide-arrow-down-left", color: TileColors.green)
                    line(BooksStrings.profitLossExpenses, -data.expenses, icon: "lucide-arrow-up-right", color: TileColors.amber)
                    TotalRow(label: net, amount: books.money(data.netProfit))
                }
                .overlay(alignment: .top) { RowLine() }
                .padding(.top, Tokens.Spacing.s)
            }
            .padding(.bottom, Tokens.Spacing.xl)
        }
        .tagged("profit-loss")
    }

    private func line(_ label: String, _ amount: Decimal, icon: String, color: Color) -> some View {
        RecordRow(title: label, amount: books.money(amount)) { IconTile(icon: icon, color: color) }
            .accessibilityElement(children: .combine)
            .pageRow(last: false)
    }
}

/// The total under a report's rows.
private struct TotalRow: View {
    let label: String
    let amount: String

    var body: some View {
        HStack {
            Text(label)
            Spacer(minLength: Tokens.Spacing.m)
            Text(amount).monospacedDigit()
        }
        .font(.inter(.callout, weight: .semibold))
        .foregroundStyle(Tokens.Palette.foreground)
        .padding(.horizontal, Tokens.Spacing.l)
        .frame(minHeight: 56)
        .accessibilityElement(children: .combine)
    }
}

/// The balance sheet; a difference between assets and liabilities plus equity is flagged, not rounded away.
struct BalanceSheetView: View {
    @Environment(Books.self) private var books
    @State private var loaded = Loaded<BalanceSheet>()

    init() {}

    var body: some View {
        LoadedContent(loaded, loadError: BooksStrings.balanceSheetLoadError) {
            try await books.store.balanceSheet()
        } content: { data in
            FinanceBalanceSheetBody(data: data)
        }
        .realtimeRefresh(books.env, topics: BooksTopics.reports) { await loaded.load() }
        .groupedBackground()
        .navigationTitle(BooksStrings.balanceSheetTitle)
    }
}

private struct FinanceBalanceSheetBody: View {
    let data: BalanceSheet

    @Environment(Books.self) private var books

    var body: some View {
        ScrollView {
            VStack(spacing: 0) {
                AmountHeader(label: BooksStrings.balanceSheetTotalAssets, amount: books.money(data.totalAssets), tag: "total-assets")
                if !data.isBalanced {
                    Banner(
                        BooksStrings.balanceSheetUnbalancedBody(
                            assets: books.money(data.totalAssets),
                            liabilities: books.money(data.totalLiabilitiesAndEquity)
                        ),
                        tone: "warning",
                        title: BooksStrings.balanceSheetUnbalancedTitle
                    )
                }
                FinanceBalanceSection(
                    title: BooksStrings.balanceSheetAssets,
                    totalLabel: BooksStrings.balanceSheetTotalAssetsLabel,
                    rows: data.assets,
                    total: data.totalAssets
                )
                FinanceBalanceSection(
                    title: BooksStrings.balanceSheetLiabilities,
                    totalLabel: BooksStrings.balanceSheetTotalLiabilities,
                    rows: data.liabilities,
                    total: data.totalLiabilities
                )
                FinanceBalanceSection(
                    title: BooksStrings.balanceSheetEquity,
                    totalLabel: BooksStrings.balanceSheetTotalEquity,
                    rows: data.equity,
                    total: data.totalEquity
                )
                TotalRow(label: BooksStrings.balanceSheetLiabilitiesAndEquity, amount: books.money(data.totalLiabilitiesAndEquity))
                    .overlay(alignment: .top) { RowLine() }
                    .padding(.top, Tokens.Spacing.s)
            }
            .padding(.bottom, Tokens.Spacing.xl)
        }
        .groupedBackground()
        .tagged("balance-sheet")
    }
}

private struct FinanceBalanceSection: View {
    let title: String
    let totalLabel: String
    let rows: [BalanceRow]
    let total: Decimal

    @Environment(Books.self) private var books

    var body: some View {
        if !rows.isEmpty || total != 0 {
            GroupHeader(label: title)
            ForEach(rows.indices, id: \.self) { index in
                let row = rows[index]
                RecordRow(title: row.name, subtitle: row.code.nilIfEmpty, amount: books.money(row.balance)) { EmptyView() }
                    .accessibilityElement(children: .combine)
                    .pageRow(last: false)
            }
            TotalRow(label: totalLabel, amount: books.money(total))
                .padding(.bottom, Tokens.Spacing.s)
        }
    }
}

// MARK: - VAT returns

/// The Dutch BTW returns, by year; only where the company's country files one.
struct VatReturnsView: View {
    @Environment(Books.self) private var books

    init() {}

    var body: some View {
        if books.features.vatReturn {
            FinanceVatReturnsList()
        } else {
            FeatureUnavailableView()
        }
    }
}

private struct FinanceVatReturnsList: View {
    @Environment(Books.self) private var books
    @State private var year = "all"
    @State private var loaded = Loaded<[VatReturn]>()

    init() {}

    private var years: [Choice] {
        let thisYear = Days.today().year
        return [Choice("all", BooksStrings.vatAllYears)]
            + [thisYear, thisYear - 1, thisYear - 2].map { Choice(String($0), String($0)) }
    }

    var body: some View {
        LoadedContent(loaded, loadError: BooksStrings.vatLoadError) {
            try await books.store.vatReturns()
        } content: { all in
            FinanceVatReturnRows(returns: all.filter { year == "all" || String($0.year) == year }, year: year == "all" ? nil : year)
        }
        .groupedBackground()
        .realtimeRefresh(books.env, topics: BooksTopics.vat) { await loaded.load() }
        .navigationTitle(BooksStrings.vatTitle)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) { FilterMenu(choices: years, selected: $year) }
        }
    }
}

/// The returns under their years, the latest first.
private struct FinanceVatReturnRows: View {
    let returns: [VatReturn]
    let year: String?

    @Environment(Books.self) private var books

    private var emptyText: String {
        guard let year else { return BooksStrings.vatEmptyAll }
        return BooksStrings.vatEmptyYear(year: year)
    }

    var body: some View {
        let years = Set(returns.map(\.year)).sorted(by: >)
        List {
            ForEach(years, id: \.self) { year in
                let rows = returns.filter { $0.year == year }
                Section {
                    ForEach(rows) { item in
                        NavigationLink(value: Route.vatReturn(id: item.id)) { row(item) }
                            .navigationLinkIndicatorVisibility(.hidden)
                            .platformRow(last: item.id == rows.last?.id)
                            .tagged("vat-return-row")
                    }
                } header: {
                    GroupHeader(label: String(year), count: rows.count)
                        .groupHeaderInsets()
                }
            }
        }
        .platformList()
        .overlay {
            if returns.isEmpty {
                BooksEmptyState(icon: "lucide-percent", title: BooksStrings.vatEmptyTitle, description: emptyText)
            }
        }
        .tagged("vat-returns")
    }

    private func row(_ item: VatReturn) -> some View {
        RecordRow(
            title: item.period,
            subtitle: [item.periodStart, item.periodEnd].compactMap { $0.map { books.shortDate($0) } }.joined(separator: " – "),
            amount: books.money(item.netAmount),
            amountColor: item.netAmount < 0 ? Tones.positive : nil,
            leading: { IconTile(icon: "lucide-percent", color: TileColors.amber) },
            badge: { StatusPill(item.status) }
        )
    }
}

/// One BTW return. Filing is a real submission to the tax office, so it asks first.
struct VatReturnView: View {
    let id: String

    @Environment(Books.self) private var books

    init(id: String) {
        self.id = id
    }

    var body: some View {
        if books.features.vatReturn {
            FinanceVatReturnDetail(id: id)
        } else {
            FeatureUnavailableView()
        }
    }
}

private struct FinanceVatReturnDetail: View {
    let id: String

    @Environment(Books.self) private var books
    @Environment(Toaster.self) private var toaster
    @State private var loaded = Loaded<VatReturn>()
    @State private var confirming = false
    @State private var filing = false

    init(id: String) {
        self.id = id
    }

    var body: some View {
        LoadedContent(loaded, loadError: BooksStrings.vatDetailLoadError, id: id) {
            try await books.store.vatReturn(id: id)
        } content: { item in
            FinanceVatReturnBody(item: item, filing: filing) { confirming = true }
        }
        .realtimeRefresh(books.env, topics: BooksTopics.vat) { await loaded.load() }
        .groupedBackground()
        .navigationTitle("")
        .toolbarRole(.editor)
        .toolbar {
            RecordIdentityItem(name: loaded.data?.period ?? BooksStrings.vatDetailTitle, tag: "vat-period", placement: .principal) {
                IconTile(icon: "lucide-percent", color: TileColors.amber, size: 30)
            }
        }
        .confirmDialog(
            BooksStrings.vatDetailFileTitle,
            isPresented: $confirming,
            message: BooksStrings.vatDetailFileMessage,
            confirm: BooksStrings.vatDetailFileReturn
        ) {
            file()
        }
    }

    private func file() {
        guard let item = loaded.data else { return }
        let store = books.store
        filing = true
        Task {
            do {
                try await store.fileVatReturn(id: item.id)
                toaster.show(BooksStrings.vatDetailFiledSuccess)
                await loaded.load()
            } catch {
                toaster.show(ErrorTexts.describe(error, fallback: BooksStrings.vatDetailFileFailed))
            }
            filing = false
        }
    }
}

/// A box of the Dutch return worth showing on a phone.
private struct FinanceVatBox: Identifiable {
    let key: String
    let label: String

    var id: String { key }
}

private struct FinanceVatReturnBody: View {
    let item: VatReturn
    let filing: Bool
    let onFile: () -> Void

    @Environment(Books.self) private var books

    @State private var tab = "details"

    private var boxes: [FinanceVatBox] {
        let all = [
            FinanceVatBox(key: "r1a", label: BooksStrings.vatDetailR1a),
            FinanceVatBox(key: "r1b", label: BooksStrings.vatDetailR1b),
            FinanceVatBox(key: "r2a", label: BooksStrings.vatDetailR2a),
            FinanceVatBox(key: "r3a", label: BooksStrings.vatDetailR3a),
            FinanceVatBox(key: "r3b", label: BooksStrings.vatDetailR3b),
            FinanceVatBox(key: "r4a", label: BooksStrings.vatDetailR4a),
            FinanceVatBox(key: "r4b", label: BooksStrings.vatDetailR4b),
        ]
        return all.filter { item.boxes[$0.key] != nil }
    }

    private var filedText: String {
        guard let filedAt = item.filedAt else { return BooksStrings.vatDetailFiled }
        return BooksStrings.vatDetailFiledOn(date: books.date(filedAt))
    }

    var body: some View {
        RecordPage(
            tabs: [RecordTab("details", BooksStrings.invoiceDetailDetails, icon: "lucide-chart-no-axes-gantt")]
                + (boxes.isEmpty ? [] : [RecordTab("boxes", BooksStrings.vatDetailRubrieken, icon: "lucide-list", count: boxes.count)]),
            active: $tab, tag: "vat-return"
        ) { key in
            if key == "boxes" { boxRows } else { details }
        } actions: {
            if item.isFileable {
                PinnedActions {
                    ActionButton(BooksStrings.vatDetailFileReturn, look: .main, tag: "file-vat-return", action: onFile)
                        .disabled(filing)
                }
            }
        }
    }

    @ViewBuilder
    private var details: some View {
        let payable = item.netAmount >= 0
        AmountHeader(
            label: payable ? BooksStrings.vatDetailToPay : BooksStrings.vatDetailToReclaim,
            amount: books.money(item.netAmount.magnitude),
            status: item.status,
            note: item.isFiled ? filedText : nil,
            amountColor: payable ? nil : Tones.positive,
            tag: "vat-net"
        )
        FieldList {
            FieldRow(BooksStrings.vatDetailOutputVat, books.money(item.salesTax))
            FieldRow(BooksStrings.vatDetailInputVat, books.money(item.purchaseTax))
            FieldRow(payable ? BooksStrings.vatDetailPayable : BooksStrings.vatDetailReclaimable, books.money(item.netAmount.magnitude))
            if let start = item.periodStart { FieldRow(BooksStrings.vatDetailFrom, books.date(start)) }
            if let end = item.periodEnd { FieldRow(BooksStrings.vatDetailTo, books.date(end)) }
        }
    }

    /// The boxes the return fills in.
    private var boxRows: some View {
        ForEach(boxes) { box in
            HStack(spacing: Tokens.Spacing.m) {
                Text(box.label)
                    .font(.inter(size: 15))
                    .foregroundStyle(Tokens.Palette.foreground)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Text(books.money(item.boxes[box.key] ?? 0))
                    .font(.inter(.callout, weight: .medium))
                    .monospacedDigit()
                    .foregroundStyle(Tokens.Palette.foreground)
            }
            .frame(minHeight: 40)
            .accessibilityElement(children: .combine)
            .pageRow(last: box.id == boxes.last?.id)
        }
    }
}
