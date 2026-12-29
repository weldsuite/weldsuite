import SwiftUI
import UIKit
import WeldCore
import WeldUI

// Form fields and the shared form parts of the invoice, bill and payment
// screens (Android `ui/Forms.kt` and the fields of `ui/Common.kt`), drawn as
// the other apps' forms: outlined boxes with their names above them
// (`FormField.swift` in WeldUI), grouped under headings, the check that saves
// in the header.

/// A form's page: its groups under each other, scrolling, with room for the keyboard.
struct FormPage<Content: View>: View {
    let tag: String
    @ViewBuilder let content: Content

    var body: some View {
        ScrollViewReader { proxy in
            page.environment(\.formScroller, proxy)
        }
    }

    private var page: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) { content }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.bottom, Tokens.Spacing.xl)
        }
        // The number keyboard has no key of its own to close it.
        .toolbar {
            ToolbarItemGroup(placement: .keyboard) {
                Spacer()
                Button(CoreStrings.commonDone) { closeKeyboard() }
                    .font(.inter(size: 17, weight: .medium))
                    .tint(Tokens.Palette.ink)
                    .accessibilityIdentifier("keyboard-done")
            }
        }
        // Above the keyboard too: it leaves room for the whole box being typed in, also under its name.
        .safeAreaInset(edge: .bottom, spacing: 0) { Color.clear.frame(height: 40) }
        .scrollDismissesKeyboard(.interactively)
        .groupedBackground()
        .tint(Tokens.Palette.ink)
        .tagged(tag)
    }
}

private extension EnvironmentValues {
    /// Scrolls the form's page.
    @Entry var formScroller: ScrollViewProxy?
}

@MainActor
private func closeKeyboard() {
    UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
}

/// The boxes under one heading.
struct FormGroup<Content: View>: View {
    var title: String?
    private let content: Content

    init(_ title: String? = nil, @ViewBuilder content: () -> Content) {
        self.title = title
        self.content = content()
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Tokens.Spacing.l) {
            if let title { FormHeading(title) }
            content
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, Tokens.Spacing.l)
        .padding(.top, Tokens.Spacing.l)
    }
}

extension View {
    /// The check in the header that saves a form. The keyboard goes first: one that
    /// leaves with its page keeps the message about the save halfway up the screen.
    func formSave(_ label: String, tag: String, saving: Bool, action: @escaping () -> Void) -> some View {
        toolbar {
            ToolbarItem(placement: .confirmationAction) {
                FormSaveButton(label: label, tag: tag, saving: saving) {
                    closeKeyboard()
                    action()
                }
                .disabled(saving)
            }
        }
    }

    /// The cross in the header of a sheet. With something `typed` in the form
    /// it asks first, and the sheet can't be pulled down.
    func formClose(typed: Bool, _ action: @escaping () -> Void) -> some View {
        modifier(FormClose(typed: typed, close: action))
    }

    /// Asks before a pushed form with something `typed` in it is left by the back
    /// button; it can't be swiped away then. There is no tab bar on such a page:
    /// iOS leaves it without a word when its own tab is tapped.
    func asksBeforeLeaving(typed: Bool) -> some View {
        modifier(FormLeave(typed: typed))
    }

    fileprivate func leaveQuestion(_ asking: Binding<Bool>, leave: @escaping () -> Void) -> some View {
        confirmDialog(
            BooksStrings.commonLeaveTitle,
            isPresented: asking,
            message: BooksStrings.commonLeaveMessage,
            confirm: BooksStrings.commonLeaveConfirm,
            destructive: true,
            dismiss: BooksStrings.commonKeepEditing,
            onConfirm: leave
        )
    }
}

private struct FormClose: ViewModifier {
    let typed: Bool
    let close: () -> Void

    @State private var asking = false

    func body(content: Content) -> some View {
        content
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button { if typed { asking = true } else { close() } } label: { Image("lucide-x") }
                        .tint(Tokens.Palette.ink)
                        .accessibilityLabel(CoreStrings.commonCancel)
                        .accessibilityIdentifier("cancel")
                }
            }
            .interactiveDismissDisabled(typed)
            .leaveQuestion($asking, leave: close)
    }
}

private struct FormLeave: ViewModifier {
    let typed: Bool

    @Environment(BooksNavigator.self) private var navigator
    @State private var asking = false

    func body(content: Content) -> some View {
        content
            .background { BackHold(isOn: typed) { asking = true } }
            .leaveQuestion($asking) { navigator.back() }
            .toolbar(.hidden, for: .tabBar)
    }
}

/// While on, the system's back button runs `onBack` instead of going back, and the swipe back waits.
private struct BackHold: UIViewControllerRepresentable {
    let isOn: Bool
    let onBack: () -> Void

    func makeUIViewController(context: Context) -> Holder { Holder() }

    func updateUIViewController(_ holder: Holder, context: Context) {
        holder.onBack = onBack
        holder.isOn = isOn
    }

    final class Holder: UIViewController {
        var onBack: () -> Void = {}
        var isOn = false {
            didSet { if isOn != oldValue { apply(isOn) } }
        }

        override func viewWillAppear(_ animated: Bool) {
            super.viewWillAppear(animated)
            apply(isOn)
        }

