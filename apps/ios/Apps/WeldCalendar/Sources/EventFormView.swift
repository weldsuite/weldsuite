import SwiftUI
import UIKit
import WeldCore
import WeldUI

/// What the form is for: a new event (starting on a day a screen handed
/// over) or an edit.
enum FormMode: Identifiable, Equatable {
    case new(Day?)
    case edit(String)

    var id: String {
        switch self {
        case let .new(day): return "new-\(day?.key ?? "")"
        case let .edit(eventID): return "edit-\(eventID)"
        }
    }
}

/// New and edit, in a sheet, as Calendar's: close and confirm in the bar,
/// then the name and place, the times, repeat, calendar, invitees, link and
/// notes. Only calendars the person may write to are offered. The type,
/// priority and status the platform keeps aren't shown and stay as they were.
struct EventFormView: View {
    let store: CalendarStore
    let mode: FormMode
    var onDeleted: (String) -> Void = { _ in }

    @Environment(\.dismiss) private var dismiss
    @State private var original: CalendarEvent?
    @State private var draft: EventDraft?
    @State private var loadError: APIError?
    @State private var readOnly = false
    @State private var saving = false
    @State private var askNotify = false
    @State private var confirmDelete = false
    /// Why saving failed, shown in the form (a toast would sit under the sheet).
    @State private var failure: String?

    private var calendar: Calendar { CalendarDates.calendar() }
    private var writable: [CalendarInfo] { CalendarAccess.writable(store.calendars.data ?? []) }
    private var valid: Bool { draft.map { problems(of: $0).isEmpty } ?? false }

    var body: some View {
        NavigationStack {
            Group {
                if readOnly {
                    ContentUnavailableView(
                        CalendarStrings.eventReadOnly,
                        systemImage: "lock",
                        description: Text(CalendarStrings.eventReadOnlyHint).foregroundStyle(Color.quiet)
                    )
                } else if let loadError {
                    LoadErrorView(error: loadError) { await prepare() }
                } else if draft != nil, writable.isEmpty {
                    ContentUnavailableView(CalendarStrings.eventFormNoWritableCalendar, systemImage: "calendar.badge.exclamationmark")
                } else if let binding = Binding($draft) {
                    EventFormFields(
                        draft: binding,
                        calendars: writable,
                        isEdit: original != nil,
                        failure: failure,
                        onDelete: { confirmDelete = true }
                    )
                } else {
                    ProgressView()
                }
            }
            .navigationTitle(original == nil ? CalendarStrings.formNew : CalendarStrings.formEdit)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    CloseButton { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    ConfirmButton(enabled: valid && !saving && !readOnly) { save() }
                        .accessibilityIdentifier("event-submit")
                }
            }
            .confirmationDialog(CalendarStrings.formSendUpdatesTitle, isPresented: $askNotify, titleVisibility: .visible) {
                Button(CalendarStrings.formSend) { commit(notify: true) }
                    .accessibilityIdentifier("event-notify-send")
                Button(CalendarStrings.formDontSend) { commit(notify: false) }
                    .accessibilityIdentifier("event-notify-skip")
            }
            .confirmationDialog(CalendarStrings.detailDeleteConfirm, isPresented: $confirmDelete, titleVisibility: .visible) {
                if original?.guests.isEmpty == false {
                    Button(CalendarStrings.eventDeleteAndNotify, role: .destructive) { delete(notify: true) }
                    Button(CalendarStrings.eventDeleteQuietly, role: .destructive) { delete(notify: false) }
                } else {
                    Button(CalendarStrings.formDelete, role: .destructive) { delete(notify: false) }
                }
            }
        }
        .interactiveDismissDisabled(saving)
        .task { await prepare() }
    }

    /// The calendars, and for an edit the event; then the draft.
    private func prepare() async {
        loadError = nil
        if store.calendars.data == nil { await store.refreshCalendars() }
        // A first-time user owns no calendar until the default one is made.
        _ = await store.ensureDefaultIfNeeded()
        guard let calendars = store.calendars.data else {
            loadError = store.calendars.error ?? APIError(status: nil, code: nil)
            return
        }
        switch mode {
        case let .new(day):
            if draft == nil {
                let start = CalendarDates.startFor(day: day, now: Date(), calendar)
                let writable = CalendarAccess.writable(calendars)
                var next = EventDraft.new(calendars: writable, start: start)
                // The default calendar first, as Calendar picks it.
                if let preferred = writable.first(where: \.isDefault) { next.calendarID = preferred.id }
                draft = next
            }
        case let .edit(eventID):
            do {
                let event = try await store.event(id: eventID)
                // A link (or a share made view-only meanwhile) can lead here without write access.
                guard CalendarAccess.canEdit(event, calendars) else {
                    readOnly = true
                    return
                }
                original = event
                if draft == nil { draft = EventDraft.of(event) }
            } catch {
                loadError = APIError.from(error)
            }
        }
    }

    /// Guests on an edit are asked about first, as Calendar asks whether to send the changes.
    private func save() {
        guard let draft, problems(of: draft).isEmpty else { return }
        if let original, !original.guests.isEmpty || !draft.guests.isEmpty {
            askNotify = true
        } else {
            commit(notify: false)
        }
    }

    private func commit(notify: Bool) {
        guard var draft else { return }
        draft.notifyGuests = notify
        saving = true
        failure = nil
        Task {
            do {
                if let original {
                    try await store.update(original, with: draft)
                } else {
                    try await store.create(draft)
                }
                dismiss()
            } catch {
                failure = CalendarText.failure(
                    original == nil ? CalendarStrings.eventFormCreateFailed : CalendarStrings.eventFormUpdateFailed,
                    error
                )
            }
            saving = false
        }
    }

    private func delete(notify: Bool) {
        guard let original else { return }
        saving = true
        Task {
            do {
                try await store.delete(id: original.id, notifyGuests: notify)
                onDeleted(original.id)
                dismiss()
            } catch {
                failure = CalendarText.failure(CalendarStrings.eventDeleteFailed, error)
            }
            saving = false
        }
    }
}

