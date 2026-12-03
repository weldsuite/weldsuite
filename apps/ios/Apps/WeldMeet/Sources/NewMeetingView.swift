import SwiftUI
import WeldCore
import WeldUI

/// The lengths a scheduled meeting can have, in minutes.
private let durations = [15, 30, 45, 60, 90, 120]

/// New meeting (the web's `new`): start one now and go straight in, join one
/// by its code or link, or schedule one for later.
struct NewMeetingView: View {
    let store: MeetStore
    let room: MeetingRoom
    let userID: String
    let workspaceID: String
    let onStarted: (String) -> Void
    let onCreated: (String) -> Void
    let onJoinCode: (String) -> Void

    @Environment(Toaster.self) private var toaster
    @State private var title = ""
    @State private var description = ""
    @State private var start = MeetLogic.defaultStart(now: Date())
    @State private var duration = 30
    @State private var audioOnly = false
    @State private var waitingRoom = false
    @State private var tried = false
    @State private var busy = false

    var body: some View {
        Form {
            Section {
                TextField(MeetStrings.newMeetingNameLabel, text: $title)
                    .textInputAutocapitalization(.sentences)
                    .accessibilityIdentifier("new-title")
                if tried, title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    Text(MeetStrings.newMeetingNameRequired)
                        .font(.inter(.caption))
                        .foregroundStyle(Tokens.Status.danger)
                }
            }

            Section {
                VStack(alignment: .leading, spacing: Tokens.Spacing.s) {
                    Text(MeetStrings.newMeetingStartNow).font(.inter(.headline))
                    Text(MeetStrings.newMeetingStartNowHint)
                        .font(.inter(.subheadline))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                    Button(action: startNow) {
                        Label(MeetStrings.newMeetingStartNow, systemImage: "video")
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.borderedProminent)
                    .disabled(busy)
                    .padding(.top, Tokens.Spacing.xs)
                    .accessibilityIdentifier("new-start-now")
                }
                .padding(.vertical, Tokens.Spacing.xs)
            }

            Section {
                JoinForm(workspaceID: workspaceID, onCode: onJoinCode)
                    .padding(.vertical, Tokens.Spacing.xs)
            }

            Section(MeetStrings.newMeetingSchedule) {
                TextField(MeetStrings.newMeetingDescription, text: $description, axis: .vertical)
                    .lineLimit(2...5)
                    .accessibilityIdentifier("new-description")
                DatePicker(
                    MeetStrings.newMeetingDate,
                    selection: $start,
                    in: Calendar.current.startOfDay(for: Date())...,
                    displayedComponents: .date
                )
                .accessibilityIdentifier("new-date")
                DatePicker(MeetStrings.newMeetingStart, selection: $start, displayedComponents: .hourAndMinute)
                    .accessibilityIdentifier("new-time")
                VStack(alignment: .leading, spacing: Tokens.Spacing.s) {
                    Text(MeetStrings.newMeetingDuration)
                        .font(.inter(.caption))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: Tokens.Spacing.s) {
                            ForEach(durations, id: \.self) { minutes in
                                Chip(
                                    title: MeetStrings.newMeetingMinutes(minutes: String(minutes)),
                                    selected: duration == minutes,
                                    identifier: "duration-\(minutes)"
                                ) { duration = minutes }
                            }
                        }
                    }
                }
                .padding(.vertical, Tokens.Spacing.xs)
                Toggle(MeetStrings.newMeetingAudioOnly, isOn: $audioOnly)
                    .accessibilityIdentifier("new-audio-only")
                Toggle(MeetStrings.newMeetingWaitingRoom, isOn: $waitingRoom)
                    .accessibilityIdentifier("new-waiting-room")
            }

            Section {
                Button(action: create) {
                    Text(MeetStrings.newMeetingCreate).frame(maxWidth: .infinity)
                }
                .buttonStyle(.borderedProminent)
                .disabled(busy)
                .listRowInsets(EdgeInsets())
                .listRowBackground(Color.clear)
                .accessibilityIdentifier("new-create")
            }
        }
        .navigationTitle(MeetStrings.newMeetingTitle)
        .navigationBarTitleDisplayMode(.inline)
        .accessibilityIdentifier("new-meeting")
    }

    private func startNow() {
        busy = true
        let name = title.trimmingCharacters(in: .whitespacesAndNewlines)
        Task {
            do {
                let started = try await store.startInstant(title: name.isEmpty ? nil : name)
                room.enterInstant(started, title: name, userID: userID)
                onStarted(started.meetingID)
            } catch {
                toaster.show(MeetStrings.newMeetingFailed)
            }
            busy = false
        }
    }

    private func create() {
        tried = true
        let name = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty else { return }
        busy = true
        let begins = start
        let ends = start.addingTimeInterval(TimeInterval(duration * 60))
        let notes = description.trimmingCharacters(in: .whitespacesAndNewlines)
        Task {
            do {
                let id = try await store.create(
                    title: name,
                    description: notes.isEmpty ? nil : notes,
                    start: begins,
                    end: ends,
                    audioOnly: audioOnly,
                    waitingRoom: waitingRoom
                )
                toaster.show(MeetStrings.newMeetingCreated)
                onCreated(id)
            } catch {
                toaster.show(MeetStrings.newMeetingFailed)
            }
            busy = false
        }
    }
}

