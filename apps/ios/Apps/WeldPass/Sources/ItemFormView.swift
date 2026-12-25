import SwiftUI
import WeldCore
import WeldUI

/// What a form is for: a new item (of the type it starts on, in a vault when
/// one is chosen already) or an edit of an existing item.
enum ItemFormMode: Hashable, Identifiable {
    case new(PassItem.Kind, vaultID: String?)
    case edit(vaultID: String, itemID: String)

    var id: String {
        switch self {
        case let .new(kind, vaultID): "new-\(kind)-\(vaultID ?? "")"
        case let .edit(vaultID, itemID): "edit-\(vaultID)-\(itemID)"
        }
    }
}

/// The item form, in a sheet, as the platform's "Add item" and "Edit"
/// dialogs: a new item's template and type are picked in the form. Editing
/// starts with a reveal, which asks for Face ID and is audited, to fill in
/// the secret fields and the custom fields; saving sends the whole item.
struct ItemFormView: View {
    let env: AppEnvironment
    let store: PassStore
    let mode: ItemFormMode

    @Environment(\.dismiss) private var dismiss
    @Environment(ToastCenter.self) private var toast
    @State private var values: ItemFormValues?
    /// The workspace's own templates, for a new item. Empty when they couldn't be loaded.
    @State private var workspaceTemplates: [PassTemplate] = []
    @State private var problem: String?
    @State private var saving = false
    @State private var showErrors = false

    var body: some View {
        NavigationStack {
            Group {
                if let problem {
                    EmptyMessage(systemImage: "exclamationmark.triangle", title: problem)
                } else if values != nil {
                    form
                } else {
                    ProgressView()
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Tokens.Palette.background)
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(PassStrings.commonCancel) { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(saving ? PassStrings.commonSaving : PassStrings.commonSave) { save() }
                        .disabled(saving || values == nil)
                        .accessibilityIdentifier("form-save")
                }
            }
        }
        .preventsScreenCapture()
        .task { await load() }
    }

    private var editing: Bool {
        if case .edit = mode { return true }
        return false
    }

    private var title: String {
        switch mode {
        case let .edit(_, itemID):
            PassStrings.formEditTitle(title: store.items.data?.first { $0.id == itemID }?.title ?? "")
        case .new:
            PassStrings.formAddTitle
        }
    }

    private var writableVaults: [PassVault] {
        PassLogic.sortVaults((store.vaults.data ?? []).filter { PassLogic.canEdit($0) })
    }

    @ViewBuilder private var form: some View {
        if let binding = Binding($values) {
            ItemFormFields(
                values: binding,
                editing: editing,
                vaults: editing ? [] : writableVaults,
                workspaceTemplates: workspaceTemplates,
                showErrors: showErrors
            )
        }
    }

    private func load() async {
        guard values == nil else { return }
        switch mode {
        case let .new(kind, vaultID):
            guard let target = PassLogic.defaultCreateVaultID(store.vaults.data ?? [], selected: vaultID) else {
                problem = PassStrings.formNoWritableVault
                return
            }
            values = ItemFormValues(kind: kind, vaultID: target)
            // Offline, or refused: the built-in templates are still there, and nothing is said.
            workspaceTemplates = (try? await store.workspaceTemplates()) ?? []
        case let .edit(vaultID, itemID):
            guard let item = store.items.data?.first(where: { $0.id == itemID }) else { return dismiss() }
            guard await env.lock.confirm(reason: PassStrings.lockEditPrompt) else { return dismiss() }
            do {
                values = ItemFormValues(item: item, fields: try await store.reveal(vaultID: vaultID, itemID: itemID))
            } catch {
                problem = passErrorMessage(error as? APIError)
            }
        }
    }

    private func save() {
        guard var current = values else { return }
        current.apps = current.kind == .login ? PassForms.parseAppList(current.apps.joined(separator: "\n")) : []
        values = current
        showErrors = true
        guard !current.title.trimmingCharacters(in: .whitespaces).isEmpty,
              PassForms.invalidApps(current.apps).isEmpty,
              PassForms.customFieldsValid(current.customFields)
        else { return }
        saving = true
        Task {
            defer { saving = false }
            do {
                let input = PassForms.input(from: current, editing: editing)
                switch mode {
                case .new:
                    try await store.create(vaultID: current.vaultID, input: input)
                    toast.show(PassStrings.formCreated)
                case let .edit(vaultID, itemID):
                    try await store.update(vaultID: vaultID, itemID: itemID, input: input)
                    toast.show(PassStrings.formSaved)
                }
                dismiss()
            } catch {
                toast.show(passErrorMessage(error as? APIError))
            }
        }
    }
}

