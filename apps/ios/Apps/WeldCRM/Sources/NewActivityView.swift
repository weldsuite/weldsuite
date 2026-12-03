import SwiftUI
import WeldCore
import WeldUI

// Log an activity: `ui/NewActivityScreen.kt` in the Android app.

/// Log a call, email, meeting or note (the Expo app's `app/activity/new.tsx`).
/// Opened from a record or a deal, it is linked to them.
/// `NewActivityScreen(repository, record, opportunityId, nav)`.
struct NewActivityView: View {
    let store: CRMStore
    let record: RecordRef?
    let opportunityId: String?
    let nav: CRMNav

    @State private var type: LoggableActivityType = .call
    @State private var subject = ""
    @State private var details = ""
    @State private var linked: RecordRef?
    @State private var errors: [String: FieldError] = [:]
    @State private var submitting = false

    init(store: CRMStore, record: RecordRef?, opportunityId: String?, nav: CRMNav) {
        self.store = store
        self.record = record
        self.opportunityId = opportunityId
        self.nav = nav
        _linked = State(initialValue: record)
    }

    var body: some View {
        let subjectLabel = CRMStrings.activitySubject
        FormScreen(
            CRMStrings.activityTitle,
            submitLabel: CRMStrings.activityLog,
            submitting: submitting,
            submitTag: "activity-submit",
            onSubmit: submit
        ) {
            VStack(alignment: .leading, spacing: 6) {
                FieldLabel(CRMStrings.activityType)
                ChipChoices(
                    // Keyed by the wire value, so the chips are tagged activity-type-call and so on.
                    LoggableActivityType.allCases.map { Choice($0.rawValue, activityTypeLabel($0.rawValue)) },
                    selected: type.rawValue,
                    tagPrefix: "activity-type"
                ) { value in
                    if let picked = LoggableActivityType(rawValue: value) { type = picked }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.vertical, 6)
            FormField(
                subjectLabel,
                text: $subject,
                placeholder: CRMStrings.activitySubjectPlaceholder,
                required: true,
                error: errorText(errors["subject"], field: subjectLabel),
                tag: "activity-subject"
            )
            FormField(
                CRMStrings.activityDescription,
                text: $details,
                placeholder: CRMStrings.activityDescriptionPlaceholder,
                multiline: true,
                tag: "activity-description"
            )
            RecordRefField(
                store: store,
                label: CRMStrings.activityRecord,
                value: linked,
                tag: "activity-record"
            ) { linked = $0 }
            BottomSpace()
        }
    }

    private func submit() {
        let found = CRMLogic.validateActivity(subject: subject)
        errors = found
        if !found.isEmpty { return }
        submitting = true
        let input = ActivityInput(
            type: type,
            subject: subject.trimmed,
            description: CRMLogic.optionalText(details),
            record: linked,
            opportunityId: opportunityId.flatMap { $0.trimmed.isEmpty ? nil : $0 }
        )
        Task {
            do {
                _ = try await store.logActivity(input)
                nav.notify(CRMStrings.activityLoggedToast)
                nav.back()
            } catch {
                nav.notify(failureText(error, fallback: CRMStrings.activityLogFailed))
            }
            submitting = false
        }
    }
}
