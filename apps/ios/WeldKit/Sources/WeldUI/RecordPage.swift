import SwiftUI

// A record's page after the platform's object panel, for every app that has
// one: WeldCRM's companies and people, WeldPass's items. The avatar and name
// stand beside the back button (`RecordIdentityItem`), the tabs with their
// icons are pinned under the bar (`RecordTabs`), the Details tab is a row per
// field (`PropertyRow`) and the History tab a timeline (`RecordTimelineRow`).
// Icons are Lucide names in the app's own asset catalog.

/// A Lucide icon of the app's, 16 points as on the platform's panel.
private struct RecordIcon: View {
    let name: String

    var body: some View {
        Image(decorative: name)
            .renderingMode(.template)
            .resizable()
            .scaledToFit()
            .frame(width: 16, height: 16)
    }
}

// MARK: - Header

/// The panel's header beside the back button: the record's avatar (30 points)
/// in a glass circle the size of that button's, the name beside it without glass.
///
/// `.principal` on a page with `.toolbarRole(.editor)` puts it in the title's
/// place, which looks the same. As a leading item iOS melts its whole width into
/// the back button of the page opened from here: a white square for a second.
public struct RecordIdentityItem<Mark: View>: ToolbarContent {
    let name: String
    let tag: String
    let placement: ToolbarItemPlacement
    let mark: Mark

    public init(
        name: String,
        tag: String = "record-name",
        placement: ToolbarItemPlacement = .topBarLeading,
        @ViewBuilder mark: () -> Mark
    ) {
        self.name = name
        self.tag = tag
        self.placement = placement
        self.mark = mark()
    }

    public var body: some ToolbarContent {
        if #available(iOS 26.0, *) {
            ToolbarItem(placement: placement) { identity }
                .sharedBackgroundVisibility(.hidden)
        } else {
            ToolbarItem(placement: placement) { identity }
        }
    }

    private var identity: some View {
        // The bar proposes no width: cap the name so the buttons keep their room.
        RecordNameWidth(cap: 230) {
            HStack(spacing: Tokens.Spacing.s) {
                mark
                    .frame(width: 44, height: 44)
                    .recordAvatarGlass()
                Text(name)
                    .font(.inter(size: 15, weight: .semibold))
                    .foregroundStyle(Tokens.Palette.foreground)
                    .lineLimit(1)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
        .accessibilityIdentifier(tag)
    }
}

/// Gives the bar's name its own width up to `cap`, then cuts it off: the bar
/// proposes no width to a toolbar item.
public struct RecordNameWidth: Layout {
    let cap: CGFloat

    public init(cap: CGFloat) {
        self.cap = cap
    }

    public func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        guard let child = subviews.first else { return .zero }
        let width = min(child.sizeThatFits(.unspecified).width, cap)
        return child.sizeThatFits(ProposedViewSize(width: width, height: nil))
    }

    public func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        subviews.first?.place(at: bounds.origin, proposal: ProposedViewSize(width: bounds.width, height: bounds.height))
    }
}

extension View {
    /// The header avatar's glass circle, WeldChat's `headerGlass`.
    @ViewBuilder
    public func recordAvatarGlass() -> some View {
        if #available(iOS 26.0, *) {
            glassEffect(.regular.interactive(), in: Circle())
        } else {
            background(Tokens.Palette.secondary, in: Circle())
        }
    }
}

// MARK: - Tabs

/// One of the page's tabs: its key, words, Lucide icon and a count.
public struct RecordTab: Identifiable, Hashable, Sendable {
    public let key: String
    public let label: String
    public let icon: String?
    public let count: Int?

    public init(_ key: String, _ label: String, icon: String? = nil, count: Int? = nil) {
        self.key = key
        self.label = label
        self.icon = icon
        self.count = count
    }

    public var id: String { key }
}

/// A record's tabs as the platform's object panel draws them (`PageTabs`
/// with `overflow="dropdown"`): a 16-point Lucide icon and 14-point medium
/// words, the active tab in the foreground over a 2-point underline, the
/// others muted, a count chip where the tab has one. As many tabs as fit the
/// width show; the rest go under "+N more" at the end, which names the open
/// tab (and "+M" for the others) when that is one of them. Tags `tab-<key>`,
/// the menu `tab-more`.
public struct RecordTabs: View {
    /// The words of the menu the tabs that don't fit go under.
    public struct More {
        let count: (Int) -> String
        let label: String