/// The fields of the item form, per type, in the platform's order and with
/// its labels.
private struct ItemFormFields: View {
    @Binding var values: ItemFormValues
    let editing: Bool
    let vaults: [PassVault]
    let workspaceTemplates: [PassTemplate]
    let showErrors: Bool

    @State private var showPassword = false
    @State private var generating = false
    @State private var appsText = ""

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Tokens.Spacing.l) {
                Text(editing ? PassStrings.formEditDescription : PassStrings.formAddDescription)
                    .font(.inter(.subheadline))
                    .foregroundStyle(Tokens.Palette.mutedForeground)

                if !editing {
                    // A new item only: an existing item keeps the template it was made from.
                    LabeledField(label: PassStrings.templatesStartFrom, hint: PassStrings.templatesSwitchHint) {
                        TemplateSelect(
                            builtIn: PassForms.builtInTemplates(),
                            workspace: workspaceTemplates,
                            selection: values.templateId
                        ) { template in
                            values = PassForms.applyTemplate(template, to: values)
                        }
                    }
                }

                if editing {
                    // The type is fixed once the item exists.
                    HStack(spacing: Tokens.Spacing.s) {
                        NeutralBadge(typeLabel(values.kind))
                        Text(PassStrings.formTypeLocked)
                            .font(.inter(.caption))
                            .foregroundStyle(Tokens.Palette.mutedForeground)
                    }
                } else {
                    LabeledField(label: PassStrings.formType) {
                        TypePicker(selection: $values.kind)
                    }
                }

                if !editing, !vaults.isEmpty {
                    let selected = vaults.first { $0.id == values.vaultID }
                    LabeledField(
                        label: PassStrings.formVault,
                        hint: selected?.kind == .shared ? PassStrings.formSharedVaultHint : nil
                    ) {
                        VaultSelect(vaults: vaults, selection: $values.vaultID)
                    }
                }

                LabeledField(label: PassStrings.formTitle, error: titleMissing ? PassStrings.formTitleRequired : nil) {
                    PlatformTextField(text: $values.title, isError: titleMissing)
                        .accessibilityIdentifier("form-title")
                }

                switch values.kind {
                case .login: loginFields
                case .note:
                    LabeledField(label: PassStrings.formContent) {
                        PlatformTextField(text: $values.content, lines: 8)
                            .accessibilityIdentifier("form-content")
                    }
                case .card: cardFields
                }

                CustomFieldsEditor(fields: $values.customFields, showErrors: showErrors)
            }
            .padding(Tokens.Spacing.l)
        }
        .scrollDismissesKeyboard(.interactively)
        .textInputAutocapitalization(.never)
        .autocorrectionDisabled()
        .onAppear { appsText = values.apps.joined(separator: "\n") }
        .onChange(of: appsText) { _, text in values.apps = PassForms.parseAppList(text) }
    }

    private var titleMissing: Bool {
        showErrors && values.title.trimmingCharacters(in: .whitespaces).isEmpty
    }

    @ViewBuilder private var loginFields: some View {
        LabeledField(label: PassStrings.formUrl) {
            PlatformTextField(text: $values.url, placeholder: PassStrings.formUrlPlaceholder)
                .keyboardType(.URL)
                .accessibilityIdentifier("form-url")
        }
        LabeledField(label: PassStrings.formUsername) {
            PlatformTextField(text: $values.username)
                .textContentType(.username)
                .accessibilityIdentifier("form-username")
        }
        LabeledField(label: PassStrings.formPassword) {
            HStack(spacing: Tokens.Spacing.s) {
                PlatformTextField(text: $values.password, secure: !showPassword, monospaced: true)
                    .accessibilityIdentifier("form-password")
                Button {
                    showPassword.toggle()
                } label: {
                    Image(systemName: showPassword ? "eye.slash" : "eye").font(.system(size: 14))
                }
                .buttonStyle(.platformOutline)
                .accessibilityLabel(showPassword ? PassStrings.itemHide : PassStrings.itemShow)
                .accessibilityIdentifier("form-password-toggle")
                Button {
                    generating.toggle()
                } label: {
                    Label(PassStrings.formGenerate, systemImage: "wand.and.stars")
                }
                .buttonStyle(.platformOutline)
                .accessibilityIdentifier("form-generate")
            }
            StrengthMeter(password: values.password)
        }
        if generating {
            GeneratorPanel(
                onUse: { generated in
                    values.password = generated
                    showPassword = true
                    generating = false
                },
                onCancel: { generating = false }
            )
        }
        LabeledField(label: PassStrings.formTotp, hint: PassStrings.formTotpHelp) {
            PlatformTextField(text: $values.totp, placeholder: PassStrings.formTotpPlaceholder, secure: true, monospaced: true)
                .accessibilityIdentifier("form-totp")
        }
        notesField
        LabeledField(label: PassStrings.formApps, hint: PassStrings.formAppsHelp, error: appsError) {
            PlatformTextField(text: $appsText, lines: 2, isError: appsError != nil)
                .accessibilityIdentifier("form-apps")
        }
    }

    @ViewBuilder private var cardFields: some View {
        LabeledField(label: PassStrings.formCardholder) {
            PlatformTextField(text: $values.cardholder)
                .textContentType(.creditCardName)
        }
        LabeledField(label: PassStrings.formNumber) {
            PlatformTextField(text: $values.number, monospaced: true)
                .keyboardType(.numberPad)
                .textContentType(.creditCardNumber)
        }
        HStack(alignment: .top, spacing: Tokens.Spacing.m) {
            LabeledField(label: PassStrings.formExpiry) {
                PlatformTextField(text: $values.expiry, placeholder: PassStrings.formExpiryPlaceholder, monospaced: true)
            }
            LabeledField(label: PassStrings.formCvc) {
                PlatformTextField(text: $values.cvc, monospaced: true)
                    .keyboardType(.numberPad)
            }
        }
        notesField
    }

    private var notesField: some View {
        LabeledField(label: PassStrings.formNotes) {
            PlatformTextField(text: $values.notes, lines: 3)
                .accessibilityIdentifier("form-notes")
        }
    }

    private var appsError: String? {
        let wrong = PassForms.invalidApps(values.apps)
        guard showErrors, !wrong.isEmpty else { return nil }
        return PassStrings.formAppsInvalid(apps: wrong.joined(separator: ", "))
    }
}