        override func viewWillDisappear(_ animated: Bool) {
            super.viewWillDisappear(animated)
            apply(false)
        }

        private func apply(_ hold: Bool) {
            // The page in the stack that this sits in.
            var page: UIViewController = self
            while let parent = page.parent, !(parent is UINavigationController) { page = parent }
            guard let stack = page.parent as? UINavigationController else { return }
            page.navigationItem.backAction = hold ? UIAction { [weak self] _ in self?.onBack() } : nil
            stack.interactivePopGestureRecognizer?.isEnabled = !hold
            if #available(iOS 26.0, *) { stack.interactiveContentPopGestureRecognizer?.isEnabled = !hold }
        }
    }
}

/// A text field with its label above, and an error or helper line under it.
struct FormField: View {
    let label: String
    @Binding var text: String
    var placeholder: String?
    var error: String?
    var helper: String?
    var keyboard: UIKeyboardType
    /// More than 1: a field that grows, at least this many lines high.
    var lines: Int
    var maxLength: Int?
    var tag: String?

    init(
        _ label: String,
        text: Binding<String>,
        placeholder: String? = nil,
        error: String? = nil,
        helper: String? = nil,
        keyboard: UIKeyboardType = .default,
        lines: Int = 1,
        maxLength: Int? = nil,
        tag: String? = nil
    ) {
        self.label = label
        _text = text
        self.placeholder = placeholder
        self.error = error
        self.helper = helper
        self.keyboard = keyboard
        self.lines = lines
        self.maxLength = maxLength
        self.tag = tag
    }

    private var limited: Binding<String> {
        Binding(
            get: { text },
            set: { value in
                if let maxLength, value.count > maxLength {
                    text = String(value.prefix(maxLength))
                } else {
                    text = value
                }
            }
        )
    }

    var body: some View {
        WeldUI.FormField(
            label, tag: tag ?? "field", text: limited, placeholder: placeholder ?? "",
            style: lines > 1 ? .lines(lines) : .line, hint: helper, error: error
        )
        .keyboardType(keyboard)
    }
}

/// The name of a customer or supplier: typed, or picked from the contacts it
/// starts to spell, which open under the box over what comes next. Put
/// `.zIndex(1)` on its `FormGroup`.
struct ContactNameField: View {
    let label: String
    /// `customer` or `supplier`; who is both counts as either.
    let role: String
    @Binding var text: String
    var placeholder: String?
    var error: String?
    var helper: String?
    let tag: String
    /// Low on the page: it moves up for the list to stand clear of the keyboard.
    var movesUp = false
    let onPick: (Contact) -> Void

    private static let most = 4

    @Environment(Books.self) private var books
    @Environment(\.formScroller) private var scroller
    /// What was typed last; nil once one is picked or the keyboard is gone.
    @State private var query: String?
    @State private var found: [Contact] = []

    var body: some View {
        FormField(
            label,
            text: Binding(get: { text }, set: { value in
                guard value != text else { return }
                text = value
                query = value
            }),
            placeholder: placeholder, error: error, helper: helper, tag: tag
        )
        .autocorrectionDisabled()
        .overlay(alignment: .top) {
            if !found.isEmpty {
                VStack(spacing: Tokens.Spacing.s) {
                    // As high as the name and its box, which stay free to tap.
                    FormLabel(label).hidden()
                    Color.clear.frame(height: formBoxHeight).allowsHitTesting(false)
                    list
                }
            }
        }
        .zIndex(found.isEmpty ? 0 : 1)
        .id(tag)
        .task(id: query) { await search() }
        .onReceive(NotificationCenter.default.publisher(for: UITextField.textDidEndEditingNotification)) { _ in
            query = nil
            found = []
        }
        // Found before the keyboard was all the way up, which scrolls the page itself.
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardDidShowNotification)) { _ in
            if !found.isEmpty { moveUp() }
        }
    }

    private func moveUp() {
        guard movesUp else { return }
        withAnimation(.easeOut(duration: 0.2)) { scroller?.scrollTo(tag, anchor: .top) }
    }

    private var list: some View {
        let shape = RoundedRectangle(cornerRadius: Tokens.Radius.xlarge, style: .continuous)
        return VStack(spacing: 0) {
            ForEach(found) { contact in
                Button { pick(contact) } label: { row(contact) }
                    .buttonStyle(FormPressStyle())
                    .overlay(alignment: .bottom) { if contact.id != found.last?.id { RowLine() } }
                    .tagged("\(tag)-suggestion")
            }
        }
        .background(Tokens.Palette.card)
        .clipShape(shape)
        .overlay { shape.strokeBorder(Tokens.Palette.mutedForeground.opacity(0.35), lineWidth: 1) }
        .shadow(color: .black.opacity(0.1), radius: 10, y: 4)
    }

    private func row(_ contact: Contact) -> some View {
        HStack(spacing: Tokens.Spacing.m) {
            ContactTile(name: contact.name, kind: contact.kind, size: 32)
            VStack(alignment: .leading, spacing: 1) {
                Text(contact.name)
                    .font(.inter(size: 16, weight: .medium))
                    .foregroundStyle(Tokens.Palette.foreground)
                if let detail = contact.email ?? contact.city {
                    Text(detail).font(.inter(size: 13)).foregroundStyle(Tokens.Palette.mutedForeground)
                }
            }
            .lineLimit(1)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, Tokens.Spacing.m)
        .padding(.vertical, Tokens.Spacing.s)
        .frame(minHeight: 54)
        .contentShape(Rectangle())
    }

    private func pick(_ contact: Contact) {
        text = contact.name
        onPick(contact)
        query = nil
        found = []
        closeKeyboard()
    }

    /// The contacts with what was typed in their name, once the typing pauses; none when it can't be asked.
    private func search() async {
        guard let wanted = query?.trimmed, !wanted.isEmpty else {
            found = []
            return
        }
        try? await Task.sleep(for: .milliseconds(200))
        guard !Task.isCancelled else { return }
        let list = await (try? books.store.contacts(search: wanted, role: role)) ?? []
        guard !Task.isCancelled else { return }
        // The names that start with it come first.
        let starts = list.filter { $0.name.lowercased().hasPrefix(wanted.lowercased()) }
        let next = Array((starts + list.filter { one in !starts.contains { $0.id == one.id } }).prefix(Self.most))
        if found.isEmpty, !next.isEmpty { moveUp() }
        found = next
    }
}