        public init(label: String, count: @escaping (Int) -> String) {
            self.label = label
            self.count = count
        }
    }

    let tabs: [RecordTab]
    let active: String
    let overflow: More?
    let onChange: (String) -> Void

    /// Without `more`, every tab is in the row.
    public init(
        _ tabs: [RecordTab],
        active: String,
        more: More? = nil,
        onChange: @escaping (String) -> Void
    ) {
        self.tabs = tabs
        self.active = active
        self.overflow = more
        self.onChange = onChange
    }

    public var body: some View {
        Group {
            if let overflow {
                // The widest row that fits: every tab, else one fewer and the menu, and so on.
                ViewThatFits(in: .horizontal) {
                    ForEach(Array(stride(from: tabs.count, through: 1, by: -1)), id: \.self) { shown in
                        row(shown: shown, overflow: overflow)
                    }
                }
            } else {
                row(shown: tabs.count, overflow: nil)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Tokens.Palette.border).frame(height: 1)
        }
    }

    private func row(shown: Int, overflow: More?) -> some View {
        HStack(spacing: 20) {
            ForEach(tabs.prefix(shown)) { tab in
                Button {
                    onChange(tab.key)
                } label: {
                    RecordTabLabel(tab: tab, on: tab.key == active)
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(tab.key == active ? .isSelected : [])
                .accessibilityIdentifier("tab-\(tab.key)")
            }
            if shown < tabs.count, let overflow {
                menu(Array(tabs.dropFirst(shown)), overflow)
            }
        }
        .fixedSize(horizontal: true, vertical: false)
        .padding(.horizontal, Tokens.Spacing.l)
    }

    /// The tabs that don't fit, as the platform's "+N more" menu; the open tab is ticked.
    private func menu(_ rest: [RecordTab], _ overflow: More) -> some View {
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
                        if let icon = open.icon { RecordIcon(name: icon) }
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
                    Text(overflow.count(rest.count))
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
        .accessibilityLabel(overflow.label)
        .accessibilityIdentifier("tab-more")
    }
}

/// One tab: icon, words and count, underlined while open.
private struct RecordTabLabel: View {
    let tab: RecordTab
    let on: Bool

