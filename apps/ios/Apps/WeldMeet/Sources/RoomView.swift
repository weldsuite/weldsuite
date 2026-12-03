import SwiftUI
import WeldCall
import WeldCore
import WeldUI

/// At most this many tiles in the grid; the most recent speakers win a place.
private let maxTiles = 6

/// A video tile's background, dark in both themes like any video call.
private let tileColor = Color(red: 0x20 / 255, green: 0x21 / 255, blue: 0x24 / 255)

private enum RoomSheet: String, Identifiable {
    case people, chat, waiting, leave
    var id: String { rawValue }
}

/// A meeting's room (the web's `$meetingId/room`, on LiveKit, ADR MEET-007):
/// joins, and shows the grid, the controls, the people, the chat and, for the
/// host, the waiting room. Minimizing leaves the screen but not the meeting,
/// which goes on in `MeetingRoom`; the bar over the tabs brings it back.
struct RoomView: View {
    let room: MeetingRoom
    let meetingID: String
    let userID: String
    /// Off the room screen: minimized, left, or the ended screen closed.
    let onClose: () -> Void

    @State private var seen = false

    private var mine: Bool { room.meetingID == meetingID }

    var body: some View {
        content
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Tokens.Palette.background)
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("room")
            // Already in it (back from the bar, or started just now) it stays as it is.
            .task { room.enter(meetingID: meetingID, userID: userID) }
            // Left, ended for everyone, or the ended screen closed: back to where the person came from.
            .onChange(of: mine && room.phase != .idle, initial: true) { _, active in
                if active {
                    seen = true
                } else if seen {
                    onClose()
                }
            }
    }

    @ViewBuilder
    private var content: some View {
        if !mine || room.phase == .idle || room.phase == .joining {
            PhaseScreen(
                title: MeetStrings.roomConnecting,
                description: mine && !room.title.isEmpty ? room.title : nil,
                busy: true,
                onMinimize: mine ? onClose : nil,
                button: PhaseButton(title: MeetStrings.roomLeave, identifier: "room-cancel", prominent: false) { leave() }
            )
        } else if room.phase == .waitingForHost {
            PhaseScreen(
                title: MeetStrings.roomWaitingForHost,
                description: MeetStrings.roomWaitingForHostHint,
                busy: true,
                onMinimize: onClose,
                button: PhaseButton(title: MeetStrings.roomLeave, identifier: "room-cancel", prominent: false) { leave() }
            )
            .accessibilityIdentifier("room-waiting-for-host")
        } else if room.phase == .failed {
            PhaseScreen(
                title: failureTitle,
                description: nil,
                systemImage: room.problem == .locked ? "lock" : "exclamationmark.triangle",
                button: PhaseButton(title: CoreStrings.commonClose, identifier: "room-close", prominent: true) { room.dismiss() }
            )
            .accessibilityIdentifier("room-failed")
        } else if room.phase == .ended {
            PhaseScreen(
                title: MeetStrings.roomEnded,
                description: room.title.isEmpty ? nil : room.title,
                systemImage: "phone.down",
                button: PhaseButton(title: CoreStrings.commonClose, identifier: "room-close", prominent: true) { room.dismiss() }
            )
            .accessibilityIdentifier("room-ended")
        } else {
            InRoomView(room: room, userID: userID, onMinimize: onClose)
        }
    }

    private var failureTitle: String {
        switch room.problem {
        case .unjoinable: MeetStrings.roomUnjoinable
        case .locked: MeetStrings.roomLocked
        case .failed, nil: MeetStrings.roomFailed
        }
    }

    private func leave() {
        // Not another meeting the room is still in, before this one took over.
        if mine { room.leave() }
        // Before the room was ever this meeting's, nothing else closes the screen.
        if !seen { onClose() }
    }
}

// MARK: - Joining, waiting, ended, failed

private struct PhaseButton {
    let title: String
    let identifier: String
    let prominent: Bool
    let action: () -> Void
}

