import SwiftUI
import UIKit
import WeldCore
import WeldUI

// The pieces every WeldCRM screen is built from: `ui/Common.kt` in the Android
// app, drawn the iOS way (a `List` with pull to refresh under the navigation
// bar, sheets, alerts, confirmation dialogs, swipe actions where Android has a
// long-press menu) in the platform's tokens. Accessibility identifiers are the
// Android test tags, for the shared Maestro flows.

extension View {
    /// The accessibility identifier Maestro selects on, the same string as the Android test tag; nothing for nil.
    @ViewBuilder
    func tagged(_ tag: String?) -> some View {
        if let tag {
            accessibilityIdentifier(tag)
        } else {
            self
        }
    }

    /// A plain list on the platform's background, its hairlines in the border colour.
    func crmList() -> some View {
        listStyle(.plain)
            .scrollContentBackground(.hidden)
            .background(Tokens.Palette.background)
    }

    /// A list row of the CRM's own (no `RecordRow`): full width, the page colour, a border-coloured hairline.
    func crmRow(insets: EdgeInsets = crmRowInsets) -> some View {
        listRowInsets(insets)
            .listRowBackground(Tokens.Palette.background)
            .listRowSeparatorTint(Tokens.Palette.border)
    }
}

/// The insets of a full-width list row: the page's side margin.
let crmRowInsets = EdgeInsets(top: Tokens.Spacing.m, leading: Tokens.Spacing.l, bottom: Tokens.Spacing.m, trailing: Tokens.Spacing.l)

/// A key and its words: a filter chip, a record tab (a tab may carry a Lucide icon and a count).
struct Choice: Identifiable, Hashable, Sendable {
    let key: String
    let label: String
    var icon: String?
    var count: Int?

    init(_ key: String, _ label: String, icon: String? = nil, count: Int? = nil) {
        self.key = key
        self.label = label
        self.icon = icon
        self.count = count
    }

    var id: String { key }
}

// MARK: - Pages

/// A screen of the app: its title in the navigation bar (large on a tab), what
/// sits under the bar (search, filters), and a list that pulls to refresh.
/// Bar buttons go in the screen's own `.toolbar` (Android's `actions`, and its
/// floating "+" button, as a `.primaryAction` with the same tag).
struct CRMPage<Header: View, Content: View>: View {
    let title: String
    var large = false
    let onRefresh: @MainActor () async -> Void
    @ViewBuilder var header: () -> Header
    @ViewBuilder var content: () -> Content

    init(
        _ title: String,
        large: Bool = false,
        onRefresh: @escaping @MainActor () async -> Void,
        @ViewBuilder header: @escaping () -> Header,
        @ViewBuilder content: @escaping () -> Content
    ) {
        self.title = title
        self.large = large
        self.onRefresh = onRefresh
        self.header = header
        self.content = content
    }

    var body: some View {
        List {
            content()
            BottomSpace()
                .crmRow(insets: EdgeInsets())
                .listRowSeparator(.hidden)
        }
        .crmList()
        .refreshable { await onRefresh() }
        .safeAreaInset(edge: .top, spacing: 0) {
            VStack(spacing: 0) { header() }
                .background(Tokens.Palette.background)
        }
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(large ? .large : .inline)
    }
}

extension CRMPage where Header == EmptyView {
    init(
        _ title: String,
        large: Bool = false,
        onRefresh: @escaping @MainActor () async -> Void,
        @ViewBuilder content: @escaping () -> Content
    ) {
        self.init(title, large: large, onRefresh: onRefresh, header: { EmptyView() }, content: content)
    }
}

/// A create or edit form: a scrolling body and the submit button pinned under
/// it (tag `form-submit`), a spinner in it while submitting. Bar buttons go in
/// the screen's own `.toolbar`.
struct FormScreen<Content: View>: View {
    let title: String
    let submitLabel: String
    let submitting: Bool
    var submitTag = "form-submit"
    let onSubmit: () -> Void
    @ViewBuilder var content: () -> Content

    init(
        _ title: String,
        submitLabel: String,
        submitting: Bool,
        submitTag: String = "form-submit",
        onSubmit: @escaping () -> Void,
        @ViewBuilder content: @escaping () -> Content
    ) {
        self.title = title
        self.submitLabel = submitLabel
        self.submitting = submitting
        self.submitTag = submitTag
        self.onSubmit = onSubmit
        self.content = content
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                content()
            }
            .padding(.horizontal, Tokens.Spacing.l)
            .padding(.vertical, Tokens.Spacing.s)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(Tokens.Palette.background)
        .safeAreaInset(edge: .bottom, spacing: 0) {
            VStack(spacing: 0) {
                Rectangle().fill(Tokens.Palette.border).frame(height: 1)
                Button(action: onSubmit) {
                    Group {
                        if submitting {
                            ProgressView().tint(Tokens.Palette.primaryForeground)
                        } else {
                            Text(submitLabel)
                        }
                    }
                    .font(.inter(.body, weight: .semibold))
                    .frame(maxWidth: .infinity, minHeight: 36)
                }
                .buttonStyle(.borderedProminent)
                .disabled(submitting)
                .padding(Tokens.Spacing.l)
                .tagged(submitTag)
            }
            .background(Tokens.Palette.background)
        }
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
    }
}

/// A record's bar buttons: edit and delete while reading, cancel and save while
/// editing (tags `record-edit`, `record-delete`, `record-cancel`,
/// `record-save`). Put it in `ToolbarItemGroup(placement: .topBarTrailing)`.
struct RecordHeaderActions: View {
    let editing: Bool
    let saving: Bool
    let onCancel: () -> Void
    let onSave: () -> Void
    let onEdit: () -> Void
    let onDelete: () -> Void