    var body: some View {
        HStack(spacing: 6) {
            if let icon = tab.icon { RecordIcon(name: icon) }
            Text(tab.label)
                .font(.inter(size: 14, weight: .medium))
                .lineLimit(1)
            if let count = tab.count {
                RecordTabCount(count: count)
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
private struct RecordTabCount: View {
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

// MARK: - Details

/// One row of the Details tab: the label over the value, so a long value has
/// the page's whole width, and no lines between the rows: the space around
/// them keeps them apart. With `onTap` the whole row is the tap target;
/// `trailing` holds buttons of its own beside it (show, copy).
public struct PropertyRow<Value: View, Trailing: View>: View {
    let label: String
    let tag: String
    let onTap: (() -> Void)?
    let value: Value
    let trailing: Trailing

    public init(
        label: String,
        tag: String,
        onTap: (() -> Void)?,
        @ViewBuilder value: () -> Value,
        @ViewBuilder trailing: () -> Trailing
    ) {
        self.label = label
        self.tag = tag
        self.onTap = onTap
        self.value = value()
        self.trailing = trailing()
    }

    public var body: some View {
        HStack(spacing: 0) {
            if let onTap {
                Button(action: onTap) { content }
                    .buttonStyle(PropertyRowStyle())
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier(tag)
            } else {
                content
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier(tag)
            }
            trailing
        }
    }

    private var content: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(label)
                .font(.inter(size: 14))
                .foregroundStyle(Tokens.Palette.mutedForeground)
                .lineLimit(1)
            // One line of anything is as high: a masked value and a shown one don't move the row.
            value.frame(minHeight: 22, alignment: .leading)
        }
        .padding(.vertical, 9)
        .frame(maxWidth: .infinity, minHeight: 60, alignment: .leading)
        // Two lines of tags or a long address keep their height.
        .fixedSize(horizontal: false, vertical: true)
        .contentShape(Rectangle())
    }
}

extension PropertyRow where Trailing == EmptyView {
    public init(
        label: String,
        tag: String,
        onTap: (() -> Void)?,
        @ViewBuilder value: () -> Value
    ) {
        self.init(label: label, tag: tag, onTap: onTap, value: value) { EmptyView() }
    }
}

/// The row lights up under the finger, like the platform's hover box.
public struct PropertyRowStyle: ButtonStyle {
    public init() {}

    public func makeBody(configuration: Configuration) -> some View {
        configuration.label.propertyBox(configuration.isPressed)
    }
}

extension View {
    /// The muted box behind a row that is pressed or typed in, a little wider than its words.
    fileprivate func propertyBox(_ on: Bool) -> some View {
        padding(.horizontal, 8)
            .background(
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .fill(on ? Tokens.Palette.muted : Color.clear)
            )
            .padding(.horizontal, -8)
    }
}

/// A row's value in words: a link in the link colour, and for an empty one
/// the muted "Set …" the app passes.
public struct PropertyText: View {
    let value: String
    let placeholder: String
    let link: Bool

    /// A value's size, also for the values an app draws itself.
    public static let size: CGFloat = 17

    public init(_ value: String, placeholder: String, link: Bool = false) {
        self.value = value
        self.placeholder = placeholder
        self.link = link
    }

    public var body: some View {
        if value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            Text(placeholder)
                .font(.inter(size: Self.size))
                .foregroundStyle(Tokens.Palette.mutedForeground.opacity(0.7))
                .lineLimit(1)
        } else {
            Text(value)
                .font(.inter(size: Self.size))
                .foregroundStyle(link ? Tokens.Palette.inkLink : Tokens.Palette.foreground)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}

// MARK: - History

/// One entry of the History tab, as the platform's audit timeline draws it: a
/// dot on a hairline that runs down to the next entry's, what happened (with
/// a muted `note` behind it) and when; `trailing` holds a button of its own.
public struct RecordTimelineRow<Trailing: View>: View {
    let title: String
    let note: String?
    let detail: String
    let last: Bool
    let tag: String
    let trailing: Trailing

    public init(title: String, note: String? = nil, detail: String, last: Bool, tag: String, @ViewBuilder trailing: () -> Trailing) {
        self.title = title
        self.note = note
        self.detail = detail
        self.last = last
        self.tag = tag
        self.trailing = trailing()
    }

    public var body: some View {
        HStack(alignment: .center, spacing: Tokens.Spacing.m) {
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(title)
                        .foregroundStyle(Tokens.Palette.foreground)
                    if let note {
                        Text(note)
                            .foregroundStyle(Tokens.Palette.mutedForeground)
                    }
                }
                .font(.inter(size: 14))
                .lineLimit(1)
                Text(detail)
                    .font(.inter(size: 12))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                    .lineLimit(1)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier(tag)
            trailing
        }
        .padding(.leading, 21)
        .padding(.bottom, last ? 0 : 20)
        .overlay(alignment: .topLeading) { rail }
    }

    /// The dot beside the first line, 5 points, and the line down to the next one.
    private var rail: some View {
        ZStack(alignment: .top) {
            if !last {
                Rectangle()
                    .fill(Tokens.Palette.border)
                    .frame(width: 1)
                    .padding(.top, 15)
                    .padding(.bottom, -4)
            }
            Circle()
                .fill(Tokens.Palette.mutedForeground.opacity(0.5))
                .frame(width: 5, height: 5)
                .padding(.top, 7)
        }
        .frame(width: 5)
        .accessibilityHidden(true)
    }
}

extension View {
    /// The Details tab's rows in their column: 4 points apart is the caller's
    /// `VStack`, the page's margin around them is here.
    public func propertyRows() -> some View {
        padding(.horizontal, Tokens.Spacing.l)
            .padding(.vertical, Tokens.Spacing.s)
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}
