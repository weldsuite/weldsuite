import SwiftUI
import WeldCore
import WeldUI

// A person's run through a sequence, as the platform's People tab shows the
// one picked (`people-tab.tsx`): the person in the bar with the tab's menu
// (pause, resume, enroll again, unenroll, and here "View person"), where the
// run stands, and the activity timeline: enrolled, one entry per step reached,
// then where it ended up. Steps carry the enrollment time, as on the platform:
// the server keeps no time per step.

/// The platform's timeline colours: enrolled emerald, email blue, delay amber, other steps slate.
private let enrolledTile = Color(argb: 0xFF10_B981)
private let emailTile = Color(argb: 0xFF3B_82F6)
private let delayTile = Color(argb: 0xFFF5_9E0B)
private let stepTile = Color(argb: 0xFF94_A3B8)

private let agoFormatter: RelativeDateTimeFormatter = {
    let formatter = RelativeDateTimeFormatter()
    formatter.unitsStyle = .full
    return formatter
}()

/// Who can be enrolled again (`RE_ENROLLABLE_STATUSES`) and taken out.
private let reEnrollable: Set<String> = ["failed", "unenrolled", "completed"]
private let leavable: Set<String> = ["active", "pending", "paused"]

/// A span of seconds in words, by its two largest units (`formatDuration`):
/// "3 dagen", "1 uur 30 minuten"; "" for none.
private func durationText(_ total: Int) -> String {
    let units: [(Int, (Int) -> String)] = [
        (86_400, CRMStrings.sequencesDurationDay),
        (3_600, CRMStrings.sequencesDurationHour),
        (60, CRMStrings.sequencesDurationMinute),
        (1, CRMStrings.sequencesDurationSecond),
    ]
    var remaining = total
    var parts: [String] = []
    for (size, label) in units {
        let count = remaining / size
        guard count > 0 else { continue }
        remaining -= count * size
        parts.append(label(count))
        if parts.count == 2 { break }
    }
    return parts.joined(separator: " ")
}

/// The step a running person is on (`getCurrentStep`): a delay they reached is
/// the one they wait in, else the step after the last one reached.
private func currentStep(_ steps: [SequenceStepInfo], _ reached: Int) -> SequenceStepInfo? {
    let last = reached >= 1 && reached - 1 < steps.count ? steps[reached - 1] : nil
    if last?.kind == .delay { return last }
    return reached >= 0 && reached < steps.count ? steps[reached] : last
}

/// What an active person is doing now (`getEnrollmentActivity`).
private func activityText(_ steps: [SequenceStepInfo], _ reached: Int) -> String? {
    guard let step = currentStep(steps, reached) else { return nil }
    switch step.kind {
    case .delay:
        let duration = durationText(step.delaySeconds)
        return duration.isEmpty ? CRMStrings.sequencesNowWaiting : CRMStrings.sequencesNowWaitingFor(duration: duration)
    case .email: return CRMStrings.sequencesNowSendingEmail
    case .condition: return CRMStrings.sequencesNowCheckingCondition
    case .other: return step.name ?? CRMStrings.sequencesNowRunning
    }
}

/// One entry of the timeline (`TimelineEvent`).
private struct TimelineEvent: Identifiable {
    enum Kind { case enrolled, email, delay, step, completed, unenrolled, failed, paused }

    let id: String
    let kind: Kind
    let text: String
    var detail: String?
    let at: String?

    /// Enrolled and the steps are notes with a coloured tile; the rest are quieter system lines.
    var isNote: Bool {
        switch kind {
        case .enrolled, .email, .delay, .step: return true
        default: return false
        }
    }
}