/// A full screen with one message: connecting, waiting for the host, ended, failed.
private struct PhaseScreen: View {
    let title: String
    let description: String?
    var busy = false
    var systemImage: String?
    var onMinimize: (() -> Void)?
    let button: PhaseButton

    var body: some View {
        VStack(spacing: Tokens.Spacing.l) {
            if let onMinimize {
                HStack {
                    MinimizeButton(action: onMinimize)
                    Spacer()
                }
            }
            Spacer()
            if busy {
                ProgressView().controlSize(.large)
            } else if let systemImage {
                Image(systemName: systemImage)
                    .font(.system(size: 40))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                    .accessibilityHidden(true)
            }
            Text(title)
                .font(.inter(.title3, weight: .semibold))
                .multilineTextAlignment(.center)
            if let description {
                Text(description)
                    .font(.inter(.subheadline))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                    .multilineTextAlignment(.center)
            }
            Group {
                if button.prominent {
                    Button(action: button.action) { Text(button.title).frame(minWidth: 160) }
                        .buttonStyle(.borderedProminent)
                } else {
                    Button(action: button.action) { Text(button.title).frame(minWidth: 160) }
                        .buttonStyle(.bordered)
                }
            }
            .controlSize(.large)
            .padding(.top, Tokens.Spacing.s)
            .accessibilityIdentifier(button.identifier)
            Spacer()
            Spacer()
        }
        .padding(Tokens.Spacing.xl)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityElement(children: .contain)
    }
}

/// Off the room screen, still in the meeting.
private struct MinimizeButton: View {
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: "chevron.down")
                .font(.system(size: 18, weight: .semibold))
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .foregroundStyle(Tokens.Palette.foreground)
        .accessibilityLabel(MeetStrings.roomMinimize)
        .accessibilityIdentifier("room-minimize")
    }
}

// MARK: - In the room

private struct InRoomView: View {
    let room: MeetingRoom
    let userID: String
    let onMinimize: () -> Void

    @Environment(Toaster.self) private var toaster
    @Environment(\.openURL) private var openURL
    @State private var sheet: RoomSheet?

    var body: some View {
        VStack(spacing: 0) {
            topBar
            if room.reconnecting {
                Banner(text: MeetStrings.roomReconnecting, color: Tokens.Status.warning, identifier: "room-reconnecting")
            }
            if room.isHost, !room.waiting.isEmpty {
                Banner(text: MeetStrings.roomWaiting(room.waiting.count), color: Tokens.Status.info, identifier: "room-waiting") {
                    sheet = .waiting
                }
            }
            if room.micDenied {
                Banner(text: MeetStrings.roomMicDenied, color: Tokens.Status.danger, identifier: "room-mic-denied", action: openSettings)
            } else if room.cameraDenied {
                Banner(text: MeetStrings.roomCameraDenied, color: Tokens.Status.warning, identifier: "room-camera-denied", action: openSettings)
            }
            StageView(room: room)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            controls
        }
        .sheet(item: $sheet) { which in
            Group {
                switch which {
                case .people:
                    PeopleSheet(room: room)
                        .presentationDetents([.medium, .large])
                case .chat:
                    ChatSheet(room: room, userID: userID)
                        .presentationDetents([.large])
                case .waiting:
                    WaitingSheet(room: room)
                        .presentationDetents([.medium, .large])
                case .leave:
                    LeaveSheet(room: room) { sheet = nil }
                        .presentationDetents([.height(280)])
                }
            }
            .toastOverlay(toaster)
        }
    }

