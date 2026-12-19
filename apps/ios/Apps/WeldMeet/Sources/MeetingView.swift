import AVKit
import SwiftUI
import WeldCore
import WeldUI

/// What a past meeting left behind: its recording, transcript and chat.
private struct Afterwards {
    let recording: Recording?
    let transcript: Transcript?
    let chat: [ChatMessage]
}

/// One meeting (the web's `$meetingId` page), drawn as WeldCRM draws a
/// company or a person: the meeting beside the back button, Join and a ⋮
/// (share, copy, rename, invite, cancel) on the right, then the panel's tabs:
/// Details as property rows, People, and once it's over its recording,
/// transcript and chat.
struct MeetingView: View {
    let env: AppEnvironment
    let store: MeetStore
    let id: String
    let userID: String
    let workspaceID: String
    let onJoin: (String) -> Void

    @Environment(Toaster.self) private var toaster
    @Environment(MeetingRoom.self) private var room
    @State private var meeting: Meeting?
    @State private var error: APIError?
    @State private var afterwards: Afterwards?
    @State private var renaming = false
    @State private var newTitle = ""
    @State private var inviting = false
    @State private var inviteEmail = ""
    @State private var cancelling = false

    @State private var activeTab = "details"

    var body: some View {
        Group {
            if let meeting {
                page(meeting)
            } else if error != nil {
                LoadErrorView(error: error) { await load() }
            } else {
                ProgressView()
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Tokens.Palette.background)
        // The name sits beside the back button (the panel's header), not in the middle.
        .navigationTitle("")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if let meeting {
                identityItem(meeting)
                ToolbarItemGroup(placement: .topBarTrailing) {
                    if meeting.canJoin {
                        joinButton(meeting)
                    }
                    actionsMenu(meeting)
                }
            }
        }
        .task { await load() }
        .realtimeRefresh(env, topics: meetingTopics) { await load() }
        // Started, left or ended from the room: Gepland, Bezig and Afgelopen move on here too.
        .onChange(of: room.changes) { _, _ in Task { await load() } }
        .alert(MeetStrings.meetingRenameTitle, isPresented: $renaming) {
            TextField(MeetStrings.meetingNameLabel, text: $newTitle)
                .accessibilityIdentifier("rename-field")
            Button(CoreStrings.commonSave) {
                let title = newTitle.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !title.isEmpty else { return }
                change(done: MeetStrings.meetingRenamed) { try await store.rename(id, title: title) }
            }
            .accessibilityIdentifier("rename-confirm")
            Button(CoreStrings.commonCancel, role: .cancel) {}
        }
        .alert(MeetStrings.meetingInvite, isPresented: $inviting) {
            TextField(MeetStrings.meetingInviteEmail, text: $inviteEmail)
                .keyboardType(.emailAddress)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .accessibilityIdentifier("invite-field")
            Button(MeetStrings.meetingInviteSend) {
                let email = inviteEmail.trimmingCharacters(in: .whitespacesAndNewlines)
                guard MeetLogic.isEmail(email) else {
                    toaster.show(MeetStrings.meetingInvalidEmail)
                    return
                }
                change(done: MeetStrings.meetingInvited) { try await store.invite(id, email: email) }
            }
            .accessibilityIdentifier("invite-confirm")
            Button(CoreStrings.commonCancel, role: .cancel) {}
        } message: {
            Text(MeetStrings.meetingInviteHint)
        }
        .alert(MeetStrings.meetingCancelTitle, isPresented: $cancelling) {
            Button(MeetStrings.meetingCancel, role: .destructive) {
                change(done: MeetStrings.meetingCancelled) { try await store.cancel(id) }
            }
            .accessibilityIdentifier("cancel-confirm")
            Button(MeetStrings.meetingCancelKeep, role: .cancel) {}
        } message: {
            Text(MeetStrings.meetingCancelMessage)
        }
    }

    // MARK: Header