/// A choice from a list: a box that opens a menu. A choice's identifier is `<tag>-<key>`.
struct Dropdown: View {
    let label: String
    let value: String?
    let options: [Choice]
    var enabled: Bool
    var placeholder: String?
    var error: String?
    var helper: String?
    var tag: String?
    let onChange: (String) -> Void

    init(
        _ label: String,
        value: String?,
        options: [Choice],
        enabled: Bool = true,
        placeholder: String? = nil,
        error: String? = nil,
        helper: String? = nil,
        tag: String? = nil,
        onChange: @escaping (String) -> Void
    ) {
        self.label = label
        self.value = value
        self.options = options
        self.enabled = enabled
        self.placeholder = placeholder
        self.error = error
        self.helper = helper
        self.tag = tag
        self.onChange = onChange
    }

    private var current: String? {
        guard let value else { return nil }
        return options.first(where: { $0.key == value })?.label ?? value
    }

    var body: some View {
        FormBox(hint: helper, error: error) {
            FormLabel(label)
        } content: {
            Menu {
                Picker(selection: Binding(get: { value ?? "" }, set: { onChange($0) })) {
                    ForEach(options) { option in
                        Text(option.label)
                            .tag(option.key)
                            .accessibilityIdentifier("\(tag ?? "choice")-\(option.key)")
                    }
                } label: {
                    EmptyView()
                }
                .pickerStyle(.inline)
            } label: {
                HStack(spacing: Tokens.Spacing.s) {
                    Text(current ?? placeholder ?? "")
                        .font(.inter(size: 17))
                        .foregroundStyle(current == nil || !enabled ? Tokens.Palette.mutedForeground : Tokens.Palette.foreground)
                        .lineLimit(1)
                    Spacer(minLength: 0)
                    if enabled {
                        LucideIcon(name: "lucide-chevron-down", size: 18).foregroundStyle(Tokens.Palette.mutedForeground)
                    }
                }
                .padding(.horizontal, Tokens.Spacing.l)
                .frame(minHeight: formBoxHeight)
                .contentShape(Rectangle())
            }
            .menuStyle(.button)
            .buttonStyle(FormPressStyle())
            .disabled(!enabled)
            .accessibilityLabel(label)
            .accessibilityValue(current ?? "")
            .tagged(tag)
        }
    }
}

/// A switch with its label, in a box of its own.
struct SwitchRow: View {
    let label: String
    @Binding var isOn: Bool
    var helper: String?
    var tag: String?

    init(_ label: String, isOn: Binding<Bool>, helper: String? = nil, tag: String? = nil) {
        self.label = label
        _isOn = isOn
        self.helper = helper
        self.tag = tag
    }

    var body: some View {
        FormBox(hint: helper) {
            EmptyView()
        } content: {
            Toggle(isOn: $isOn) {
                Text(label)
                    .font(.inter(size: 17))
                    .foregroundStyle(Tokens.Palette.foreground)
            }
            .toggleStyle(SwitchToggleStyle(tint: Tokens.Palette.primary))
            .padding(.horizontal, Tokens.Spacing.l)
            .padding(.vertical, Tokens.Spacing.s)
            .tagged(tag)
        }
    }
}

/// A calendar day in a box, in the company's format; a tap opens the calendar, a pick closes it.
struct DateField: View {
    let label: String
    @Binding var value: Day
    var error: String?
    var tag: String?

    @Environment(Books.self) private var books
    @State private var picking = false

    init(_ label: String, value: Binding<Day>, error: String? = nil, tag: String? = nil) {
        self.label = label
        _value = value
        self.error = error
        self.tag = tag
    }