    private var topBar: some View {
        HStack(spacing: Tokens.Spacing.xs) {
            MinimizeButton(action: onMinimize)
            VStack(alignment: .leading, spacing: 2) {
                Text(room.title.isEmpty ? MeetStrings.listUntitled : room.title)
                    .font(.inter(.headline))
                    .lineLimit(1)
                    .accessibilityIdentifier("room-title")
                TimelineView(.periodic(from: .now, by: 1)) { context in
                    let elapsed = room.joinedAt.map { max(0, Int(context.date.timeIntervalSince($0))) } ?? 0
                    Text(MeetLogic.clock(elapsed))
                        .font(.system(.caption, design: .monospaced))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                        .accessibilityIdentifier("room-clock")
                }
            }
            Spacer(minLength: Tokens.Spacing.s)
            Button { sheet = .people } label: {
                BadgedIcon(systemImage: "person.2.fill", count: room.participants.count)
            }
            .accessibilityLabel(MeetStrings.roomPeople)
            .accessibilityIdentifier("room-people")
            Button { sheet = .chat } label: {
                BadgedIcon(systemImage: "bubble.left.and.bubble.right.fill", count: room.unread)
            }
            .accessibilityLabel(MeetStrings.roomChat)
            .accessibilityIdentifier("room-chat")
        }
        .foregroundStyle(Tokens.Palette.foreground)
        .padding(.leading, Tokens.Spacing.xs)
        .padding(.trailing, Tokens.Spacing.s)
        .padding(.top, Tokens.Spacing.xs)
    }

    private var controls: some View {
        HStack(spacing: Tokens.Spacing.m) {
            RoundButton(
                systemImage: room.micOn ? "mic.fill" : "mic.slash.fill",
                label: room.micOn ? MeetStrings.roomMute : MeetStrings.roomUnmute,
                identifier: "room-mic",
                active: room.micOn
            ) { room.toggleMic() }
            if !room.audioOnly {
                RoundButton(
                    systemImage: room.cameraOn ? "video.fill" : "video.slash.fill",
                    label: room.cameraOn ? MeetStrings.roomCameraOff : MeetStrings.roomCameraOn,
                    identifier: "room-camera",
                    active: room.cameraOn
                ) { room.toggleCamera() }
            }
            if room.cameraOn {
                RoundButton(
                    systemImage: "arrow.triangle.2.circlepath.camera",
                    label: MeetStrings.roomFlipCamera,
                    identifier: "room-flip"
                ) { room.flipCamera() }
            }
            // The system's own route picker: speaker, earpiece, headset, AirPods.
            AudioRoutePicker()
                .frame(width: 56, height: 56)
                .background(Tokens.Palette.secondary, in: Circle())
                .accessibilityLabel(MeetStrings.roomAudioRoute)
                .accessibilityIdentifier("room-audio-route")
            RoundButton(
                systemImage: "phone.down.fill",
                label: MeetStrings.roomLeave,
                identifier: "room-leave",
                danger: true
            ) {
                if room.isHost { sheet = .leave } else { room.leave() }
            }
        }
        .padding(.vertical, Tokens.Spacing.m)
        .frame(maxWidth: .infinity)
    }

    private func openSettings() {
        if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
    }
}

/// A coloured strip under the top bar: reconnecting, guests waiting, a permission missing.
private struct Banner: View {
    let text: String
    let color: Color
    let identifier: String
    var action: (() -> Void)?

    var body: some View {
        let label = Text(text)
            .font(.inter(.subheadline))
            .foregroundStyle(.white)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, Tokens.Spacing.m)
            .padding(.vertical, Tokens.Spacing.s)
            .background(color, in: RoundedRectangle(cornerRadius: Tokens.Radius.medium))
        Group {
            if let action {
                Button(action: action) { label }.buttonStyle(.plain)
            } else {
                label
            }
        }
        .padding(.horizontal, Tokens.Spacing.l)
        .padding(.vertical, Tokens.Spacing.xs)
        .accessibilityIdentifier(identifier)
    }
}

private struct BadgedIcon: View {
    let systemImage: String
    let count: Int