    /// The meeting beside the back button, as WeldCRM's record and WeldChat's
    /// chat: its letter in a glass circle the size of the back button, the
    /// name beside it without glass.
    @ToolbarContentBuilder
    private func identityItem(_ meeting: Meeting) -> some ToolbarContent {
        if #available(iOS 26.0, *) {
            ToolbarItem(placement: .topBarLeading) { identity(meeting) }
                .sharedBackgroundVisibility(.hidden)
        } else {
            ToolbarItem(placement: .topBarLeading) { identity(meeting) }
        }
    }

    private func identity(_ meeting: Meeting) -> some View {
        let title = meetingTitle(meeting)
        // The bar proposes no width: cap the name so the buttons keep their room.
        return RecordNameWidth(cap: meeting.canJoin ? 180 : 230) {
            HStack(spacing: Tokens.Spacing.s) {
                RecordAvatar(initials: String(title.prefix(1)).uppercased(), size: 30, extraRounding: 3, letterScale: 0.42)
                    .frame(width: 44, height: 44)
                    .avatarGlass()
                Text(title)
                    .font(.inter(size: 15, weight: .semibold))
                    .foregroundStyle(Tokens.Palette.foreground)
                    .lineLimit(1)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
        .accessibilityIdentifier("meeting-title")
    }

    /// Into the room, as WeldChat's call button in a chat's header.
    private func joinButton(_ meeting: Meeting) -> some View {
        let starts = meeting.isOrganizer(userID) && meeting.status != .live
        return Button {
            onJoin(meeting.id)
        } label: {
            LucideIcon("lucide-video")
        }
        .accessibilityLabel(starts ? MeetStrings.meetingStart : MeetStrings.meetingJoin)
        .accessibilityIdentifier("meeting-join")
    }

    /// One glass ⋮: share the invitation, copy the link or the code; for the
    /// organizer rename and invite; cancelling last.
    private func actionsMenu(_ meeting: Meeting) -> some View {
        let organizes = meeting.isOrganizer(userID)
        return Menu {
            if let code = meeting.joinCode {
                let link = shareLink(code)
                Section {
                    ShareLink(item: MeetStrings.meetingShareText(title: meeting.title, link: link)) {
                        Label(MeetStrings.meetingShare, image: "lucide-share-2")
                    }
                    .accessibilityIdentifier("meeting-share")
                    Button {
                        copy(link, done: MeetStrings.meetingLinkCopied)
                    } label: {
                        Label(MeetStrings.meetingCopyLink, image: "lucide-link")
                    }
                    .accessibilityIdentifier("meeting-menu-copy-link")
                    Button {
                        copy(code, done: MeetStrings.meetingCodeCopied)
                    } label: {
                        Label(MeetStrings.meetingCopyCode, image: "lucide-copy")
                    }
                    .accessibilityIdentifier("meeting-menu-copy-code")
                }
            }
            if organizes, meeting.canJoin {
                Section {
                    Button {
                        newTitle = meeting.title
                        renaming = true
                    } label: {
                        Label(MeetStrings.meetingRename, image: "lucide-pencil")
                    }
                    .accessibilityIdentifier("meeting-rename")
                    Button {
                        inviteEmail = ""
                        inviting = true
                    } label: {
                        Label(MeetStrings.meetingInvite, image: "lucide-user-plus")
                    }
                    .accessibilityIdentifier("meeting-invite")
                }
            }
            if organizes, meeting.status == .scheduled {
                Divider()
                Button(role: .destructive) {
                    cancelling = true
                } label: {
                    Label(MeetStrings.meetingCancel, image: "lucide-circle-x")
                }
                .accessibilityIdentifier("meeting-cancel")
            }
        } label: {
            LucideIcon("lucide-ellipsis-vertical")
        }
        .accessibilityLabel(MeetStrings.meetingMoreActions)
        .accessibilityIdentifier("meeting-actions")
    }

    // MARK: Page

    /// The panel's tabs: Details and People, and once it's over what it left
    /// behind: the recording, the transcript, the chat.
    private func tabs(_ meeting: Meeting) -> [RecordTab] {
        var tabs = [
            RecordTab(key: "details", label: MeetStrings.meetingDetails, icon: "lucide-chart-no-axes-gantt"),
            RecordTab(key: "people", label: MeetStrings.meetingAttendees, icon: "lucide-users", count: people(meeting).count),
        ]
        if let afterwards {
            if afterwards.recording != nil {
                tabs.append(RecordTab(key: "recording", label: MeetStrings.recordingTitle, icon: "lucide-video"))
            }
            if afterwards.transcript != nil {
                tabs.append(RecordTab(key: "transcript", label: MeetStrings.transcriptTitle, icon: "lucide-file-text"))
            }
            tabs.append(RecordTab(key: "chat", label: MeetStrings.meetingChatHistory, icon: "lucide-message-circle", count: afterwards.chat.isEmpty ? nil : afterwards.chat.count))
        }
        return tabs
    }

    private func page(_ meeting: Meeting) -> some View {
        let all = tabs(meeting)
        let open = all.contains { $0.key == activeTab } ? activeTab : "details"
        return List {
            // The tabs draw the line under them: no second one above the first row.
            Section {
                switch open {
                case "people": peopleTab(meeting)
                case "recording": recordingTab()
                case "transcript": transcriptTab()
                case "chat": chatTab()
                default: detailsTab(meeting)
                }
            }
            .listSectionSeparator(.hidden, edges: .top)
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .background(Tokens.Palette.background)
        .recordTabsOnTop(RecordTabs(tabs: all, active: open) { activeTab = $0 })
        .contentMargins(.bottom, 40, for: .scrollContent)
        .refreshable { await load() }
        .accessibilityIdentifier("meeting")
    }

    // MARK: Details

    private func detailsTab(_ meeting: Meeting) -> some View {
        let organizes = meeting.isOrganizer(userID)
        return VStack(alignment: .leading, spacing: 4) {
            PropertyRow(
                icon: "lucide-bookmark", label: MeetStrings.meetingNameLabel, tag: "detail-name",
                onTap: organizes && meeting.canJoin ? {
                    newTitle = meeting.title
                    renaming = true
                } : nil
            ) {
                value(meetingTitle(meeting))
            }
            PropertyRow(icon: "lucide-flag", label: MeetStrings.meetingStatus, tag: "detail-status") {
                MeetingStatusBadge(status: meeting.status)
            }
            PropertyRow(icon: "lucide-calendar", label: MeetStrings.newMeetingDate, tag: "detail-date") {
                value(whenText(meeting))
            }
            if let duration = plannedDuration(meeting) {
                PropertyRow(icon: "lucide-clock", label: MeetStrings.newMeetingDuration, tag: "detail-duration") {
                    value(duration)
                }
            }
            PropertyRow(icon: "lucide-user", label: MeetStrings.meetingOrganizer, tag: "detail-organizer") {
                let name = organizerName(meeting)
                HStack(spacing: 6) {
                    RecordAvatar(initials: AvatarView.initials(of: name), size: 18)
                    Text(meeting.organizerID == userID ? MeetStrings.meetingYou : name)
                        .font(.inter(size: 14))
                        .foregroundStyle(Tokens.Palette.foreground)
                        .lineLimit(1)
                }
            }
            if let description = meeting.description {
                PropertyRow(icon: "lucide-sticky-note", label: MeetStrings.newMeetingDescription, tag: "detail-description") {
                    value(description)
                }
            }
            if let code = meeting.joinCode {
                PropertyRow(icon: "lucide-hash", label: MeetStrings.meetingJoinCode, tag: "detail-code") {
                    HStack(spacing: 8) {
                        Text(code)
                            .font(.system(size: 14, design: .monospaced))
                            .foregroundStyle(Tokens.Palette.foreground)
                            .textSelection(.enabled)
                            .accessibilityIdentifier("meeting-code")
                        Spacer(minLength: 0)
                        copyButton(MeetStrings.meetingCopyCode, tag: "meeting-copy-code") {
                            copy(code, done: MeetStrings.meetingCodeCopied)
                        }
                    }
                }
                let link = shareLink(code)
                PropertyRow(icon: "lucide-link", label: MeetStrings.meetingLink, tag: "detail-link") {
                    HStack(spacing: 8) {
                        Text(link)
                            .font(.inter(size: 14))
                            .foregroundStyle(Tokens.Palette.link)
                            .lineLimit(1)
                            .truncationMode(.middle)
                        Spacer(minLength: 0)
                        copyButton(MeetStrings.meetingCopyLink, tag: "meeting-copy-link") {
                            copy(link, done: MeetStrings.meetingLinkCopied)
                        }
                    }
                }
            }
            if organizes, meeting.canJoin {
                PropertyRow(icon: "lucide-door-open", label: MeetStrings.meetingWaitingRoom, tag: "detail-waiting-room") {
                    HStack {
                        Spacer(minLength: 0)
                        Toggle(MeetStrings.meetingWaitingRoom, isOn: Binding(
                            get: { meeting.waitingRoom },
                            set: { on in change(done: nil) { try await store.setWaitingRoom(id, on: on) } }
                        ))
                        .labelsHidden()
                        .accessibilityHint(MeetStrings.meetingWaitingRoomHint)
                        .accessibilityIdentifier("meeting-waiting-room")
                    }
                }
            }
        }
        .padding(Tokens.Spacing.l)
        .frame(maxWidth: .infinity, alignment: .leading)
        .recordRow(insets: EdgeInsets())
        .listRowSeparator(.hidden)
    }

    private func value(_ text: String) -> some View {
        Text(text)
            .font(.inter(size: 14))
            .foregroundStyle(Tokens.Palette.foreground)
            .fixedSize(horizontal: false, vertical: true)
    }

    /// A small muted copy button at the end of a row.
    private func copyButton(_ label: String, tag: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            LucideIcon("lucide-copy")
                .font(.system(size: 15))
                .foregroundStyle(Tokens.Palette.mutedForeground)
                .frame(width: 32, height: 32)
                .contentShape(Rectangle())
        }
        .buttonStyle(.borderless)
        .accessibilityLabel(label)
        .accessibilityIdentifier(tag)
    }

    // MARK: People

    /// The organizer first, then everyone invited.
    private func people(_ meeting: Meeting) -> [Attendee] {
        let organizer = meeting.attendees.first { $0.isOrganizer || $0.userID == meeting.organizerID }
            ?? Attendee(userID: meeting.organizerID, name: meeting.organizerName, email: nil, avatar: meeting.organizerAvatar, isOrganizer: true)
        let others = meeting.attendees.filter { !$0.isOrganizer && $0.userID != meeting.organizerID }
        return [organizer] + others
    }

    @ViewBuilder
    private func peopleTab(_ meeting: Meeting) -> some View {
        if meeting.isOrganizer(userID), meeting.canJoin {
            Button {
                inviteEmail = ""
                inviting = true
            } label: {
                HStack(spacing: Tokens.Spacing.s) {
                    LucideIcon("lucide-plus")
                        .font(.system(size: 15, weight: .medium))
                    Text(MeetStrings.meetingInvite)
                        .font(.inter(.subheadline))
                    Spacer(minLength: 0)
                }
                .foregroundStyle(Tokens.Palette.link)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("meeting-invite-row")
            .recordRow()
        }
        ForEach(Array(people(meeting).enumerated()), id: \.offset) { _, person in
            let organizer = person.isOrganizer || person.userID == meeting.organizerID
            let name = person.userID == userID ? MeetStrings.meetingYou : (organizer ? organizerName(meeting) : person.label)
            HStack(spacing: Tokens.Spacing.m) {
                AvatarView(name: organizer ? organizerName(meeting) : person.label, url: person.avatar.flatMap(URL.init(string:)), size: 32)
                VStack(alignment: .leading, spacing: 2) {
                    Text(name)
                        .font(.inter(.subheadline, weight: .semibold))
                        .foregroundStyle(Tokens.Palette.foreground)
                        .lineLimit(1)
                    if let email = person.email, email != name {
                        Text(email)
                            .font(.inter(.caption))
                            .foregroundStyle(Tokens.Palette.mutedForeground)
                            .lineLimit(1)
                    }
                }
                Spacer(minLength: 0)
                if organizer {
                    StatusBadge(MeetStrings.meetingOrganizer, color: Tokens.Status.info)
                        .lineLimit(1)
                }
            }
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("meeting-person")
            .recordRow()
        }
    }

    // MARK: Afterwards

    @ViewBuilder
    private func recordingTab() -> some View {
        if let recording = afterwards?.recording {
            switch recording.status {
            case .ready:
                let video = recording.videoURL.flatMap(URL.init(string:))
                let audio = recording.audioURL.flatMap(URL.init(string:))
                if video != nil || audio != nil {
                    RecordingStage(video: video, audio: audio, duration: durationText(recording.durationSeconds))
                        .recordRow()
                        .listRowSeparator(.hidden)
                }
            case .recording:
                note(MeetStrings.recordingRecording)
            case .processing, .other:
                note(MeetStrings.recordingProcessing)
            case .failed:
                note(MeetStrings.recordingFailed)
            }
        }
    }

    @ViewBuilder
    private func transcriptTab() -> some View {
        if let transcript = afterwards?.transcript {
            if transcript.isFailed {
                note(MeetStrings.transcriptFailed)
            } else if !transcript.isDone {
                note(MeetStrings.transcriptProcessing)
            } else {
                if let summary = transcript.summary {
                    VStack(alignment: .leading, spacing: Tokens.Spacing.xs) {
                        Text(MeetStrings.transcriptSummary)
                            .font(.inter(.subheadline, weight: .semibold))
                            .foregroundStyle(Tokens.Palette.foreground)
                        Text(summary)
                            .font(.inter(.subheadline))
                            .foregroundStyle(Tokens.Palette.foreground)
                    }
                    .accessibilityIdentifier("transcript-summary")
                    .recordRow()
                }
                if transcript.lines.isEmpty {
                    note(MeetStrings.transcriptEmpty)
                }
                ForEach(Array(transcript.lines.enumerated()), id: \.offset) { _, line in
                    TranscriptLineRow(line: line, avatar: speakerAvatar(line.speaker))
                        .recordRow(insets: EdgeInsets(top: 10, leading: Tokens.Spacing.l, bottom: 10, trailing: Tokens.Spacing.l))
                        .listRowSeparator(.hidden)
                }
            }
        }
    }

    @ViewBuilder
    private func chatTab() -> some View {
        let chat = afterwards?.chat ?? []
        if chat.isEmpty {
            note(MeetStrings.meetingNoChat)
        }
        ForEach(chat) { message in
            ChatBubble(message: message, mine: message.authorID == userID)
                // The first message keeps the page's side margin from the tabs above it.
                .listRowInsets(EdgeInsets(top: message.id == chat.first?.id ? Tokens.Spacing.m : 0, leading: 0, bottom: 0, trailing: 0))
                .listRowBackground(Tokens.Palette.background)
                .listRowSeparator(.hidden)
        }
    }

    // MARK: Helpers

    /// A speaker's photo, when they're on the meeting's list under that name.
    private func speakerAvatar(_ speaker: String?) -> URL? {
        guard let speaker, let meeting else { return nil }
        return meeting.attendees.first { $0.label == speaker }?.avatar.flatMap(URL.init(string:))
    }

    /// The organizer's name: a single meeting comes without it, but they're on the attendee list.
    private func organizerName(_ meeting: Meeting) -> String {
        if let name = meeting.organizerName { return name }
        return meeting.attendees.first { $0.isOrganizer || $0.userID == meeting.organizerID }?.label ?? ""
    }

    /// How long it's planned for; once it's over, how long it ran.
    private func plannedDuration(_ meeting: Meeting) -> String? {
        if let ran = meeting.lastSession?.durationSeconds, !meeting.canJoin { return durationText(ran) }
        guard let start = meeting.start, let end = meeting.end, end > start else { return nil }
        return durationText(Int(end.timeIntervalSince(start)))
    }

    private func shareLink(_ code: String) -> String {
        MeetLogic.shareLink(origin: env.serverURL.absoluteString, workspaceID: workspaceID, code: code)
    }

    private func copy(_ text: String, done: String) {
        UIPasteboard.general.string = text
        MeetFeel.success()
        toaster.show(done)
    }

    private func note(_ text: String) -> some View {
        Text(text)
            .font(.inter(.subheadline))
            .foregroundStyle(Tokens.Palette.mutedForeground)
            .frame(maxWidth: .infinity, alignment: .leading)
            .recordRow(insets: EdgeInsets(top: Tokens.Spacing.l, leading: Tokens.Spacing.l, bottom: Tokens.Spacing.l, trailing: Tokens.Spacing.l))
            .listRowSeparator(.hidden)
    }

    private func load() async {
        do {
            let loaded = try await store.meeting(id)
            meeting = loaded
            error = nil
            if loaded.status == .completed || loaded.status == .failed {
                let recording = try? await store.recording(id)
                let transcript = try? await store.transcript(id)
                let chat = (try? await store.messages(id)) ?? []
                afterwards = Afterwards(recording: recording, transcript: transcript, chat: chat)
            }
        } catch {
            guard !Task.isCancelled else { return }
            self.error = APIError.from(error)
        }
    }

    /// Runs a change, then reloads; `done` is the toast for it.
    private func change(done: String?, _ action: @escaping () async throws -> Void) {
        Task {
            do {
                try await action()
                MeetFeel.success()
                if let done { toaster.show(done) }
                await load()
            } catch {
                MeetFeel.error()
                toaster.show(MeetStrings.meetingActionFailed)
            }
        }
    }
}

// MARK: - Recording

/// The recording, played here: the system's player in a 16:9 frame (its own
/// controls over the picture, full screen, picture in picture, AirPlay), and
/// under it the choice between watching and only listening when there's both.
private struct RecordingStage: View {
    let video: URL?
    let audio: URL?
    let duration: String?

    @State private var player = AVPlayer()
    @State private var listening = false

    private var source: URL? { listening ? (audio ?? video) : (video ?? audio) }

    var body: some View {
        VStack(alignment: .leading, spacing: Tokens.Spacing.m) {
            RecordingPlayer(player: player)
                .aspectRatio(16 / 9, contentMode: .fit)
                .background(Color.black)
                .clipShape(RoundedRectangle(cornerRadius: Tokens.Radius.xlarge, style: .continuous))
                .accessibilityIdentifier("recording-player")
            if video != nil, audio != nil {
                VStack(spacing: 0) {
                    option(icon: "lucide-play", title: MeetStrings.recordingPlay, subtitle: duration, on: !listening, tag: "recording-play") {
                        listening = false
                    }
                    Divider().overlay(Tokens.Palette.border)
                    option(icon: "lucide-volume-2", title: MeetStrings.recordingListen, subtitle: nil, on: listening, tag: "recording-listen") {
                        listening = true
                    }
                }
            } else if let duration {
                Text(duration)
                    .font(.inter(.caption))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
            }
        }
        .task(id: source) {
            guard let source else { return }
            let wasPlaying = player.timeControlStatus == .playing
            player.replaceCurrentItem(with: AVPlayerItem(url: source))
            // Sound with the silent switch on, unless a call has the audio session.
            let session = AVAudioSession.sharedInstance()
            if session.category == .soloAmbient || session.category == .ambient {
                try? session.setCategory(.playback, mode: .moviePlayback)
            }
            if wasPlaying { player.play() }
        }
        .onDisappear { player.pause() }
        .sensoryFeedback(.selection, trigger: listening)
    }

    /// Watch or listen: an icon tile, the words, a tick on the one playing.
    private func option(icon: String, title: String, subtitle: String?, on: Bool, tag: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(alignment: .center, spacing: Tokens.Spacing.m) {
                LucideIcon(icon)
                    .font(.system(size: 14))
                    .foregroundStyle(Tokens.Palette.foreground)
                    .frame(width: 32, height: 32)
                    .background(Tokens.Palette.muted, in: RoundedRectangle(cornerRadius: Tokens.Radius.small))
                VStack(alignment: .leading, spacing: 2) {
                    Text(title)
                        .font(.inter(.subheadline, weight: .medium))
                        .foregroundStyle(Tokens.Palette.foreground)
                    if let subtitle {
                        Text(subtitle)
                            .font(.inter(.caption))
                            .foregroundStyle(Tokens.Palette.mutedForeground)
                    }
                }
                Spacer(minLength: 0)
                if on {
                    LucideIcon("lucide-check")
                        .font(.system(size: 16, weight: .medium))
                        .foregroundStyle(Tokens.Palette.foreground)
                }
            }
            .padding(.vertical, Tokens.Spacing.s)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
        .accessibilityIdentifier(tag)
    }
}

/// The system's player view controller, for SwiftUI.
private struct RecordingPlayer: UIViewControllerRepresentable {
    let player: AVPlayer

    func makeUIViewController(context: Context) -> AVPlayerViewController {
        let controller = AVPlayerViewController()
        controller.player = player
        controller.videoGravity = .resizeAspect
        controller.allowsPictureInPicturePlayback = true
        controller.view.backgroundColor = .black
        return controller
    }

    func updateUIViewController(_ controller: AVPlayerViewController, context: Context) {
        if controller.player !== player { controller.player = player }
    }
}

/// One line of the transcript, as a conversation: who said it in their
/// avatar, their name and when, then what they said.
private struct TranscriptLineRow: View {
    let line: TranscriptLine
    let avatar: URL?

    var body: some View {
        let speaker = line.speaker ?? MeetStrings.transcriptSpeaker
        HStack(alignment: .top, spacing: Tokens.Spacing.m) {
            AvatarView(name: speaker, url: avatar, size: 32)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 3) {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(speaker)
                        .font(.inter(.subheadline, weight: .semibold))
                        .foregroundStyle(Tokens.Palette.foreground)
                        .lineLimit(1)
                    if let at = line.startSeconds.map({ MeetLogic.clock(Int($0)) }) {
                        Text(at)
                            .font(.inter(.caption).monospacedDigit())
                            .foregroundStyle(Tokens.Palette.mutedForeground)
                    }
                }
                Text(line.text)
                    .font(.inter(.subheadline))
                    .foregroundStyle(Tokens.Palette.foreground)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("transcript-line")
    }
}