/// "Code or link": a code, the platform's join link or a meeting portal link
/// (the web's `parseMeetingJoinInput`). A link to another workspace's meeting
/// says so: the app is in one workspace at a time.
struct JoinForm: View {
    let workspaceID: String
    let onCode: (String) -> Void

    @State private var input = ""
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: Tokens.Spacing.s) {
            Text(MeetStrings.newMeetingJoinTitle).font(.inter(.headline))
            Text(MeetStrings.newMeetingJoinHint)
                .font(.inter(.subheadline))
                .foregroundStyle(Tokens.Palette.mutedForeground)
            TextField(MeetStrings.newMeetingJoinPlaceholder, text: $input)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .keyboardType(.URL)
                .submitLabel(.go)
                .onSubmit(submit)
                .onChange(of: input) { _, _ in error = nil }
                .padding(.horizontal, Tokens.Spacing.m)
                .frame(height: 40)
                .overlay(
                    RoundedRectangle(cornerRadius: Tokens.Radius.medium)
                        .stroke(error == nil ? Tokens.Palette.input : Tokens.Status.danger, lineWidth: 1)
                )
                .accessibilityIdentifier("new-join-input")
            if let error {
                Text(error)
                    .font(.inter(.caption))
                    .foregroundStyle(Tokens.Status.danger)
            }
            Button(action: submit) {
                Text(MeetStrings.newMeetingJoin).frame(maxWidth: .infinity)
            }
            .buttonStyle(.bordered)
            .disabled(input.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            .accessibilityIdentifier("new-join-button")
        }
    }

    private func submit() {
        guard let target = MeetLogic.parseJoinInput(input) else {
            error = MeetStrings.joinInvalid
            return
        }
        if let other = target.workspaceID, other != workspaceID {
            error = MeetStrings.joinOtherWorkspace
            return
        }
        error = nil
        onCode(target.code)
    }
}

/// Joining by code (a `weldmeet://join/<code>` link, or the join field):
/// finds the meeting and opens its page. Without a code it asks for one.
struct JoinView: View {
    let store: MeetStore
    let code: String?
    let workspaceID: String
    let onFound: (String) -> Void
    let onCode: (String) -> Void
    let onClose: () -> Void

    @State private var problem: String?
    @State private var notFound = false
    @State private var attempt = 0

    var body: some View {
        Group {
            if code == nil {
                Form {
                    Section {
                        JoinForm(workspaceID: workspaceID, onCode: onCode)
                            .padding(.vertical, Tokens.Spacing.xs)
                    }
                }
                .accessibilityIdentifier("join")
            } else if let problem {
                VStack(spacing: Tokens.Spacing.l) {
                    Image(systemName: "questionmark.video")
                        .font(.system(size: 40))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                        .accessibilityHidden(true)
                    Text(problem)
                        .font(.inter(.headline))
                        .multilineTextAlignment(.center)
                    if !notFound {
                        Button(CoreStrings.commonTryAgain) { attempt += 1 }
                            .buttonStyle(.borderedProminent)
                            .accessibilityIdentifier("join-retry")
                    }
                    Button(CoreStrings.commonClose, action: onClose)
                        .accessibilityIdentifier("join-close")
                }
                .padding(Tokens.Spacing.xl)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("join-failed")
            } else {
                VStack(spacing: Tokens.Spacing.m) {
                    ProgressView()
                    Text(MeetStrings.joinLooking).font(.inter(.headline))
                    if let code {
                        Text(code)
                            .font(.system(.subheadline, design: .monospaced))
                            .foregroundStyle(Tokens.Palette.mutedForeground)
                    }
                }
                .padding(Tokens.Spacing.xl)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("join-looking")
            }
        }
        .navigationTitle(MeetStrings.joinTitle)
        .navigationBarTitleDisplayMode(.inline)
        .task(id: JoinAttempt(code: code, attempt: attempt)) { await look() }
    }

    private func look() async {
        guard let code else { return }
        problem = nil
        notFound = false
        do {
            let meeting = try await store.meeting(code: code)
            guard !Task.isCancelled else { return }
            onFound(meeting.id)
        } catch {
            guard !Task.isCancelled else { return }
            let failure = APIError.from(error)
            notFound = failure.status == 404
            problem = notFound ? MeetStrings.joinNotFound : MeetStrings.meetingLoadError
        }
    }
}

/// What the join page looks up: a code, again on Try again.
private struct JoinAttempt: Equatable {
    let code: String?
    let attempt: Int
}