    var body: some View {
        FormBox(focused: picking, error: error) {
            FormLabel(label)
        } content: {
            Button {
                // The keyboard would come back when the calendar closes.
                closeKeyboard()
                picking = true
            } label: {
                Text(books.day(value))
                    .font(.inter(size: 17))
                    .monospacedDigit()
                    .foregroundStyle(Tokens.Palette.foreground)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
                    .padding(.horizontal, Tokens.Spacing.l)
                    .frame(maxWidth: .infinity, minHeight: formBoxHeight, alignment: .leading)
                    .contentShape(Rectangle())
            }
            .buttonStyle(FormPressStyle())
            .accessibilityLabel(label)
            .accessibilityValue(books.day(value))
            .tagged(tag)
            .popover(isPresented: $picking) { calendar }
        }
    }

    private var calendar: some View {
        DatePicker(
            label,
            selection: Binding(get: { value.date() }, set: {
                value = Day(date: $0)
                picking = false
            }),
            displayedComponents: .date
        )
        .datePickerStyle(.graphical)
        .tint(Tokens.Palette.primary)
        .labelsHidden()
        .environment(\.locale, books.locale)
        .padding(Tokens.Spacing.m)
        .frame(minWidth: 320)
        .presentationCompactAdaptation(.popover)
    }
}

extension View {
    /// An "are you sure" alert (Android `ConfirmDialog`); the buttons are `confirm` and `cancel`.
    func confirmDialog(
        _ title: String,
        isPresented: Binding<Bool>,
        message: String? = nil,
        confirm: String,
        destructive: Bool = false,
        dismiss: String = CoreStrings.commonCancel,
        onConfirm: @escaping () -> Void
    ) -> some View {
        alert(title, isPresented: isPresented) {
            Button(confirm, role: destructive ? .destructive : nil, action: onConfirm)
                .accessibilityIdentifier("confirm")
            Button(dismiss, role: .cancel) {}
                .accessibilityIdentifier("cancel")
        } message: {
            if let message {
                Text(message)
            }
        }
    }

    /// Run `action` whenever `id` changes, after `milliseconds` without another change (Android `Debounced`).
    func debounced<ID: Equatable>(_ id: ID, milliseconds: Int, action: @escaping () async -> Void) -> some View {
        task(id: id) {
            try? await Task.sleep(for: .milliseconds(milliseconds))
            guard !Task.isCancelled else { return }
            await action()
        }
    }
}

// MARK: - Address

/// US address fields: street lines, city, a state picker and ZIP.
struct AddressFields: View {
    @Binding var value: AddressDraft
    var problems: UsAddressProblems = UsAddressProblems()

    private static let stateChoices = UsRules.states.map { Choice($0.code, "\($0.code) · \($0.name)") }

    var body: some View {
        VStack(alignment: .leading, spacing: Tokens.Spacing.l) {
            FormField(BooksStrings.addressLine1, text: $value.line1, placeholder: BooksStrings.addressLine1Placeholder)
            FormField(BooksStrings.addressLine2, text: $value.line2, placeholder: BooksStrings.addressLine2Placeholder)
            FormField(BooksStrings.addressCity, text: $value.city)
            SideBySide {
                Dropdown(
                    BooksStrings.addressState,
                    value: UsRules.stateCode(value.state).nilIfEmpty,
                    options: Self.stateChoices,
                    placeholder: BooksStrings.addressSelectState,
                    error: stateError
                ) { code in
                    value.state = code
                }
                .frame(maxWidth: .infinity)
                FormField(
                    BooksStrings.addressZip,
                    text: Binding(get: { value.postalCode }, set: { value.postalCode = Identifiers.formatZipInput($0) }),
                    placeholder: BooksStrings.addressZipPlaceholder,
                    error: zipError,
                    keyboard: .numberPad
                )
                .frame(maxWidth: .infinity)
            }
        }
    }

    private var stateError: String? {
        switch problems.state {
        case "required": return BooksStrings.addressStateRequired
        case "invalid": return BooksStrings.addressStateInvalid
        default: return nil
        }
    }

    private var zipError: String? {
        switch problems.postalCode {
        case "required": return BooksStrings.addressZipRequired
        case "invalid": return BooksStrings.addressZipInvalid
        default: return nil
        }
    }
}

// MARK: - Line items

/// The server's tax of a US invoice, once it has calculated it.
struct ServerTax: Hashable, Sendable {
    var taxTotal: Decimal
    var total: Decimal
    var loading: Bool
}

/// The invoice and bill forms' lines, with totals. How a line is taxed depends on `mode`.
struct LineItemsEditor: View {
    @Binding var lines: [LineDraft]
    let mode: TaxMode
    let defaultTaxRate: String
    let currency: String
    var error: String?
    var serverTax: ServerTax?

    @Environment(Books.self) private var books

    private struct IndexedLine: Identifiable {
        let index: Int
        let line: LineDraft
        var id: String { line.key }
    }

    private var taxCodes: [Choice] { UsRules.taxCodes.map { Choice($0, taxCodeLabel($0)) } }

    private func text(_ key: String, _ path: WritableKeyPath<LineDraft, String>) -> Binding<String> {
        Binding(
            get: { lines.first(where: { $0.key == key })?[keyPath: path] ?? "" },
            set: { value in
                if let index = lines.firstIndex(where: { $0.key == key }) { lines[index][keyPath: path] = value }
            }
        )
    }

    private func flag(_ key: String) -> Binding<Bool> {
        Binding(
            get: { lines.first(where: { $0.key == key })?.accrueUseTax ?? false },
            set: { value in
                if let index = lines.firstIndex(where: { $0.key == key }) { lines[index].accrueUseTax = value }
            }
        )
    }

