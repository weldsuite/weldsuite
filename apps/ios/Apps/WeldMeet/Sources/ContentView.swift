import SwiftUI
import WeldCore
import WeldUI

/// A `weldmeet://` link the app was opened with, waiting until the tabs are on screen.
@MainActor
@Observable
final class MeetLinks {
    static let shared = MeetLinks()
    var pending: MeetRoute?
}

/// A screen on a tab's stack.
enum MeetPath: Hashable {
    case meeting(String)
    case new
    case join(String?)
    case person(String)
}

/// The meeting whose room is on screen.
private struct RoomTarget: Identifiable {
    let id: String
}

/// WeldMeet once signed in, in a workspace and unlocked: Upcoming, History,
/// People and Settings, a meeting or a new one on a tab's stack, and the room
/// over everything.
struct ContentView: View {
    let env: AppEnvironment
    let store: MeetStore
    let room: MeetingRoom
    let person: Person
    let workspace: WorkspaceRef
    let workspaces: [WorkspaceRef]
    @Binding var appearance: AppAppearance

    @Environment(Toaster.self) private var toaster
    @State private var tab = Tab.upcoming
    @State private var upcomingPath: [MeetPath] = []
    @State private var historyPath: [MeetPath] = []
    @State private var peoplePath: [MeetPath] = []
    @State private var roomTarget: RoomTarget?

    enum Tab: Hashable {
        case upcoming, history, people, settings
    }

    var body: some View {
        TabView(selection: $tab) {
            NavigationStack(path: $upcomingPath) {
                UpcomingView(
                    env: env,
                    store: store,
                    onJoin: openRoom,
                    onNew: { upcomingPath.append(.new) },
                    onJoinWithCode: { upcomingPath.append(.join(nil)) }
                )
                .panelScreen("upcoming")
                .navigationDestination(for: MeetPath.self) { destination($0, path: $upcomingPath).panelScreen(route: $0) }
            }
            .returnBar(room: room, hidden: roomTarget != nil, onOpen: openRoom)
            .tabItem { Label(MeetStrings.tabsUpcoming, systemImage: "calendar") }
            .tag(Tab.upcoming)
            .accessibilityIdentifier("tab-upcoming")

            NavigationStack(path: $historyPath) {
                HistoryView(env: env, store: store)
                    .panelScreen("history")
                    .navigationDestination(for: MeetPath.self) { destination($0, path: $historyPath).panelScreen(route: $0) }
            }
            .returnBar(room: room, hidden: roomTarget != nil, onOpen: openRoom)
            .tabItem { Label(MeetStrings.tabsHistory, systemImage: "clock.arrow.circlepath") }
            .tag(Tab.history)
            .accessibilityIdentifier("tab-history")

            NavigationStack(path: $peoplePath) {
                PeopleView(store: store)
                    .panelScreen("people")
                    .navigationDestination(for: MeetPath.self) { destination($0, path: $peoplePath).panelScreen(route: $0) }
            }
            .returnBar(room: room, hidden: roomTarget != nil, onOpen: openRoom)
            .tabItem { Label(MeetStrings.tabsPeople, systemImage: "person.2") }
            .tag(Tab.people)
            .accessibilityIdentifier("tab-people")

            NavigationStack {
                SettingsView(env: env, person: person, workspace: workspace, workspaces: workspaces, appearance: $appearance)
                    .navigationTitle(MeetStrings.settingsTitle)
                    .panelScreen("settings")
            }
            .returnBar(room: room, hidden: roomTarget != nil, onOpen: openRoom)
            .tabItem { Label(MeetStrings.tabsSettings, systemImage: "gearshape") }
            .tag(Tab.settings)
            .accessibilityIdentifier("tab-settings")
        }
        .fullScreenCover(item: $roomTarget) { target in
            RoomView(room: room, meetingID: target.id, userID: person.id) { roomTarget = nil }
                .panelScreen("room")
                .toastOverlay(toaster)
        }
        .task {
            store.clear()
            takePushTap()
            takeLink()
        }
        .onChange(of: PushCenter.shared.pendingTap) { _, _ in takePushTap() }
        .onChange(of: MeetLinks.shared.pending) { _, _ in takeLink() }
    }