/// The timeline (`buildTimelineEvents`): enrolled, one entry per step reached, then where it ended up.
private func timelineEvents(_ item: SequenceEnrollment, _ steps: [SequenceStepInfo]) -> [TimelineEvent] {
    var events = [TimelineEvent(id: "enrolled", kind: .enrolled, text: item.name, at: item.enrolledAt)]
    let running = item.status == "active" || item.status == "paused"
    for index in 0 ..< max(item.currentStepIndex, 0) {
        let step = index < steps.count ? steps[index] : nil
        let completed = CRMStrings.sequencesTimelineStepCompleted(step: String(index + 1))
        switch step?.kind {
        case .email:
            events.append(TimelineEvent(id: "step-\(index)", kind: .email, text: CRMStrings.sequencesTimelineAutomatedEmail, detail: completed, at: item.enrolledAt))
        case .delay:
            let duration = durationText(step?.delaySeconds ?? 0)
            // A delay is recorded before it sleeps: the last one is still running.
            if running, index == item.currentStepIndex - 1 {
                let text = duration.isEmpty ? CRMStrings.sequencesNowWaiting : CRMStrings.sequencesTimelineWaiting(duration: duration)
                events.append(TimelineEvent(id: "step-\(index)", kind: .delay, text: text, at: item.enrolledAt))
            } else {
                let text = duration.isEmpty ? CRMStrings.sequencesTimelineDelay : CRMStrings.sequencesTimelineWaited(duration: duration)
                events.append(TimelineEvent(id: "step-\(index)", kind: .delay, text: text, detail: completed, at: item.enrolledAt))
            }
        case .condition:
            events.append(TimelineEvent(id: "step-\(index)", kind: .step, text: CRMStrings.sequencesTimelineConditionChecked, detail: completed, at: item.enrolledAt))
        default:
            events.append(TimelineEvent(id: "step-\(index)", kind: .step, text: step?.name ?? completed, at: item.enrolledAt))
        }
    }
    switch item.status {
    case "completed" where item.completedAt != nil:
        events.append(TimelineEvent(id: "completed", kind: .completed, text: CRMStrings.sequencesTimelineCompletedSequence(name: item.name), at: item.completedAt))
    case "unenrolled" where item.unenrolledAt != nil:
        events.append(TimelineEvent(id: "unenrolled", kind: .unenrolled, text: CRMStrings.sequencesTimelineExitedSequence(name: item.name), at: item.unenrolledAt))
    case "failed":
        let text = item.errorMessage.map { CRMStrings.sequencesTimelineSequenceFailed(message: $0) } ?? CRMStrings.sequencesTimelineSequenceFailedNoMsg
        events.append(TimelineEvent(id: "failed", kind: .failed, text: text, at: item.failedAt ?? item.enrolledAt))
    case "paused" where item.pausedAt != nil:
        events.append(TimelineEvent(id: "paused", kind: .paused, text: CRMStrings.sequencesTimelinePaused(name: item.name), at: item.pausedAt))
    default:
        break
    }
    return events
}

/// What the page shows: the sequence (its steps and status) and the enrollment as last read.
private struct EnrollmentPage {
    let sequence: CRMSequence
    let enrollment: SequenceEnrollment
}

/// A person's run through a sequence. Tags `enrollment-page`,
/// `enrollment-name`, `enrollment-page-actions` and the menu's
/// `enrollment-page-*`.
struct EnrollmentView: View {
    let store: CRMStore
    let item: SequenceEnrollment
    let sequenceName: String?
    let nav: CRMNav

    @State private var loader = Loader<EnrollmentPage>()
    /// The run as the last action here left it, until the next load has it too.
    @State private var saved: SequenceEnrollment?
    @State private var confirmUnenroll = false

    private var enrollment: SequenceEnrollment { saved ?? loader.data?.enrollment ?? item }

