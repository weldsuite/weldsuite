import SwiftUI
import WeldCore
import WeldUI

// The sequences and a sequence: `ui/SequencesScreens.kt` in the Android app.

/// The run action a sequence offers in each status; other statuses offer none.
private enum SequenceAction {
    case launch
    case pause
    case resume
}

private func actionFor(_ status: String) -> SequenceAction? {
    switch status {
    case "draft": return .launch
    case "active": return .pause
    case "paused": return .resume
    default: return nil
    }
}

private func actionLabel(_ action: SequenceAction) -> String {
    switch action {
    case .launch: return CRMStrings.sequencesLaunch
    case .pause: return CRMStrings.sequencesPause
    case .resume: return CRMStrings.sequencesResume
    }
}

private func actionTitle(_ action: SequenceAction) -> String {
    switch action {
    case .launch: return CRMStrings.sequencesLaunchTitle
    case .pause: return CRMStrings.sequencesPauseTitle
    case .resume: return CRMStrings.sequencesResumeTitle
    }
}

private func actionMessage(_ action: SequenceAction, name: String) -> String {
    switch action {
    case .launch: return CRMStrings.sequencesLaunchMessage(name: name)
    case .pause: return CRMStrings.sequencesPauseMessage(name: name)
    case .resume: return CRMStrings.sequencesResumeMessage(name: name)
    }
}

private func actionDoneText(_ action: SequenceAction) -> String {
    switch action {
    case .launch: return CRMStrings.sequencesLaunchedToast
    case .pause: return CRMStrings.sequencesPausedToast
    case .resume: return CRMStrings.sequencesResumedToast
    }
}

private func actionFailedText(_ action: SequenceAction) -> String {
    switch action {
    case .launch: return CRMStrings.sequencesLaunchFailed
    case .pause: return CRMStrings.sequencesPauseFailed
    case .resume: return CRMStrings.sequencesResumeFailed
    }
}

/// The enrollment filters, in the Expo app's order.
private let enrollmentFilters = ["all", "active", "paused", "pending", "completed", "failed"]

/// Statuses an enrollment can still be pulled out of.
private let unenrollable: Set<String> = ["pending", "active", "paused", "failed"]

private func lastRunText(_ sequence: CRMSequence) -> String {
    let day = sequence.lastRunAt.map { timestampDay($0) } ?? ""
    return day.isEmpty ? CRMStrings.sequencesNeverRun : CRMStrings.sequencesLastRun(date: day)
}

private func stepCountText(_ count: Int) -> String {
    CRMStrings.sequencesStepCount(count)
}

/// The statuses the sequences list filters on, in the web's order.
private let sequenceStatuses = ["draft", "active", "paused", "archived"]

/// The sequences (the Expo app's `app/sequences/index.tsx`), searchable and
/// filtered by status in the header; they are built on the web.
/// `SequencesScreen(repository, nav)`.
struct SequencesView: View {
    let store: CRMStore
    let nav: CRMNav
    /// The tab's search screen: the search field in the header.
    var searching = false

    @State private var list = PagedList<CRMSequence>()
    /// The status on display; nil shows them all.
    @State private var status: String? = nil