    @ViewBuilder
    private func destination(_ route: MeetPath, path: Binding<[MeetPath]>) -> some View {
        switch route {
        case let .meeting(id):
            MeetingView(env: env, store: store, id: id, userID: person.id, workspaceID: workspace.id, onJoin: openRoom)
        case .new:
            NewMeetingView(
                store: store,
                room: room,
                userID: person.id,
                workspaceID: workspace.id,
                // Into a meeting just started: its page under the room, so leaving lands on it.
                onStarted: { id in
                    replaceLast(of: path, with: .meeting(id))
                    openRoom(id)
                },
                onCreated: { id in replaceLast(of: path, with: .meeting(id)) },
                onJoinCode: { code in path.wrappedValue.append(.join(code)) }
            )
        case let .join(code):
            JoinView(
                store: store,
                code: code,
                workspaceID: workspace.id,
                onFound: { id in replaceLast(of: path, with: .meeting(id)) },
                onCode: { next in replaceLast(of: path, with: .join(next)) },
                onClose: { if !path.wrappedValue.isEmpty { path.wrappedValue.removeLast() } }
            )
        case let .person(id):
            PersonView(store: store, id: id) { contact in
                let meetingID = try await meetNow(with: contact)
                path.wrappedValue.append(.meeting(meetingID))
                openRoom(meetingID)
            }
        }
    }

    /// A meeting with a contact, now: started, the contact invited, and in. Returns the meeting.
    private func meetNow(with contact: Contact) async throws -> String {
        let title = MeetStrings.peopleMeetingWith(name: contact.name)
        let started = try await store.startInstant(title: title)
        // The meeting runs either way; a failed invitation is said.
        if let email = contact.email {
            do {
                try await store.invite(started.meetingID, email: email, name: contact.name)
            } catch {
                toaster.show(MeetStrings.meetingActionFailed)
            }
        }
        room.enterInstant(started, title: title, userID: person.id)
        return started.meetingID
    }

    private func replaceLast(of path: Binding<[MeetPath]>, with route: MeetPath) {
        if !path.wrappedValue.isEmpty { path.wrappedValue.removeLast() }
        path.wrappedValue.append(route)
    }

    private func openRoom(_ meetingID: String) {
        roomTarget = RoomTarget(id: meetingID)
    }

    /// A tapped notification: its meeting.
    private func takePushTap() {
        guard let tap = env.takePushTap() else { return }
        open(MeetLogic.route(forPush: tap.values))
    }

    private func takeLink() {
        guard let route = MeetLinks.shared.pending else { return }
        MeetLinks.shared.pending = nil
        open(route)
    }

    private func open(_ route: MeetRoute) {
        switch route {
        case .upcoming:
            tab = .upcoming
            upcomingPath = []
        case .history:
            tab = .history
        case .settings:
            tab = .settings
        case .new:
            tab = .upcoming
            upcomingPath = [.new]
        case let .meeting(id):
            tab = .upcoming
            if upcomingPath.last != .meeting(id) { upcomingPath = [.meeting(id)] }
        case let .room(id):
            openRoom(id)
        case let .join(code):
            tab = .upcoming
            upcomingPath = [.join(code)]
        }
    }
}

extension View {
    /// The meeting the person is still in, over a tab while they look elsewhere in the app.
    fileprivate func returnBar(room: MeetingRoom, hidden: Bool, onOpen: @escaping (String) -> Void) -> some View {
        safeAreaInset(edge: .bottom, spacing: 0) {
            if !hidden, room.inMeeting, let meetingID = room.meetingID {
                ReturnBar(title: room.title) { onOpen(meetingID) }
            }
        }
    }
}

private struct ReturnBar: View {
    let title: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: Tokens.Spacing.s) {
                Image(systemName: "video.fill")
                Text(MeetStrings.roomBackToMeeting)
                    .font(.inter(.subheadline, weight: .semibold))
                if !title.isEmpty {
                    Text(title)
                        .font(.inter(.subheadline))
                        .lineLimit(1)
                }
                Spacer(minLength: 0)
            }
            .foregroundStyle(.white)
            .padding(.horizontal, Tokens.Spacing.l)
            .padding(.vertical, Tokens.Spacing.m)
            .frame(maxWidth: .infinity)
            .background(Tokens.Status.success)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("room-return")
    }
}