    var body: some View {
        if editing {
            Button(CRMStrings.commonCancel, action: onCancel)
                .tagged("record-cancel")
            if saving {
                ProgressView()
            } else {
                Button(action: onSave) {
                    Text(CRMStrings.commonSave).fontWeight(.semibold)
                }
                .tagged("record-save")
            }
        } else {
            Button(action: onEdit) {
                LucideIcon("lucide-pencil")
            }
            .accessibilityLabel(CRMStrings.commonEdit)
            .tagged("record-edit")
            Button(role: .destructive, action: onDelete) {
                LucideIcon("lucide-trash-2")
                    .foregroundStyle(Tokens.Status.danger)
            }
            .accessibilityLabel(CRMStrings.commonDelete)
            .tagged("record-delete")
        }
    }
}

// MARK: - List states

/// A spinner as a list row.
struct LoadingRow: View {
    var body: some View {
        ProgressView()
            .frame(maxWidth: .infinity)
            .padding(Tokens.Spacing.xl)
            .crmRow()
            .listRowSeparator(.hidden)
    }
}

/// A list row that says there is nothing.
struct EmptyRow: View {
    let title: String
    var description: String?

    init(_ title: String, description: String? = nil) {
        self.title = title
        self.description = description
    }

    var body: some View {
        VStack(spacing: Tokens.Spacing.s) {
            Text(title)
                .font(.inter(.headline))
                .foregroundStyle(Tokens.Palette.foreground)
            if let description {
                Text(description)
                    .font(.inter(.subheadline))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
            }
        }
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity)
        .padding(.vertical, 48)
        .padding(.horizontal, Tokens.Spacing.xl)
        .crmRow()
        .listRowSeparator(.hidden)
    }
}

/// A list row that says loading failed, with "Try again" (tag `retry`).
struct FailedRow: View {
    let error: APIError?
    let retry: () -> Void

    var body: some View {
        LoadErrorView(error: error) { retry() }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 48)
            .crmRow()
            .listRowSeparator(.hidden)
    }
}

/// The first load of a read as list rows: a spinner, the error, or the content.
/// A failed reload keeps the data. `query(state, onRetry) { … }` on Android.
struct QueryRows<Value, Content: View>: View {
    let state: LoadState<Value>
    let retry: () -> Void
    @ViewBuilder var content: (Value) -> Content

    init(_ state: LoadState<Value>, retry: @escaping () -> Void, @ViewBuilder content: @escaping (Value) -> Content) {
        self.state = state
        self.retry = retry
        self.content = content
    }

    @MainActor
    init(_ loader: Loader<Value>, @ViewBuilder content: @escaping (Value) -> Content) {
        self.init(loader.state, retry: { loader.retry() }, content: content)
    }

    var body: some View {
        if let data = state.data {
            content(data)
        } else if state.error != nil {
            FailedRow(error: state.error, retry: retry)
        } else {
            LoadingRow()
        }
    }
}

/// A paged list's rows, its empty state, and "Load more" at the end (tag
/// `load-more`). `paged(list, …)` on Android.
struct PagedRows<Item: Identifiable, Row: View>: View {
    let list: PagedList<Item>
    let emptyTitle: String
    var emptyDescription: String?
    @ViewBuilder var row: (Item) -> Row

    init(_ list: PagedList<Item>, emptyTitle: String, emptyDescription: String? = nil, @ViewBuilder row: @escaping (Item) -> Row) {
        self.list = list
        self.emptyTitle = emptyTitle
        self.emptyDescription = emptyDescription
        self.row = row
    }

    var body: some View {
        if list.items.isEmpty, list.loading {
            LoadingRow()
        } else if list.items.isEmpty, list.error != nil {
            FailedRow(error: list.error) { list.retry() }
        } else if list.items.isEmpty {
            EmptyRow(emptyTitle, description: emptyDescription)
        } else {
            ForEach(list.items) { item in
                row(item)
            }
            if list.hasMore {
                Group {
                    if list.loadingMore {
                        ProgressView()
                    } else {
                        Button(CRMStrings.commonLoadMore) {
                            Task { await list.loadMore() }
                        }
                        .font(.inter(.subheadline, weight: .medium))
                        .tagged("load-more")
                    }
                }
                .frame(maxWidth: .infinity)
                .crmRow()
                .listRowSeparator(.hidden)
            }
        }
    }
}

// MARK: - Fields

/// A field's label: medium, in the foreground, a red asterisk when required.
struct FieldLabel: View {
    let text: String
    var required = false

    init(_ text: String, required: Bool = false) {
        self.text = text
        self.required = required
    }

    var body: some View {
        HStack(spacing: 0) {
            Text(text)
                .foregroundStyle(Tokens.Palette.foreground)
            if required {
                Text(" *")
                    .foregroundStyle(Tokens.Status.danger)
                    .accessibilityHidden(true)
            }
        }
        .font(.inter(.subheadline, weight: .medium))
    }
}

extension View {
    /// The platform's input box: bordered, `rounded-md`, at least 44 points
    /// high; the ring colour with focus, the danger colour with an error.
    func inputChrome(focused: Bool = false, error: Bool = false) -> some View {
        padding(.horizontal, Tokens.Spacing.m)
            .padding(.vertical, 10)
            .frame(minHeight: 44)
            .background(Tokens.Palette.background, in: RoundedRectangle(cornerRadius: Tokens.Radius.medium))
            .overlay(
                RoundedRectangle(cornerRadius: Tokens.Radius.medium)
                    .strokeBorder(error ? Tokens.Status.danger : (focused ? Tokens.Palette.ring : Tokens.Palette.input), lineWidth: 1)
            )
    }
}