    var body: some View {
        let filtered = !list.searchText.trimmed.isEmpty || status != nil
        CRMPage(CRMStrings.sequencesTitle, onRefresh: { await list.refresh() }) {
            PagedRows(
                list,
                emptyTitle: filtered ? CRMStrings.sequencesEmptyFiltered : CRMStrings.sequencesEmpty,
                emptyDescription: filtered ? nil : CRMStrings.sequencesEmptyHint
            ) { sequence in
                let summary = [
                    stepCountText(sequence.stepCount),
                    CRMStrings.sequencesEnrolledCount(sequence.enrolledCount),
                    lastRunText(sequence),
                ].joined(separator: " · ")
                MetaRow(
                    sequence.name,
                    subtitle: sequence.description,
                    meta: summary,
                    tag: "sequence-row",
                    onClick: { nav.open(.sequenceDetail(id: sequence.id, name: sequence.name)) }
                ) {
                    Pill(sequenceStatusLabel(sequence.status), color: sequenceStatusColor(sequence.status))
                }
            }
        }
        .crmSubtitle(status.map(sequenceStatusLabel))
        .crmHeader(
            tab: .sequences,
            searching: searching,
            query: list.searchBinding,
            placeholder: CRMStrings.sequencesSearchPlaceholder,
            nav: nav,
            filterActive: status != nil
        ) {
            FilterOption(title: CRMStrings.sequencesFilterAll, selected: status == nil) { status = nil }
                .tagged("status-all")
            ForEach(sequenceStatuses, id: \.self) { option in
                FilterOption(title: sequenceStatusLabel(option), selected: status == option) { status = option }
                    .tagged("status-\(option)")
            }
        }
        .pages(list, store: store, id: AnyHashable(status ?? "all")) { search, cursor in
            // The API has no status filter, so pages are filtered here. A page with no match
            // would show "no sequences match" with more left to load, so keep reading pages
            // until one has a match or the list ends (a workspace has few sequences).
            var page = try await store.sequences(search: search, cursor: cursor)
            guard let status else { return page }
            var items = page.items.filter { $0.status == status }
            while items.isEmpty, page.hasMore, let next = page.cursor {
                page = try await store.sequences(search: search, cursor: next)
                items = page.items.filter { $0.status == status }
            }
            return Page(items: items, totalCount: page.hasMore ? page.totalCount : items.count, hasMore: page.hasMore, cursor: page.cursor)
        }
    }
}

/// A sequence (the Expo app's `app/sequences/[id].tsx`): its status, counts
/// and run action (launch, pause, resume), and the people enrolled, with a
/// status filter and search; enroll a person, and pause, resume or unenroll
/// one. A person opens their run's timeline (`EnrollmentView`). `SequenceScreen(repository, id, name, nav)`.
struct SequenceView: View {
    let store: CRMStore
    let id: String
    let name: String?
    let nav: CRMNav

    @State private var loader = Loader<CRMSequence>()
    @State private var statusFilter = "all"
    @State private var enrollments = PagedList<SequenceEnrollment>()
    @State private var busy = false
    @State private var picking = false
    /// The person picked, handed over once the picker is down (an alert can't show while a sheet closes).
    @State private var picked: PickedRecord?
    @State private var confirmAction: SequenceAction?
    @State private var confirmEnroll: PickedRecord?
    @State private var target: SequenceEnrollment?
    @State private var confirmUnenroll: SequenceEnrollment?

