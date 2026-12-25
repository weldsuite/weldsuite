import SwiftUI
import UIKit
import WeldCore
import WeldUI

/// Search across every mailbox, on the server, with filters.
struct SearchView: View {
    let store: MailStore

    /// The filters' chips, in the Expo app's order.
    private enum FilterKind: String, CaseIterable, Identifiable {
        case label, from, to, attachment, date, unread
        var id: String { rawValue }

        /// The chip's icon, an SF Symbol.
        /// Lucide's icons, as the inbox's quick filters.
        var icon: String {
            switch self {
            case .label: return "lucide-tag"
            case .from: return "lucide-user"
            case .to: return "lucide-users"
            case .attachment: return "lucide-paperclip"
            case .date: return "lucide-calendar"
            case .unread: return "lucide-mail"
            }
        }

        var title: String {
            switch self {
            case .label: return MailStrings.searchFilterLabel
            case .from: return MailStrings.searchFilterFrom
            case .to: return MailStrings.searchFilterTo
            case .attachment: return MailStrings.searchFilterAttachment
            case .date: return MailStrings.searchFilterDate
            case .unread: return MailStrings.searchFilterUnread
            }
        }
    }

    private struct FilterOption: Identifiable {
        let title: String
        let apply: (inout SearchFilters) -> Void
        var id: String { title }
    }

    /// What a server search depends on: a change runs it again.
    private struct SearchKey: Hashable {
        let query: String
        let label: String?
        let attachment: Bool?
        let unread: Bool?
    }

    @Environment(MailNavigator.self) private var nav
    @State private var query = ""
    @State private var filters = SearchFilters()
    @State private var results: [MailMessage] = []
    @State private var cursor: String?
    @State private var searching = false
    @State private var loadingMore = false
    @State private var editing: FilterKind?
    @State private var width: CGFloat = 0

    private var active: Bool { !query.trimmingCharacters(in: .whitespaces).isEmpty || filters.isActive }

    var body: some View {
        let shown = SearchLogic.apply(results, filters: filters, own: store.ownAddresses)
        let tail = Set(shown.suffix(8).map(\.id))
        let labelColors = Dictionary(store.labels.custom.map { ($0.name, $0.color) }, uniquingKeysWith: { first, _ in first })
        List {
            if !active {
                // Before a search: one quiet line, no picture.
                Text(MailStrings.searchHint)
                    .font(.inter(.footnote))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: .infinity)
                    .padding(.top, 48)
                    .padding(.horizontal, Tokens.Spacing.xl)
                    .listRowSeparator(.hidden)
            } else if searching && results.isEmpty {
                ProgressView().frame(maxWidth: .infinity).padding(48).listRowSeparator(.hidden)
            } else if shown.isEmpty {
                noResults.listRowSeparator(.hidden)
            } else {
                ForEach(shown) { message in
                    Button {
                        nav.open(.message(message.id))
                    } label: {
                        MessageRow(message: message, pinned: MailLogic.isPinned(message), labelColors: labelColors, query: query)
                    }
                    .buttonStyle(.plain)
                    .listRowInsets(EdgeInsets())
                    .listRowSeparatorTint(MailColors.rowLine)
                    // No line over the first result, under the filters.
                    .listRowSeparator(message.id == shown.first?.id ? .hidden : .automatic, edges: .top)
                    // The line under a row runs the full width of the screen.
                    .alignmentGuide(.listRowSeparatorLeading) { _ in 0 }
                    .alignmentGuide(.listRowSeparatorTrailing) { $0[.trailing] }
                    .accessibilityIdentifier("search-result")
                    .onAppear { if tail.contains(message.id) { loadMore() } }
                }
                if loadingMore {
                    ProgressView().frame(maxWidth: .infinity).listRowSeparator(.hidden)
                }
            }
        }
        .listStyle(.plain)
        .pageSurface()
        .accessibilityIdentifier("search-results")
        .navigationTitle(MailStrings.tabsSearch)
        .navigationBarTitleDisplayMode(.inline)
        // The search field takes the title's place, beside the back button:
        // wider than the middle, so the bar lays it out up to the right edge.
        .toolbar {
            ToolbarItem(placement: .principal) {
                SearchField(query: $query).frame(width: max(width - 88, 160))
            }
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        // The filters float over the list under the header, as the inbox's.
        .filterBar { filterChips }
        .onChange(of: shown.map(\.id), initial: true) { _, ids in store.visibleIDs = ids }
        .task(id: SearchKey(query: query, label: filters.label, attachment: filters.attachment, unread: filters.unread)) {
            await search()
        }
        .sheet(item: $editing) { kind in
            filterSheet(kind)
        }
    }

