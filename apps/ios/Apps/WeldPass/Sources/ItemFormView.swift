import SwiftUI
import WeldCore
import WeldUI

/// What a form is for: a new item (what was picked in the + menu, in a vault
/// when one is chosen already) or an edit of an existing item.
enum ItemFormMode: Hashable, Identifiable {
    case new(NewItem, vaultID: String?)
    case edit(vaultID: String, itemID: String)

    var id: String {
        switch self {
        case let .new(item, vaultID): "new-\(item.id)-\(vaultID ?? "")"
        case let .edit(vaultID, itemID): "edit-\(vaultID)-\(itemID)"
        }
    }
}

/// The item form, in a sheet: outlined boxes under headings. What a new item is
/// was picked in the + menu. Editing starts with a reveal, which asks for Face
/// ID and is audited, to fill in the secret fields and the custom fields;
/// saving sends the whole item.
struct ItemFormView: View {
    let env: AppEnvironment
    let store: PassStore
    let mode: ItemFormMode

    @Environment(\.dismiss) private var dismiss
    @Environment(ToastCenter.self) private var toast
    @State private var values: ItemFormValues?
    @State private var problem: String?
    @State private var saving = false
    /// How often saving was tried: from the first time on, what is wrong is said.
    @State private var attempts = 0

    var body: some View {
        NavigationStack {
            Group {
                if let problem {
                    EmptyMessage(icon: "lucide-triangle-alert", title: problem)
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
                    Button { dismiss() } label: { Image("lucide-x") }
                        .accessibilityLabel(PassStrings.commonCancel)
                        .accessibilityIdentifier("form-cancel")
                }
                ToolbarItem(placement: .confirmationAction) {
                    SaveButton(saving: saving, action: save)
                        .disabled(saving || values == nil)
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
        case let .new(item, _): item.name
        case .edit: PassStrings.commonEdit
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
                attempts: attempts
            )
        }
    }

    private func load() async {
        guard values == nil else { return }
        switch mode {
        case let .new(item, vaultID):
            guard let target = PassLogic.defaultCreateVaultID(store.vaults.data ?? [], selected: vaultID) else {
                problem = PassStrings.formNoWritableVault
                return
            }
            values = item.values(vaultID: target)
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
        attempts += 1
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

/// "Save": the bar's check in black glass, as the app's other main buttons.
private struct SaveButton: View {
    let saving: Bool
    let action: () -> Void

    var body: some View {
        Group {
            if #available(iOS 26.0, *) {
                Button(action: action) { mark }
                    .buttonStyle(.glassProminent)
                    .tint(PassColors.primaryGlass)
            } else {
                Button(action: action) { mark }
            }
        }
        .accessibilityLabel(saving ? PassStrings.commonSaving : PassStrings.commonSave)
        .accessibilityIdentifier("form-save")
    }

    @ViewBuilder private var mark: some View {
        if saving {
            ProgressView()
        } else if #available(iOS 26.0, *) {
            Image("lucide-check").foregroundStyle(Tokens.Palette.primaryForeground)
        } else {
            Image("lucide-check")
        }
    }
}

/// The fields of the item form, per type: the name, what the type holds, the
/// item's own fields, and the notes and vault.
private struct ItemFormFields: View {
    @Binding var values: ItemFormValues
    let editing: Bool
    let vaults: [PassVault]
    let attempts: Int

    @State private var showPassword = false
    @State private var generating = false
    @State private var appsText: String
    /// The 2FA code and the Android apps have a field once they are added.
    @State private var hasTotp: Bool
    @State private var hasApps: Bool
    @State private var added = false
    @State private var titleRequests = 0

    init(values: Binding<ItemFormValues>, editing: Bool, vaults: [PassVault], attempts: Int) {
        _values = values
        self.editing = editing
        self.vaults = vaults
        self.attempts = attempts
        _appsText = State(initialValue: values.wrappedValue.apps.joined(separator: "\n"))
        _hasTotp = State(initialValue: !values.wrappedValue.totp.isEmpty)
        _hasApps = State(initialValue: !values.wrappedValue.apps.isEmpty)
    }

    private var showErrors: Bool { attempts > 0 }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Tokens.Spacing.l) {
                titleField
                switch values.kind {
                case .login: loginFields
                case .card: cardFields
                case .note: if hasOwnFields { ownFields } else { noteField(lines: 6) }
                }
                FormHeading(PassStrings.customFieldsTitle)
                if values.kind != .note { ownFieldRows }
                CustomFieldsEditor(fields: $values.customFields, showErrors: showErrors)
                otherFields
            }
            .padding(.horizontal, Tokens.Spacing.l)
            .padding(.top, Tokens.Spacing.l)
        }
        // Above the keyboard too: it leaves room for the whole box being typed in, not only its line of text.
        .safeAreaInset(edge: .bottom, spacing: 0) { Color.clear.frame(height: 40) }
        .scrollDismissesKeyboard(.interactively)
        .textInputAutocapitalization(.never)
        .autocorrectionDisabled()
        .onChange(of: appsText) { _, text in values.apps = PassForms.parseAppList(text) }
        // The form may be scrolled past the missing title: typing in it brings it back.
        .onChange(of: attempts) { if titleMissing { titleRequests += 1 } }
        .sheet(isPresented: $generating) {
            GeneratorSheet { generated in
                values.password = generated
                showPassword = true
            }
        }
    }

    private var titleMissing: Bool {
        showErrors && values.title.trimmingCharacters(in: .whitespaces).isEmpty
    }

    /// The item's name, with the mark it will have before it.
    private var titleField: some View {
        FormField(
            PassStrings.formTitle, required: true, tag: "form-title", text: $values.title,
            hint: "* \(PassStrings.formRequired)", error: titleMissing ? PassStrings.formTitleRequired : nil,
            focusRequest: titleRequests,
            leading: { FormMark(kind: values.kind, title: values.title, url: values.url).padding(.leading, Tokens.Spacing.m) }
        )
        .textInputAutocapitalization(.sentences)
    }

    @ViewBuilder private var loginFields: some View {
        FormHeading(PassStrings.formLoginDetails)
        FormField(PassStrings.formUsername, tag: "form-username", text: $values.username)
            .keyboardType(.emailAddress)
            .textContentType(.username)
        FormField(
            PassStrings.formPassword, tag: "form-password", text: $values.password,
            style: showPassword ? .line : .secure, monospaced: true,
            note: { StrengthLabel(password: values.password, size: 13) },
            trailing: { ShowButton(shown: $showPassword, tag: "form-password-toggle").padding(.trailing, Tokens.Spacing.s) }
        )
        Button { generating = true } label: { FormButtonLabel(PassStrings.formGenerate) }
            .buttonStyle(FormPressStyle())
            .accessibilityIdentifier("form-generate")
        if hasTotp {
            FormField(
                PassStrings.formTotp, tag: "form-totp", text: $values.totp,
                placeholder: PassStrings.formTotpPlaceholder, style: .secure, monospaced: true, startsFocused: added
            )
        } else {
            addButton(PassStrings.formAddTotp, "form-add-totp") { hasTotp = true }
        }
        FormHeading(PassStrings.formUrl)
        FormField(PassStrings.formUrl, tag: "form-url", text: $values.url, placeholder: PassStrings.formUrlPlaceholder)
            .keyboardType(.URL)
        if hasApps {
            FormField(
                PassStrings.formApps, tag: "form-apps", text: $appsText,
                placeholder: PassStrings.formAppsPlaceholder, style: .lines(1), error: appsError, startsFocused: added
            )
        } else {
            addButton(PassStrings.formAddApp, "form-add-app") { hasApps = true }
        }
    }

    /// A dashed row that turns into the field it adds.
    private func addButton(_ title: String, _ tag: String, add: @escaping () -> Void) -> some View {
        Button {
            added = true
            add()
        } label: {
            FormAddLabel(title)
        }
        .buttonStyle(FormPressStyle())
        .accessibilityIdentifier(tag)
    }

    @ViewBuilder private var cardFields: some View {
        FormHeading(PassStrings.formCardDetails)
        FormField(PassStrings.formCardholder, tag: "form-cardholder", text: $values.cardholder)
            .textContentType(.creditCardName)
            .textInputAutocapitalization(.words)
        FormField(PassStrings.formNumber, tag: "form-number", text: $values.number, monospaced: true)
            .keyboardType(.numberPad)
            .textContentType(.creditCardNumber)
        HStack(alignment: .top, spacing: Tokens.Spacing.m) {
            FormField(
                PassStrings.formExpiry, tag: "form-expiry", text: $values.expiry,
                placeholder: PassStrings.formExpiryPlaceholder, monospaced: true
            )
            .keyboardType(.numbersAndPunctuation)
            FormField(PassStrings.formCvc, tag: "form-cvc", text: $values.cvc, placeholder: "•••", monospaced: true)
                .keyboardType(.numberPad)
        }
    }

    private var hasOwnFields: Bool { values.customFields.contains { NewItem.ownFieldIDs.contains($0.id) } }

    @ViewBuilder private var ownFields: some View {
        FormHeading(PassStrings.itemTabDetails)
        ownFieldRows
    }

    /// The fields that come with the kind of item (a passport's number, an address).
    private var ownFieldRows: some View {
        ForEach(Array(values.customFields.enumerated()), id: \.element.id) { index, field in
            if NewItem.ownFieldIDs.contains(field.id) {
                CustomFieldRow(field: customFieldBinding($values.customFields, field), tag: "form-field-\(index)", showErrors: showErrors)
            }
        }
    }

    private func noteField(lines: Int) -> some View {
        FormField(PassStrings.formContent, tag: "form-content", text: $values.content, style: .lines(lines))
            .textInputAutocapitalization(.sentences)
    }

    /// The notes, and where a new item goes: an existing one stays in its vault.
    @ViewBuilder private var otherFields: some View {
        let plainNote = values.kind == .note && !hasOwnFields
        if !plainNote || !editing { FormHeading(PassStrings.formOther) }
        if values.kind != .note {
            FormField(PassStrings.formNotes, tag: "form-notes", text: $values.notes, style: .lines(3))
                .textInputAutocapitalization(.sentences)
        } else if hasOwnFields {
            noteField(lines: 3)
        }
        if !editing { vaultField }
    }

    private var vaultField: some View {
        let vault = vaults.first { $0.id == values.vaultID }
        return FormChoice(
            label: PassStrings.formVault, value: vault.map(vaultLabel) ?? "", tag: "form-vault",
            hint: vault?.kind == .shared ? PassStrings.formSharedVaultHint : nil
        ) {
            if let vault { VaultMark(vault: vault, size: 20) }
        } menu: {
            ForEach(vaults) { option in
                ChoiceButton(name: vaultLabel(option), chosen: option.id == values.vaultID) { values.vaultID = option.id }
            }
        }
    }

    private var appsError: String? {
        let wrong = PassForms.invalidApps(values.apps)
        guard showErrors, !wrong.isEmpty else { return nil }
        return PassStrings.formAppsInvalid(apps: wrong.joined(separator: ", "))
    }
}