/// The line under a field: its validation message, in the danger colour.
struct FieldNote: View {
    let error: String?

    var body: some View {
        if let error {
            Text(error)
                .font(.inter(.caption))
                .foregroundStyle(Tokens.Status.danger)
        }
    }
}

/// A text field that fills the width: the label above, the validation message
/// under it. An email or URL keyboard turns capitalisation and autocorrect off.
struct FormField: View {
    let label: String
    @Binding var text: String
    var placeholder: String?
    var required = false
    var error: String?
    var keyboard: UIKeyboardType = .default
    var capitalization: TextInputAutocapitalization = .sentences
    /// At least 4 lines high and growing, for notes and descriptions.
    var multiline = false
    var tag: String?

    @FocusState private var focused: Bool

    init(
        _ label: String,
        text: Binding<String>,
        placeholder: String? = nil,
        required: Bool = false,
        error: String? = nil,
        keyboard: UIKeyboardType = .default,
        capitalization: TextInputAutocapitalization = .sentences,
        multiline: Bool = false,
        tag: String? = nil
    ) {
        self.label = label
        _text = text
        self.placeholder = placeholder
        self.required = required
        self.error = error
        self.keyboard = keyboard
        self.capitalization = capitalization
        self.multiline = multiline
        self.tag = tag
    }

    private var plainText: Bool {
        keyboard == .emailAddress || keyboard == .URL
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            FieldLabel(label, required: required)
            field
                .font(.inter(.subheadline))
                .foregroundStyle(Tokens.Palette.foreground)
                .keyboardType(keyboard)
                .textInputAutocapitalization(plainText ? .never : capitalization)
                .autocorrectionDisabled(plainText)
                .focused($focused)
                .inputChrome(focused: focused, error: error != nil)
                .accessibilityLabel(label)
                .tagged(tag)
            FieldNote(error: error)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, 6)
    }

    @ViewBuilder
    private var field: some View {
        if multiline {
            TextField(placeholder ?? "", text: $text, axis: .vertical)
                .lineLimit(4...)
        } else {
            TextField(placeholder ?? "", text: $text)
        }
    }
}

/// A form row that shows the chosen value and opens a picker; a clear button
/// while it has one (tag `<tag>-clear`), else a chevron.
struct SelectField: View {
    let label: String
    let value: String?
    var placeholder: String?
    var color: Color?
    var required = false
    var error: String?
    var enabled = true
    var onClear: (() -> Void)?
    var tag: String?
    let onClick: () -> Void

    init(
        _ label: String,
        value: String?,
        placeholder: String? = nil,
        color: Color? = nil,
        required: Bool = false,
        error: String? = nil,
        enabled: Bool = true,
        onClear: (() -> Void)? = nil,
        tag: String? = nil,
        onClick: @escaping () -> Void
    ) {
        self.label = label
        self.value = value
        self.placeholder = placeholder
        self.color = color
        self.required = required
        self.error = error
        self.enabled = enabled
        self.onClear = onClear
        self.tag = tag
        self.onClick = onClick
    }

    private var shown: String? {
        guard let value, !value.isEmpty else { return nil }
        return value
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if !label.isEmpty {
                FieldLabel(label, required: required)
            }
            HStack(spacing: Tokens.Spacing.s) {
                Button(action: onClick) {
                    HStack(spacing: Tokens.Spacing.s) {
                        if let color {
                            Dot(color: color)
                        }
                        Text(shown ?? placeholder ?? CRMStrings.commonSelect)
                            .font(.inter(.subheadline))
                            .foregroundStyle(shown == nil || !enabled ? Tokens.Palette.mutedForeground : Tokens.Palette.foreground)
                            .lineLimit(1)
                        Spacer(minLength: 0)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(!enabled)
                .accessibilityLabel([label, shown].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ": "))
                .tagged(tag)
                if shown != nil, let onClear, enabled {
                    Button(action: onClear) {
                        LucideIcon("lucide-x")
                            .font(.system(size: 13, weight: .medium))
                            .foregroundStyle(Tokens.Palette.mutedForeground)
                            .frame(width: 24, height: 24)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(CRMStrings.commonClear)
                    .tagged(tag.map { "\($0)-clear" })
                } else {
                    LucideIcon("lucide-chevron-down")
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                        .accessibilityHidden(true)
                }
            }
            .inputChrome(error: error != nil)
            .opacity(enabled ? 1 : 0.6)
            FieldNote(error: error)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, 6)
    }
}

/// A labelled switch row.
struct SwitchRow: View {
    let label: String
    @Binding var isOn: Bool
    var tag: String?

    init(_ label: String, isOn: Binding<Bool>, tag: String? = nil) {
        self.label = label
        _isOn = isOn
        self.tag = tag
    }

    var body: some View {
        Toggle(isOn: $isOn) {
            Text(label)
                .font(.inter(.subheadline))
                .foregroundStyle(Tokens.Palette.foreground)
        }
        .tint(Tokens.Palette.primary)
        .padding(.vertical, 6)
        .tagged(tag)
    }
}

/// A tag editor: the tags as chips (tap to remove), a field to add one (a
/// comma or return adds it).
struct TagInput: View {
    let label: String
    @Binding var tags: [String]
    let placeholder: String

    @State private var text = ""
    @FocusState private var focused: Bool