    /// Nothing found: one quiet line, as before a search. With a filter on, the
    /// line says so and a glass button clears them.
    private var noResults: some View {
        VStack(spacing: Tokens.Spacing.m) {
            Text(filters.isActive
                ? MailStrings.searchNoResultsFilters
                : MailStrings.searchNoResultsFor(query: query.trimmingCharacters(in: .whitespaces)))
                .font(.inter(.footnote))
                .foregroundStyle(Tokens.Palette.mutedForeground)
                .multilineTextAlignment(.center)
            if filters.isActive {
                QuickFilter(title: MailStrings.searchClearFilters, icon: "xmark", symbol: true, iconSize: 13, large: true, selected: false) {
                    filters = SearchFilters()
                }
                .accessibilityIdentifier("search-clear-filters")
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 48)
        .padding(.horizontal, Tokens.Spacing.xl)
    }

    /// The filters as the inbox's quick filters: a capsule with an icon, black while set.
    private var filterChips: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Tokens.Spacing.s) {
                ForEach(FilterKind.allCases) { kind in
                    let value = chosen(kind)
                    QuickFilter(title: value ?? kind.title, icon: kind.icon, selected: value != nil) { editing = kind }
                        .accessibilityIdentifier("search-filter-\(kind.rawValue)")
                }
            }
            .padding(.horizontal, Tokens.Spacing.l)
            .padding(.vertical, Tokens.Spacing.s)
        }
        // The glass's edge and its press reach past the row.
        .scrollClipDisabled()
    }

    private func search() async {
        cursor = nil
        guard active else {
            results = []
            return
        }
        try? await Task.sleep(for: .milliseconds(250))
        guard !Task.isCancelled else { return }
        searching = true
        defer { searching = false }
        do {
            let page = try await store.repository.messages(
                accountID: nil,
                label: filters.label,
                search: query,
                unreadOnly: filters.unread,
                withAttachments: filters.attachment
            )
            guard !Task.isCancelled else { return }
            results = page.messages
            cursor = page.cursor
        } catch {
            // Offline or refused: keep what was found.
        }
    }

    private func loadMore() {
        guard let next = cursor, !loadingMore else { return }
        loadingMore = true
        Task {
            defer { loadingMore = false }
            do {
                let page = try await store.repository.messages(
                    accountID: nil,
                    label: filters.label,
                    search: query,
                    unreadOnly: filters.unread,
                    withAttachments: filters.attachment,
                    cursor: next
                )
                guard cursor == next else { return }
                results = MailLogic.appendPage(results, page.messages)
                cursor = page.cursor
            } catch {
                // The cursor stays: scrolling down again retries.
            }
        }
    }

    // MARK: Filters

    private func labelTitle(_ system: SystemLabel) -> String {
        system == .all ? MailStrings.searchAllEmails : system.title
    }

    private func dateTitle(_ range: SearchLogic.DateRange) -> String {
        switch range {
        case .today: return MailStrings.searchToday
        case .yesterday: return MailStrings.searchYesterday
        case .thisWeek: return MailStrings.searchThisWeek
        case .thisMonth: return MailStrings.searchThisMonth
        case .thisYear: return MailStrings.searchThisYear
        }
    }

    /// What a filter is set to, as its chip shows it; nil when unset.
    private func chosen(_ kind: FilterKind) -> String? {
        switch kind {
        case .label: return filters.label.flatMap(SystemLabel.of).map(labelTitle)
        case .from: return filters.fromMe.map { $0 ? MailStrings.searchMe : MailStrings.searchAnyone }
        case .to: return filters.toMe.map { $0 ? MailStrings.searchMe : MailStrings.searchAnyone }
        case .attachment: return filters.attachment.map { $0 ? MailStrings.searchHasAttachment : MailStrings.searchNoAttachment }
        case .date: return filters.date.map(dateTitle)
        case .unread: return filters.unread.map { $0 ? MailStrings.searchUnread : MailStrings.searchRead }
        }
    }

    private func clear(_ kind: FilterKind) {
        switch kind {
        case .label: filters.label = nil
        case .from: filters.fromMe = nil
        case .to: filters.toMe = nil
        case .attachment: filters.attachment = nil
        case .date: filters.date = nil
        case .unread: filters.unread = nil
        }
    }

    /// A filter's choices: their label and what choosing one does.
    private func options(_ kind: FilterKind) -> [FilterOption] {
        switch kind {
        case .label:
            return SearchLogic.labels.map { system in FilterOption(title: labelTitle(system)) { $0.label = system.slug } }
        case .from:
            return [
                FilterOption(title: MailStrings.searchMe) { $0.fromMe = true },
                FilterOption(title: MailStrings.searchAnyone) { $0.fromMe = false },
            ]
        case .to:
            return [
                FilterOption(title: MailStrings.searchMe) { $0.toMe = true },
                FilterOption(title: MailStrings.searchAnyone) { $0.toMe = false },
            ]
        case .attachment:
            return [
                FilterOption(title: MailStrings.searchHasAttachment) { $0.attachment = true },
                FilterOption(title: MailStrings.searchNoAttachment) { $0.attachment = false },
            ]
        case .date:
            return SearchLogic.DateRange.allCases.map { range in FilterOption(title: dateTitle(range)) { $0.date = range } }
        case .unread:
            return [
                FilterOption(title: MailStrings.searchUnread) { $0.unread = true },
                FilterOption(title: MailStrings.searchRead) { $0.unread = false },
            ]
        }
    }

    private func filterSheet(_ kind: FilterKind) -> some View {
        let current = chosen(kind)
        return NavigationStack {
            List(options(kind)) { option in
                Button {
                    option.apply(&filters)
                    editing = nil
                } label: {
                    HStack {
                        Text(option.title).foregroundStyle(.primary)
                        Spacer()
                        if current == option.title { Image(systemName: "checkmark").foregroundStyle(MailColors.mark) }
                    }
                }
            }
            .pageSurface()
            .navigationTitle(kind.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(CoreStrings.commonClose) { editing = nil }
                }
                if current != nil {
                    ToolbarItem(placement: .confirmationAction) {
                        Button(MailStrings.searchClearFilter) {
                            clear(kind)
                            editing = nil
                        }
                    }
                }
            }
        }
        .presentationDetents([.medium, .large])
    }
}

