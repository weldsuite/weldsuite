import SwiftUI
import WeldCore
import WeldUI

// The pickers the forms share: `ui/Pickers.kt` in the Android app. Each is a
// sheet's content; show it with `.sheet` and close it from the callback by
// clearing the sheet's state.

/// A company or person someone picked, with what the forms show of it.
struct PickedRecord: Hashable, Sendable {
    let ref: RecordRef
    var email: String?
    var subtitle: String?
}

/// A searchable list of companies or people in a sheet (the Expo app's
/// `CompanyPicker` / `PersonPicker`); search tagged `picker-search`, rows
/// `picker-row`.
struct RecordPickerSheet: View {
    let store: CRMStore
    let kind: RecordKind
    var excludeIds: Set<String> = []
    let onSelect: (PickedRecord) -> Void

    @Environment(\.dismiss) private var dismiss

    init(store: CRMStore, kind: RecordKind, excludeIds: Set<String> = [], onSelect: @escaping (PickedRecord) -> Void) {
        self.store = store
        self.kind = kind
        self.excludeIds = excludeIds
        self.onSelect = onSelect
    }

    var body: some View {
        NavigationStack {
            RecordPickerList(store: store, kind: kind, excludeIds: excludeIds, onSelect: onSelect)
                .navigationTitle(kind == .company ? CRMStrings.pickerCompanyTitle : CRMStrings.pickerPersonTitle)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button(CRMStrings.commonCancel) { dismiss() }
                    }
                }
        }
        .presentationDetents([.large])
    }
}

/// The search field and rows of a `RecordPickerSheet`, without its bar.
struct RecordPickerList: View {
    let store: CRMStore
    let kind: RecordKind
    let excludeIds: Set<String>
    let onSelect: (PickedRecord) -> Void

    @State private var search = ""
    @State private var state = LoadState<[PickedRecord]>(loading: true)
    @State private var attempt = 0

    private struct Query: Equatable {
        let search: String
        let attempt: Int
    }

    var body: some View {
        List {
            if let rows = state.data {
                if rows.isEmpty {
                    EmptyRow(
                        kind == .company ? CRMStrings.pickerNoCompanies : CRMStrings.pickerNoPeople,
                        description: kind == .company ? CRMStrings.pickerNoCompaniesHint : CRMStrings.pickerNoPeopleHint
                    )
                } else {
                    ForEach(rows, id: \.ref.id) { row in
                        RecordRow(row.ref.name ?? "", subtitle: row.subtitle, tag: "picker-row", onClick: { onSelect(row) }) {
                            InitialsTile(name: row.ref.name ?? "", round: kind == .person, size: 32)
                        }
                    }
                }
            } else if state.error != nil {
                FailedRow(error: state.error) { attempt += 1 }
            } else {
                LoadingRow()
            }
        }
        .crmList()
        .safeAreaInset(edge: .top, spacing: 0) {
            SearchField(
                text: $search,
                placeholder: kind == .company ? CRMStrings.pickerSearchCompanies : CRMStrings.pickerSearchPeople,
                tag: "picker-search"
            )
            .background(Tokens.Palette.background)
        }
        .task(id: Query(search: search, attempt: attempt)) {
            if !search.isEmpty {
                try? await Task.sleep(for: CRMLogic.searchDebounce)
                guard !Task.isCancelled else { return }
            }
            await load()
        }
    }

    private func load() async {
        state.loading = true
        do {
            let rows: [PickedRecord]
            if kind == .company {
                rows = try await store.companies(search: search, cursor: nil, limit: 50).items.map { company in
                    let email = CRMLogic.text(company.email)
                    return PickedRecord(ref: RecordRef(kind: .company, id: company.id, name: company.name), email: email, subtitle: company.industry ?? email)
                }
            } else {
                rows = try await store.people(search: search, cursor: nil, limit: 50).items.map { person in
                    let email = CRMLogic.text(person.email)
                    return PickedRecord(ref: RecordRef(kind: .person, id: person.id, name: person.name), email: email, subtitle: person.jobTitle ?? email)
                }
            }
            guard !Task.isCancelled else { return }
            state = LoadState(data: rows.filter { !excludeIds.contains($0.ref.id) })
        } catch {
            guard !Task.isCancelled, !(error is CancellationError) else { return }
            state = LoadState(data: state.data, error: CRMFailure.from(error).api)
        }
    }
}

