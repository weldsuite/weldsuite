import Observation
import SwiftUI
import UIKit
import WeldCore
import WeldUI

// A record's custom fields, shown and edited: `ui/CustomFields.kt` in the
// Android app.

/// A custom field's value as the platform shows it, "—" when empty.
func customValueText(_ def: CustomFieldDefinition, _ value: JSONValue?, members: [Member]?) -> String {
    let text = CRMLogic.formatCustomValue(
        def,
        value,
        yes: CRMStrings.commonYes,
        no: CRMStrings.commonNo,
        formatDay: dayText,
        memberName: { id in members?.first { $0.userId == id }?.name }
    )
    return text.isEmpty ? CRMStrings.commonDash : text
}

/// The workspace's custom fields on a record, read-only: one `DetailRow` each
/// (tag `custom-<slug>`), in the definitions' order.
struct CustomFieldsView: View {
    let defs: [CustomFieldDefinition]
    let values: CustomFieldValues
    let members: [Member]?

    var body: some View {
        ForEach(defs) { def in
            DetailRow(def.name, value: customValueText(def, values[def.slug], members: members), tag: "custom-\(def.slug)")
        }
    }
}

/// The edits of a record's custom fields: `values` holds the chosen values
/// (selects, switches, stars, members), `drafts` the text of text-like fields,
/// so half-typed input survives. Make one when editing starts
/// (`rememberCustomFieldEdits` on Android) and keep it in `@State`.
@MainActor
@Observable
final class CustomFieldEdits {
    var values: CustomFieldValues = [:]
    var drafts: [String: String]
    var errors: Set<String> = []
    /// The text each text-like field started with, to tell an edit from an untouched field.
    private let initialDrafts: [String: String]

    init(defs: [CustomFieldDefinition], stored: CustomFieldValues) {
        initialDrafts = Dictionary(
            defs.filter { CRMLogic.textFieldTypes.contains($0.fieldType) }.map { ($0.slug, CRMLogic.customValueToInput($0, stored[$0.slug])) },
            uniquingKeysWith: { first, _ in first }
        )
        drafts = initialDrafts
    }

    /// The whole map to send (stored values with the edits on top, empty ones
    /// dropped), or nil when a text field doesn't parse; `errors` then names it.
    /// Only text fields whose text changed are parsed, so an untouched field
    /// keeps its stored value as it is.
    func result(defs: [CustomFieldDefinition], stored: CustomFieldValues) -> CustomFieldValues? {
        var parsed: CustomFieldValues = [:]
        var invalid: Set<String> = []
        for def in defs where CRMLogic.textFieldTypes.contains(def.fieldType) {
            let draft = drafts[def.slug] ?? ""
            if draft == (initialDrafts[def.slug] ?? "") { continue }
            if let value = CRMLogic.customInputToValue(def, draft) {
                parsed[def.slug] = CRMLogic.customEditedValue(def, stored: stored[def.slug], edited: value)
            } else {
                invalid.insert(def.slug)
            }
        }
        errors = invalid
        guard invalid.isEmpty else { return nil }
        return CRMLogic.mergeCustomValues(stored, values.merging(parsed) { _, new in new })
    }
}

/// One input per custom field, chosen by its type (tags `custom-<slug>`);
/// file and record fields stay read-only.
struct CustomFieldsEdit: View {
    let store: CRMStore
    let defs: [CustomFieldDefinition]
    let stored: CustomFieldValues
    let edits: CustomFieldEdits
    let members: [Member]?

    @State private var open: CustomFieldDefinition?

    init(store: CRMStore, defs: [CustomFieldDefinition], stored: CustomFieldValues, edits: CustomFieldEdits, members: [Member]?) {
        self.store = store
        self.defs = defs
        self.stored = stored
        self.edits = edits
        self.members = members
    }

    /// The fields with a sheet to choose in.
    private static let sheetFieldTypes: Set<String> = ["single_select", "multi_select", "user_ref"]
    /// The rating's amber.
    private static let ratingColor = Color(argb: 0xFFF5_9E0B)

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(defs) { def in
                field(def)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .sheet(item: $open) { def in
            sheet(def)
        }
    }

    private func current(_ def: CustomFieldDefinition) -> JSONValue? {
        edits.values[def.slug] ?? stored[def.slug]
    }

    private func set(_ def: CustomFieldDefinition, _ value: JSONValue) {
        edits.values[def.slug] = value
    }