    private func setTaxCode(_ key: String, _ code: String) {
        if let index = lines.firstIndex(where: { $0.key == key }) { lines[index].taxCode = code }
    }

    var body: some View {
        let totals = LineItems.totals(lines, mode: mode, decimalPoint: books.decimalPoint)
        VStack(spacing: 0) {
            FormGroup(BooksStrings.lineItemsTitle) {
                ForEach(lines.enumerated().map { IndexedLine(index: $0.offset, line: $0.element) }) { item in
                    lineEditor(item.line, index: item.index)
                }
                if let error {
                    Text(error)
                        .font(.inter(size: 13))
                        .foregroundStyle(Tokens.Status.danger)
                }
                Button {
                    lines.append(LineItems.empty(taxRate: defaultTaxRate))
                } label: {
                    FormAddLabel(BooksStrings.lineItemsAddLine)
                }
                .buttonStyle(FormPressStyle())
                .tagged("add-line")
            }
            SectionCard {
                TotalsBlock(
                    rows: [(BooksStrings.lineItemsSubtotal, books.money(totals.subtotal, currency: currency)), taxRow(totals)],
                    total: (BooksStrings.lineItemsTotal, books.money(grandTotal(totals), currency: currency))
                )
            }
            .padding(.top, Tokens.Spacing.m)
        }
    }

    @ViewBuilder
    private func lineEditor(_ line: LineDraft, index: Int) -> some View {
        let number = String(index + 1)
        VStack(alignment: .leading, spacing: Tokens.Spacing.l) {
            // One line needs no number, and can't be removed.
            if lines.count > 1 {
                HStack {
                    Text(BooksStrings.lineItemsItem(index: number))
                        .font(.inter(size: 15, weight: .medium))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                    Spacer()
                    Button {
                        lines.removeAll { $0.key == line.key }
                    } label: {
                        LucideIcon(name: "lucide-trash-2", size: 18)
                            .foregroundStyle(Tokens.Palette.mutedForeground)
                            .frame(width: 44, height: 32, alignment: .trailing)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(FormPressStyle())
                    .accessibilityLabel(BooksStrings.lineItemsRemove(index: number))
                }
                .padding(.top, index == 0 ? 0 : Tokens.Spacing.s)
            }
            // With the error below, what is still missing is red.
            let noText = error != nil && line.description.isBlank
            let noPrice = error != nil && Amounts.parse(line.unitPrice.orIfBlank("0"), decimalPoint: books.decimalPoint) <= 0
            FormField(BooksStrings.lineItemsDescription, text: text(line.key, \.description), error: noText ? "" : nil, tag: "line-description-\(index)")
            SideBySide {
                FormField(BooksStrings.lineItemsQty, text: text(line.key, \.quantity), keyboard: .decimalPad, tag: "line-quantity-\(index)")
                    .widthBeside(84)
                FormField(BooksStrings.lineItemsUnitPrice, text: text(line.key, \.unitPrice), placeholder: books.typed("0.00"), error: noPrice ? "" : nil, keyboard: .decimalPad, tag: "line-price-\(index)")
                    .frame(maxWidth: .infinity)
                if mode != .code {
                    FormField(
                        mode == .cost ? BooksStrings.lineItemsTaxPaidPercent : books.labels.taxPercent,
                        text: text(line.key, \.taxRate),
                        placeholder: defaultTaxRate,
                        keyboard: .decimalPad,
                        tag: "line-tax-\(index)"
                    )
                    .widthBeside(mode == .cost ? 110 : 84)
                }
            }
            if mode == .code {
                Dropdown(BooksStrings.salesTaxTaxCode, value: line.taxCode, options: taxCodes) { code in setTaxCode(line.key, code) }
            }
            if mode == .cost {
                SwitchRow(BooksStrings.lineItemsAccrueUseTax, isOn: flag(line.key), helper: BooksStrings.lineItemsAccrueUseTaxHint)
                if line.accrueUseTax {
                    Dropdown(BooksStrings.salesTaxTaxCode, value: line.taxCode, options: taxCodes) { code in setTaxCode(line.key, code) }
                }
            }
            if lines.count > 1 {
                Text(BooksStrings.lineItemsLineTotal(amount: books.money(LineItems.lineTotal(line, decimalPoint: books.decimalPoint), currency: currency)))
                    .font(.inter(size: 14))
                    .monospacedDigit()
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                    .frame(maxWidth: .infinity, alignment: .trailing)
            }
        }
    }

    private func taxRow(_ totals: Totals) -> (String, String) {
        switch mode {
        case .code:
            if let serverTax, !serverTax.loading { return (books.labels.tax, books.money(serverTax.taxTotal, currency: currency)) }
            return (books.labels.tax, BooksStrings.lineItemsTaxPending)
        case .cost:
            return (BooksStrings.lineItemsTaxPaid, books.money(totals.taxTotal, currency: currency))
        case .rate:
            return (books.labels.tax, books.money(totals.taxTotal, currency: currency))
        }
    }

    private func grandTotal(_ totals: Totals) -> Decimal {
        if mode == .code, let serverTax, !serverTax.loading { return serverTax.total }
        return totals.total
    }
}

/// A US product tax code in words.
func taxCodeLabel(_ code: String) -> String {
    switch code {
    case "saas": return BooksStrings.salesTaxCodesSaas
    case "digital_goods": return BooksStrings.salesTaxCodesDigitalGoods
    case "services": return BooksStrings.salesTaxCodesServices
    case "professional_services": return BooksStrings.salesTaxCodesProfessionalServices
    case "shipping": return BooksStrings.salesTaxCodesShipping
    case "handling": return BooksStrings.salesTaxCodesHandling
    case "food_grocery": return BooksStrings.salesTaxCodesFoodGrocery
    case "prepared_food": return BooksStrings.salesTaxCodesPreparedFood
    case "clothing": return BooksStrings.salesTaxCodesClothing
    case "prescription_drugs": return BooksStrings.salesTaxCodesPrescriptionDrugs
    case "non_taxable": return BooksStrings.salesTaxCodesNonTaxable
    default: return BooksStrings.salesTaxCodesGeneral
    }
}

/// A US tax jurisdiction's level in words (`state`, `county`, …).
func taxLevelLabel(_ level: String?) -> String? {
    switch level {
    case "state": return BooksStrings.salesTaxLevelsState
    case "county": return BooksStrings.salesTaxLevelsCounty
    case "city": return BooksStrings.salesTaxLevelsCity
    case "district": return BooksStrings.salesTaxLevelsDistrict
    default: return nil
    }
}

/// A known sales tax warning code in words; nil for an unknown one (then `TaxBreakdown.warningText` makes it readable).
func taxWarningLabel(_ code: String) -> String? {
    switch code {
    case "not_registered_in_state": return BooksStrings.salesTaxWarningsNotRegisteredInState
    case "address_unverified": return BooksStrings.salesTaxWarningsAddressUnverified
    case "no_ship_to": return BooksStrings.salesTaxWarningsNoShipTo
    case "certificate_expired": return BooksStrings.salesTaxWarningsCertificateExpired
    case "certificate_missing": return BooksStrings.salesTaxWarningsCertificateMissing
    case "marketplace_facilitated": return BooksStrings.salesTaxWarningsMarketplaceFacilitated
    case "zone_not_found": return BooksStrings.salesTaxWarningsZoneNotFound
    case "no_use_tax_registration": return BooksStrings.salesTaxWarningsNoUseTaxRegistration
    case "rates_not_configured": return BooksStrings.salesTaxWarningsRatesNotConfigured
    case "override_not_applied": return BooksStrings.salesTaxWarningsOverrideNotApplied
    case "provider_rate_date_ignored": return BooksStrings.salesTaxWarningsProviderRateDateIgnored
    case "provider_not_supported": return BooksStrings.salesTaxWarningsProviderNotSupported
    case "provider_nexus_missing": return BooksStrings.salesTaxWarningsProviderNexusMissing
    case "tax_engine_unavailable": return BooksStrings.salesTaxWarningsTaxEngineUnavailable
    case "commit_failed": return BooksStrings.salesTaxWarningsCommitFailed
    case "reverse_failed": return BooksStrings.salesTaxWarningsReverseFailed
    case "reverse_unsupported": return BooksStrings.salesTaxWarningsReverseUnsupported
    case "reverse_skipped": return BooksStrings.salesTaxWarningsReverseSkipped
    default: return nil
    }
}

// MARK: - Tax breakdowns

/// US sales tax as the server calculated it: the total, a per-jurisdiction breakdown, exemptions and warnings.
struct TaxBreakdownCard: View {
    let rows: [TaxRow]
    let warnings: [String]
    let currency: String
    var title: String?
    var footnote: String?