    var body: some View {
        Image(systemName: systemImage)
            .font(.system(size: 18))
            .frame(width: 44, height: 44)
            .overlay(alignment: .topTrailing) {
                if count > 0 {
                    Text(String(count))
                        .font(.inter(size: 11, weight: .semibold))
                        .foregroundStyle(Tokens.Palette.primaryForeground)
                        .padding(.horizontal, 5)
                        .frame(minWidth: 18, minHeight: 18)
                        .background(Tokens.Palette.primary, in: Capsule())
                        .offset(x: -2, y: 4)
                }
            }
            .contentShape(Rectangle())
    }
}

/// A 56 pt round control: on, off (inverted), or the red Leave.
private struct RoundButton: View {
    let systemImage: String
    let label: String
    let identifier: String
    var active = true
    var danger = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: systemImage)
                .font(.system(size: 20))
                .frame(width: 56, height: 56)
                .foregroundStyle(danger ? Color.white : active ? Tokens.Palette.secondaryForeground : Tokens.Palette.background)
                .background(danger ? Tokens.Status.danger : active ? Tokens.Palette.secondary : Tokens.Palette.foreground, in: Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityIdentifier(identifier)
    }
}

// MARK: - The stage

/// A screen someone shares, large, with everyone in a strip under it; else the grid.
private struct StageView: View {
    let room: MeetingRoom

    var body: some View {
        let people = room.participants
        ZStack(alignment: .bottom) {
            if let sharer = room.sharer, let screen = sharer.screen {
                VStack(spacing: Tokens.Spacing.s) {
                    ZStack(alignment: .bottomLeading) {
                        tileColor
                        CallVideoView(screen, fit: true)
                        NameLabel(text: MeetStrings.roomSharing(name: displayName(sharer)), micOn: true)
                    }
                    .clipShape(RoundedRectangle(cornerRadius: Tokens.Radius.large))
                    .accessibilityElement(children: .contain)
                    .accessibilityIdentifier("room-screen")
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: Tokens.Spacing.s) {
                            ForEach(people) { person in
                                TileView(person: person)
                                    .frame(width: 128, height: 96)
                            }
                        }
                    }
                    .frame(height: 96)
                }
            } else {
                let keys = MeetLogic.stageOrder(people.map(\.id), recentSpeakers: room.recentSpeakers, limit: maxTiles)
                let shown = keys.compactMap { key in people.first { $0.id == key } }
                let columns = MeetLogic.gridColumns(shown.count)
                let rows = stride(from: 0, to: shown.count, by: columns).map { Array(shown[$0 ..< min($0 + columns, shown.count)]) }
                VStack(spacing: Tokens.Spacing.s) {
                    ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                        HStack(spacing: Tokens.Spacing.s) {
                            ForEach(row) { person in
                                TileView(person: person)
                                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                            }
                            if row.count < columns {
                                Color.clear.frame(maxWidth: .infinity, maxHeight: .infinity)
                            }
                        }
                    }
                }
            }
            if !people.contains(where: { !$0.isLocal }) {
                VStack(alignment: .leading, spacing: Tokens.Spacing.xs) {
                    Text(MeetStrings.roomAlone).font(.inter(.subheadline, weight: .semibold))
                    if let code = room.joinCode {
                        Text(MeetStrings.roomAloneHint(code: code))
                            .font(.inter(.subheadline))
                            .foregroundStyle(Tokens.Palette.mutedForeground)
                    }
                }
                .padding(Tokens.Spacing.m)
                .background(Tokens.Palette.card, in: RoundedRectangle(cornerRadius: Tokens.Radius.large))
                .padding(Tokens.Spacing.m)
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("room-alone")
            }
        }
        .padding(Tokens.Spacing.s)
    }
}

/// One person: their camera, else their avatar; a green edge while they speak.
private struct TileView: View {
    let person: CallParticipant