    var body: some View {
        let sequence = loader.data
        let title = sequence?.name ?? name ?? CRMStrings.sequencesTitle
        let filtered = !enrollments.searchText.trimmed.isEmpty || statusFilter != "all"
        CRMPage(title, onRefresh: { await refreshAll() }) {
            SequenceSummary(
                sequence: sequence,
                loading: loader.state.error == nil,
                busy: busy,
                onAction: { confirmAction = $0 }
            )
            .crmRow(insets: EdgeInsets())
            .listRowSeparator(.hidden)
            Text(CRMStrings.sequencesPeopleTitle)
                .font(.inter(.headline, weight: .semibold))
                .foregroundStyle(Tokens.Palette.foreground)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, Tokens.Spacing.l)
                .padding(.top, Tokens.Spacing.s)
                .accessibilityAddTraits(.isHeader)
                .crmRow(insets: EdgeInsets())
                .listRowSeparator(.hidden)
            VStack(spacing: 0) {
                SearchField(text: enrollments.searchBinding, placeholder: CRMStrings.sequencesSearchPeople, tag: "enrollments-search")
                FilterChips(
                    enrollmentFilters.map { Choice($0, $0 == "all" ? CRMStrings.sequencesFilterAll : enrollmentStatusLabel($0)) },
                    selected: statusFilter,
                    tagPrefix: "enrollments-filter"
                ) { statusFilter = $0 }
            }
            .padding(.top, 10)
            .padding(.bottom, Tokens.Spacing.s)
            .crmRow(insets: EdgeInsets())
            .listRowSeparator(.hidden)
            PagedRows(
                enrollments,
                emptyTitle: filtered ? CRMStrings.sequencesPeopleEmptyFiltered : CRMStrings.sequencesPeopleEmpty,
                emptyDescription: filtered ? nil : CRMStrings.sequencesPeopleEmptyHint
            ) { item in
                EnrollmentRow(
                    item: item,
                    onOpen: { nav.open(.enrollment(item, sequenceName: sequence?.name ?? name)) },
                    onActions: { target = item }
                )
            }
        }
        .toolbar {
            if sequence != nil {
                ToolbarItem(placement: .primaryAction) {
                    Button {
                        picking = true
                    } label: {
                        LucideIcon("lucide-plus")
                    }
                    .accessibilityLabel(CRMStrings.sequencesEnroll)
                    .tagged("sequence-enroll")
                }
            }
        }
        .loads(loader, store: store, id: AnyHashable(id)) {
            try await store.sequence(id)
        }
        .pages(enrollments, store: store, id: AnyHashable([id, statusFilter])) { search, cursor in
            try await store.enrollments(id, search: search, cursor: cursor, status: statusFilter == "all" ? nil : statusFilter)
        }
        .onChange(of: loader.state.error) { _, error in
            if error != nil, loader.data == nil { nav.notify(CRMStrings.sequencesNotFound) }
        }
        .onChange(of: enrollments.error) { _, error in
            if error != nil { nav.notify(CRMStrings.sequencesPeopleLoadFailed) }
        }
        .sheet(isPresented: $picking, onDismiss: handlePicked) {
            RecordPickerSheet(store: store, kind: .person) { person in
                picked = person
                picking = false
            }
        }
        .confirmDialog(
            item: $confirmEnroll,
            title: { _ in CRMStrings.sequencesEnroll },
            message: { CRMStrings.sequencesEnrollActiveMessage(name: $0.ref.name ?? "", sequence: title) },
            confirm: CRMStrings.sequencesEnroll
        ) { person in
            enroll(person)
        }
        .confirmDialog(
            item: $confirmAction,
            title: { actionTitle($0) },
            message: { actionMessage($0, name: title) },
            confirm: confirmAction.map(actionLabel) ?? ""
        ) { action in
            runAction(action)
        }
        .actionsDialog(
            target?.name,
            isPresented: Binding(get: { target != nil }, set: { if !$0 { target = nil } }),
            actions: target.map { enrollmentActions($0) } ?? []
        )
        .confirmDialog(
            item: $confirmUnenroll,
            title: { _ in CRMStrings.sequencesUnenrollTitle },
            message: { CRMStrings.sequencesUnenrollMessage(name: $0.name) },
            confirm: CRMStrings.sequencesUnenroll,
            destructive: true
        ) { item in
            unenroll(item)
        }
    }

    /// The sequence's status as last read ("" before it is in).
    private var status: String {
        loader.data?.status ?? ""
    }

    private func enrollmentActions(_ item: SequenceEnrollment) -> [SheetAction] {
        var actions: [SheetAction] = []
        if item.status == "active" {
            actions.append(SheetAction(CRMStrings.sequencesPauseEnrollment, tag: "enrollment-pause") { pauseEnrollment(item) })
        }
        if item.status == "paused" {
            actions.append(SheetAction(CRMStrings.sequencesResumeEnrollment, tag: "enrollment-resume") { resumeEnrollment(item) })
        }
        actions.append(SheetAction(CRMStrings.sequencesUnenroll, tag: "enrollment-unenroll", destructive: true) { confirmUnenroll = item })
        return actions
    }

    private func refreshAll() async {
        let loader = self.loader
        let enrollments = self.enrollments
        async let sequenceRead: Void = loader.refresh()
        async let peopleRead: Void = enrollments.refresh()
        _ = await (sequenceRead, peopleRead)
    }

    /// On a running sequence the first email can go out right away, so that asks first.
    private func handlePicked() {
        guard let person = picked else { return }
        picked = nil
        if status == "active" {
            confirmEnroll = person
        } else {
            enroll(person)
        }
    }

    private func runAction(_ action: SequenceAction) {
        busy = true
        Task {
            do {
                switch action {
                case .launch: try await store.launchSequence(id)
                case .pause: try await store.pauseSequence(id)
                case .resume: try await store.resumeSequence(id)
                }
                nav.notify(actionDoneText(action))
            } catch {
                let failed = actionFailedText(action)
                // Launching is refused with a reason ("add a step first"), which is worth showing as-is.
                nav.notify(action == .launch ? failureText(error, fallback: failed) : failed)
            }
            busy = false
        }
    }

    private func enroll(_ person: PickedRecord) {
        let personName = person.ref.name ?? ""
        Task {
            do {
                let enrolled = try await store.enrollPerson(id, personId: person.ref.id)
                nav.notify(enrolled == 0 ? CRMStrings.sequencesAlreadyEnrolled(name: personName) : CRMStrings.sequencesEnrolledToast(name: personName))
            } catch {
                nav.notify(CRMStrings.sequencesEnrollFailed)
            }
        }
    }

    private func pauseEnrollment(_ item: SequenceEnrollment) {
        Task {
            do {
                try await store.pauseEnrollment(sequenceId: id, enrollmentId: item.id)
                nav.notify(CRMStrings.sequencesPausedEnrollmentToast(name: item.name))
            } catch {
                nav.notify(CRMStrings.sequencesPauseEnrollmentFailed)
            }
        }
    }

    private func resumeEnrollment(_ item: SequenceEnrollment) {
        if status == "paused" {
            // The server refuses this too: the person's run would just park again.
            nav.notify(CRMStrings.sequencesResumeSequenceFirst)
            return
        }
        Task {
            do {
                try await store.resumeEnrollment(sequenceId: id, enrollmentId: item.id)
                nav.notify(CRMStrings.sequencesResumedEnrollmentToast(name: item.name))
            } catch {
                nav.notify(CRMStrings.sequencesResumeEnrollmentFailed)
            }
        }
    }

    private func unenroll(_ item: SequenceEnrollment) {
        let filter = statusFilter
        Task {
            do {
                try await store.unenroll(item.id)
                if filter != "all" { enrollments.remove { $0.id == item.id } }
                nav.notify(CRMStrings.sequencesUnenrolledToast(name: item.name))
            } catch {
                nav.notify(CRMStrings.sequencesUnenrollFailed)
            }
        }
    }
}