/// The workspace's members in a sheet, searchable; one or several (the Expo
/// app's `MemberPicker`). `onDone` gets the chosen user ids: at once for one,
/// on Done (tag `members-done`) or when the sheet is swiped away for several.
/// Search tagged `members-search`, rows `member-row`.
struct MemberPickerSheet: View {
    let store: CRMStore
    let title: String
    let multiple: Bool
    let onDone: ([String]) -> Void

    @State private var search = ""
    @State private var chosen: Set<String>
    @State private var state: LoadState<[Member]>
    @State private var attempt = 0
    @State private var finished = false
    @Environment(\.dismiss) private var dismiss

    @MainActor
    init(store: CRMStore, title: String, selected: Set<String>, multiple: Bool, onDone: @escaping ([String]) -> Void) {
        self.store = store
        self.title = title
        self.multiple = multiple
        self.onDone = onDone
        _chosen = State(initialValue: selected)
        let cached = store.cachedMembers()
        _state = State(initialValue: LoadState(data: cached, loading: cached == nil))
    }

    var body: some View {
        NavigationStack {
            List {
                if let members = state.data {
                    let term = search.trimmed.lowercased()
                    let shown = members.filter {
                        term.isEmpty || $0.name.lowercased().contains(term) || ($0.email ?? "").lowercased().contains(term)
                    }
                    if shown.isEmpty {
                        EmptyRow(CRMStrings.membersEmpty)
                    } else {
                        ForEach(shown) { member in
                            MemberRow(member: member, isSelected: chosen.contains(member.userId)) {
                                pick(member)
                            }
                        }
                    }
                } else if state.error != nil {
                    FailedRow(error: state.error) { attempt += 1 }
                } else {
                    LoadingRow()
                }
            }
            .crmList()
            .safeAreaInset(edge: .top, spacing: 0) {
                SearchField(text: $search, placeholder: CRMStrings.membersSearch, tag: "members-search")
                    .background(Tokens.Palette.background)
            }
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(CRMStrings.commonCancel) {
                        finished = true
                        dismiss()
                    }
                }
                if multiple {
                    ToolbarItem(placement: .confirmationAction) {
                        Button(CRMStrings.commonDone) { finish(Array(chosen)) }
                            .tagged("members-done")
                    }
                }
            }
        }
        .presentationDetents([.large])
        .task(id: attempt) {
            if state.data != nil, attempt == 0 { return }
            do {
                let members = try await store.members()
                state = LoadState(data: members)
            } catch {
                guard !(error is CancellationError) else { return }
                state = LoadState(error: CRMFailure.from(error).api)
            }
        }
        .onDisappear {
            // Swiped away: several chosen count, as on Android.
            if multiple, !finished {
                finished = true
                onDone(Array(chosen))
            }
        }
    }

    private func pick(_ member: Member) {
        if multiple {
            if chosen.contains(member.userId) {
                chosen.remove(member.userId)
            } else {
                chosen.insert(member.userId)
            }
        } else {
            finish([member.userId])
        }
    }

    private func finish(_ ids: [String]) {
        finished = true
        onDone(ids)
        dismiss()
    }
}