/// The mark the item will have, while it is typed: the company's logo or
/// colour once the site is known, else its first letter. A login without a
/// name or a known site has a grey globe.
private struct FormMark: View {
    let kind: PassItem.Kind
    let title: String
    let url: String

    private static let size: CGFloat = 36

    var body: some View {
        let item = PassItem(
            id: "", vaultID: "", kind: kind, title: title, subtitle: nil, url: url,
            host: PassLogic.safeHref(url)?.host, hasTotp: false, updatedAt: ""
        )
        if kind == .login, item.logo == nil, title.trimmingCharacters(in: .whitespaces).isEmpty {
            LucideIcon(name: typeSymbol(.login), size: 20)
                .foregroundStyle(Tokens.Palette.mutedForeground)
                .frame(width: Self.size, height: Self.size)
                .background(Tokens.Palette.input, in: IconTile.shape(Self.size))
        } else {
            ItemMark(item: item, size: Self.size)
        }
    }
}

/// A box whose value is picked from a menu, with a chevron.
private struct FormChoice<Mark: View, Choices: View>: View {
    let label: String
    let value: String
    let tag: String
    var hint: String?
    @ViewBuilder let mark: Mark
    @ViewBuilder let menu: Choices

    var body: some View {
        Menu {
            menu
        } label: {
            FormBox(hint: hint) {
                HStack(spacing: Tokens.Spacing.s) {
                    VStack(alignment: .leading, spacing: 3) {
                        FormLabel(label)
                        HStack(spacing: Tokens.Spacing.s) {
                            mark
                            Text(value)
                                .font(.inter(size: 17))
                                .foregroundStyle(Tokens.Palette.foreground)
                                .lineLimit(1)
                        }
                    }
                    Spacer(minLength: 0)
                    LucideIcon(name: "lucide-chevron-down", size: 18)
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                }
                .padding(.horizontal, Tokens.Spacing.l)
                .padding(.vertical, 9)
            }
            .multilineTextAlignment(.leading)
        }
        .menuStyle(.button)
        .buttonStyle(FormPressStyle())
        .accessibilityLabel(label)
        .accessibilityValue(value)
        .accessibilityIdentifier(tag)
    }
}