/// Login, secure note or card, as the platform's three bordered choices: the
/// chosen one outlined in the primary colour on a light wash of it.
private struct TypePicker: View {
    @Binding var selection: PassItem.Kind

    var body: some View {
        HStack(spacing: Tokens.Spacing.s) {
            ForEach([PassItem.Kind.login, .note, .card], id: \.self) { kind in
                let chosen = kind == selection
                Button {
                    selection = kind
                } label: {
                    VStack(spacing: Tokens.Spacing.xs) {
                        Image(systemName: typeSymbol(kind)).font(.system(size: 15))
                        Text(typeLabel(kind))
                            .font(.inter(.subheadline, weight: chosen ? .medium : .regular))
                            .multilineTextAlignment(.center)
                            .lineLimit(2)
                    }
                    .foregroundStyle(chosen ? Tokens.Palette.foreground : Tokens.Palette.mutedForeground)
                    .padding(.horizontal, Tokens.Spacing.xs)
                    .padding(.vertical, Tokens.Spacing.s)
                    .frame(maxWidth: .infinity, minHeight: 56)
                    .background(
                        chosen ? Tokens.Palette.primary.opacity(0.05) : Tokens.Palette.background,
                        in: RoundedRectangle(cornerRadius: Tokens.Radius.medium)
                    )
                    .overlay(
                        RoundedRectangle(cornerRadius: Tokens.Radius.medium)
                            .stroke(chosen ? Tokens.Palette.primary : Tokens.Palette.border, lineWidth: 1)
                    )
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(chosen ? .isSelected : [])
                .accessibilityIdentifier("new-\(kind)")
            }
        }
    }
}

/// The vault to add to, as the platform's select: the chosen vault and a chevron, opening a menu.
private struct VaultSelect: View {
    let vaults: [PassVault]
    @Binding var selection: String