private struct MemberRow: View {
    let member: Member
    let isSelected: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: Tokens.Spacing.m) {
                AvatarView(name: member.name, url: member.avatarUrl.flatMap(URL.init(string:)), size: 32)
                VStack(alignment: .leading, spacing: 2) {
                    Text(member.name)
                        .font(.inter(.body))
                        .foregroundStyle(Tokens.Palette.foreground)
                        .lineLimit(1)
                    if let email = member.email {
                        Text(email)
                            .font(.inter(.caption))
                            .foregroundStyle(Tokens.Palette.mutedForeground)
                            .lineLimit(1)
                    }
                }
                Spacer(minLength: 0)
                if isSelected {
                    LucideIcon("lucide-check")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(Tokens.Palette.ink)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isSelected ? .isSelected : [])
        .tagged("member-row")
        .crmRow()
    }
}

/// A due date: quick picks (today, tomorrow, next week; tags
/// `date-preset-0/1/7`) and a field (tag `date-field`) that opens the system's
/// calendar (Done tagged `date-confirm`); a clear button while one is set.
struct DateField: View {
    let label: String
    let value: Day?
    var allowClear = true
    var presets = true
    var tag = "date-field"
    /// The phone's today, or the workspace's for a task.
    var today: Day
    let onChange: (Day?) -> Void

    @State private var open = false

    init(_ label: String, value: Day?, allowClear: Bool = true, presets: Bool = true, tag: String = "date-field", today: Day = .today, onChange: @escaping (Day?) -> Void) {
        self.label = label
        self.value = value
        self.allowClear = allowClear
        self.presets = presets
        self.tag = tag
        self.today = today
        self.onChange = onChange
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if presets {
                FieldLabel(label)
                HStack(spacing: Tokens.Spacing.s) {
                    ForEach(DatePreset.all) { preset in
                        let day = today.adding(days: preset.offset)
                        DatePresetChip(label: preset.label, on: value == day) { onChange(day) }
                            .tagged("date-preset-\(preset.offset)")
                    }
                }
            }
            SelectField(
                presets ? "" : label,
                value: value.map(dayText),
                placeholder: CRMStrings.tasksDueDatePlaceholder,
                onClear: allowClear ? { onChange(nil) } : nil,
                tag: tag
            ) {
                open = true
            }
        }
        .padding(.vertical, 6)
        .sheet(isPresented: $open) {
            DayPickerSheet(title: label, initial: value ?? today) { day in onChange(day) }
        }
    }
}

/// A quick pick of `DateField`: days from today, and its words.
private struct DatePreset: Identifiable {
    let offset: Int
    let label: String

    var id: Int { offset }

    static var all: [DatePreset] {
        [
            DatePreset(offset: 0, label: CRMStrings.tasksDateToday),
            DatePreset(offset: 1, label: CRMStrings.tasksDateTomorrow),
            DatePreset(offset: 7, label: CRMStrings.tasksDateNextWeek),
        ]
    }
}

/// A day preset: the platform's outline chip, filled while it is the chosen day.
private struct DatePresetChip: View {
    let label: String
    let on: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(label)
                .font(.inter(.subheadline, weight: .medium))
                .foregroundStyle(on ? Tokens.Palette.foreground : Tokens.Palette.mutedForeground)
                .padding(.horizontal, Tokens.Spacing.m)
                .padding(.vertical, 6)
                .background(on ? Tokens.Palette.accent : Tokens.Palette.background, in: RoundedRectangle(cornerRadius: Tokens.Radius.medium))
                .overlay(
                    RoundedRectangle(cornerRadius: Tokens.Radius.medium)
                        .strokeBorder(on ? Tokens.Palette.input : Tokens.Palette.border, lineWidth: 1)
                )
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

/// The system calendar in a sheet: Done (tag `date-confirm`) takes the day.
struct DayPickerSheet: View {
    let title: String
    let onPick: (Day) -> Void

    @State private var date: Date
    @Environment(\.dismiss) private var dismiss

    init(title: String, initial: Day, onPick: @escaping (Day) -> Void) {
        self.title = title
        self.onPick = onPick
        _date = State(initialValue: initial.date())
    }