    init(_ label: String, tags: Binding<[String]>, placeholder: String) {
        self.label = label
        _tags = tags
        self.placeholder = placeholder
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            FieldLabel(label)
            if !tags.isEmpty {
                WrapLayout(spacing: 6) {
                    ForEach(tags, id: \.self) { tag in
                        Button {
                            tags.removeAll { $0 == tag }
                        } label: {
                            HStack(spacing: 4) {
                                Text(tag)
                                    .font(.inter(.footnote, weight: .medium))
                                LucideIcon("lucide-x")
                                    .font(.system(size: 10, weight: .semibold))
                            }
                            .foregroundStyle(Tokens.Palette.foreground)
                            .padding(.horizontal, Tokens.Spacing.s)
                            .padding(.vertical, 5)
                            .background(Tokens.Palette.secondary, in: RoundedRectangle(cornerRadius: Tokens.Radius.small))
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("\(CRMStrings.commonRemove) \(tag)")
                    }
                }
            }
            HStack(spacing: Tokens.Spacing.s) {
                TextField(placeholder, text: $text)
                    .font(.inter(.subheadline))
                    .textInputAutocapitalization(.never)
                    .submitLabel(.done)
                    .focused($focused)
                    .onSubmit(add)
                    .onChange(of: text) { _, value in
                        if value.hasSuffix(",") || value.hasSuffix("\n") {
                            text = String(value.dropLast())
                            add()
                        }
                    }
                    .accessibilityLabel(label)
                if !text.trimmed.isEmpty {
                    Button(action: add) {
                        LucideIcon("lucide-plus")
                            .font(.system(size: 14, weight: .medium))
                            .foregroundStyle(Tokens.Palette.foreground)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(label)
                }
            }
            .inputChrome(focused: focused)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, 6)
    }

    private func add() {
        let tag = text.trimmed
        if !tag.isEmpty, !tags.contains(tag) { tags.append(tag) }
        text = ""
    }
}

/// A Lucide icon from the asset catalog, in the place an SF Symbol would take in the
/// same font: an invisible symbol holds the size (so `.font` and `.imageScale` work as
/// before) and the Lucide drawing fills it, in the foreground style.
struct LucideIcon: View {
    let name: String

    init(_ name: String) {
        self.name = name
    }

    var body: some View {
        Image(systemName: "square")
            .hidden()
            .overlay {
                Image(decorative: name)
                    .resizable()
                    .scaledToFit()
            }
    }
}

/// The search box under a list's bar: the search icon, and a clear button while there is text.
struct SearchField: View {
    @Binding var text: String
    let placeholder: String
    var tag = "search"

    @FocusState private var focused: Bool

    init(text: Binding<String>, placeholder: String, tag: String = "search") {
        _text = text
        self.placeholder = placeholder
        self.tag = tag
    }

    var body: some View {
        HStack(spacing: Tokens.Spacing.s) {
            LucideIcon("lucide-search")
                .font(.system(size: 14))
                .foregroundStyle(Tokens.Palette.mutedForeground)
                .accessibilityHidden(true)
            TextField(placeholder, text: $text)
                .font(.inter(.subheadline))
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.search)
                .focused($focused)
                .accessibilityLabel(placeholder)
                .tagged(tag)
            if !text.isEmpty {
                Button {
                    text = ""
                } label: {
                    LucideIcon("lucide-circle-x")
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(CRMStrings.commonClear)
            }
        }
        .inputChrome(focused: focused)
        .padding(.horizontal, Tokens.Spacing.l)
        .padding(.vertical, Tokens.Spacing.xs)
    }
}

/// One choice of a few, as chips in a row that scrolls sideways (tags `<tagPrefix>-<key>`).
struct FilterChips: View {
    let options: [Choice]
    let selected: String
    var tagPrefix = "filter"
    let onSelect: (String) -> Void

    init(_ options: [Choice], selected: String, tagPrefix: String = "filter", onSelect: @escaping (String) -> Void) {
        self.options = options
        self.selected = selected
        self.tagPrefix = tagPrefix
        self.onSelect = onSelect
    }

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Tokens.Spacing.s) {
                ForEach(options) { option in
                    let on = option.key == selected
                    Button {
                        onSelect(option.key)
                    } label: {
                        Text(option.label)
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
                    .tagged("\(tagPrefix)-\(option.key)")
                }
            }
            .padding(.horizontal, Tokens.Spacing.l)
            .padding(.vertical, Tokens.Spacing.xs)
        }
    }
}

/// A record's tabs as the platform's object panel draws them (`PageTabs`
/// with `overflow="dropdown"`): a 16-point Lucide icon and 14-point medium
/// words, the active tab in the foreground over a 2-point underline, the
/// others muted, a count chip where the tab has one. As many tabs as fit the
/// width show; the rest go under "+N more" at the end, which names the open
/// tab (and "+M" for the others) when that is one of them. Tags `tab-<key>`,
/// the menu `tab-more`.
struct ScrollTabs: View {
    let tabs: [Choice]
    let active: String
    let onChange: (String) -> Void

    init(_ tabs: [Choice], active: String, onChange: @escaping (String) -> Void) {
        self.tabs = tabs
        self.active = active
        self.onChange = onChange
    }

    var body: some View {
        // The widest row that fits: every tab, else one fewer and the menu, and so on.
        ViewThatFits(in: .horizontal) {
            ForEach(Array(stride(from: tabs.count, through: 1, by: -1)), id: \.self) { shown in
                row(shown: shown)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Tokens.Palette.border).frame(height: 1)
        }
    }

