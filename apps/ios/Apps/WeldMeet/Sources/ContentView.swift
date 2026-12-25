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
    /// An email from a contact's E-mails tab.
    case email(String)
    /// A deal, task, call, note, company or change from a contact's tabs.
    case record(LinkedRecord)
    case search
    case settings
}

/// The meeting whose room is on screen.
private struct RoomTarget: Identifiable {
    let id: String
}

/// WeldMeet once signed in, in a workspace and unlocked: Upcoming, History
/// and People, each with the header WeldChat's tabs have (new, filter,
/// search, the avatar for settings and workspaces); a meeting, a new one,
/// search or settings on a tab's stack; and the room over everything.
struct ContentView: View {
    let env: AppEnvironment
    let store: MeetStore
    let room: MeetingRoom
    let person: Person
    let workspace: WorkspaceRef
    let workspaces: [WorkspaceRef]
    @Binding var appearance: AppAppearance

    @Environment(Toaster.self) private var toaster
    @State private var nav = MeetNavigator()
    @State private var roomTarget: RoomTarget?
    /// The app sits under a minimized meeting's band, as WeldChat's under a call's.
    @State private var appUnderBand = false

    private var account: MeetAccount {
        MeetAccount(env: env, person: person, workspace: workspace, workspaces: workspaces)
    }

    var body: some View {
        @Bindable var nav = nav
        let band = appUnderBand
        ZStack {
            // A minimized meeting's band, behind the app's rounded top corners.
            MeetBandStyle.band
                .ignoresSafeArea()
                .opacity(band ? 1 : 0)
            tabs
                // Under the band: the app moves down, its top corners rounded.
                .safeAreaPadding(.top, band ? MeetBandStyle.cardInset : 0)
                .mask {
                    UnevenRoundedRectangle(
                        topLeadingRadius: band ? MeetBandStyle.cardRadius : 0,
                        topTrailingRadius: band ? MeetBandStyle.cardRadius : 0,
                        style: .continuous
                    )
                    .ignoresSafeArea()
                }
                .padding(.top, band ? MeetBandStyle.drop : 0)
            if band, let meetingID = room.meetingID {
                VStack(spacing: 0) {
                    MinimizedMeetingBar(room: room) { openRoom(meetingID) }
                    Spacer(minLength: 0)
                }
            }
        }
        // The app moves under the band as the room slides away, and back up
        // once the room covers it again: it's never seen sliding.
        .onChange(of: roomTarget == nil) { _, minimized in
            if minimized {
                if room.inMeeting { appUnderBand = true }
            } else {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.45) {
                    if roomTarget != nil { appUnderBand = false }
                }
            }
        }
        // Left from the band: the screen cross-fades to the app in its place.
        .onChange(of: room.inMeeting) { _, inMeeting in
            guard !inMeeting, appUnderBand else { return }
            ScreenCrossfade.run()
            appUnderBand = false
        }
        // White status bar text over the band.
        .onChange(of: appUnderBand, initial: true) { _, light in
            BandStatusBar.setLight(light)
        }
        .environment(nav)
        // The lists and pages show the meeting the person is in, and reload when it starts or ends.
        .environment(room)
        .fullScreenCover(item: $roomTarget) { target in
            RoomView(room: room, meetingID: target.id, userID: person.id) { roomTarget = nil }
                .panelScreen("room")
                .toastOverlay(toaster)
        }
        .task {
            nav.startNow = { startNow() }
            store.clear()
            takePushTap()
            takeLink()
        }
        .onChange(of: PushCenter.shared.pendingTap) { _, _ in takePushTap() }
        .onChange(of: MeetLinks.shared.pending) { _, _ in takeLink() }
    }

    private var tabs: some View {
        @Bindable var nav = nav
        return TabView(selection: $nav.tab.ticking()) {
            NavigationStack(path: $nav.upcomingPath) {
                UpcomingView(account: account, store: store, onJoin: openRoom)
                    .panelScreen("upcoming")
                    .navigationDestination(for: MeetPath.self) { destination($0).pageSurface().panelScreen(route: $0) }
            }
            .tabItem { Label(MeetStrings.tabsUpcoming, image: "lucide-calendar") }
            .tag(MeetTab.upcoming)
            .accessibilityIdentifier("tab-upcoming")

            NavigationStack(path: $nav.historyPath) {
                HistoryView(account: account, store: store)
                    .panelScreen("history")
                    .navigationDestination(for: MeetPath.self) { destination($0).pageSurface().panelScreen(route: $0) }
            }
            .tabItem { Label(MeetStrings.tabsHistory, image: "lucide-history") }
            .tag(MeetTab.history)
            .accessibilityIdentifier("tab-history")

            NavigationStack(path: $nav.peoplePath) {
                PeopleView(account: account, store: store)
                    .panelScreen("people")
                    .navigationDestination(for: MeetPath.self) { destination($0).pageSurface().panelScreen(route: $0) }
            }
            .tabItem { Label(MeetStrings.tabsPeople, image: "lucide-users") }
            .tag(MeetTab.people)
            .accessibilityIdentifier("tab-people")
        }
    }

    @ViewBuilder
    private func destination(_ route: MeetPath) -> some View {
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
                    nav.replaceTop(with: .meeting(id))
                    openRoom(id)
                },
                onCreated: { id in nav.replaceTop(with: .meeting(id)) },
                onJoinCode: { code in nav.push(.join(code)) }
            )
        case let .join(code):
            JoinView(
                store: store,
                code: code,
                workspaceID: workspace.id,
                onFound: { id in nav.replaceTop(with: .meeting(id)) },
                onCode: { next in nav.replaceTop(with: .join(next)) },
                onClose: { nav.pop() }
            )
        case let .person(id):
            PersonView(store: store, id: id) { contact in
                let meetingID = try await meetNow(with: contact)
                nav.push(.meeting(meetingID))
                openRoom(meetingID)
            }
        case let .email(id):
            EmailView(store: store, id: id, me: person.email)
        case let .record(record):
            LinkedRecordView(store: store, record: record)
        case .search:
            MeetSearchView(store: store)
        case .settings:
            SettingsView(env: env, person: person, workspace: workspace, workspaces: workspaces, appearance: $appearance)
                .navigationTitle(MeetStrings.settingsTitle)
                .navigationBarTitleDisplayMode(.inline)
        }
    }

    /// "Start a meeting now" from the header: started, its page on the stack under the room, and in.
    private func startNow() {
        Task {
            do {
                let started = try await store.startInstant(title: nil)
                room.enterInstant(started, title: "", userID: person.id)
                nav.push(.meeting(started.meetingID))
                openRoom(started.meetingID)
            } catch {
                MeetFeel.error()
                toaster.show(MeetStrings.newMeetingFailed)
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

    private func openRoom(_ meetingID: String) {
        MeetFeel.firm()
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
            nav.tab = .upcoming
            nav.upcomingPath = []
        case .history:
            nav.tab = .history
        case .settings:
            // Settings is the avatar's screen, on the tab that's open.
            nav.push(.settings)
        case .new:
            nav.tab = .upcoming
            nav.upcomingPath = [.new]
        case let .meeting(id):
            nav.tab = .upcoming
            if nav.upcomingPath.last != .meeting(id) { nav.upcomingPath = [.meeting(id)] }
        case let .room(id):
            openRoom(id)
        case let .join(code):
            nav.tab = .upcoming
            nav.upcomingPath = [.join(code)]
        }
    }
}