    var body: some View {
        Menu {
            ForEach(vaults) { vault in
                Button(vaultLabel(vault)) { selection = vault.id }
            }
        } label: {
            HStack {
                Text(vaults.first { $0.id == selection }.map(vaultLabel) ?? "")
                    .font(.inter(.subheadline))
                    .foregroundStyle(Tokens.Palette.foreground)
                    .lineLimit(1)
                Spacer()
                Image(systemName: "chevron.down")
                    .font(.system(size: 12))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
            }
            .modifier(InputBox())
        }
        .accessibilityIdentifier("form-vault")
    }
}

// MARK: - Templates

/// "Template", as the platform's "Start from": no template, the built-in
/// ones, then the workspace's own, in a menu; the chosen one checked.
private struct TemplateSelect: View {
    let builtIn: [PassTemplate]
    let workspace: [PassTemplate]
    let selection: String?
    let choose: (PassTemplate?) -> Void

    var body: some View {
        Menu {
            Button {
                choose(nil)
            } label: {
                choice(PassStrings.templatesBlank, chosen: selection == nil)
            }
            Section(PassStrings.templatesBuiltIn) {
                ForEach(builtIn) { template in
                    Button {
                        choose(template)
                    } label: {
                        choice(template.name, chosen: selection == template.id)
                    }
                }
            }
            if !workspace.isEmpty {
                Section(PassStrings.templatesWorkspace) {
                    ForEach(workspace) { template in
                        Button {
                            choose(template)
                        } label: {
                            choice(template.name, chosen: selection == template.id)
                        }
                    }
                }
            }
        } label: {
            HStack {
                Text(selectedName)
                    .font(.inter(.subheadline))
                    .foregroundStyle(Tokens.Palette.foreground)
                    .lineLimit(1)
                Spacer()
                Image(systemName: "chevron.down")
                    .font(.system(size: 12))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
            }
            .modifier(InputBox())
        }
        .accessibilityIdentifier("form-template")
    }

    private var selectedName: String {
        guard let selection else { return PassStrings.templatesBlank }
        return (builtIn + workspace).first { $0.id == selection }?.name ?? PassStrings.templatesBlank
    }

    @ViewBuilder private func choice(_ name: String, chosen: Bool) -> some View {
        if chosen {
            Label(name, systemImage: "checkmark")
        } else {
            Text(name)
        }
    }
}

// MARK: - Custom fields

/// The name of a custom field's kind, as the platform's kind select shows it.
private func customFieldKindLabel(_ kind: CustomFieldKind) -> String {
    switch kind {
    case .text: PassStrings.customFieldsKindsText
    case .multiline: PassStrings.customFieldsKindsMultiline
    case .hidden: PassStrings.customFieldsKindsHidden
    case .url: PassStrings.customFieldsKindsUrl
    case .email: PassStrings.customFieldsKindsEmail
    case .phone: PassStrings.customFieldsKindsPhone
    case .date: PassStrings.customFieldsKindsDate
    }
}

/// The item's own fields, for every type: one block per field in order,
/// then "Add field" (up to 50).
private struct CustomFieldsEditor: View {
    @Binding var fields: [PassCustomField]
    let showErrors: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: Tokens.Spacing.m) {
            Text(PassStrings.customFieldsTitle)
                .font(.inter(.subheadline, weight: .semibold))
                .foregroundStyle(Tokens.Palette.foreground)
                .accessibilityAddTraits(.isHeader)
            ForEach(Array(fields.enumerated()), id: \.element.id) { index, field in
                CustomFieldBlock(
                    field: binding(for: field),
                    index: index,
                    isLast: index == fields.count - 1,
                    showErrors: showErrors,
                    move: { offset in fields = PassForms.moveCustomField(fields, id: field.id, by: offset) },
                    remove: { fields.removeAll { $0.id == field.id } }
                )
            }
            let full = fields.count >= PassForms.maxCustomFields
            Button {
                fields = PassForms.addCustomField(to: fields)
            } label: {
                Label(PassStrings.customFieldsAdd, systemImage: "plus")
            }
            .buttonStyle(.platformOutline)
            .disabled(full)
            .accessibilityIdentifier("form-add-field")
            if full {
                Text(PassStrings.customFieldsLimit)
                    .font(.inter(.footnote))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
            }
        }
    }

    /// A field by its id rather than its place, so moving or removing one
    /// never writes into the wrong field (or past the end).
    private func binding(for field: PassCustomField) -> Binding<PassCustomField> {
        Binding(
            get: { fields.first { $0.id == field.id } ?? field },
            set: { next in
                guard let index = fields.firstIndex(where: { $0.id == field.id }) else { return }
                fields[index] = next
            }
        )
    }
}