    private func row(shown: Int) -> some View {
        HStack(spacing: 20) {
            ForEach(tabs.prefix(shown)) { tab in
                Button {
                    onChange(tab.key)
                } label: {
                    TabLabel(tab: tab, on: tab.key == active)
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(tab.key == active ? .isSelected : [])
                .tagged("tab-\(tab.key)")
            }
            if shown < tabs.count {
                more(Array(tabs.dropFirst(shown)))
            }
        }
        .fixedSize(horizontal: true, vertical: false)
        .padding(.horizontal, Tokens.Spacing.l)
    }

    /// The tabs that don't fit, as the platform's "+N more" menu; the open tab is ticked.
    private func more(_ rest: [Choice]) -> some View {
        let open = rest.first { $0.key == active }
        return Menu {
            Picker(selection: Binding(get: { active }, set: { onChange($0) })) {
                ForEach(rest) { tab in
                    if let icon = tab.icon {
                        Label(tab.count.map { "\(tab.label) (\($0))" } ?? tab.label, image: icon).tag(tab.key)
                    } else {
                        Text(tab.label).tag(tab.key)
                    }
                }
            } label: {
                EmptyView()
            }
            .pickerStyle(.inline)
        } label: {
            Group {
                if let open {
                    HStack(spacing: 6) {
                        if let icon = open.icon {
                            LucideIcon(icon)
                                .font(.system(size: 16))
                                .accessibilityHidden(true)
                        }
                        Text(open.label)
                            .font(.inter(size: 14, weight: .medium))
                            .lineLimit(1)
                        if rest.count > 1 {
                            Text("+\(rest.count - 1)")
                                .font(.inter(size: 12))
                                .foregroundStyle(Tokens.Palette.mutedForeground)
                        }
                    }
                    .foregroundStyle(Tokens.Palette.foreground)
                } else {
                    Text(CRMStrings.recordsPanelMoreCount(count: rest.count))
                        .font(.inter(size: 14, weight: .medium))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                        .lineLimit(1)
                }
            }
            .frame(height: 44)
            .overlay(alignment: .bottom) {
                if open != nil {
                    Rectangle().fill(Tokens.Palette.foreground).frame(height: 2)
                }
            }
            .contentShape(Rectangle())
        }
        .menuStyle(.button)
        .buttonStyle(.plain)
        .accessibilityLabel(CRMStrings.recordsPanelMoreTabs)
        .tagged("tab-more")
    }
}

/// One tab: icon, words and count, underlined while open.
private struct TabLabel: View {
    let tab: Choice
    let on: Bool

    var body: some View {
        HStack(spacing: 6) {
            if let icon = tab.icon {
                LucideIcon(icon)
                    .font(.system(size: 16))
                    .accessibilityHidden(true)
            }
            Text(tab.label)
                .font(.inter(size: 14, weight: .medium))
                .lineLimit(1)
            if let count = tab.count {
                TabCount(count: count)
            }
        }
        .foregroundStyle(on ? Tokens.Palette.foreground : Tokens.Palette.mutedForeground)
        .frame(height: 44)
        .overlay(alignment: .bottom) {
            if on {
                Rectangle()
                    .fill(Tokens.Palette.foreground)
                    .frame(height: 2)
            }
        }
        .contentShape(Rectangle())
    }
}

/// A tab's count: 10-point mono figures in a bordered muted chip, 15 points high.
private struct TabCount: View {
    let count: Int

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 5, style: .continuous)
        Text("\(count)")
            .font(.system(size: 10, design: .monospaced))
            .foregroundStyle(Tokens.Palette.mutedForeground)
            .padding(.horizontal, 4)
            .frame(minWidth: 15, minHeight: 15)
            .background(Tokens.Palette.muted, in: shape)
            .overlay(shape.strokeBorder(Tokens.Palette.border, lineWidth: 1))
    }
}

// MARK: - Sheets and dialogs

/// One row of an `OptionSheet`.
struct SheetOption: Identifiable, Hashable {
    let value: String
    let label: String
    var color: Color?
    var hint: String?

    init(value: String, label: String, color: Color? = nil, hint: String? = nil) {
        self.value = value
        self.label = label
        self.color = color
        self.hint = hint
    }

    var id: String { value }
}

/// A list of options in a sheet (a check on the chosen ones); "None" first when
/// `allowNone` (selected while nothing is). Rows are tagged
/// `option-<value>` (`option-none`). Show it with `.sheet`; `onSelect` doesn't
/// close it (a single choice closes it by clearing the sheet's state).
struct OptionSheet: View {
    let title: String
    let options: [SheetOption]
    let selected: Set<String>
    var allowNone = false
    let onSelect: (String?) -> Void

    @Environment(\.dismiss) private var dismiss

    init(_ title: String, options: [SheetOption], selected: Set<String>, allowNone: Bool = false, onSelect: @escaping (String?) -> Void) {
        self.title = title
        self.options = options
        self.selected = selected
        self.allowNone = allowNone
        self.onSelect = onSelect
    }

    var body: some View {
        NavigationStack {
            List {
                if allowNone {
                    OptionRow(option: SheetOption(value: "", label: CRMStrings.commonNone), isSelected: selected.isEmpty) {
                        onSelect(nil)
                    }
                }
                ForEach(options) { option in
                    OptionRow(option: option, isSelected: selected.contains(option.value)) {
                        onSelect(option.value)
                    }
                }
            }
            .crmList()
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button(CRMStrings.commonDone) { dismiss() }
                }
            }
        }
        .presentationDetents([.medium, .large])
    }
}