    @State private var expanded: Bool
    @Environment(Books.self) private var books

    init(rows: [TaxRow], warnings: [String], currency: String, title: String? = nil, initiallyExpanded: Bool = false, footnote: String? = nil) {
        self.rows = rows
        self.warnings = warnings
        self.currency = currency
        self.title = title
        self.footnote = footnote
        _expanded = State(initialValue: initiallyExpanded)
    }

    var body: some View {
        let groups = TaxBreakdown.groups(rows)
        let charged = groups.filter { $0.kind == "tax" }
        let used = groups.filter { $0.kind == "use" }
        let canExpand = !groups.isEmpty
        if !groups.isEmpty || !warnings.isEmpty {
            SectionCard {
                Button {
                    if canExpand { expanded.toggle() }
                } label: {
                    HStack(alignment: .center) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(title ?? BooksStrings.salesTaxTitle).font(.inter(.subheadline, weight: .semibold))
                            if canExpand {
                                Text(expanded ? BooksStrings.salesTaxHideBreakdown : BooksStrings.salesTaxShowBreakdown)
                                    .font(.inter(.footnote))
                                    .foregroundStyle(Tokens.Palette.mutedForeground)
                            }
                        }
                        Spacer()
                        Text(headline(charged: charged, used: used)).font(.inter(.subheadline, weight: .semibold))
                        if canExpand {
                            LucideIcon(name: expanded ? "lucide-chevron-up" : "lucide-chevron-down")
                                .foregroundStyle(Tokens.Palette.mutedForeground)
                        }
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .tagged("tax-breakdown")

                if expanded, canExpand {
                    Hairline().padding(.vertical, Tokens.Spacing.s)
                    ForEach(charged) { group in JurisdictionRow(group: group, currency: currency) }
                    if !used.isEmpty {
                        if !charged.isEmpty { HintText(BooksStrings.salesTaxUseTaxAccrued) }
                        ForEach(used) { group in JurisdictionRow(group: group, currency: currency) }
                    }
                }
                if groups.isEmpty { HintText(BooksStrings.salesTaxNoTaxCharged) }
                if let footnote { HintText(footnote) }
                if TaxBreakdown.hasExempt(rows) {
                    Banner(exemptNotice, title: BooksStrings.salesTaxExemptTitle)
                        .padding(.horizontal, -Tokens.Spacing.l)
                }
                if !warnings.isEmpty {
                    Banner(warningTexts.joined(separator: "\n"), tone: "warning", title: BooksStrings.salesTaxWarningsTitle)
                        .padding(.horizontal, -Tokens.Spacing.l)
                }
            }
        }
    }