/// One custom field in the form: its label and kind, its value as the kind
/// edits it, then move up, move down and remove.
private struct CustomFieldBlock: View {
    @Binding var field: PassCustomField
    let index: Int
    let isLast: Bool
    let showErrors: Bool
    let move: (Int) -> Void
    let remove: () -> Void

    @State private var showValue = false
    @State private var generating = false
    @State private var pickingDate = false

    var body: some View {
        let problem = showErrors ? PassForms.problem(field) : nil
        let labelWrong = problem == .labelRequired || problem == .labelTooLong
        VStack(alignment: .leading, spacing: Tokens.Spacing.s) {
            HStack(alignment: .top, spacing: Tokens.Spacing.s) {
                PlatformTextField(text: label, placeholder: PassStrings.customFieldsLabelPlaceholder, isError: labelWrong)
                    .accessibilityIdentifier("form-field-\(index)-label")
                KindSelect(kind: $field.kind)
                    .fixedSize()
                    .accessibilityIdentifier("form-field-\(index)-kind")
            }
            if labelWrong {
                message(PassStrings.customFieldsLabelRequired)
            }
            valueEditor(isError: problem == .dateInvalid || problem == .valueTooLong)
            if problem == .dateInvalid {
                message(PassStrings.customFieldsDateInvalid)
            }
            HStack(spacing: 0) {
                FieldIconButton(systemImage: "arrow.up", label: PassStrings.customFieldsMoveUp) { move(-1) }
                    .disabled(index == 0)
                    .opacity(index == 0 ? 0.4 : 1)
                    .accessibilityIdentifier("form-field-\(index)-up")
                FieldIconButton(systemImage: "arrow.down", label: PassStrings.customFieldsMoveDown) { move(1) }
                    .disabled(isLast)
                    .opacity(isLast ? 0.4 : 1)
                    .accessibilityIdentifier("form-field-\(index)-down")
                Spacer()
                FieldIconButton(systemImage: "trash", label: PassStrings.customFieldsRemove, tint: Tokens.Status.danger, action: remove)
                    .accessibilityIdentifier("form-field-\(index)-remove")
            }
        }
        .padding(Tokens.Spacing.m)
        .overlay(RoundedRectangle(cornerRadius: Tokens.Radius.medium).stroke(Tokens.Palette.border, lineWidth: 1))
    }

    private func message(_ text: String) -> some View {
        Text(text).font(.inter(.footnote)).foregroundStyle(Tokens.Status.danger)
    }

    /// The label, cut at the server's 100.
    private var label: Binding<String> {
        Binding(
            get: { field.label },
            set: { field.label = PassForms.clamp($0, to: PassForms.maxCustomFieldLabel) }
        )
    }

    /// The value, cut at the server's 10 000.
    private var value: Binding<String> {
        Binding(
            get: { field.value },
            set: { field.value = PassForms.clamp($0, to: PassForms.maxCustomFieldValue) }
        )
    }