    @ViewBuilder
    private func field(_ def: CustomFieldDefinition) -> some View {
        let value = current(def)
        if CRMLogic.readOnlyFieldTypes.contains(def.fieldType) {
            DetailRow(def.name, value: customValueText(def, value, members: members))
        } else if CRMLogic.textFieldTypes.contains(def.fieldType) {
            FormField(
                def.name,
                text: Binding(get: { edits.drafts[def.slug] ?? "" }, set: { edits.drafts[def.slug] = $0 }),
                placeholder: def.fieldType == "date" ? CRMStrings.tasksDueDatePlaceholder : nil,
                required: def.required,
                error: edits.errors.contains(def.slug) ? CRMStrings.validationInvalidValue : nil,
                keyboard: Self.keyboard(def.fieldType),
                multiline: def.fieldType == "textarea",
                tag: "custom-\(def.slug)"
            )
        } else if def.fieldType == "boolean" {
            SwitchRow(
                def.name,
                isOn: Binding(get: { Self.isOn(value) }, set: { set(def, .bool($0)) }),
                tag: "custom-\(def.slug)"
            )
        } else if def.fieldType == "rating" {
            let stars = Self.stars(value)
            VStack(alignment: .leading, spacing: 6) {
                FieldLabel(def.name, required: def.required)
                HStack(spacing: 4) {
                    ForEach(1 ... 5, id: \.self) { n in
                        Button {
                            set(def, stars == n ? .null : .number(Double(n)))
                        } label: {
                            LucideIcon(n <= stars ? "lucide-star-filled" : "lucide-star")
                                .font(.system(size: 24))
                                .foregroundStyle(Self.ratingColor)
                                .frame(width: 32, height: 32)
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("\(def.name) \(n)")
                        .accessibilityAddTraits(n <= stars ? .isSelected : [])
                    }
                }
            }
            .padding(.vertical, 6)
            .tagged("custom-\(def.slug)")
        } else {
            let text = CRMLogic.formatCustomValue(
                def,
                value,
                yes: CRMStrings.commonYes,
                no: CRMStrings.commonNo,
                formatDay: dayText,
                memberName: { id in members?.first { $0.userId == id }?.name }
            )
            SelectField(
                def.name,
                value: text.isEmpty ? nil : text,
                required: def.required,
                onClear: { set(def, .null) },
                tag: "custom-\(def.slug)"
            ) {
                if Self.sheetFieldTypes.contains(def.fieldType) { open = def }
            }
        }
    }

    @ViewBuilder
    private func sheet(_ def: CustomFieldDefinition) -> some View {
        switch def.fieldType {
        case "single_select", "multi_select":
            OptionSheet(
                def.name,
                options: def.options.map { SheetOption(value: $0.value, label: $0.label, color: $0.color.map { hexColor($0) }) },
                selected: Self.chosen(current(def))
            ) { picked in
                if def.fieldType == "single_select" {
                    set(def, picked.map { .string($0) } ?? .null)
                    open = nil
                } else if let picked {
                    var next = Self.chosen(current(def))
                    if next.contains(picked) {
                        next.remove(picked)
                    } else {
                        next.insert(picked)
                    }
                    // In the definition's order, as the platform keeps them.
                    let ordered = def.options.map(\.value).filter { next.contains($0) }
                    let others = next.subtracting(ordered).sorted()
                    set(def, .array((ordered + others).map { .string($0) }))
                }
            }
        case "user_ref":
            MemberPickerSheet(
                store: store,
                title: def.name,
                selected: Self.chosen(current(def)),
                multiple: false
            ) { ids in
                set(def, ids.first.map { .string($0) } ?? .null)
            }
        default:
            EmptyView()
        }
    }

    private static func keyboard(_ fieldType: String) -> UIKeyboardType {
        switch fieldType {
        case "number", "currency": return .decimalPad
        case "email": return .emailAddress
        case "phone": return .phonePad
        case "url": return .URL
        default: return .default
        }
    }

    private static func isOn(_ value: JSONValue?) -> Bool {
        if case .bool(true) = value { return true }
        return value?.content == "true"
    }

    /// 0 to 5 stars from a stored number (anything else is none).
    private static func stars(_ value: JSONValue?) -> Int {
        guard let number = value?.doubleValue, number.isFinite else { return 0 }
        return Int(min(max(number, 0), 5))
    }

    /// The chosen options of a select: one value or a list of them.
    private static func chosen(_ value: JSONValue?) -> Set<String> {
        switch value {
        case let .array(items)?:
            return Set(items.compactMap(\.content))
        case let value?:
            return value.content.map { [$0] } ?? []
        case nil:
            return []
        }
    }
}