    var body: some View {
        let name = displayName(person)
        ZStack {
            tileColor
            if let camera = person.camera {
                // LiveKit mirrors the local front camera itself.
                CallVideoView(camera)
            } else {
                AvatarView(name: name, size: 64)
            }
        }
        .overlay(alignment: .bottomLeading) { NameLabel(text: name, micOn: person.micOn) }
        .clipShape(RoundedRectangle(cornerRadius: Tokens.Radius.large))
        .overlay {
            if person.isSpeaking {
                RoundedRectangle(cornerRadius: Tokens.Radius.large).stroke(Tokens.Status.success, lineWidth: 3)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("room-tile")
    }
}

private struct NameLabel: View {
    let text: String
    let micOn: Bool

    var body: some View {
        HStack(spacing: Tokens.Spacing.xs) {
            if !micOn {
                Image(systemName: "mic.slash.fill")
                    .font(.system(size: 11))
                    .accessibilityLabel(MeetStrings.roomMuted)
            }
            Text(text)
                .font(.inter(.caption, weight: .medium))
                .lineLimit(1)
        }
        .foregroundStyle(.white)
        .padding(.horizontal, Tokens.Spacing.s)
        .padding(.vertical, 2)
        .background(Color.black.opacity(0.55), in: RoundedRectangle(cornerRadius: Tokens.Radius.small))
        .padding(Tokens.Spacing.s)
    }
}

private func displayName(_ person: CallParticipant) -> String {
    if person.isLocal { return MeetStrings.roomYou }
    if let name = person.name, !name.trimmingCharacters(in: .whitespaces).isEmpty { return name }
    return person.identity ?? ""
}

// MARK: - Sheets

/// A sheet's own navigation bar, with a Close button.
private struct SheetFrame<Content: View>: View {
    let title: String
    @ViewBuilder var content: () -> Content
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            content()
                .navigationTitle(title)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button(CoreStrings.commonClose) { dismiss() }
                    }
                }
        }
    }
}

/// Who's in the room.
private struct PeopleSheet: View {
    let room: MeetingRoom

    var body: some View {
        SheetFrame(title: MeetStrings.roomPeople) {
            List(room.participants) { person in
                let name = displayName(person)
                HStack(spacing: Tokens.Spacing.m) {
                    AvatarView(name: name)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(name).font(.inter(.subheadline)).lineLimit(1)
                        if person.isLocal, room.isHost {
                            Text(MeetStrings.roomHost)
                                .font(.inter(.caption))
                                .foregroundStyle(Tokens.Palette.mutedForeground)
                        }
                    }
                    Spacer()
                    Image(systemName: person.micOn ? "mic.fill" : "mic.slash.fill")
                        .foregroundStyle(person.isSpeaking ? Tokens.Status.success : Tokens.Palette.mutedForeground)
                        .accessibilityLabel(MeetStrings.roomMuted)
                        .accessibilityHidden(person.micOn)
                }
            }
            .listStyle(.plain)
            .accessibilityIdentifier("room-participants-sheet")
        }
    }
}

/// The meeting chat (`/api/meeting-messages`), newest at the bottom.
private struct ChatSheet: View {
    let room: MeetingRoom
    let userID: String

    @Environment(Toaster.self) private var toaster
    @State private var text = ""
    @State private var sending = false

    var body: some View {
        SheetFrame(title: MeetStrings.chatTitle) {
            ScrollViewReader { proxy in
                List {
                    if room.messages.isEmpty {
                        Text(MeetStrings.chatEmpty)
                            .font(.inter(.subheadline))
                            .foregroundStyle(Tokens.Palette.mutedForeground)
                            .frame(maxWidth: .infinity)
                            .listRowSeparator(.hidden)
                    }
                    ForEach(room.messages) { message in
                        ChatBubble(message: message, mine: message.authorID == userID)
                            .listRowInsets(EdgeInsets())
                            .listRowSeparator(.hidden)
                            .id(message.id)
                    }
                }
                .listStyle(.plain)
                .accessibilityIdentifier("chat-list")
                .onChange(of: room.messages.count, initial: true) { _, _ in
                    guard let last = room.messages.last else { return }
                    withAnimation { proxy.scrollTo(last.id, anchor: .bottom) }
                }
            }
            .safeAreaInset(edge: .bottom) { composer }
        }
        .onAppear { room.chatVisible(true) }
        .onDisappear { room.chatVisible(false) }
    }