/// The sheet's X: a glass circle on iOS 26.
struct CloseButton: View {
    let action: () -> Void

    var body: some View {
        if #available(iOS 26.0, *) {
            SwiftUI.Button(role: .close) { Haptics.tap(); action() }
                .accessibilityIdentifier("close")
                // Calendar's cross is black; only the check takes the red.
                .tint(CalStyle.label)
        } else {
            Button(action: action) { Image(systemName: "xmark") }
                .accessibilityLabel(CoreStrings.commonCancel)
                .accessibilityIdentifier("close")
                .tint(CalStyle.label)
        }
    }
}

/// The sheet's check: grey until the form is complete, then in the accent colour.
struct ConfirmButton: View {
    let enabled: Bool
    let action: () -> Void

    var body: some View {
        Group {
            if #available(iOS 26.0, *) {
                SwiftUI.Button(role: .confirm) { Haptics.action(); action() }
            } else {
                Button(action: action) { Image(systemName: "checkmark").fontWeight(.semibold) }
            }
        }
        .disabled(!enabled)
    }
}

/// The form's rows, in Calendar's order.
struct EventFormFields: View {
    @Binding var draft: EventDraft
    let calendars: [CalendarInfo]
    let isEdit: Bool
    let failure: String?
    let onDelete: () -> Void

    @FocusState private var titleFocused: Bool
    private var calendar: Calendar { CalendarDates.calendar() }