    var body: some View {
        content
            .accessibilityElement(children: .contain)
            .tagged("enrollment-page")
            .navigationTitle("")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                identityItem
                ToolbarItemGroup(placement: .topBarTrailing) {
                    actions
                }
            }
            .loads(loader, store: store, id: AnyHashable("enrollment:\(item.id)")) { [store, item] in
                async let sequence = store.sequence(item.sequenceId)
                async let current = store.enrollment(sequenceId: item.sequenceId, id: item.id, search: item.email ?? item.name)
                return EnrollmentPage(sequence: try await sequence, enrollment: try await current ?? item)
            }
            .onChange(of: loader.data?.enrollment) { _, _ in saved = nil }
            .confirmDialog(
                CRMStrings.sequencesUnenrollTitle,
                isPresented: $confirmUnenroll,
                message: CRMStrings.sequencesUnenrollMessage(name: item.name),
                confirm: CRMStrings.sequencesUnenroll,
                destructive: true
            ) {
                unenroll()
            }
    }

    @ViewBuilder
    private var content: some View {
        if let page = loader.data {
            List {
                EnrollmentStatus(item: enrollment, sequence: page.sequence)
                    .crmRow(insets: EdgeInsets())
                    .listRowSeparator(.hidden)
                VStack(alignment: .leading, spacing: 0) {
                    let events = timelineEvents(enrollment, page.sequence.steps)
                    ForEach(Array(events.enumerated()), id: \.element.id) { index, event in
                        TimelineRow(event: event, isLast: index == events.count - 1)
                    }
                }
                .padding(.horizontal, Tokens.Spacing.l)
                .padding(.top, Tokens.Spacing.m)
                .crmRow(insets: EdgeInsets())
                .listRowSeparator(.hidden)
                .tagged("enrollment-timeline")
            }
            .crmList()
            .contentMargins(.bottom, 40, for: .scrollContent)
            .refreshable { await loader.refresh() }
        } else if loader.state.error != nil {
            LoadErrorView(error: loader.state.error) { loader.retry() }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(Tokens.Palette.background)
        } else {
            ProgressView()
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(Tokens.Palette.background)
        }
    }

    // MARK: Header

    /// The person in a glass circle beside the back button, as on their own
    /// page, with the sequence's name under theirs.
    @ToolbarContentBuilder
    private var identityItem: some ToolbarContent {
        if #available(iOS 26.0, *) {
            ToolbarItem(placement: .topBarLeading) { identity }
                .sharedBackgroundVisibility(.hidden)
        } else {
            ToolbarItem(placement: .topBarLeading) { identity }
        }
    }

    private var identity: some View {
        let sequence = loader.data?.sequence.name ?? sequenceName
        return RecordNameWidth(cap: 250) {
            HStack(spacing: Tokens.Spacing.s) {
                TableAvatar(initials: AvatarView.initials(of: item.name), size: 30, extraRounding: 3, letterScale: 0.42)
                    .frame(width: 44, height: 44)
                    .avatarGlass()
                VStack(alignment: .leading, spacing: 1) {
                    Text(item.name)
                        .font(.inter(size: 15, weight: .semibold))
                        .foregroundStyle(Tokens.Palette.foreground)
                    if let sequence {
                        Text(sequence)
                            .font(.inter(size: 12))
                            .foregroundStyle(Tokens.Palette.mutedForeground)
                    }
                }
                .lineLimit(1)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
        .tagged("enrollment-name")
    }

    /// One glass ⋮ button, the People tab's menu, with the person's page first.
    private var actions: some View {
        let status = enrollment.status
        let sequencePaused = loader.data?.sequence.status == "paused"
        return Menu {
            Button {
                nav.open(.person(id: item.personId, name: item.name))
            } label: {
                Label(CRMStrings.sequencesViewPerson, image: "lucide-user")
            }
            .tagged("enrollment-page-person")
            if status == "active" {
                Button(action: pause) {
                    Label(CRMStrings.sequencesPauseEnrollment, image: "lucide-pause")
                }
                .tagged("enrollment-page-pause")
            }
            // The server won't resume a person while the sequence itself is paused.
            if status == "paused", !sequencePaused {
                Button(action: resume) {
                    Label(CRMStrings.sequencesResumeEnrollment, image: "lucide-play")
                }
                .tagged("enrollment-page-resume")
            }
            if reEnrollable.contains(status) {
                Button(action: enrollAgain) {
                    Label(CRMStrings.sequencesEnrollAgain, image: "lucide-user-plus")
                }
                .tagged("enrollment-page-enroll-again")
            }
            if leavable.contains(status) {
                Divider()
                Button(role: .destructive) {
                    confirmUnenroll = true
                } label: {
                    Label(CRMStrings.sequencesUnenroll, image: "lucide-user-minus")
                }
                .tagged("enrollment-page-unenroll")
            }
        } label: {
            LucideIcon("lucide-ellipsis-vertical")
        }
        .accessibilityLabel(CRMStrings.sequencesActionsFor(name: item.name))
        .tagged("enrollment-page-actions")
    }

    // MARK: Actions

    /// The run with another status, shown before the server answers; the reload that follows has the rest.
    private func marked(_ status: String) -> SequenceEnrollment {
        let run = enrollment
        return SequenceEnrollment(
            id: run.id, sequenceId: run.sequenceId, personId: run.personId, name: run.name, email: run.email,
            companyName: run.companyName, status: status, currentStepIndex: run.currentStepIndex,
            totalSteps: run.totalSteps, enrolledAt: run.enrolledAt, errorMessage: run.errorMessage,
            completedAt: run.completedAt, pausedAt: run.pausedAt, unenrolledAt: run.unenrolledAt, failedAt: run.failedAt
        )
    }

    private func pause() {
        let before = saved
        var next = marked("paused")
        next.pausedAt = WeldDate.timestampString(Date())
        saved = next
        Task {
            do {
                try await store.pauseEnrollment(sequenceId: item.sequenceId, enrollmentId: item.id)
                nav.notify(CRMStrings.sequencesPausedEnrollmentToast(name: item.name))
            } catch {
                saved = before
                nav.notify(CRMStrings.sequencesPauseEnrollmentFailed)
            }
        }
    }

    private func resume() {
        let before = saved
        var next = marked("active")
        next.pausedAt = nil
        saved = next
        Task {
            do {
                try await store.resumeEnrollment(sequenceId: item.sequenceId, enrollmentId: item.id)
                nav.notify(CRMStrings.sequencesResumedEnrollmentToast(name: item.name))
            } catch {
                saved = before
                nav.notify(CRMStrings.sequencesResumeEnrollmentFailed)
            }
        }
    }

    private func unenroll() {
        let before = saved
        var next = marked("unenrolled")
        next.unenrolledAt = WeldDate.timestampString(Date())
        saved = next
        Task {
            do {
                try await store.unenroll(item.id)
                nav.notify(CRMStrings.sequencesUnenrolledToast(name: item.name))
            } catch {
                saved = before
                nav.notify(CRMStrings.sequencesUnenrollFailed)
            }
        }
    }

    /// A new run starts from the first step: it is a new enrollment, so this
    /// page (the old run) goes back to the sequence, which lists the new one.
    private func enrollAgain() {
        Task {
            do {
                let enrolled = try await store.enrollPerson(item.sequenceId, personId: item.personId)
                if enrolled > 0 {
                    nav.notify(CRMStrings.sequencesEnrolledAgainToast(name: item.name))
                    nav.back()
                } else {
                    nav.notify(CRMStrings.sequencesEnrollAgainAlready(name: item.name))
                }
            } catch {
                nav.notify(failureText(error, fallback: CRMStrings.sequencesEnrollAgainFailed))
            }
        }
    }
}

/// Where the run stands: its status, the step it is on and what it is doing,
/// and the person's company and email.
private struct EnrollmentStatus: View {
    let item: SequenceEnrollment
    let sequence: CRMSequence

    var body: some View {
        let running = (item.status == "active" || item.status == "paused") && item.totalSteps > 0
        let progress = running
            ? CRMStrings.sequencesStepProgress(current: String(min(item.currentStepIndex + 1, item.totalSteps)), total: String(item.totalSteps))
            : item.enrolledAt.map { CRMStrings.sequencesEnrolledOn(date: timestampDay($0)) }
        let now = item.status == "active" ? activityText(sequence.steps, item.currentStepIndex) : nil
        let who = [item.companyName, item.email].compactMap { $0 }.joined(separator: " · ")
        VStack(alignment: .leading, spacing: Tokens.Spacing.s) {
            HStack(spacing: 10) {
                Pill(enrollmentStatusLabel(item.status), color: enrollmentStatusColor(item.status))
                    .tagged("enrollment-status")
                Text([progress, now].compactMap { $0 }.joined(separator: " · "))
                    .font(.inter(.caption))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                    .lineLimit(1)
            }
            if !who.isEmpty {
                Text(who)
                    .font(.inter(.subheadline))
                    .foregroundStyle(Tokens.Palette.foreground)
                    .lineLimit(1)
            }
            Text(CRMStrings.sequencesActivity)
                .font(.inter(.headline, weight: .semibold))
                .foregroundStyle(Tokens.Palette.foreground)
                .padding(.top, Tokens.Spacing.l)
                .accessibilityAddTraits(.isHeader)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, Tokens.Spacing.l)
        .padding(.top, Tokens.Spacing.m)
    }
}

/// One entry of the timeline, the platform's `TimelineEventRow`: a 20-point
/// tile on a hairline that runs down to the next one, the text and the time,
/// and a step's "Step 2 completed" in a bordered box under it.
private struct TimelineRow: View {
    let event: TimelineEvent
    let isLast: Bool

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            tile
                .padding(.top, event.isNote ? 0 : 3)
            if event.isNote {
                note
            } else {
                Text(event.text)
                    .font(.inter(.subheadline))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.top, 2)
                time
                    .padding(.top, 4)
            }
        }
        .padding(.bottom, isLast ? 0 : 28)
        .background(alignment: .topLeading) {
            if !isLast {
                Rectangle()
                    .fill(Tokens.Palette.border)
                    .frame(width: 1)
                    .padding(.top, event.isNote ? 25 : 28)
                    .padding(.bottom, 5)
                    .padding(.leading, 9.5)
            }
        }
        .accessibilityElement(children: .combine)
    }

    private var note: some View {
        VStack(alignment: .leading, spacing: 7) {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                if event.kind == .enrolled {
                    Text(event.text)
                        .font(.inter(.subheadline, weight: .medium))
                        .foregroundStyle(Tokens.Palette.foreground)
                    + Text(" ")
                    + Text(CRMStrings.sequencesTimelineEnrolled)
                        .font(.inter(.subheadline))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                } else {
                    Text(event.text)
                        .font(.inter(.subheadline, weight: .medium))
                        .foregroundStyle(Tokens.Palette.foreground)
                }
                Spacer(minLength: Tokens.Spacing.s)
                time
            }
            if let detail = event.detail {
                Text(detail)
                    .font(.inter(.subheadline))
                    .foregroundStyle(Tokens.Palette.foreground)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, Tokens.Spacing.m)
                    .padding(.vertical, Tokens.Spacing.s)
                    .overlay(RoundedRectangle(cornerRadius: Tokens.Radius.medium).strokeBorder(Tokens.Palette.border, lineWidth: 1))
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// How long ago, as the platform's `formatRelativeTime`: "4 dagen geleden".
    private var time: some View {
        Text(event.at.flatMap { WeldDate.parse($0) }.map { agoFormatter.localizedString(for: $0, relativeTo: Date()) } ?? "")
            .font(.inter(.caption))
            .foregroundStyle(Tokens.Palette.mutedForeground.opacity(0.7))
            .monospacedDigit()
            .fixedSize()
    }

    @ViewBuilder
    private var tile: some View {
        let shape = RoundedRectangle(cornerRadius: 6, style: .continuous)
        switch event.kind {
        case .enrolled:
            Text(String(event.text.prefix(1)).uppercased())
                .font(.inter(size: 10, weight: .semibold))
                .foregroundStyle(.white)
                .frame(width: 20, height: 20)
                .background(enrolledTile, in: shape)
        case .email, .delay, .step:
            LucideIcon(event.kind == .email ? "lucide-mail" : event.kind == .delay ? "lucide-clock" : "lucide-circle-dot")
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(.white)
                .frame(width: 20, height: 20)
                .background(event.kind == .email ? emailTile : event.kind == .delay ? delayTile : stepTile, in: shape)
        default:
            LucideIcon(systemIcon)
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(Tokens.Palette.mutedForeground)
                .frame(width: 20, height: 20)
                .background(Tokens.Palette.muted, in: shape)
        }
    }

    private var systemIcon: String {
        switch event.kind {
        case .completed: return "lucide-circle-check"
        case .unenrolled: return "lucide-reply"
        case .failed: return "lucide-circle-x"
        default: return "lucide-pause"
        }
    }
}