    @ViewBuilder private func valueEditor(isError: Bool) -> some View {
        let valueID = "form-field-\(index)-value"
        switch field.knownKind {
        case .hidden:
            // Shown, it's several lines, so a private key keeps its line breaks.
            HStack(alignment: .top, spacing: Tokens.Spacing.s) {
                PlatformTextField(
                    text: value, placeholder: PassStrings.customFieldsValue, secure: !showValue,
                    monospaced: true, lines: showValue ? 2 : 1, isError: isError
                )
                .accessibilityIdentifier(valueID)
                Button {
                    showValue.toggle()
                } label: {
                    Image(systemName: showValue ? "eye.slash" : "eye").font(.system(size: 14))
                }
                .buttonStyle(.platformOutline)
                .accessibilityLabel(showValue ? PassStrings.itemHide : PassStrings.itemShow)
                Button {
                    generating.toggle()
                } label: {
                    Label(PassStrings.formGenerate, systemImage: "wand.and.stars")
                }
                .buttonStyle(.platformOutline)
            }
            if generating {
                GeneratorPanel(
                    onUse: { generated in
                        field.value = generated
                        showValue = true
                        generating = false
                    },
                    onCancel: { generating = false }
                )
            }
        case .multiline:
            PlatformTextField(text: value, placeholder: PassStrings.customFieldsValue, lines: 3, isError: isError)
                .accessibilityIdentifier(valueID)
        case .url:
            PlatformTextField(text: value, placeholder: PassStrings.customFieldsValue, isError: isError)
                .keyboardType(.URL)
                .textContentType(.URL)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .accessibilityIdentifier(valueID)
        case .email:
            PlatformTextField(text: value, placeholder: PassStrings.customFieldsValue, isError: isError)
                .keyboardType(.emailAddress)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .accessibilityIdentifier(valueID)
        case .phone:
            PlatformTextField(text: value, placeholder: PassStrings.customFieldsValue, isError: isError)
                .keyboardType(.phonePad)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .accessibilityIdentifier(valueID)
        case .date:
            // Typed as YYYY-MM-DD, or picked from the calendar beside it.
            HStack(spacing: Tokens.Spacing.s) {
                PlatformTextField(text: value, placeholder: PassStrings.customFieldsDatePlaceholder, monospaced: true, isError: isError)
                    .keyboardType(.numbersAndPunctuation)
                    .accessibilityIdentifier(valueID)
                Button {
                    pickingDate = true
                } label: {
                    Image(systemName: "calendar").font(.system(size: 14))
                }
                .buttonStyle(.platformOutline)
                .accessibilityLabel(PassStrings.customFieldsKindsDate)
                .popover(isPresented: $pickingDate) {
                    DatePicker(PassStrings.customFieldsKindsDate, selection: day, displayedComponents: .date)
                        .datePickerStyle(.graphical)
                    .tint(Tokens.Palette.primary)
                        .labelsHidden()
                        .padding(Tokens.Spacing.m)
                        .frame(minWidth: 320)
                        .presentationCompactAdaptation(.popover)
                }
            }
        case .text:
            PlatformTextField(text: value, placeholder: PassStrings.customFieldsValue, isError: isError)
                .accessibilityIdentifier(valueID)
        }
    }

    /// The date picker's day: the field's date, or today when it has none
    /// yet. Picking one writes it as YYYY-MM-DD, the day as the phone sees it.
    private var day: Binding<Date> {
        Binding(
            get: { PassLogic.parseCustomDate(field.value, timeZone: .current) ?? Date() },
            set: { field.value = PassLogic.customDateString($0, timeZone: .current) }
        )
    }
}

/// A custom field's kind, as a select. A kind this build doesn't know shows
/// as text, and stays as it is unless another one is picked.
private struct KindSelect: View {
    @Binding var kind: String

    var body: some View {
        let current = CustomFieldKind(rawValue: kind) ?? .text
        Menu {
            ForEach(CustomFieldKind.allCases, id: \.self) { option in
                Button {
                    kind = option.rawValue
                } label: {
                    if option == current {
                        Label(customFieldKindLabel(option), systemImage: "checkmark")
                    } else {
                        Text(customFieldKindLabel(option))
                    }
                }
            }
        } label: {
            HStack(spacing: 6) {
                Text(customFieldKindLabel(current))
                    .font(.inter(.subheadline))
                    .foregroundStyle(Tokens.Palette.foreground)
                    .lineLimit(1)
                Image(systemName: "chevron.down")
                    .font(.system(size: 12))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
            }
            .modifier(InputBox())
        }
        .accessibilityLabel(PassStrings.customFieldsKind)
        .accessibilityValue(customFieldKindLabel(current))
    }
}
