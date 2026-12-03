import SwiftUI
import WeldCore
import WeldUI

/// What a past meeting left behind: its recording, transcript and chat.
private struct Afterwards {
    let recording: Recording?
    let transcript: Transcript?
    let chat: [ChatMessage]
}

/// One meeting (the web's `$meetingId` page): when it is, the code to share,
/// who's invited, Join or Start; for the organizer renaming, the waiting
/// room, inviting and cancelling; once it's over its recording, transcript
/// and chat.
struct MeetingView: View {
    let env: AppEnvironment
    let store: MeetStore
    let id: String
    let userID: String
    let workspaceID: String
    let onJoin: (String) -> Void

    @Environment(Toaster.self) private var toaster
    @State private var meeting: Meeting?
    @State private var error: APIError?
    @State private var afterwards: Afterwards?
    @State private var renaming = false
    @State private var newTitle = ""
    @State private var inviting = false
    @State private var inviteEmail = ""
    @State private var cancelling = false
    @State private var transcriptShown = false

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
        .navigationTitle(MeetStrings.meetingTitle)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if let meeting, meeting.isOrganizer(userID), meeting.canJoin {
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        newTitle = meeting.title
                        renaming = true
                    } label: {
                        Image(systemName: "pencil")
                    }
                    .accessibilityLabel(MeetStrings.meetingRename)
                    .accessibilityIdentifier("meeting-rename")
                }
            }
        }
        .task { await load() }
        .realtimeRefresh(env, topics: meetingTopics) { await load() }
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

    private func page(_ meeting: Meeting) -> some View {
        let organizes = meeting.isOrganizer(userID)
        return List {
            header(meeting, organizes: organizes)
            if let code = meeting.joinCode {
                joinCode(code, meeting: meeting)
            }
            people(meeting, organizes: organizes)
            if organizes, meeting.canJoin {
                Section {
                    Toggle(isOn: Binding(
                        get: { meeting.waitingRoom },
                        set: { on in change(done: nil) { try await store.setWaitingRoom(id, on: on) } }
                    )) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(MeetStrings.meetingWaitingRoom).font(.inter(.subheadline))
                            Text(MeetStrings.meetingWaitingRoomHint).font(.inter(.caption)).foregroundStyle(Tokens.Palette.mutedForeground)
                        }
                    }
                    .accessibilityIdentifier("meeting-waiting-room")
                }
            }
            if let afterwards {
                past(afterwards)
            }
            if organizes, meeting.status == .scheduled {
                Section {
                    Button(MeetStrings.meetingCancel, role: .destructive) { cancelling = true }
                        .frame(maxWidth: .infinity)
                        .accessibilityIdentifier("meeting-cancel")
                }
            }
        }
        .accessibilityIdentifier("meeting")
    }

    private func header(_ meeting: Meeting, organizes: Bool) -> some View {
        Section {
            VStack(alignment: .leading, spacing: Tokens.Spacing.s) {
                HStack(spacing: Tokens.Spacing.s) {
                    Text(meetingTitle(meeting))
                        .font(.inter(.title3, weight: .semibold))
                        .accessibilityIdentifier("meeting-title")
                    MeetingStatusBadge(status: meeting.status)
                }
                Text(whenText(meeting))
                    .font(.inter(.subheadline))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                if let description = meeting.description {
                    Text(description).font(.inter(.subheadline))
                }
                if meeting.canJoin {
                    Button {
                        onJoin(meeting.id)
                    } label: {
                        Text(organizes && meeting.status != .live ? MeetStrings.meetingStart : MeetStrings.meetingJoin)
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.borderedProminent)
                    .padding(.top, Tokens.Spacing.s)
                    .accessibilityIdentifier("meeting-join")
                }
            }
            .padding(.vertical, Tokens.Spacing.xs)
        }
    }

    private func joinCode(_ code: String, meeting: Meeting) -> some View {
        let link = MeetLogic.shareLink(origin: env.serverURL.absoluteString, workspaceID: workspaceID, code: code)
        return Section(MeetStrings.meetingJoinCode) {
            HStack {
                Text(code)
                    .font(.system(.body, design: .monospaced))
                    .textSelection(.enabled)
                    .accessibilityIdentifier("meeting-code")
                Spacer()
                Button {
                    UIPasteboard.general.string = code
                    toaster.show(MeetStrings.meetingCodeCopied)
                } label: {
                    Image(systemName: "doc.on.doc")
                }
                .buttonStyle(.borderless)
                .accessibilityLabel(MeetStrings.meetingCopyCode)
                .accessibilityIdentifier("meeting-copy-code")
                Button {
                    UIPasteboard.general.string = link
                    toaster.show(MeetStrings.meetingLinkCopied)
                } label: {
                    Image(systemName: "link")
                }
                .buttonStyle(.borderless)
                .accessibilityLabel(MeetStrings.meetingCopyLink)
                .accessibilityIdentifier("meeting-copy-link")
                ShareLink(item: MeetStrings.meetingShareText(title: meeting.title, link: link)) {
                    Image(systemName: "square.and.arrow.up")
                }
                .buttonStyle(.borderless)
                .accessibilityLabel(MeetStrings.meetingShare)
                .accessibilityIdentifier("meeting-share")
            }
        }
    }

    @ViewBuilder
    private func people(_ meeting: Meeting, organizes: Bool) -> some View {
        Section(MeetStrings.meetingOrganizer) {
            HStack(spacing: Tokens.Spacing.m) {
                AvatarView(name: meeting.organizerName, url: meeting.organizerAvatar.flatMap(URL.init(string:)))
                Text(meeting.organizerID == userID ? MeetStrings.meetingYou : meeting.organizerName ?? "")
                    .font(.inter(.subheadline))
            }
        }
        let others = meeting.attendees.filter { !$0.isOrganizer && $0.userID != meeting.organizerID }
        Section(MeetStrings.meetingAttendees) {
            if others.isEmpty {
                Text(MeetStrings.meetingNoAttendees)
                    .font(.inter(.subheadline))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
            }
            ForEach(Array(others.enumerated()), id: \.offset) { _, attendee in
                HStack(spacing: Tokens.Spacing.m) {
                    AvatarView(name: attendee.label, url: attendee.avatar.flatMap(URL.init(string:)))
                    VStack(alignment: .leading, spacing: 2) {
                        Text(attendee.label).font(.inter(.subheadline)).lineLimit(1)
                        if attendee.name != nil, let email = attendee.email {
                            Text(email).font(.inter(.caption)).foregroundStyle(Tokens.Palette.mutedForeground).lineLimit(1)
                        }
                    }
                }
            }
            if organizes, meeting.canJoin {
                Button {
                    inviteEmail = ""
                    inviting = true
                } label: {
                    Label(MeetStrings.meetingInvite, systemImage: "person.badge.plus")
                }
                .accessibilityIdentifier("meeting-invite")
            }
        }
    }

    @ViewBuilder
    private func past(_ past: Afterwards) -> some View {
        if let recording = past.recording {
            Section(MeetStrings.recordingTitle) {
                switch recording.status {
                case .ready:
                    if let video = recording.videoURL.flatMap(URL.init(string:)) {
                        Link(destination: video) {
                            Label {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(MeetStrings.recordingPlay)
                                    if let duration = durationText(recording.durationSeconds) {
                                        Text(duration).font(.inter(.caption)).foregroundStyle(Tokens.Palette.mutedForeground)
                                    }
                                }
                            } icon: {
                                Image(systemName: "play.circle")
                            }
                        }
                        .accessibilityIdentifier("recording-play")
                    }
                    if let audio = recording.audioURL.flatMap(URL.init(string:)) {
                        Link(destination: audio) {
                            Label(MeetStrings.recordingListen, systemImage: "headphones")
                        }
                        .accessibilityIdentifier("recording-listen")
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
        if let transcript = past.transcript {
            Section(MeetStrings.transcriptTitle) {
                if transcript.isFailed {
                    note(MeetStrings.transcriptFailed)
                } else if !transcript.isDone {
                    note(MeetStrings.transcriptProcessing)
                } else {
                    if let summary = transcript.summary {
                        VStack(alignment: .leading, spacing: Tokens.Spacing.xs) {
                            Text(MeetStrings.transcriptSummary).font(.inter(.subheadline, weight: .semibold))
                            Text(summary).font(.inter(.subheadline))
                        }
                        .accessibilityIdentifier("transcript-summary")
                    }
                    if transcript.lines.isEmpty {
                        note(MeetStrings.transcriptEmpty)
                    } else if !transcriptShown {
                        Button(MeetStrings.transcriptShow) { transcriptShown = true }
                            .accessibilityIdentifier("transcript-show")
                    } else {
                        ForEach(Array(transcript.lines.enumerated()), id: \.offset) { _, line in
                            VStack(alignment: .leading, spacing: 2) {
                                let at = line.startSeconds.map { MeetLogic.clock(Int($0)) }
                                Text([line.speaker ?? MeetStrings.transcriptSpeaker, at].compactMap { $0 }.joined(separator: " · "))
                                    .font(.inter(.caption))
                                    .foregroundStyle(Tokens.Palette.mutedForeground)
                                Text(line.text).font(.inter(.subheadline))
                            }
                        }
                    }
                }
            }
        }
        Section(MeetStrings.meetingChatHistory) {
            if past.chat.isEmpty {
                note(MeetStrings.meetingNoChat)
            }
            ForEach(past.chat) { message in
                ChatBubble(message: message, mine: false)
                    .listRowInsets(EdgeInsets())
                    .listRowSeparator(.hidden)
            }
        }
    }

    private func note(_ text: String) -> some View {
        Text(text)
            .font(.inter(.subheadline))
            .foregroundStyle(Tokens.Palette.mutedForeground)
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
                if let done { toaster.show(done) }
                await load()
            } catch {
                toaster.show(MeetStrings.meetingActionFailed)
            }
        }
    }
}