/// The search input in the header: a glass capsule with the icon inside and a
/// clear button once there is text. It takes the keyboard once the screen has
/// slid in.
private struct SearchField: View {
    @Binding var query: String

    var body: some View {
        HStack(spacing: Tokens.Spacing.s) {
            Image(systemName: "magnifyingglass").font(.system(size: 16, weight: .medium)).foregroundStyle(Tokens.Palette.mutedForeground)
            TextField(MailStrings.searchPlaceholder, text: $query)
                .font(.inter(.subheadline))
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.search)
                .accessibilityIdentifier("search-input")
            if !query.isEmpty {
                Button {
                    query = ""
                } label: {
                    Image(systemName: "xmark.circle.fill").foregroundStyle(Tokens.Palette.mutedForeground)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(MailStrings.searchClear)
            }
        }
        .padding(.leading, 14)
        .padding(.trailing, 12)
        .frame(maxWidth: .infinity)
        // As tall as the back button beside it, in the same glass.
        .frame(height: 44)
        .fieldGlass()
        .background(FocusOnAppear())
    }
}

/// Gives the text field beside it the keyboard once it is on screen: SwiftUI's
/// focus does not reach a field in the navigation bar.
private struct FocusOnAppear: UIViewRepresentable {
    func makeUIView(context: Context) -> Probe { Probe() }
    func updateUIView(_ uiView: Probe, context: Context) {}

    final class Probe: UIView {
        private var asked = false

        override func didMoveToWindow() {
            super.didMoveToWindow()
            guard window != nil, !asked else { return }
            asked = true
            // After the push has settled: a field still sliding in refuses.
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { [weak self] in
                self?.nearestField()?.becomeFirstResponder()
            }
        }

        /// The first text field under the closest view that holds one.
        private func nearestField() -> UITextField? {
            var node = superview
            while let view = node {
                if let field = Self.field(in: view) { return field }
                node = view.superview
            }
            return nil
        }

        private static func field(in view: UIView) -> UITextField? {
            if let field = view as? UITextField { return field }
            for child in view.subviews {
                if let field = field(in: child) { return field }
            }
            return nil
        }
    }
}

private extension View {
    /// The search field's Liquid Glass capsule, as the header's buttons, on iOS
    /// 26 and later; a grey capsule before that. Not interactive: a field has
    /// no press to show.
    @ViewBuilder
    func fieldGlass() -> some View {
        if #available(iOS 26.0, *) {
            glassEffect(.regular, in: Capsule())
        } else {
            background(Tokens.Palette.muted, in: Capsule())
        }
    }

    /// A bar under the header that the list scrolls beneath, as the inbox's:
    /// on iOS 26 and later it joins the header's scroll edge effect, before
    /// that it is opaque.
    @ViewBuilder
    func filterBar<Bar: View>(@ViewBuilder _ bar: () -> Bar) -> some View {
        if #available(iOS 26.0, *) {
            safeAreaBar(edge: .top, spacing: 0, content: bar)
        } else {
            safeAreaInset(edge: .top, spacing: 0) { bar().background(Tokens.Palette.background) }
        }
    }
}