    var body: some View {
        let issues = problems(of: draft)
        Form {
            if let failure {
                Section {
                    Text(failure).foregroundStyle(CalStyle.red)
                }
            }

            Section {
                TextField(CalendarStrings.formTitle, text: $draft.title)
                    .focused($titleFocused)
                    .accessibilityIdentifier("event-title")
                TextField(CalendarStrings.formLocation, text: $draft.location)
                    .accessibilityIdentifier("event-location")
            }

            Section {
                Toggle(CalendarStrings.formAllDay, isOn: Binding(
                    get: { draft.allDay },
                    set: { draft = DraftTimes.allDay(draft, $0, calendar) }
                ))
                .tint(.green)
                .accessibilityIdentifier("event-all-day")
                DatePicker(
                    CalendarStrings.formStarts,
                    selection: Binding(
                        get: { draft.start },
                        set: { draft = DraftTimes.start(draft, to: draft.allDay ? $0 : DraftTimes.wholeMinute($0, calendar)) }
                    ),
                    displayedComponents: draft.allDay ? [.date] : [.date, .hourAndMinute]
                )
                .accessibilityIdentifier("event-start")
                DatePicker(
                    CalendarStrings.formEnds,
                    selection: Binding(
                        get: { draft.end },
                        set: { newEnd in
                            if draft.allDay {
                                draft = DraftTimes.end(draft, to: CalendarDates.endOf(Day(newEnd, calendar: calendar), calendar))
                            } else {
                                draft = DraftTimes.end(draft, to: DraftTimes.wholeMinute(newEnd, calendar))
                            }
                        }
                    ),
                    displayedComponents: draft.allDay ? [.date] : [.date, .hourAndMinute]
                )
                .foregroundStyle(issues.endBeforeStart ? CalStyle.red : CalStyle.label)
                .accessibilityIdentifier("event-end")
            } footer: {
                if issues.endBeforeStart {
                    Text(CalendarStrings.eventFormEndBeforeStart).foregroundStyle(CalStyle.red)
                }
            }

            Section {
                MenuRow(title: CalendarStrings.formRepeat, value: repeatText) {
                    // A stored rule a preset writes differently selects that preset.
                    Picker(selection: Binding(
                        get: { RepeatPreset.of(draft.recurrenceRule)?.rule ?? draft.recurrenceRule },
                        set: { draft.recurrenceRule = $0 }
                    )) {
                        if RepeatPreset.of(draft.recurrenceRule) == nil {
                            Text(CalendarText.repeats(draft.recurrenceRule, calendar) ?? CalendarStrings.repeatKeepCustom)
                                .tag(draft.recurrenceRule)
                        }
                        ForEach(RepeatPreset.allCases) { preset in
                            Text(preset == .never ? CalendarStrings.formNever : CalendarText.preset(preset)).tag(preset.rule)
                        }
                    } label: {
                        EmptyView()
                    }
                    .pickerStyle(.inline)
                }
                .accessibilityIdentifier("event-repeat")
            }

            Section {
                MenuRow(title: CalendarStrings.formCalendar, value: calendarName, dot: calendarColor) {
                    Picker(selection: $draft.calendarID) {
                        ForEach(calendars) { option in
                            Label {
                                Text(option.name)
                            } icon: {
                                Image(uiImage: ColorDot.image(EventTint(hex: option.color).base))
                            }
                            .tag(option.id)
                        }
                    } label: {
                        EmptyView()
                    }
                    .pickerStyle(.inline)
                }
                .accessibilityIdentifier("event-calendar")
            }

            Section {
                NavigationLink {
                    InviteesEditor(guests: $draft.guests)
                } label: {
                    HStack {
                        Text(CalendarStrings.formInvitees)
                        Spacer()
                        Text(draft.guests.isEmpty ? CalendarStrings.formNone : "\(draft.guests.count)")
                            .foregroundStyle(CalStyle.secondary)
                    }
                }
                .accessibilityIdentifier("attendees-open")
            }

            Section {
                TextField(CalendarStrings.formUrl, text: $draft.meetingURL)
                    .keyboardType(.URL)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .accessibilityIdentifier("event-meeting-url")
                TextField(CalendarStrings.formNotes, text: $draft.description, axis: .vertical)
                    .lineLimit(3...10)
                    .accessibilityIdentifier("event-description")
            } footer: {
                if issues.badMeetingURL {
                    Text(CalendarStrings.eventFormMeetingUrlInvalid).foregroundStyle(CalStyle.red)
                }
            }

            if isEdit {
                Section {
                    Button(role: .destructive, action: onDelete) {
                        Text(CalendarStrings.formDelete)
                            .foregroundStyle(CalStyle.red)
                            .frame(maxWidth: .infinity)
                    }
                    .accessibilityIdentifier("event-delete")
                }
            }
        }
        .onAppear {
            if !isEdit { titleFocused = true }
        }
    }