/// One choosable row: an optional colour dot, the label (and hint), a check when chosen.
struct OptionRow: View {
    let option: SheetOption
    let isSelected: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: Tokens.Spacing.m) {
                if let color = option.color {
                    Dot(color: color)
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text(option.label)
                        .font(.inter(.body))
                        .foregroundStyle(Tokens.Palette.foreground)
                        .lineLimit(1)
                    if let hint = option.hint {
                        Text(hint)
                            .font(.inter(.caption))
                            .foregroundStyle(Tokens.Palette.mutedForeground)
                            .lineLimit(1)
                    }
                }
                Spacer(minLength: 0)
                if isSelected {
                    LucideIcon("lucide-check")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(Tokens.Palette.primary)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isSelected ? .isSelected : [])
        .tagged("option-\(option.value.isEmpty ? "none" : option.value)")
        .crmRow()
    }
}

/// An action of a menu: a row of `.actionsDialog`, a swipe action and a
/// context-menu item of a `RecordRow`; a destructive one in red.
struct SheetAction: Identifiable {
    let label: String
    let tag: String
    var destructive = false
    var icon: String?
    let onClick: () -> Void

    init(_ label: String, tag: String, destructive: Bool = false, icon: String? = nil, onClick: @escaping () -> Void) {
        self.label = label
        self.tag = tag
        self.destructive = destructive
        self.icon = icon
        self.onClick = onClick
    }

    var id: String { tag }
}

extension View {
    /// An action menu as a confirmation dialog: one button per action, a
    /// destructive one in red, and Cancel. Android's `ActionSheet`.
    func actionsDialog(_ title: String?, isPresented: Binding<Bool>, actions: [SheetAction]) -> some View {
        confirmationDialog(title ?? "", isPresented: isPresented, titleVisibility: title == nil ? .hidden : .visible) {
            ForEach(actions) { action in
                Button(action.label, role: action.destructive ? .destructive : nil, action: action.onClick)
                    .tagged(action.tag)
            }
            Button(CRMStrings.commonCancel, role: .cancel) {}
        }
    }

    /// An "are you sure" alert: Cancel and the action (red when destructive),
    /// tagged `cancel` and `confirm`. Android's `ConfirmDialog`.
    func confirmDialog(
        _ title: String,
        isPresented: Binding<Bool>,
        message: String? = nil,
        confirm: String,
        destructive: Bool = false,
        onConfirm: @escaping () -> Void
    ) -> some View {
        alert(title, isPresented: isPresented) {
            Button(CRMStrings.commonCancel, role: .cancel) {}
                .tagged("cancel")
            Button(confirm, role: destructive ? .destructive : nil, action: onConfirm)
                .tagged("confirm")
        } message: {
            if let message {
                Text(message)
            }
        }
    }

    /// `confirmDialog` for one item (the row being deleted): shown while `item` is set.
    func confirmDialog<Item>(
        item: Binding<Item?>,
        title: (Item) -> String,
        message: @escaping (Item) -> String? = { _ in nil },
        confirm: String,
        destructive: Bool = false,
        onConfirm: @escaping (Item) -> Void
    ) -> some View {
        let presented = Binding(
            get: { item.wrappedValue != nil },
            set: { if !$0 { item.wrappedValue = nil } }
        )
        return alert(item.wrappedValue.map(title) ?? "", isPresented: presented, presenting: item.wrappedValue) { value in
            Button(CRMStrings.commonCancel, role: .cancel) {}
                .tagged("cancel")
            Button(confirm, role: destructive ? .destructive : nil) { onConfirm(value) }
                .tagged("confirm")
        } message: { value in
            if let text = message(value) {
                Text(text)
            }
        }
    }
}

/// A one-field sheet: a name for a new list, a new name (field tag
/// `prompt-field`, buttons `cancel` and `confirm`, which is off while the
/// field is blank). `extra` goes under the field (a list's kind). Show it with
/// `.sheet`; it closes itself. Android's `TextPromptDialog`.
struct TextPromptSheet<Extra: View>: View {
    let title: String
    let label: String
    let placeholder: String?
    let confirm: String
    let onConfirm: (String) -> Void
    @ViewBuilder var extra: () -> Extra

    @State private var text: String
    @Environment(\.dismiss) private var dismiss

    init(
        _ title: String,
        label: String,
        initial: String = "",
        placeholder: String? = nil,
        confirm: String,
        onConfirm: @escaping (String) -> Void,
        @ViewBuilder extra: @escaping () -> Extra
    ) {
        self.title = title
        self.label = label
        self.placeholder = placeholder
        self.confirm = confirm
        self.onConfirm = onConfirm
        self.extra = extra
        _text = State(initialValue: initial)
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    FormField(label, text: $text, placeholder: placeholder, tag: "prompt-field")
                    extra()
                }
                .padding(Tokens.Spacing.l)
            }
            .background(Tokens.Palette.background)
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(CRMStrings.commonCancel) { dismiss() }
                        .tagged("cancel")
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(confirm) {
                        let value = text.trimmed
                        dismiss()
                        onConfirm(value)
                    }
                    .disabled(text.trimmed.isEmpty)
                    .tagged("confirm")
                }
            }
        }
        .presentationDetents([.medium])
    }
}

extension TextPromptSheet where Extra == EmptyView {
    init(_ title: String, label: String, initial: String = "", placeholder: String? = nil, confirm: String, onConfirm: @escaping (String) -> Void) {
        self.init(title, label: label, initial: initial, placeholder: placeholder, confirm: confirm, onConfirm: onConfirm) { EmptyView() }
    }
}

// MARK: - Rows and small parts

/// A coloured dot: a stage's, a status's.
struct Dot: View {
    let color: Color
    var size: CGFloat = 8