    var body: some View {
        NavigationStack {
            DatePicker(title, selection: $date, displayedComponents: .date)
                .datePickerStyle(.graphical)
                .tint(Tokens.Palette.primary)
                .labelsHidden()
                .padding(.horizontal, Tokens.Spacing.l)
                .frame(maxHeight: .infinity, alignment: .top)
                .navigationTitle(title)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button(CRMStrings.commonCancel) { dismiss() }
                    }
                    ToolbarItem(placement: .confirmationAction) {
                        Button(CRMStrings.commonDone) {
                            onPick(Day(date))
                            dismiss()
                        }
                        .tagged("date-confirm")
                    }
                }
        }
        .presentationDetents([.medium, .large])
    }
}

/// A field pointing at one company or person (a task's, a note's, an
/// activity's): asks which kind (rows `option-company` / `option-person`),
/// then opens that picker. Tag `record-field`.
struct RecordRefField: View {
    let store: CRMStore
    let label: String
    let value: RecordRef?
    var required = false
    var error: String?
    var enabled = true
    var kinds: [RecordKind] = [.company, .person]
    var tag = "record-field"
    let onChange: (RecordRef?) -> Void

    @State private var picking = false

    init(
        store: CRMStore,
        label: String,
        value: RecordRef?,
        required: Bool = false,
        error: String? = nil,
        enabled: Bool = true,
        kinds: [RecordKind] = [.company, .person],
        tag: String = "record-field",
        onChange: @escaping (RecordRef?) -> Void
    ) {
        self.store = store
        self.label = label
        self.value = value
        self.required = required
        self.error = error
        self.enabled = enabled
        self.kinds = kinds
        self.tag = tag
        self.onChange = onChange
    }

    var body: some View {
        SelectField(
            label,
            value: value.map { "\($0.name ?? CRMStrings.commonUnknown) · \(kindLabel($0.kind))" },
            placeholder: CRMStrings.recordsSelectRecord,
            required: required,
            error: error,
            enabled: enabled,
            onClear: required ? nil : { onChange(nil) },
            tag: tag
        ) {
            picking = true
        }
        .sheet(isPresented: $picking) {
            RecordRefSheet(store: store, kinds: kinds, kindLabel: kindLabel) { ref in
                onChange(ref)
                picking = false
            }
        }
    }

    private func kindLabel(_ kind: RecordKind) -> String {
        kind == .company ? CRMStrings.recordsCompany : CRMStrings.recordsPerson
    }
}

/// `RecordRefField`'s sheet: the kind first (unless there is one), then that kind's picker.
private struct RecordRefSheet: View {
    let store: CRMStore
    let kinds: [RecordKind]
    let kindLabel: (RecordKind) -> String
    let onSelect: (RecordRef) -> Void

    @State private var kind: RecordKind?
    @Environment(\.dismiss) private var dismiss

    init(store: CRMStore, kinds: [RecordKind], kindLabel: @escaping (RecordKind) -> String, onSelect: @escaping (RecordRef) -> Void) {
        self.store = store
        self.kinds = kinds
        self.kindLabel = kindLabel
        self.onSelect = onSelect
        _kind = State(initialValue: kinds.count == 1 ? kinds.first : nil)
    }

    var body: some View {
        NavigationStack {
            Group {
                if let kind {
                    RecordPickerList(store: store, kind: kind, excludeIds: []) { picked in onSelect(picked.ref) }
                        .navigationTitle(kind == .company ? CRMStrings.pickerCompanyTitle : CRMStrings.pickerPersonTitle)
                } else {
                    List {
                        ForEach(kinds, id: \.self) { option in
                            OptionRow(option: SheetOption(value: option.rawValue, label: kindLabel(option)), isSelected: false) {
                                kind = option
                            }
                        }
                    }
                    .crmList()
                    .navigationTitle(CRMStrings.recordsSelectRecord)
                }
            }
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(CRMStrings.commonCancel) { dismiss() }
                }
            }
        }
        .presentationDetents([.large])
    }
}