    private func headline(charged: [TaxBreakdown.Group], used: [TaxBreakdown.Group]) -> String {
        if !charged.isEmpty { return books.money(TaxBreakdown.chargedTotal(rows), currency: currency) }
        if !used.isEmpty { return books.money(TaxBreakdown.useTaxTotal(rows), currency: currency) }
        return BooksStrings.commonDash
    }

    private var exemptNotice: String {
        let reasons = TaxBreakdown.exemptReasons(rows)
        let amount = books.money(TaxBreakdown.exemptAmount(rows), currency: currency)
        if reasons.isEmpty { return BooksStrings.salesTaxExemptNoticeNoReason(amount: amount) }
        return BooksStrings.salesTaxExemptNotice(amount: amount, reasons: reasons.joined(separator: ", "))
    }

    private var warningTexts: [String] {
        warnings.map { warning in
            taxWarningLabel(TaxBreakdown.parseWarning(warning).code) ?? TaxBreakdown.warningText(warning) { _ in nil }
        }
    }
}

private struct JurisdictionRow: View {
    let group: TaxBreakdown.Group
    let currency: String

    @Environment(Books.self) private var books

    var body: some View {
        let detail: String? = group.rate > 0
            ? BooksStrings.salesTaxRateOn(rate: Amounts.percent(group.rate), amount: books.money(group.taxable, currency: currency))
            : nil
        let line = [taxLevelLabel(group.level), detail].compactMap { $0 }.joined(separator: " · ")
        HStack(alignment: .firstTextBaseline) {
            VStack(alignment: .leading, spacing: 2) {
                Text(group.name).font(.inter(.subheadline))
                if !line.isEmpty {
                    Text(line).font(.inter(.footnote)).foregroundStyle(Tokens.Palette.mutedForeground)
                }
            }
            Spacer()
            Text(books.money(group.tax, currency: currency)).font(.inter(.subheadline))
        }
        .padding(.vertical, 4)
    }
}

/// A Brazilian document's taxes by how they sit in its total.
struct TreatmentBreakdownCard: View {
    let rows: [TaxRow]
    let currency: String

    @Environment(Books.self) private var books

    var body: some View {
        let groups = TaxBreakdown.byTreatment(rows)
        if !groups.isEmpty {
            SectionCard(title: BooksStrings.taxTreatmentTitle) {
                ForEach(groups.indices, id: \.self) { index in
                    let group = groups[index]
                    if index > 0 { Hairline().padding(.vertical, Tokens.Spacing.s) }
                    HintText(treatmentLabel(group.treatment))
                    ForEach(group.taxes) { tax in
                        treatmentRow(tax, group: group)
                    }
                }
            }
        }
    }

    private func treatmentLabel(_ treatment: String) -> String {
        switch treatment {
        case "added": return BooksStrings.taxTreatmentAdded
        case "embedded": return BooksStrings.taxTreatmentEmbedded
        case "withheld": return BooksStrings.taxTreatmentWithheld
        default: return BooksStrings.taxTreatmentInformational
        }
    }

    private func treatmentRow(_ tax: TaxBreakdown.TreatmentTax, group: TaxBreakdown.TreatmentGroup) -> some View {
        let amount = books.money(tax.amount, currency: currency)
        let informational = group.treatment == "informational"
        let color = informational ? Tokens.Palette.mutedForeground : Tokens.Palette.foreground
        return HStack(alignment: .firstTextBaseline) {
            VStack(alignment: .leading, spacing: 2) {
                Text(tax.name).font(.inter(.subheadline)).foregroundStyle(color)
                if tax.rate > 0 {
                    Text(BooksStrings.salesTaxRateOn(rate: Amounts.percent(tax.rate), amount: books.money(tax.base, currency: currency)))
                        .font(.inter(.footnote))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                }
            }
            Spacer()
            Text(group.treatment == "withheld" ? "−\(amount)" : amount).font(.inter(.subheadline)).foregroundStyle(color)
        }
        .padding(.vertical, 4)
    }
}

// MARK: - Payments

/// Record a payment against an invoice or bill: the open balance by default,
/// less for a partial payment. Sheet content: present it with
/// `.sheet(isPresented:)`; it closes itself on Cancel, the caller closes it after
/// `onSubmit` succeeds.
struct PaymentSheet: View {
    let balanceDue: Decimal
    let currency: String
    /// Money in (an invoice) rather than out (a bill).
    let received: Bool
    let busy: Bool
    let onSubmit: (PaymentValues) -> Void