    var body: some View {
        Circle()
            .fill(color)
            .frame(width: size, height: size)
            .accessibilityHidden(true)
    }
}

/// A rounded square with initials (a company), or a circle (a person).
struct InitialsTile: View {
    let name: String
    var round = false
    var size: CGFloat = 38

    var body: some View {
        Text(AvatarView.initials(of: name))
            .font(.inter(size: size * 0.36, weight: .medium))
            .foregroundStyle(Tokens.Palette.mutedForeground)
            .frame(width: size, height: size)
            .background(Tokens.Palette.secondary, in: shape)
            .accessibilityHidden(true)
    }

    private var shape: AnyShape {
        round ? AnyShape(Circle()) : AnyShape(RoundedRectangle(cornerRadius: Tokens.Radius.small))
    }
}

/// A small tinted label: a status, a stage.
struct Pill: View {
    let label: String
    let color: Color

    init(_ label: String, color: Color) {
        self.label = label
        self.color = color
    }

    var body: some View {
        StatusBadge(label, color: color)
            .lineLimit(1)
    }
}

/// A list row: a leading tile, a title, a muted line under it and an amount
/// or a pill on the right. `actions` (Android's long-press menu) become swipe
/// actions and a context menu. A row of a `List`.
struct RecordRow<Leading: View, Trailing: View>: View {
    let title: String
    var subtitle: String?
    var amount: String?
    var tag: String?
    var divider = true
    var actions: [SheetAction] = []
    var onClick: (() -> Void)?
    @ViewBuilder var leading: () -> Leading
    @ViewBuilder var trailing: () -> Trailing

    init(
        _ title: String,
        subtitle: String? = nil,
        amount: String? = nil,
        tag: String? = nil,
        divider: Bool = true,
        actions: [SheetAction] = [],
        onClick: (() -> Void)? = nil,
        @ViewBuilder leading: @escaping () -> Leading,
        @ViewBuilder trailing: @escaping () -> Trailing
    ) {
        self.title = title
        self.subtitle = subtitle
        self.amount = amount
        self.tag = tag
        self.divider = divider
        self.actions = actions
        self.onClick = onClick
        self.leading = leading
        self.trailing = trailing
    }

    var body: some View {
        Group {
            if let onClick {
                Button(action: onClick) { content }
                    .buttonStyle(.plain)
            } else {
                content
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel([title, subtitle, amount].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", "))
        .tagged(tag)
        .crmRow()
        .listRowSeparator(divider ? .automatic : .hidden)
        .modifier(RowActions(actions: actions))
    }

    private var content: some View {
        HStack(spacing: Tokens.Spacing.m) {
            leading()
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.inter(.subheadline, weight: .semibold))
                    .foregroundStyle(Tokens.Palette.foreground)
                    .lineLimit(1)
                if let subtitle, !subtitle.isEmpty {
                    Text(subtitle)
                        .font(.inter(.caption))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                        .lineLimit(1)
                }
            }
            Spacer(minLength: 0)
            if let amount {
                Text(amount)
                    .font(.inter(.subheadline, weight: .semibold))
                    .foregroundStyle(Tokens.Palette.foreground)
                    .lineLimit(1)
            }
            trailing()
        }
        .contentShape(Rectangle())
    }
}

extension RecordRow where Leading == EmptyView, Trailing == EmptyView {
    init(_ title: String, subtitle: String? = nil, amount: String? = nil, tag: String? = nil, divider: Bool = true, actions: [SheetAction] = [], onClick: (() -> Void)? = nil) {
        self.init(title, subtitle: subtitle, amount: amount, tag: tag, divider: divider, actions: actions, onClick: onClick, leading: { EmptyView() }, trailing: { EmptyView() })
    }
}

extension RecordRow where Trailing == EmptyView {
    init(
        _ title: String,
        subtitle: String? = nil,
        amount: String? = nil,
        tag: String? = nil,
        divider: Bool = true,
        actions: [SheetAction] = [],
        onClick: (() -> Void)? = nil,
        @ViewBuilder leading: @escaping () -> Leading
    ) {
        self.init(title, subtitle: subtitle, amount: amount, tag: tag, divider: divider, actions: actions, onClick: onClick, leading: leading, trailing: { EmptyView() })
    }
}

/// A row's menu: trailing swipe actions (a destructive one tinted red, without
/// the destructive role, which would slide the row away before its
/// confirmation) and the same as a context menu.
private struct RowActions: ViewModifier {
    let actions: [SheetAction]

    func body(content: Content) -> some View {
        if actions.isEmpty {
            content
        } else {
            content
                .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                    ForEach(actions.reversed()) { action in
                        Button(action: action.onClick) {
                            if let image = action.icon {
                                Label(action.label, image: image)
                            } else {
                                Text(action.label)
                            }
                        }
                        .tint(action.destructive ? Tokens.Status.danger : Tokens.Palette.mutedForeground)
                        .tagged(action.tag)
                    }
                }
                .contextMenu {
                    ForEach(actions) { action in
                        Button(role: action.destructive ? .destructive : nil, action: action.onClick) {
                            if let image = action.icon {
                                Label(action.label, image: image)
                            } else {
                                Text(action.label)
                            }
                        }
                        .tagged(action.tag)
                    }
                }
        }
    }
}

/// The label over a group of rows: small, medium and muted, on the muted
/// background. Use it as a `Section` header (or a row).
struct SectionHeader: View {
    let text: String
    var count: Int?

    init(_ text: String, count: Int? = nil) {
        self.text = text
        self.count = count
    }

