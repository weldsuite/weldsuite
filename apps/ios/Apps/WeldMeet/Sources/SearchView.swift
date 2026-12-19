import SwiftUI
import WeldCore
import WeldUI

/// What search looks through: the chips under the field.
enum SearchScope: CaseIterable, Hashable {
    case all, meetings, people
}

/// Search, laid out as WeldMail's, WeldChat's and WeldDesk's: the field in
/// the header's glass beside the back button, what to look through as glass
/// chips floating over the results. Meetings (upcoming and past) and people.
struct MeetSearchView: View {
    let store: MeetStore

    @State private var query = ""
    @State private var scope = SearchScope.all
    @State private var meetings: [Meeting] = []
    @State private var people: [Contact] = []
    @State private var loading = false
    @State private var error: APIError?
    @State private var width: CGFloat = 0

    private var searching: Bool { !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    var body: some View {
        let shownMeetings = scope == .people ? [] : meetings
        let shownPeople = scope == .meetings ? [] : people
        List {
            if !searching {
                // Before a search: nothing but the field and the chips.
                EmptyView()
            } else if loading && shownMeetings.isEmpty && shownPeople.isEmpty {
                ProgressView().frame(maxWidth: .infinity).padding(48).listRowSeparator(.hidden)
            } else if error != nil && shownMeetings.isEmpty && shownPeople.isEmpty {
                LoadErrorView(error: error) { await load(query) }
                    .listRowSeparator(.hidden)
            } else if shownMeetings.isEmpty && shownPeople.isEmpty {
                EmptyStateView(systemImage: "magnifyingglass", title: MeetStrings.searchNoResults)
                    .listRowSeparator(.hidden)
                    .accessibilityIdentifier("search-empty")
            } else {
                if !shownMeetings.isEmpty {
                    GroupHeaderRow(label: MeetStrings.peopleMeetings, count: shownMeetings.count)
                    ForEach(shownMeetings) { meeting in
                        MeetingListRow(meeting: meeting, supporting: whenText(meeting)) {
                            MeetingStatusBadge(status: meeting.status)
                        }
                        .meetListRow(
                            first: meeting.id == shownMeetings.first?.id,
                            bandBelow: meeting.id == shownMeetings.last?.id && !shownPeople.isEmpty
                        )
                    }
                }
                if !shownPeople.isEmpty {
                    GroupHeaderRow(label: MeetStrings.tabsPeople, count: shownPeople.count)
                    ForEach(shownPeople) { contact in
                        ContactListRow(contact: contact)
                            .meetListRow(first: contact.id == shownPeople.first?.id)
                    }
                }
            }
        }
        .listStyle(.plain)
        .environment(\.defaultMinListRowHeight, 0)
        .scrollDismissesKeyboard(.interactively)
        .accessibilityIdentifier("search-results")
        .navigationTitle(CoreStrings.commonSearch)
        .navigationBarTitleDisplayMode(.inline)
        // The field takes the title's place, beside the back button: wider
        // than the middle, so the bar lays it out up to the right edge.
        .toolbar {
            ToolbarItem(placement: .principal) {
                HeaderSearchField(query: $query, placeholder: MeetStrings.searchPlaceholder)
                    .frame(width: max(width - 88, 160))
            }
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .filterBar {
            QuickFilterRow {
                QuickFilter(title: MeetStrings.searchAll, icon: "lucide-list", selected: scope == .all) { scope = .all }
                    .accessibilityIdentifier("search-scope-all")
                QuickFilter(title: MeetStrings.peopleMeetings, icon: "lucide-video", selected: scope == .meetings) { scope = .meetings }
                    .accessibilityIdentifier("search-scope-meetings")
                QuickFilter(title: MeetStrings.tabsPeople, icon: "lucide-users", selected: scope == .people) { scope = .people }
                    .accessibilityIdentifier("search-scope-people")
            }
        }
        .task(id: query) {
            guard searching else {
                meetings = []
                people = []
                error = nil
                return
            }
            try? await Task.sleep(for: MeetLogic.searchDebounce)
            guard !Task.isCancelled else { return }
            await load(query)
        }
    }

    private func load(_ text: String) async {
        loading = true
        async let foundMeetings = store.meetings(view: nil, search: text)
        async let foundPeople = store.people(search: text, cursor: nil)
        do {
            let (meetingPage, peoplePage) = try await (foundMeetings, foundPeople)
            guard !Task.isCancelled else { return }
            meetings = meetingPage.meetings
            people = peoplePage.contacts
            error = nil
        } catch {
            guard !Task.isCancelled else { return }
            // The last search's results aren't this one's: the error shows instead.
            meetings = []
            people = []
            self.error = APIError.from(error)
        }
        loading = false
    }
}