    @Environment(Books.self) private var books
    @Environment(\.dismiss) private var dismiss
    /// What was typed; the open balance until then.
    @State private var typedAmount: String?
    @State private var date = Days.today()
    @State private var method: String?
    @State private var checkNumber = ""
    @State private var depositTo = "undeposited_funds"
    @State private var error: String?

    init(balanceDue: Decimal, currency: String, received: Bool, busy: Bool, onSubmit: @escaping (PaymentValues) -> Void) {
        self.balanceDue = balanceDue
        self.currency = currency
        self.received = received
        self.busy = busy
        self.onSubmit = onSubmit
    }

    private var isUs: Bool { books.isUs }
    private var amount: String {
        typedAmount ?? (balanceDue > 0 ? books.typed(Money.apiString(Amounts.cents(balanceDue))) : "")
    }
    private var chosenMethod: String { method ?? Payments.defaultMethod(isUs: isUs) }
    private var value: Decimal { Amounts.parse(amount, decimalPoint: books.decimalPoint) }
    private var remaining: Decimal { balanceDue - value }
    private var typed: Bool { typedAmount != nil || method != nil || date != Days.today() || !checkNumber.isBlank }
    private static let halfCent = Decimal(5) / 1000

    var body: some View {
        NavigationStack {
            FormPage(tag: "payment-form") {
                AmountHeader(label: BooksStrings.paymentsOpenBalance, amount: books.money(balanceDue, currency: currency))
                FormGroup {
                    FormField(
                        BooksStrings.paymentsAmount,
                        text: Binding(get: { amount }, set: { typedAmount = $0; error = nil }),
                        placeholder: books.typed("0.00"),
                        error: error,
                        helper: remaining > Self.halfCent ? BooksStrings.paymentsRemaining(amount: books.money(remaining, currency: currency)) : nil,
                        keyboard: .decimalPad,
                        tag: "payment-amount"
                    )
                    DateField(BooksStrings.paymentsPaymentDate, value: $date, tag: "payment-date")
                    Dropdown(
                        BooksStrings.paymentsMethod,
                        value: chosenMethod,
                        options: Payments.methods(isUs: isUs).map { Choice($0, paymentMethodLabel($0)) },
                        tag: "payment-method"
                    ) { method = $0 }
                    if Payments.takesCheckNumber(isUs: isUs, method: chosenMethod) {
                        FormField(
                            BooksStrings.paymentsCheckNumber,
                            text: $checkNumber,
                            placeholder: BooksStrings.paymentsCheckNumberPlaceholder,
                            keyboard: .numberPad
                        )
                    }
                    if Payments.offersDepositChoice(isUs: isUs, received: received, method: chosenMethod) {
                        Dropdown(
                            BooksStrings.paymentsDepositTo,
                            value: depositTo,
                            options: [
                                Choice("undeposited_funds", BooksStrings.paymentsUndepositedFunds),
                                Choice("bank", BooksStrings.paymentsBankAccount),
                            ],
                            helper: depositTo == "bank" ? BooksStrings.paymentsBankHint : BooksStrings.paymentsUndepositedHint
                        ) { depositTo = $0 }
                    }
                }
            }
            .navigationTitle(BooksStrings.paymentsTitle)
            .navigationBarTitleDisplayMode(.inline)
            .formClose(typed: typed) { dismiss() }
            .formSave(BooksStrings.paymentsTitle, tag: "payment-submit", saving: busy, action: submit)
        }
    }

    private func submit() {
        if value <= 0 {
            error = BooksStrings.paymentsAmountError
            return
        }
        if balanceDue > 0, value > balanceDue + Self.halfCent {
            error = BooksStrings.paymentsExceedBalance(amount: books.money(balanceDue, currency: currency))
            return
        }
        let check = checkNumber.trimmed
        onSubmit(PaymentValues(
            amount: value,
            date: date.iso,
            method: chosenMethod,
            checkNumber: Payments.takesCheckNumber(isUs: isUs, method: chosenMethod) && !check.isEmpty ? check : nil,
            depositTo: Payments.offersDepositChoice(isUs: isUs, received: received, method: chosenMethod) ? depositTo : nil
        ))
    }
}

/// A payment method in words.
func paymentMethodLabel(_ method: String) -> String {
    switch method {
    case "check": return BooksStrings.paymentsCheck
    case "ach": return BooksStrings.paymentsAch
    case "wire": return BooksStrings.paymentsWire
    case "credit_card": return BooksStrings.paymentsCreditCard
    case "debit_card": return BooksStrings.paymentsDebitCard
    case "cash": return BooksStrings.paymentsCash
    case "bank_transfer": return BooksStrings.paymentsBankTransfer
    case "card": return BooksStrings.paymentsCard
    case "direct_debit": return BooksStrings.paymentsDirectDebit
    default: return BooksStrings.paymentsOther
    }
}
