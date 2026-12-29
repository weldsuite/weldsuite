import SwiftUI
import WeldCore
import WeldUI

/// What the search looks through.
enum SearchKind: String, Hashable, CaseIterable, Identifiable {
    case all, invoices, expenses, contacts

    var id: String { rawValue }

    var label: String {
        switch self {
        case .all: BooksStrings.commonAll
        case .invoices: BooksStrings.tabsInvoices
        case .expenses: BooksStrings.tabsExpenses
        case .contacts: BooksStrings.moreContacts
        }
    }

    var icon: String {
        switch self {
        case .all: "lucide-list"
        case .invoices: "lucide-receipt-text"
        case .expenses: "lucide-credit-card"
        case .contacts: "lucide-users"
        }
    }

    var placeholder: String {
        switch self {
        case .all: BooksStrings.searchPlaceholder
        case .invoices: BooksStrings.invoicesSearchPlaceholder
        case .expenses: BooksStrings.expensesSearchPlaceholder
        case .contacts: BooksStrings.contactsSearchPlaceholder
        }
    }
}

/// The search of every tab, on the apps' shared search page: invoices,
/// expenses and contacts at once, or one of them, which also shows its latest
/// before anything is typed.
struct BooksSearchView: View {
    private struct Found {
        var invoices: [Invoice] = []
        var bills: [Bill] = []
        var contacts: [Contact] = []
        /// What the server has more of than is shown.
        var moreInvoices = false
        var moreBills = false

        var isEmpty: Bool { invoices.isEmpty && bills.isEmpty && contacts.isEmpty }
    }

    private struct Question: Hashable {
        var words: String
        var kind: SearchKind
        var idle: Bool { words.isEmpty && kind == .all }
    }

    @Environment(Books.self) private var books
    @State private var query = ""
    @State private var kind: SearchKind
    @State private var found = Found()
    @State private var error: Error?
    /// The question `found` answers.
    @State private var answered: Question?

    init(kind: SearchKind) {
        _kind = State(initialValue: kind)
    }

    private var question: Question { Question(words: query.trimmed, kind: kind) }

    var body: some View {
        SearchPage(query: $query, placeholder: kind.placeholder, clearLabel: CoreStrings.commonClose) {
            // One list for every state: another one in its place takes the keyboard from the field.
            List {
                if !question.idle { results }
            }
            .platformList()
            .scrollDismissesKeyboard(.immediately)
        } chips: {
            ForEach(SearchKind.allCases) { option in
                SearchChip(title: option.label, selected: kind == option) {
                    kind = option
                } icon: {
                    LucideIcon(name: option.icon, size: 17)
                }
                .accessibilityIdentifier("search-filter-\(option.rawValue)")
            }
        }
        .task(id: question) { await look() }
    }

    @ViewBuilder private var results: some View {
        if found.isEmpty {
            Group {
                if answered != question {
                    ProgressView().frame(maxWidth: .infinity).padding(Tokens.Spacing.xl)
                } else if let error {
                    LoadErrorView(error: apiError(error)) { await look() }
                } else {
                    BooksEmptyState(icon: "lucide-search-x", title: BooksStrings.searchNoResults, description: BooksStrings.searchNoResultsHint)
                }
            }
            .messageRow()
        } else {
            section(.invoices, found.invoices, more: found.moreInvoices, route: { .invoice(id: $0.id) }) { InvoiceRow(invoice: $0) }
            section(.expenses, found.bills, more: found.moreBills, route: { .bill(id: $0.id) }) { BillRow(bill: $0) }
            section(.contacts, found.contacts, more: false, route: { .contact(id: $0.id) }) { ContactRow(contact: $0) }
        }
    }

    @ViewBuilder
    private func section<T: Identifiable, Row: View>(
        _ part: SearchKind, _ items: [T], more: Bool, route: @escaping (T) -> Route, @ViewBuilder row: @escaping (T) -> Row
    ) -> some View {
        if !items.isEmpty {
            Section {
                ForEach(items) { item in
                    NavigationLink(value: route(item)) { row(item) }
                        .navigationLinkIndicatorVisibility(.hidden)
                        .platformRow(last: item.id == items.last?.id)
                }
            } header: {
                if kind == .all {
                    GroupHeader(label: part.label, count: items.count, more: more).groupHeaderInsets()
                }
            }
        }
    }

    private func look() async {
        let question = question
        guard !question.idle else {
            found = Found()
            answered = nil
            return
        }
        // Wait until the typing pauses.
        if !question.words.isEmpty { try? await Task.sleep(for: .milliseconds(250)) }
        guard !Task.isCancelled else { return }
        let store = books.store
        let words = question.words.nilIfEmpty
        let size = question.kind == .all ? 10 : 40
        let wanted = { (part: SearchKind) in question.kind == .all || question.kind == part }
        do {
            async let invoices = wanted(.invoices) ? store.invoices(page: 1, pageSize: size, search: words, status: nil) : nil
            async let bills = wanted(.expenses) ? store.bills(page: 1, pageSize: size, search: words, status: nil) : nil
            async let contacts = wanted(.contacts) ? store.contacts(search: words, role: nil) : []
            let next = try await (invoices, bills, contacts)
            guard !Task.isCancelled else { return }
            found = Found(
                invoices: next.0?.items ?? [], bills: next.1?.items ?? [], contacts: next.2,
                moreInvoices: next.0?.hasMore ?? false, moreBills: next.1?.hasMore ?? false
            )
            error = nil
        } catch {
            guard !Task.isCancelled else { return }
            found = Found()
            self.error = error
        }
        answered = question
    }
}