    var body: some View {
        HStack(spacing: Tokens.Spacing.s) {
            Text(text)
                .font(.inter(.caption, weight: .medium))
            if let count {
                Text("\(count)")
                    .font(.inter(.caption2, weight: .medium))
            }
            Spacer(minLength: 0)
        }
        .foregroundStyle(Tokens.Palette.mutedForeground)
        .textCase(nil)
        .padding(.horizontal, Tokens.Spacing.l)
        .padding(.vertical, Tokens.Spacing.s)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Tokens.Palette.muted)
        .listRowInsets(EdgeInsets())
        .listRowSeparator(.hidden)
        .accessibilityAddTraits(.isHeader)
    }
}

/// A label and its value, one row of a details card: the label in 40% of the
/// width, the value (a dash when empty, the link colour when it opens something) in 60%.
struct DetailRow: View {
    let label: String
    let value: String?
    var tag: String?
    var onClick: (() -> Void)?

    init(_ label: String, value: String?, tag: String? = nil, onClick: (() -> Void)? = nil) {
        self.label = label
        self.value = value
        self.tag = tag
        self.onClick = onClick
    }

    private var shown: String? {
        guard let value, !value.isEmpty else { return nil }
        return value
    }

    var body: some View {
        Group {
            if let onClick {
                Button(action: onClick) { content }
                    .buttonStyle(.plain)
            } else {
                content
            }
        }
        .accessibilityElement(children: .combine)
        .tagged(tag)
    }

    private var content: some View {
        SplitLayout(fraction: 0.4, spacing: Tokens.Spacing.m) {
            Text(label)
                .font(.inter(.subheadline))
                .foregroundStyle(Tokens.Palette.mutedForeground)
                .frame(maxWidth: .infinity, alignment: .leading)
            Text(shown ?? CRMStrings.commonDash)
                .font(.inter(.subheadline))
                .foregroundStyle(onClick != nil && shown != nil ? Tokens.Palette.link : Tokens.Palette.foreground)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.vertical, Tokens.Spacing.s)
        .contentShape(Rectangle())
    }
}

/// A "+ Add …" row at the top of a record's panel, in the link colour.
struct AddRow: View {
    let label: String
    var tag: String?
    let onClick: () -> Void

    init(_ label: String, tag: String? = nil, onClick: @escaping () -> Void) {
        self.label = label
        self.tag = tag
        self.onClick = onClick
    }

    var body: some View {
        Button(action: onClick) {
            HStack(spacing: Tokens.Spacing.s) {
                LucideIcon("lucide-plus")
                    .font(.system(size: 15, weight: .medium))
                Text(label)
                    .font(.inter(.subheadline))
                Spacer(minLength: 0)
            }
            .foregroundStyle(Tokens.Palette.link)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .tagged(tag)
        .crmRow()
    }
}

/// Space at the bottom of a form or list.
struct BottomSpace: View {
    var body: some View {
        Color.clear.frame(height: Tokens.Spacing.xl)
    }
}

// MARK: - Layouts

/// Two views side by side, the first in `fraction` of the width.
struct SplitLayout: Layout {
    var fraction: CGFloat = 0.4
    var spacing: CGFloat = Tokens.Spacing.m

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? 320
        let columns = widths(width)
        var height: CGFloat = 0
        for (index, subview) in subviews.enumerated() where index < 2 {
            height = max(height, subview.sizeThatFits(ProposedViewSize(width: index == 0 ? columns.0 : columns.1, height: nil)).height)
        }
        return CGSize(width: width, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let columns = widths(bounds.width)
        var x = bounds.minX
        for (index, subview) in subviews.enumerated() where index < 2 {
            let width = index == 0 ? columns.0 : columns.1
            subview.place(at: CGPoint(x: x, y: bounds.minY), anchor: .topLeading, proposal: ProposedViewSize(width: width, height: nil))
            x += width + spacing
        }
    }

    private func widths(_ total: CGFloat) -> (CGFloat, CGFloat) {
        let available = max(total - spacing, 0)
        return (available * fraction, available * (1 - fraction))
    }
}

/// Chips that wrap onto the next line.
struct WrapLayout: Layout {
    var spacing: CGFloat = 6

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let rows = arrange(width: proposal.width ?? .infinity, subviews: subviews)
        let width = rows.map(\.width).max() ?? 0
        let height = rows.map(\.height).reduce(0, +) + spacing * CGFloat(max(rows.count - 1, 0))
        return CGSize(width: width, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var y = bounds.minY
        for row in arrange(width: bounds.width, subviews: subviews) {
            var x = bounds.minX
            for index in row.indices {
                let size = subviews[index].sizeThatFits(.unspecified)
                subviews[index].place(at: CGPoint(x: x, y: y + (row.height - size.height) / 2), proposal: ProposedViewSize(size))
                x += size.width + spacing
            }
            y += row.height + spacing
        }
    }

    private struct Row {
        var indices: [Int] = []
        var width: CGFloat = 0
        var height: CGFloat = 0
    }

    private func arrange(width: CGFloat, subviews: Subviews) -> [Row] {
        var rows: [Row] = []
        var current = Row()
        for index in subviews.indices {
            let size = subviews[index].sizeThatFits(.unspecified)
            let needed = current.indices.isEmpty ? size.width : current.width + spacing + size.width
            if !current.indices.isEmpty, needed > width {
                rows.append(current)
                current = Row()
            }
            current.width = current.indices.isEmpty ? size.width : current.width + spacing + size.width
            current.height = max(current.height, size.height)
            current.indices.append(index)
        }
        if !current.indices.isEmpty { rows.append(current) }
        return rows
    }
}