    private var composer: some View {
        HStack(spacing: Tokens.Spacing.s) {
            TextField(MeetStrings.chatPlaceholder, text: $text, axis: .vertical)
                .lineLimit(1 ... 4)
                .textFieldStyle(.roundedBorder)
                .accessibilityIdentifier("chat-input")
            Button(action: send) {
                Image(systemName: "paperplane.fill")
                    .font(.system(size: 18))
                    .frame(width: 44, height: 44)
            }
            .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || sending)
            .accessibilityLabel(MeetStrings.chatSend)
            .accessibilityIdentifier("chat-send")
        }
        .padding(.horizontal, Tokens.Spacing.l)
        .padding(.vertical, Tokens.Spacing.s)
        .background(.bar)
    }

    private func send() {
        let message = text
        sending = true
        Task {
            if await room.send(message) {
                text = ""
            } else {
                toaster.show(MeetStrings.chatFailed)
            }
            sending = false
        }
    }
}

/// The host's waiting room: let a guest in, or not.
private struct WaitingSheet: View {
    let room: MeetingRoom
    @Environment(Toaster.self) private var toaster

    var body: some View {
        SheetFrame(title: MeetStrings.waitlistTitle) {
            List {
                if room.waiting.isEmpty {
                    Text(MeetStrings.waitlistEmpty)
                        .font(.inter(.subheadline))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                }
                ForEach(room.waiting) { guest in
                    HStack(spacing: Tokens.Spacing.m) {
                        AvatarView(name: guest.name)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(guest.name).font(.inter(.subheadline)).lineLimit(1)
                            Text(guest.email)
                                .font(.inter(.caption))
                                .foregroundStyle(Tokens.Palette.mutedForeground)
                                .lineLimit(1)
                        }
                        Spacer()
                        Button(MeetStrings.waitlistDeny) { decide(guest, admit: false) }
                            .buttonStyle(.borderless)
                            .accessibilityIdentifier("waitlist-deny")
                        Button(MeetStrings.waitlistAdmit) { decide(guest, admit: true) }
                            .buttonStyle(.borderedProminent)
                            .controlSize(.small)
                            .accessibilityIdentifier("waitlist-admit")
                    }
                }
            }
            .listStyle(.plain)
            .accessibilityIdentifier("waitlist")
        }
    }

    private func decide(_ guest: WaitingGuest, admit: Bool) {
        Task {
            if !(await room.decide(guest, admit: admit)) { toaster.show(MeetStrings.meetingActionFailed) }
        }
    }
}

/// The host leaves: just them, or the meeting for everyone.
private struct LeaveSheet: View {
    let room: MeetingRoom
    let onDone: () -> Void
    @Environment(Toaster.self) private var toaster

    var body: some View {
        VStack(alignment: .leading, spacing: Tokens.Spacing.m) {
            Text(MeetStrings.roomEndTitle).font(.inter(.headline))
            Text(MeetStrings.roomEndMessage)
                .font(.inter(.subheadline))
                .foregroundStyle(Tokens.Palette.mutedForeground)
            Button {
                onDone()
                room.leave()
            } label: {
                Text(MeetStrings.roomLeaveMeeting).frame(maxWidth: .infinity)
            }
            .buttonStyle(.bordered)
            .controlSize(.large)
            .accessibilityIdentifier("room-leave-confirm")
            Button {
                onDone()
                Task {
                    if !(await room.endForAll()) { toaster.show(MeetStrings.meetingActionFailed) }
                }
            } label: {
                Text(MeetStrings.roomEndForAll).frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent)
            .tint(Tokens.Status.danger)
            .controlSize(.large)
            .accessibilityIdentifier("room-end-all")
        }
        .padding(Tokens.Spacing.l)
        .frame(maxHeight: .infinity, alignment: .top)
    }
}
