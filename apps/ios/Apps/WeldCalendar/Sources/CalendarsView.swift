import SwiftUI
import WeldCore
import WeldUI

/// Calendar's "Calendars" sheet: the person's calendars and the ones shared
/// with them, in folding groups, each with a round check in its colour that
/// shows or hides it and an info button; then a new calendar and settings.
struct CalendarsView: View {
    let env: AppEnvironment
    let store: CalendarStore
    let person: Person
    let workspace: WorkspaceRef
    let workspaces: [WorkspaceRef]
    @Binding var appearance: AppAppearance

    @Environment(\.dismiss) private var dismiss
    @Environment(Toaster.self) private var toaster
    @State private var creating = false
    @State private var folded: Set<String> = []
    /// The calendar whose info screen is open: a button, not a link, so the row gets no chevron.
    @State private var info: CalendarInfo?

    var body: some View {
        let state = store.calendars
        NavigationStack {
            Group {
                if state.isFirstLoad {
                    ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
                } else if let calendars = state.data {
                    list(calendars)
                } else {
                    LoadErrorView(error: state.error) { await store.refreshCalendars() }
                }
            }
            .navigationTitle(CalendarStrings.calendarsTitle)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    CloseButton { dismiss() }
                }
            }
            .navigationDestination(item: $info) { info in
                CalendarInfoView(store: store, info: info)
            }
        }
        .sheet(isPresented: $creating) {
            NewCalendarView(store: store)
                .calendarLook()
        }
        .task(id: state.data != nil) {
            if state.data != nil, !(await store.ensureDefaultIfNeeded()) {
                toaster.show(CalendarStrings.calendarsEnsureFailed)
            }
        }
    }

    private func list(_ calendars: [CalendarInfo]) -> some View {
        let sections = CalendarAccess.sections(calendars)
        return List {
            group(id: "own", title: CalendarStrings.calendarsMine, calendars: sections.own)
            group(id: "shared", title: CalendarStrings.calendarsShared, calendars: sections.shared)
            Section {
                Button { creating = true } label: {
                    Label {
                        Text(CalendarStrings.calendarsSheetAddCalendar).foregroundStyle(CalStyle.label)
                    } icon: {
                        Image(systemName: "calendar.badge.plus").foregroundStyle(CalStyle.red)
                    }
                }
                .accessibilityIdentifier("new-calendar")
            }
        }
        .listStyle(.insetGrouped)
        .refreshable { await store.refreshCalendars() }
    }

    @ViewBuilder private func group(id: String, title: String, calendars: [CalendarInfo]) -> some View {
        if !calendars.isEmpty {
            let open = !folded.contains(id)
            Section {
                if open {
                    ForEach(calendars) { calendar in row(calendar) }
                }
            } header: {
                Button {
                    withAnimation(.snappy) {
                        if open { folded.insert(id) } else { folded.remove(id) }
                    }
                } label: {
                    HStack {
                        Text(title)
                            .font(.system(size: 17, weight: .semibold))
                            .foregroundStyle(CalStyle.secondary)
                        Spacer()
                        Image(systemName: "chevron.down")
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(CalStyle.red)
                            .rotationEffect(.degrees(open ? 0 : -90))
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .textCase(nil)
                .accessibilityAddTraits(.isHeader)
            }
        }
    }

    private func row(_ calendar: CalendarInfo) -> some View {
        let visible = !store.hidden.contains(calendar.id)
        let color = EventTint(hex: calendar.color).bar
        return HStack(spacing: 14) {
            Button { store.toggleHidden(calendar.id) } label: {
                HStack(spacing: 14) {
                    CalendarCheck(color: color, checked: visible)
                    Text(calendar.name)
                        .font(.system(size: 17))
                        .foregroundStyle(CalStyle.label)
                        .lineLimit(1)
                    Spacer(minLength: 0)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(calendar.name)
            .accessibilityAddTraits(visible ? [.isButton, .isSelected] : .isButton)
            .accessibilityIdentifier("calendar-visible-\(calendar.id)")
            Button { info = calendar } label: {
                Image(systemName: "info.circle")
                    .font(.system(size: 22))
                    .foregroundStyle(CalStyle.red)
            }
            .buttonStyle(.borderless)
            .accessibilityLabel(CalendarStrings.calendarsSheetInfo)
        }
    }
}

/// The round check: filled in the calendar's colour with a white tick when shown, an outline when hidden.
struct CalendarCheck: View {
    let color: Color
    let checked: Bool

    var body: some View {
        ZStack {
            if checked {
                Circle().fill(color)
                Image(systemName: "checkmark")
                    .font(.system(size: 12, weight: .bold))
                    .foregroundStyle(.white)
            } else {
                Circle().strokeBorder(color, lineWidth: 2)
            }
        }
        .frame(width: 24, height: 24)
    }
}

/// A calendar's details: read-only, since the app has no way to change a calendar.
struct CalendarInfoView: View {
    let store: CalendarStore
    let info: CalendarInfo

    var body: some View {
        Form {
            Section {
                HStack(spacing: 12) {
                    Circle().fill(EventTint(hex: info.color).bar).frame(width: 14, height: 14)
                    Text(info.name)
                }
            }
            if let description = info.description {
                Section(CalendarStrings.calendarsSheetDescription) {
                    Text(description)
                }
            }
            Section {
                HStack {
                    Text(CalendarStrings.calendarsSheetAccess)
                    Spacer()
                    Text(access).foregroundStyle(CalStyle.secondary)
                }
            }
        }
        .navigationTitle(info.name)
        .navigationBarTitleDisplayMode(.inline)
    }

    private var access: String {
        if info.isOwn { return CalendarStrings.calendarsSheetOwner }
        switch info.permission {
        case .view: return CalendarStrings.calendarsSheetViewOnly
        case .edit: return CalendarStrings.calendarsSheetCanEdit
        case .manage: return CalendarStrings.calendarsSheetCanManage
        }
    }
}

/// A new calendar: a name and a colour from the list, as Calendar's "Add Calendar".
struct NewCalendarView: View {
    let store: CalendarStore

    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var color = CalendarSwatch.blue
    @State private var saving = false
    /// Why creating failed, shown in the sheet (a toast would sit under it).
    @State private var failure: String?
    @FocusState private var nameFocused: Bool

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField(CalendarStrings.calendarsNameLabel, text: $name)
                        .focused($nameFocused)
                        .accessibilityIdentifier("calendar-name")
                }
                Section(CalendarStrings.calendarsColorLabel) {
                    ForEach(Array(CalendarSwatch.allCases.enumerated()), id: \.offset) { index, option in
                        Button { color = option } label: {
                            HStack(spacing: 12) {
                                Circle().fill(Color(hex: option.hex)).frame(width: 14, height: 14)
                                Text(CalendarText.swatch(option)).foregroundStyle(CalStyle.label)
                                Spacer()
                                if option == color {
                                    Image(systemName: "checkmark")
                                        .font(.system(size: 16, weight: .semibold))
                                        .foregroundStyle(CalStyle.red)
                                }
                            }
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(option == color ? .isSelected : [])
                        .accessibilityIdentifier("calendar-color-\(index)")
                    }
                }
                .textCase(nil)
                if let failure {
                    Section {
                        Text(failure).foregroundStyle(CalStyle.red)
                    }
                }
            }
            .navigationTitle(CalendarStrings.calendarsSheetAddCalendar)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    CloseButton { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    // Without a name there is nothing to create, as on the platform.
                    ConfirmButton(enabled: !saving && !name.trimmingCharacters(in: .whitespaces).isEmpty) { create() }
                        .accessibilityIdentifier("create-calendar")
                }
            }
            .onAppear { nameFocused = true }
        }
    }

    private func create() {
        let trimmed = name.trimmingCharacters(in: .whitespaces)
        guard !trimmed.isEmpty else { return }
        saving = true
        failure = nil
        Task {
            do {
                try await store.createCalendar(name: trimmed, description: "", color: color.hex)
                dismiss()
            } catch {
                failure = CalendarText.failure(CalendarStrings.calendarsCreateFailed, error)
            }
            saving = false
        }
    }
}
