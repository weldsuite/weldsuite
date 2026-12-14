import SwiftUI
import UIKit
import WeldCore
import WeldUI

/// Search: messages across the workspace (and people), laid out as WeldMail's
/// search: the field in the header's glass beside the back button, the tabs as
/// glass chips floating over the list, quiet lines instead of pictures. The
/// tabs narrow the results to photos, videos, links, GIFs, audio or
/// documents. Recent searches stay on the device.
struct SearchView: View {
    let store: ChatStore

    @Environment(ChatNavigator.self) private var navigator

    @State private var query = ""
    @State private var tab: SearchTab = .all
    @State private var hits: [SearchHitItem] = []
    @State private var people: [TeamMember] = []
    @State private var searched = false
    @State private var loading = false
    @State private var recent: [String] = []
    @State private var width: CGFloat = 0

    private struct SearchKey: Equatable {
        var query: String
        var tab: SearchTab
    }

    var body: some View {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let results = SearchRules.results(hits, tab: tab)
        let hasResults = tab == .people ? !people.isEmpty : !results.isEmpty
        let showEmpty = searched && !loading && !hasResults && !trimmed.isEmpty

        List {
            if !searched, trimmed.isEmpty {
                idle
            } else if loading, !hasResults {
                ProgressView().frame(maxWidth: .infinity).padding(48).listRowSeparator(.hidden)
            } else if tab == .people {
                ForEach(people) { member in
                    personRow(member)
                        // No line over the first result, under the chips.
                        .listRowSeparator(member.id == people.first?.id ? .hidden : .automatic, edges: .top)
                }
                if showEmpty { QuietLine(text: ChatStrings.searchNoPeople).listRowSeparator(.hidden) }
            } else {
                ForEach(results) { hit in
                    resultRow(hit)
                        .listRowSeparator(hit.id == results.first?.id ? .hidden : .automatic, edges: .top)
                }
                if showEmpty { QuietLine(text: ChatStrings.searchNoResults).listRowSeparator(.hidden) }
            }
        }
        .listStyle(.plain)
        .scrollDismissesKeyboard(.interactively)
        .accessibilityIdentifier("search-results")
        .navigationTitle(ChatStrings.searchPlaceholder)
        .navigationBarTitleDisplayMode(.inline)
        // The search field takes the title's place, beside the back button:
        // wider than the middle, so the bar lays it out up to the right edge.
        .toolbar {
            ToolbarItem(placement: .principal) {
                SearchField(query: $query).frame(width: max(width - 88, 160))
            }
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        // The tabs float over the list under the header, as WeldMail's filters.
        .filterBar { tabChips }
        .onAppear { recent = RecentSearchStore.load() }
        .task(id: SearchKey(query: query, tab: tab)) { await run() }
    }

    // MARK: Parts

    /// The tabs as WeldMail's filters: a glass capsule with a Lucide icon, black while chosen.
    private var tabChips: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Tokens.Spacing.s) {
                ForEach(SearchTab.allCases) { option in
                    QuickFilter(title: option.label, icon: option.icon, selected: tab == option) {
                        tab = option
                        searched = false
                    }
                    .accessibilityIdentifier("search-tab-\(option.rawValue)")
                }
            }
            .padding(.horizontal, Tokens.Spacing.l)
            // The top margin is the filter bar's.
            .padding(.bottom, Tokens.Spacing.s)
        }
        // The glass's edge and its press reach past the row.
        .scrollClipDisabled()
    }

    @ViewBuilder
    private var idle: some View {
        if recent.isEmpty {
            // Before a search: one quiet line, no picture, as WeldMail's.
            QuietLine(text: ChatStrings.searchIdleHint).listRowSeparator(.hidden)
        } else {
            Section {
                ForEach(Array(recent.enumerated()), id: \.element) { index, term in
                    HStack(spacing: Tokens.Spacing.m) {
                        Button {
                            query = term
                        } label: {
                            HStack(spacing: Tokens.Spacing.m) {
                                Image(systemName: "clock").foregroundStyle(.secondary)
                                Text(term).lineLimit(1)
                                Spacer(minLength: 0)
                            }
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("search-recent-\(index)")
                        Button {
                            setRecent(recent.filter { $0 != term })
                        } label: {
                            Image(systemName: "xmark").font(.inter(.caption)).foregroundStyle(.secondary)
                        }
                        .buttonStyle(.borderless)
                        .accessibilityLabel(ChatStrings.searchRemoveRecent(term: term))
                    }
                }
            } header: {
                HStack {
                    Text(ChatStrings.searchRecentSearches)
                    Spacer()
                    Button(ChatStrings.searchClearAll) { setRecent([]) }
                        .font(.inter(.footnote))
                        .accessibilityIdentifier("search-clear-recent")
                }
            }
        }
    }

    private func personRow(_ member: TeamMember) -> some View {
        Button {
            navigator.open(.member(userID: member.userID))
        } label: {
            HStack(spacing: Tokens.Spacing.m) {
                ChatAvatar(name: member.displayName, url: member.picture, size: 36)
                VStack(alignment: .leading, spacing: 1) {
                    Text(member.displayName).lineLimit(1)
                    if let email = member.email, !email.isEmpty, member.name != nil {
                        Text(email).font(.inter(.caption)).foregroundStyle(.secondary).lineLimit(1)
                    }
                }
                Spacer(minLength: 0)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("search-person-\(member.userID)")
    }

    private func resultRow(_ hit: SearchHitItem) -> some View {
        Button {
            navigator.openConversation(channelID: hit.channelID, name: hit.channelName, type: hit.channelType)
        } label: {
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 4) {
                    Image(systemName: hit.channelType == "dm" ? "bubble.left" : "number")
                        .font(.inter(.caption2))
                        .foregroundStyle(.secondary)
                    Text(hit.channelName.flatMap { $0.isEmpty ? nil : $0 } ?? ChatStrings.searchUnknownChannel)
                        .font(.inter(.caption))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                    Spacer(minLength: Tokens.Spacing.s)
                    if let date = WeldDate.parse(hit.createdAt) {
                        Text(date.formatted(.dateTime.day().month(.abbreviated)))
                            .font(.inter(.caption))
                            .foregroundStyle(.secondary)
                    }
                }
                Text(hit.authorName).font(.inter(.subheadline, weight: .semibold)).lineLimit(1)
                let text = MentionText.plainText(hit.content, names: store.memberNames).trimmingCharacters(in: .whitespacesAndNewlines)
                if !text.isEmpty {
                    Text(text).font(.inter(.subheadline)).lineLimit(2)
                }
                if let file = SearchRules.attachmentLabel(hit) {
                    HStack(spacing: 4) {
                        Image(systemName: "paperclip").font(.inter(.caption2))
                        Text(file).font(.inter(.caption)).lineLimit(1)
                    }
                    .foregroundStyle(.secondary)
                }
            }
            .padding(.vertical, 2)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("search-result-\(hit.id)")
    }

    // MARK: Searching

    /// Typing pauses 400 ms before the search runs; a search that answered
    /// goes to the recent searches.
    private func run() async {
        let text = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else {
            hits = []
            people = []
            searched = false
            loading = false
            return
        }
        try? await Task.sleep(for: .milliseconds(400))
        guard !Task.isCancelled else { return }
        loading = true
        var succeeded = true
        if tab == .people {
            await store.loadRosterIfNeeded()
            people = SearchRules.people(store.roster, matching: text)
            hits = []
            succeeded = !store.roster.isEmpty
        } else {
            do {
                let found = try await store.search(text)
                guard !Task.isCancelled else { return }
                hits = found
            } catch {
                guard !Task.isCancelled else { return }
                hits = []
                succeeded = false
            }
            people = []
        }
        loading = false
        searched = true
        if succeeded { setRecent(RecentSearches.adding(text, to: recent)) }
    }

    private func setRecent(_ list: [String]) {
        recent = list
        RecentSearchStore.save(list)
    }
}

/// One muted line in the middle, where a picture was: before a search and when
/// nothing is found, as WeldMail's.
private struct QuietLine: View {
    let text: String

    var body: some View {
        Text(text)
            .font(.inter(.footnote))
            .foregroundStyle(Tokens.Palette.mutedForeground)
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
            .padding(.top, 48)
            .padding(.horizontal, Tokens.Spacing.xl)
    }
}

/// The search input in the header, as WeldMail's: a glass capsule with the
/// icon inside and a clear button once there is text. It takes the keyboard
/// once the screen has slid in.
private struct SearchField: View {
    @Binding var query: String

    var body: some View {
        HStack(spacing: Tokens.Spacing.s) {
            Image(systemName: "magnifyingglass").font(.system(size: 16, weight: .medium)).foregroundStyle(Tokens.Palette.mutedForeground)
            TextField(ChatStrings.searchPlaceholder, text: $query)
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
                .accessibilityLabel(ChatStrings.searchClearAll)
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
}