/// One count of the summary: enrolled, active, pending, completed, failed.
private struct SequenceStat: Hashable {
    let label: String
    let value: Int
}

/// The sequence's status, steps, last run, description, counts and run action.
private struct SequenceSummary: View {
    let sequence: CRMSequence?
    let loading: Bool
    let busy: Bool
    let onAction: (SequenceAction) -> Void

    var body: some View {
        if let sequence {
            summary(sequence)
        } else {
            Group {
                if loading {
                    ProgressView()
                } else {
                    Text(CRMStrings.sequencesNotFound)
                        .font(.inter(.caption))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                }
            }
            .frame(maxWidth: .infinity)
            .padding(32)
        }
    }

    private func summary(_ sequence: CRMSequence) -> some View {
        VStack(alignment: .leading, spacing: Tokens.Spacing.m) {
            HStack(spacing: 10) {
                Pill(sequenceStatusLabel(sequence.status), color: sequenceStatusColor(sequence.status))
                    .tagged("sequence-status")
                Text([stepCountText(sequence.stepCount), lastRunText(sequence)].joined(separator: " · "))
                    .font(.inter(.caption))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                    .lineLimit(1)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            if let description = sequence.description {
                Text(description)
                    .font(.inter(.subheadline))
                    .foregroundStyle(Tokens.Palette.foreground)
            }
            // 20 points between stats, 6 between lines.
            WrapLayout(spacing: 6) {
                ForEach(stats(sequence), id: \.label) { stat in
                    HStack(alignment: .lastTextBaseline, spacing: 5) {
                        Text("\(stat.value)")
                            .font(.inter(.headline, weight: .bold))
                            .foregroundStyle(Tokens.Palette.foreground)
                        Text(stat.label)
                            .font(.inter(.caption))
                            .foregroundStyle(Tokens.Palette.mutedForeground)
                            .lineLimit(1)
                    }
                    .padding(.trailing, 14)
                    .accessibilityElement(children: .combine)
                }
            }
            if let action = actionFor(sequence.status) {
                actionButton(action)
            }
            Text(CRMStrings.sequencesWebOnlyHint)
                .font(.inter(.caption))
                .foregroundStyle(Tokens.Palette.mutedForeground)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(Tokens.Spacing.l)
        .accessibilityElement(children: .contain)
        .tagged("sequence-summary")
    }

    private func stats(_ sequence: CRMSequence) -> [SequenceStat] {
        var stats = [
            SequenceStat(label: CRMStrings.sequencesStatsEnrolled, value: sequence.enrolledCount),
            SequenceStat(label: CRMStrings.sequencesStatsActive, value: sequence.activeCount),
            SequenceStat(label: CRMStrings.sequencesStatsPending, value: sequence.pendingCount),
        ]
        if let completed = sequence.completedCount { stats.append(SequenceStat(label: CRMStrings.sequencesStatsCompleted, value: completed)) }
        if let failed = sequence.failedCount { stats.append(SequenceStat(label: CRMStrings.sequencesStatsFailed, value: failed)) }
        return stats
    }

    /// Pausing is the quieter choice: outlined; launching and resuming are filled.
    @ViewBuilder
    private func actionButton(_ action: SequenceAction) -> some View {
        let button = Button {
            onAction(action)
        } label: {
            HStack(spacing: Tokens.Spacing.s) {
                if busy {
                    ProgressView()
                } else {
                    LucideIcon(action == .pause ? "lucide-pause" : "lucide-play")
                        .font(.system(size: 14, weight: .semibold))
                        .accessibilityHidden(true)
                    Text(actionLabel(action))
                }
            }
            .font(.inter(.body, weight: .semibold))
            .frame(maxWidth: .infinity, minHeight: 36)
        }
        .disabled(busy)
        if action == .pause {
            button
                .buttonStyle(.bordered)
                .tagged("sequence-action")
        } else {
            button
                .buttonStyle(.borderedProminent)
                .tagged("sequence-action")
        }
    }
}

/// A person in the sequence: their company or email, where they are, the status, and the actions.
private struct EnrollmentRow: View {
    let item: SequenceEnrollment
    let onOpen: () -> Void
    let onActions: () -> Void

    var body: some View {
        let showProgress = (item.status == "active" || item.status == "paused") && item.totalSteps > 0
        let day = item.enrolledAt.map { timestampDay($0) } ?? ""
        let place: String? = showProgress
            ? CRMStrings.sequencesStepProgress(current: String(min(item.currentStepIndex + 1, item.totalSteps)), total: String(item.totalSteps))
            : (day.isEmpty ? nil : CRMStrings.sequencesEnrolledOn(date: day))
        let subtitle = [item.companyName ?? item.email, place].compactMap { $0 }.joined(separator: " · ")
        MetaRow(
            item.name,
            subtitle: subtitle.isEmpty ? nil : subtitle,
            meta: item.status == "failed" ? item.errorMessage : nil,
            metaColor: Tokens.Status.danger,
            tag: "enrollment-row",
            onClick: onOpen,
            leading: {
                InitialsTile(name: item.name, round: true)
            },
            trailing: {
                HStack(spacing: 2) {
                    Pill(enrollmentStatusLabel(item.status), color: enrollmentStatusColor(item.status))
                    if unenrollable.contains(item.status) {
                        Button(action: onActions) {
                            LucideIcon("lucide-ellipsis")
                                .font(.system(size: 16, weight: .medium))
                                .foregroundStyle(Tokens.Palette.mutedForeground)
                                .frame(width: 32, height: 32)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(CRMStrings.sequencesActionsFor(name: item.name))
                        .tagged("enrollment-actions")
                    } else {
                        Color.clear.frame(width: 32, height: 32)
                    }
                }
            }
        )
    }
}