    private var repeatText: String {
        if let preset = RepeatPreset.of(draft.recurrenceRule) {
            return preset == .never ? CalendarStrings.formNever : CalendarText.preset(preset)
        }
        return CalendarText.repeats(draft.recurrenceRule, calendar) ?? CalendarStrings.repeatCustom
    }

    private var calendarName: String {
        calendars.first { $0.id == draft.calendarID }?.name ?? CalendarStrings.commonDash
    }

    private var calendarColor: Color? {
        calendars.first { $0.id == draft.calendarID }.map { EventTint(hex: $0.color).bar }
    }
}

/// A form row whose value opens a menu, the value grey with the up-down chevrons.
struct MenuRow<Options: View>: View {
    let title: String
    let value: String
    var dot: Color?
    @ViewBuilder var options: () -> Options

    var body: some View {
        HStack {
            Text(title)
            Spacer(minLength: 12)
            Menu {
                options()
            } label: {
                HStack(spacing: 6) {
                    if let dot {
                        Circle().fill(dot).frame(width: 10, height: 10)
                    }
                    Text(value).lineLimit(1)
                    Image(systemName: "chevron.up.chevron.down")
                        .font(.system(size: 13, weight: .medium))
                }
                .foregroundStyle(CalStyle.secondary)
            }
        }
    }
}

/// A calendar's colour as a small round image, kept in colour inside menus.
enum ColorDot {
    static func image(_ color: UIColor, size: CGFloat = 12) -> UIImage {
        UIGraphicsImageRenderer(size: CGSize(width: size, height: size)).image { _ in
            color.setFill()
            UIBezierPath(ovalIn: CGRect(x: 0, y: 0, width: size, height: size)).fill()
        }
        .withRenderingMode(.alwaysOriginal)
    }
}

/// The invitees: who's on the list, and an address to add.
struct InviteesEditor: View {
    @Binding var guests: [Guest]
    @State private var email = ""
    @State private var problem: GuestProblem?
    @FocusState private var focused: Bool

    var body: some View {
        Form {
            Section {
                HStack {
                    TextField(CalendarStrings.formInviteeEmail, text: $email)
                        .keyboardType(.emailAddress)
                        .textContentType(.emailAddress)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .focused($focused)
                        .onSubmit(add)
                        .onChange(of: email) { problem = nil }
                        .accessibilityIdentifier("attendee-email")
                    Button(action: add) {
                        Image(systemName: "plus.circle.fill").font(.system(size: 22))
                    }
                    .buttonStyle(.borderless)
                    .disabled(email.trimmingCharacters(in: .whitespaces).isEmpty)
                    .accessibilityLabel(CalendarStrings.eventFormAddAttendee)
                    .accessibilityIdentifier("attendee-add")
                }
            } footer: {
                if let problem {
                    Text(text(problem)).foregroundStyle(CalStyle.red)
                }
            }
            if !guests.isEmpty {
                Section {
                    ForEach(guests) { guest in
                        GuestRow(guest: guest)
                            .listRowInsets(EdgeInsets())
                    }
                    .onDelete { guests.remove(atOffsets: $0) }
                }
            }
        }
        .navigationTitle(CalendarStrings.formInvitees)
        .navigationBarTitleDisplayMode(.inline)
        .onAppear { focused = guests.isEmpty }
    }

    private func add() {
        if let found = guestProblem(email, guests: guests) {
            problem = found
            return
        }
        guests.append(Guest(email: email.trimmingCharacters(in: .whitespaces), name: nil, status: nil, role: nil))
        email = ""
        problem = nil
    }

    private func text(_ problem: GuestProblem) -> String {
        switch problem {
        case .invalid: return CalendarStrings.eventFormAttendeeInvalid
        case .duplicate: return CalendarStrings.eventFormAttendeeDuplicate
        case .limit: return CalendarStrings.eventFormAttendeeLimit
        }
    }
}
