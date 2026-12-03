import SwiftUI
import WeldCore
import WeldUI

/// The workspace's contacts (WeldCRM), as on the web's People page.
struct PeopleView: View {
    @State private var paged: Paged<Contact>
    @State private var search = ""

    init(store: MeetStore) {
        _paged = State(initialValue: Paged<Contact> { query, cursor in
            let page = try await store.people(search: query, cursor: cursor)
            return Page(items: page.contacts, hasMore: page.hasMore, cursor: page.cursor)
        })
    }

    var body: some View {
        VStack(spacing: 0) {
            SearchField(
                text: $search,
                placeholder: MeetStrings.peopleSearchPlaceholder,
                clearLabel: MeetStrings.historySearchClear,
                identifier: "people-search"
            )
            PagedList(paged: paged, identifier: "people-list") {
                if search.trimmingCharacters(in: .whitespaces).isEmpty {
                    EmptyStateView(systemImage: "person.2", title: MeetStrings.peopleEmpty, description: MeetStrings.peopleEmptyDescription)
                } else {
                    EmptyStateView(systemImage: "magnifyingglass", title: MeetStrings.peopleNoResults)
                }
            } content: { contacts in
                ForEach(contacts) { contact in
                    NavigationLink(value: MeetPath.person(contact.id)) {
                        HStack(spacing: Tokens.Spacing.m) {
                            AvatarView(name: contact.name, url: contact.avatar.flatMap(URL.init(string:)), size: 40)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(contact.name)
                                    .font(.inter(.subheadline, weight: .medium))
                                    .lineLimit(1)
                                if let line = contact.jobTitle ?? contact.email {
                                    Text(line)
                                        .font(.inter(.footnote))
                                        .foregroundStyle(Tokens.Palette.mutedForeground)
                                        .lineLimit(1)
                                }
                            }
                        }
                        .accessibilityIdentifier("person-row")
                    }
                    .onAppear { paged.reached(contact) }
                }
            }
        }
        .navigationTitle(MeetStrings.peopleTitle)
        .task(id: search) {
            if !search.isEmpty { try? await Task.sleep(for: MeetLogic.searchDebounce) }
            guard !Task.isCancelled else { return }
            paged.query = search
            await paged.refresh()
        }
    }
}

/// A contact: how to reach them, their meetings, and a meeting with them now.
struct PersonView: View {
    let store: MeetStore
    let id: String
    let onMeetNow: (Contact) async throws -> Void

    @Environment(Toaster.self) private var toaster
    @Environment(\.openURL) private var openURL
    @State private var meetings: [Meeting]?
    @State private var error: APIError?
    @State private var starting = false

    var body: some View {
        let contact = store.cachedContact(id)
        List {
            if let contact {
                Section {
                    VStack(spacing: Tokens.Spacing.s) {
                        AvatarView(name: contact.name, url: contact.avatar.flatMap(URL.init(string:)), size: 72)
                        Text(contact.name).font(.inter(.title3, weight: .semibold))
                        if let title = contact.jobTitle {
                            Text(title).font(.inter(.subheadline)).foregroundStyle(Tokens.Palette.mutedForeground)
                        }
                        if contact.email != nil {
                            Button {
                                meetNow(contact)
                            } label: {
                                Label(MeetStrings.peopleMeetNow, systemImage: "video")
                                    .frame(maxWidth: .infinity)
                            }
                            .buttonStyle(.borderedProminent)
                            .disabled(starting)
                            .padding(.top, Tokens.Spacing.s)
                            .accessibilityIdentifier("person-meet-now")
                            Text(MeetStrings.peopleMeetNowHint)
                                .font(.inter(.caption))
                                .foregroundStyle(Tokens.Palette.mutedForeground)
                        }
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, Tokens.Spacing.s)
                }
                if contact.email != nil || contact.phone != nil {
                    Section {
                        if let email = contact.email {
                            contactLine(MeetStrings.peopleEmail, value: email, systemImage: "envelope", link: "mailto:\(email)")
                        }
                        if let phone = contact.phone {
                            contactLine(MeetStrings.peoplePhone, value: phone, systemImage: "phone", link: "tel:\(phone.filter { !$0.isWhitespace })")
                        }
                    }
                }
            }
            Section(MeetStrings.peopleMeetings) {
                if let meetings {
                    if meetings.isEmpty {
                        Text(MeetStrings.peopleNoMeetings).foregroundStyle(Tokens.Palette.mutedForeground)
                    }
                    ForEach(meetings) { meeting in
                        NavigationLink(value: MeetPath.meeting(meeting.id)) {
                            MeetingRow(meeting: meeting, supporting: whenText(meeting)) {
                                MeetingStatusBadge(status: meeting.status)
                            }
                        }
                    }
                } else if error != nil {
                    LoadErrorView(error: error) { await load() }
                } else {
                    ProgressView().frame(maxWidth: .infinity)
                }
            }
        }
        .navigationTitle(contact?.name ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .accessibilityIdentifier("person")
        .task { await load() }
    }

    private func contactLine(_ label: String, value: String, systemImage: String, link: String) -> some View {
        Button {
            if let url = URL(string: link) { openURL(url) }
        } label: {
            HStack(spacing: Tokens.Spacing.m) {
                Image(systemName: systemImage).foregroundStyle(Tokens.Palette.mutedForeground)
                VStack(alignment: .leading, spacing: 2) {
                    Text(label).font(.inter(.caption)).foregroundStyle(Tokens.Palette.mutedForeground)
                    Text(value).font(.inter(.subheadline)).foregroundStyle(Tokens.Palette.foreground)
                }
            }
        }
    }

    private func load() async {
        do {
            meetings = try await store.meetings(view: nil, personID: id).meetings
            error = nil
        } catch {
            guard !Task.isCancelled else { return }
            self.error = APIError.from(error)
        }
    }

    private func meetNow(_ contact: Contact) {
        starting = true
        Task {
            do {
                try await onMeetNow(contact)
            } catch {
                toaster.show(MeetStrings.meetingActionFailed)
            }
            starting = false
        }
    }
}