/// One choice in a menu, checked when it's the chosen one.
private struct ChoiceButton: View {
    let name: String
    let chosen: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            if chosen {
                Label(name, image: "lucide-check")
            } else {
                Text(name)
            }
        }
    }
}

/// An icon at the end of a box.
private struct FormFieldIcon: View {
    let icon: String

    var body: some View {
        LucideIcon(name: icon, size: 22)
            .foregroundStyle(Tokens.Palette.foreground)
            .frame(width: 44, height: 44)
            .contentShape(Rectangle())
    }
}

/// Show or hide what is typed.
private struct ShowButton: View {
    @Binding var shown: Bool
    let tag: String

    var body: some View {
        Button { shown.toggle() } label: { FormFieldIcon(icon: shown ? "lucide-eye-off" : "lucide-eye") }
            .buttonStyle(.borderless)
            .accessibilityLabel(shown ? PassStrings.itemHide : PassStrings.itemShow)
            .accessibilityIdentifier(tag)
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

/// A field by its id rather than its place, so moving or removing one never
/// writes into the wrong field (or past the end).
private func customFieldBinding(_ fields: Binding<[PassCustomField]>, _ field: PassCustomField) -> Binding<PassCustomField> {
    Binding(
        get: { fields.wrappedValue.first { $0.id == field.id } ?? field },
        set: { next in
            guard let index = fields.wrappedValue.firstIndex(where: { $0.id == field.id }) else { return }
            fields.wrappedValue[index] = next
        }
    )
}

/// The fields the person added, for every type: then "Add field" (up to 50),
/// which asks for the kind first.
private struct CustomFieldsEditor: View {
    @Binding var fields: [PassCustomField]
    let showErrors: Bool

    var body: some View {
        let places = fields.indices.filter { !NewItem.ownFieldIDs.contains(fields[$0].id) }
        ForEach(Array(places.enumerated()), id: \.element) { position, index in
            let field = fields[index]
            CustomFieldRow(
                field: customFieldBinding($fields, field),
                tag: "form-field-\(index)",
                showErrors: showErrors,
                options: CustomFieldOptions(
                    // Past the kind's own fields, which are shown elsewhere.
                    moveUp: position > 0 ? { move(field, by: places[position - 1] - index) } : nil,
                    moveDown: position < places.count - 1 ? { move(field, by: places[position + 1] - index) } : nil,
                    remove: { fields.removeAll { $0.id == field.id } }
                )
            )
            .id(field.id)
        }
        if fields.count >= PassForms.maxCustomFields {
            Text(PassStrings.customFieldsLimit)
                .font(.inter(size: 13))
                .foregroundStyle(Tokens.Palette.mutedForeground)
        } else {
            Menu {
                ForEach(CustomFieldKind.allCases, id: \.self) { kind in
                    Button(customFieldKindLabel(kind)) { fields = PassForms.addCustomField(to: fields, kind: kind) }
                }
            } label: {
                FormAddLabel(PassStrings.customFieldsAdd)
            }
            .menuStyle(.button)
            .buttonStyle(FormPressStyle())
            .accessibilityIdentifier("form-add-field")
        }
    }

    private func move(_ field: PassCustomField, by offset: Int) {
        fields = PassForms.moveCustomField(fields, id: field.id, by: offset)
    }
}

/// What the menu of a field the person added can do; moving is nil at either end.
private struct CustomFieldOptions {
    let moveUp: (() -> Void)?
    let moveDown: (() -> Void)?
    let remove: () -> Void
}

/// One custom field, edited as its kind asks. A field the person added has its
/// name typed over its value, and `options`: a menu with its kind, moving it
/// up or down, and removing it.
private struct CustomFieldRow: View {
    @Binding var field: PassCustomField
    let tag: String
    let showErrors: Bool
    var options: CustomFieldOptions?

    @State private var showValue = false
    @State private var generating = false
    @State private var pickingDate = false
    @FocusState private var nameFocused: Bool
    @FocusState private var valueFocused: Bool

    var body: some View {
        Group {
            if let options {
                FormBox(focused: nameFocused || valueFocused, error: error) {
                    HStack(alignment: .top, spacing: 0) {
                        VStack(alignment: .leading, spacing: 2) {
                            nameField
                            FormInput(
                                name: field.label.isEmpty ? PassStrings.customFieldsValue : field.label, tag: "\(tag)-value",
                                text: value, placeholder: datePlaceholder ?? PassStrings.customFieldsValue, style: style,
                                monospaced: monospaced, focus: $valueFocused
                            )
                        }
                        .padding(.vertical, 9)
                        .padding(.leading, Tokens.Spacing.l)
                        .frame(maxWidth: .infinity, minHeight: 60, alignment: .leading)
                        .contentShape(Rectangle())
                        .onTapGesture { valueFocused = true }
                        HStack(spacing: 0) {
                            buttons
                            menu(options)
                        }
                        .frame(height: 60)
                        .padding(.trailing, Tokens.Spacing.s)
                    }
                }
                // One just added has no name yet: that is typed first.
                .onAppear { if field.label.isEmpty { nameFocused = true } }
            } else {
                FormField(
                    field.label, tag: "\(tag)-value", text: value, placeholder: datePlaceholder ?? "", style: style,
                    monospaced: monospaced, error: error, trailing: { buttons.padding(.trailing, Tokens.Spacing.s) }
                )
            }
        }
        .keyboardType(keyboard)
        .textInputAutocapitalization([.text, .multiline].contains(field.knownKind) ? .sentences : .never)
        .sheet(isPresented: $generating) {
            GeneratorSheet { generated in
                field.value = generated
                showValue = true
            }
        }
    }

    private var nameField: some View {
        TextField(
            PassStrings.customFieldsLabelPlaceholder, text: label,
            prompt: Text(PassStrings.customFieldsLabelPlaceholder).foregroundStyle(Tokens.Palette.mutedForeground.opacity(0.7))
        )
        .font(.inter(size: 13))
        .foregroundStyle(Tokens.Palette.mutedForeground)
        // Words, whatever the value under it asks for.
        .keyboardType(.default)
        .textInputAutocapitalization(.sentences)
        .focused($nameFocused)
        .accessibilityIdentifier("\(tag)-label")
    }

    @ViewBuilder private var buttons: some View {
        if field.knownKind == .hidden {
            ShowButton(shown: $showValue, tag: "\(tag)-toggle")
            Button { generating = true } label: { FormFieldIcon(icon: "lucide-rotate-ccw-key") }
                .buttonStyle(.borderless)
                .accessibilityLabel(PassStrings.formGenerate)
                .accessibilityIdentifier("\(tag)-generate")
        } else if field.knownKind == .date {
            dateButton
        }
    }

    private func menu(_ options: CustomFieldOptions) -> some View {
        Menu {
            Menu(PassStrings.customFieldsKind) {
                let current = CustomFieldKind(rawValue: field.kind) ?? .text
                ForEach(CustomFieldKind.allCases, id: \.self) { kind in
                    ChoiceButton(name: customFieldKindLabel(kind), chosen: kind == current) { field.kind = kind.rawValue }
                }
            }
            .accessibilityIdentifier("\(tag)-kind")
            if let moveUp = options.moveUp {
                Button(action: moveUp) { Label(PassStrings.customFieldsMoveUp, image: "lucide-arrow-up") }
                    .accessibilityIdentifier("\(tag)-up")
            }
            if let moveDown = options.moveDown {
                Button(action: moveDown) { Label(PassStrings.customFieldsMoveDown, image: "lucide-arrow-down") }
                    .accessibilityIdentifier("\(tag)-down")
            }
            Divider()
            Button(role: .destructive, action: options.remove) { Label(PassStrings.customFieldsRemove, image: "lucide-trash-2") }
                .accessibilityIdentifier("\(tag)-remove")
        } label: {
            FormFieldIcon(icon: "lucide-ellipsis-vertical")
        }
        .menuStyle(.button)
        .buttonStyle(.borderless)
        .accessibilityLabel(PassStrings.itemMoreActions)
        .accessibilityIdentifier("\(tag)-actions")
    }

    /// Typed as YYYY-MM-DD, or picked from the calendar here.
    private var dateButton: some View {
        Button { pickingDate = true } label: { FormFieldIcon(icon: "lucide-calendar") }
            .buttonStyle(.borderless)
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

    private var error: String? {
        guard showErrors else { return nil }
        return switch PassForms.problem(field) {
        case .labelRequired, .labelTooLong: PassStrings.customFieldsLabelRequired
        case .dateInvalid: PassStrings.customFieldsDateInvalid
        case .valueTooLong: PassStrings.errorsGeneric
        case nil: nil
        }
    }

    private var datePlaceholder: String? { field.knownKind == .date ? PassStrings.customFieldsDatePlaceholder : nil }
    private var monospaced: Bool { field.knownKind == .hidden || field.knownKind == .date }

    private var style: FormInputStyle {
        switch field.knownKind {
        // Shown, it's several lines, so a private key keeps its line breaks.
        case .hidden: showValue ? .lines(1) : .secure
        case .multiline: .lines(2)
        default: .line
        }
    }

    private var keyboard: UIKeyboardType {
        switch field.knownKind {
        case .url: .URL
        case .email: .emailAddress
        case .phone: .phonePad
        case .date: .numbersAndPunctuation
        default: .default
        }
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

    /// The date picker's day: the field's date, or today when it has none
    /// yet. Picking one writes it as YYYY-MM-DD, the day as the phone sees it.
    private var day: Binding<Date> {
        Binding(
            get: { PassLogic.parseCustomDate(field.value, timeZone: .current) ?? Date() },
            set: { field.value = PassLogic.customDateString($0, timeZone: .current) }
        )
    }
}
