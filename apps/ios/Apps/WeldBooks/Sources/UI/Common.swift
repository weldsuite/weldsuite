import Observation
import SwiftUI
import UIKit
import WeldCore
import WeldUI

// The pieces every WeldBooks screen is built from (Android `ui/Common.kt`, the
// list helpers of `HomeScreens.kt` and `FinanceScreens.kt`), drawn as the web
// platform's WeldBooks and the other apps draw them: rows with a coloured tile
// in front and lines from edge to edge, coloured status chips, a record's page
// under tabs with each field's name over its value (`RecordPage.swift` in
// WeldUI), forms of outlined boxes. Icons are Lucide's. List screens use `List`
// with `.platformList()` and `.platformRow(last:)`.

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

    /// The page colour screens sit on: the platform's background (white, or its dark grey).
    func groupedBackground() -> some View {
        background(Tokens.Palette.background.ignoresSafeArea())
    }

    /// A plain list on the platform's background, with its hairlines in the border colour.
    func platformList() -> some View {
        listStyle(.plain)
            .scrollContentBackground(.hidden)
            .listSectionSpacing(0)
            .background(Tokens.Palette.background)
    }

    /// A list row: on the background, with a line under it from edge to edge,
    /// none under the last of a group. With its tile it is 66 points high.
    func platformRow(last: Bool) -> some View {
        listRowInsets(EdgeInsets(top: 11, leading: Tokens.Spacing.l, bottom: 11, trailing: Tokens.Spacing.l))
            .listRowBackground(
                Tokens.Palette.background.overlay(alignment: .bottom) {
                    if !last { RowLine() }
                }
            )
            .listRowSeparator(.hidden)
    }

    /// A row that holds a message or a control, not a record: no line.
    func messageRow() -> some View {
        listRowInsets(EdgeInsets())
            .listRowBackground(Tokens.Palette.background)
            .listRowSeparator(.hidden)
    }

    /// The same row on a page that isn't a `List`.
    func pageRow(last: Bool) -> some View {
        padding(.horizontal, Tokens.Spacing.l)
            .padding(.vertical, 11)
            .frame(maxWidth: .infinity, alignment: .leading)
            .overlay(alignment: .bottom) { if !last { RowLine() } }
    }
}

/// A thin line in the border colour, as wide as what it is in: two of the
/// screen's pixels, or one where they are larger. A list's own separators
/// can't reach the screen's edges.
struct RowLine: View {
    @Environment(\.displayScale) private var displayScale

    var body: some View {
        Rectangle().fill(Tokens.Palette.border).frame(height: (displayScale > 2 ? 2 : 1) / displayScale)
    }
}

/// An option of a picker or a filter chip: the value and its words.
struct Choice: Hashable, Identifiable, Sendable {
    let key: String
    let label: String

    init(_ key: String, _ label: String) {
        self.key = key
        self.label = label
    }

    var id: String { key }
}

extension Color {
    /// A colour with a light and a dark variant (`0xRRGGBB`), like the design tokens.
    init(dayHex: UInt32, nightHex: UInt32) {
        self.init(uiColor: UIColor { traits in
            let hex = traits.userInterfaceStyle == .dark ? nightHex : dayHex
            return UIColor(
                red: CGFloat((hex >> 16) & 0xFF) / 255,
                green: CGFloat((hex >> 8) & 0xFF) / 255,
                blue: CGFloat(hex & 0xFF) / 255,
                alpha: 1
            )
        })
    }
}

/// The platform's chip colours (`weldbooks-row-cells.tsx`): the text colour,
/// light and dark; the chip's fill is a wash of it.
enum Tones {
    /// `text-gray-600`, `dark:text-muted-foreground`.
    static let gray = Color(dayHex: 0x4B5563, nightHex: 0xB5BDC9)
    static let blue = Color(dayHex: 0x2563EB, nightHex: 0x60A5FA)
    static let green = Color(dayHex: 0x059669, nightHex: 0x34D399)
    static let amber = Color(dayHex: 0xD97706, nightHex: 0xFBBF24)
    static let red = Color(dayHex: 0xDC2626, nightHex: 0xF87171)
    static let purple = Color(dayHex: 0x9333EA, nightHex: 0xC084FC)
    static let indigo = Color(dayHex: 0x4338CA, nightHex: 0x818CF8)
    /// A money amount coming in: `text-emerald-600 dark:text-emerald-400`.
    static let positive = green
    /// What has been paid, in the totals: `text-green-600 dark:text-green-400`.
    static let paid = Color(dayHex: 0x16A34A, nightHex: 0x4ADE80)
    /// The row avatar's fill: `bg-gray-200 dark:bg-accent`.
    static let avatarFill = Color(dayHex: 0xE5E7EB, nightHex: 0x2E3238)
    /// The platform's `--chart-1`.
    static let chart = Color(dayHex: 0x2C7FFF, nightHex: 0x266DF0)

    /// A tone by name (`Statuses.tone`); gray for anything else.
    static func of(_ name: String) -> Color {
        switch name {
        case "blue": return blue
        case "green": return green
        case "amber": return amber
        case "red": return red
        case "purple": return purple
        case "indigo": return indigo
        default: return gray
        }
    }
}

/// The platform's card: bordered, `rounded-xl`, on the card colour, with an
/// optional title and action (a button on the title row). For figures, forms
/// and settings; a record's details sit on the page in a `PanelSection`.
struct SectionCard<Action: View, Content: View>: View {
    var title: String?
    var padded: Bool
    private let hasAction: Bool
    private let action: Action
    private let content: Content

    init(title: String? = nil, padded: Bool = true, @ViewBuilder action: () -> Action, @ViewBuilder content: () -> Content) {
        self.title = title
        self.padded = padded
        hasAction = true
        self.action = action()
        self.content = content()
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if title != nil || hasAction {
                HStack(alignment: .center) {
                    if let title {
                        Text(title).font(.inter(.callout, weight: .semibold))
                    }
                    Spacer(minLength: Tokens.Spacing.s)
                    action
                }
                .padding(.bottom, Tokens.Spacing.s)
                .padding(.horizontal, padded ? 0 : Tokens.Spacing.l)
                .padding(.top, padded ? 0 : Tokens.Spacing.s)
            }
            content
        }
        .padding(.horizontal, padded ? Tokens.Spacing.l : 0)
        .padding(.vertical, padded ? Tokens.Spacing.l : Tokens.Spacing.xs)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Tokens.Palette.card, in: RoundedRectangle(cornerRadius: Tokens.Radius.xlarge))
        .overlay(RoundedRectangle(cornerRadius: Tokens.Radius.xlarge).strokeBorder(Tokens.Palette.border, lineWidth: 1))
        .padding(.horizontal, Tokens.Spacing.l)
        .padding(.vertical, 6)
    }
}

extension SectionCard where Action == EmptyView {
    init(title: String? = nil, padded: Bool = true, @ViewBuilder content: () -> Content) {
        self.title = title
        self.padded = padded
        hasAction = false
        action = EmptyView()
        self.content = content()
    }
}

/// A titled block of a record's details, on the page (the platform's `PanelSection`).
struct PanelSection<Content: View>: View {
    var title: String?
    private let content: Content

    init(title: String? = nil, @ViewBuilder content: () -> Content) {
        self.title = title
        self.content = content()
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let title {
                Text(title)
                    .font(.inter(.subheadline, weight: .semibold))
                    .frame(minHeight: 32)
            }
            content
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, Tokens.Spacing.l)
        .padding(.vertical, Tokens.Spacing.s)
    }
}

/// A hairline between blocks of a page, in the border colour.
struct Hairline: View {
    var body: some View {
        Rectangle().fill(Tokens.Palette.border).frame(height: 1).frame(maxWidth: .infinity)
    }
}

/// A label and its value on one row.
struct DetailRow: View {
    let label: String
    let value: String
    var valueColor: Color?
    var strong: Bool = false

    init(_ label: String, _ value: String, valueColor: Color? = nil, strong: Bool = false) {
        self.label = label
        self.value = value
        self.valueColor = valueColor
        self.strong = strong
    }

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: Tokens.Spacing.l) {
            Text(label)
                .font(.inter(size: 15))
                .foregroundStyle(Tokens.Palette.mutedForeground)
                .frame(maxWidth: .infinity, alignment: .leading)
            Text(value)
                .font(.inter(size: 15).weight(strong ? .semibold : .regular))
                .monospacedDigit()
                .foregroundStyle(valueColor ?? Tokens.Palette.foreground)
                .multilineTextAlignment(.trailing)
                .layoutPriority(1)
        }
        .padding(.vertical, 7)
        .accessibilityElement(children: .combine)
    }
}

/// A field of a record's page: its name over its value (`PropertyRow` in WeldUI).
struct FieldRow<Value: View>: View {
    let label: String
    var tag: String?
    var onTap: (() -> Void)?
    private let value: Value

    init(_ label: String, tag: String? = nil, onTap: (() -> Void)? = nil, @ViewBuilder value: () -> Value) {
        self.label = label
        self.tag = tag
        self.onTap = onTap
        self.value = value()
    }

    var body: some View {
        PropertyRow(label: label, tag: tag ?? "field", onTap: onTap) { value }
    }
}

extension FieldRow where Value == FieldValue {
    /// A value in words.
    init(_ label: String, _ text: String, note: String? = nil, noteColor: Color? = nil, tag: String? = nil, onTap: (() -> Void)? = nil) {
        self.init(label, tag: tag, onTap: onTap) { FieldValue(text: text, note: note, noteColor: noteColor, link: onTap != nil) }
    }
}

/// A field's value, with a small line under it (how late it is); blue when a tap opens it.
struct FieldValue: View {
    let text: String
    var note: String?
    var noteColor: Color?
    var link = false

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            if link, !text.isBlank {
                Text(text)
                    .font(.inter(size: PropertyText.size))
                    .foregroundStyle(Tones.blue)
                    .fixedSize(horizontal: false, vertical: true)
            } else {
                PropertyText(text, placeholder: BooksStrings.commonDash)
            }
            if let note {
                Text(note)
                    .font(.inter(size: 14))
                    .foregroundStyle(noteColor ?? Tokens.Palette.mutedForeground)
            }
        }
    }
}

/// A record's page: its tabs under the header, the open one scrolling under
/// them, and what to do next (`PinnedActions`) staying at the bottom on every
/// tab. The name goes in the header with `RecordIdentityItem`.
struct RecordPage<Content: View, Actions: View>: View {
    let tabs: [RecordTab]
    @Binding var active: String
    let tag: String
    private let content: (String) -> Content
    private let actions: Actions

    init(
        tabs: [RecordTab], active: Binding<String>, tag: String,
        @ViewBuilder content: @escaping (String) -> Content, @ViewBuilder actions: () -> Actions = { EmptyView() }
    ) {
        self.tabs = tabs
        _active = active
        self.tag = tag
        self.content = content
        self.actions = actions()
    }

    private var open: String { tabs.contains { $0.key == active } ? active : tabs.first?.key ?? "" }

    var body: some View {
        VStack(spacing: 0) {
            if tabs.count > 1 {
                RecordTabs(tabs, active: open, more: .init(label: BooksStrings.tabsMore) { "+\($0)" }) { active = $0 }
                    // The bar has one height.
                    .dynamicTypeSize(...DynamicTypeSize.accessibility1)
            }
            ScrollView {
                VStack(alignment: .leading, spacing: 0) { content(open) }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.bottom, 40)
            }
            // Another tab starts at its top.
            .id(open)
            .safeAreaInset(edge: .bottom, spacing: 0) { actions }
        }
        .groupedBackground()
        .tagged(tag)
    }
}

/// A record's buttons at the bottom of its page, above the tab bar. The page
/// scrolls under the line; nothing of it shows behind the buttons. Short
/// messages ("Saved") stand above them.
struct PinnedActions<Content: View>: View {
    @ViewBuilder let content: Content

    @Environment(Toaster.self) private var toaster
    @State private var owner = UUID()
    @State private var height: CGFloat = 0

    var body: some View {
        VStack(spacing: Tokens.Spacing.s) { content }
            // Larger, and little of the page is left above them.
            .dynamicTypeSize(...DynamicTypeSize.accessibility1)
            .padding(.horizontal, Tokens.Spacing.l)
            .padding(.vertical, Tokens.Spacing.m)
            .frame(maxWidth: .infinity)
            .overlay(alignment: .top) { Rectangle().fill(Tokens.Palette.border).frame(height: 1) }
            .background(Tokens.Palette.background, ignoresSafeAreaEdges: .bottom)
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { new in
                height = new
                toaster.lift(new, for: owner)
            }
            .onAppear { if height > 0 { toaster.lift(height, for: owner) } }
            .onDisappear { toaster.lift(nil, for: owner) }
    }
}

/// The fields of a record's page under each other.
struct FieldList<Content: View>: View {
    @ViewBuilder let content: Content

    var body: some View {
        VStack(spacing: 4) { content }.propertyRows()
    }
}

/// What can be done with a record besides its buttons: the three dots in the header.
struct MoreMenu<Entries: View>: View {
    let tag: String
    @ViewBuilder let entries: Entries

    var body: some View {
        Menu { entries } label: { Image("lucide-ellipsis-vertical") }
            .menuOrder(.fixed)
            .accessibilityLabel(BooksStrings.invoiceDetailMoreActions)
            .accessibilityIdentifier(tag)
    }
}

/// The figure a record's page is about: its name, the amount large, how it
/// stands beside it, a line under it.
struct AmountHeader: View {
    let label: String
    let amount: String
    var status: String?
    var note: String?
    var noteColor: Color?
    var amountColor: Color?
    var tag: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: Tokens.Spacing.s) {
                Text(label)
                    .font(.inter(size: 14))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                Spacer(minLength: Tokens.Spacing.s)
                if let status { StatusPill(status) }
            }
            Text(amount)
                .font(.inter(size: 32, weight: .semibold))
                .monospacedDigit()
                .foregroundStyle(amountColor ?? Tokens.Palette.foreground)
                .lineLimit(1)
                .minimumScaleFactor(0.4)
            if let note {
                Text(note)
                    .font(.inter(size: 14))
                    .foregroundStyle(noteColor ?? Tokens.Palette.mutedForeground)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, Tokens.Spacing.l)
        .padding(.top, Tokens.Spacing.l)
        .padding(.bottom, Tokens.Spacing.m)
        .accessibilityElement(children: .combine)
        .tagged(tag)
    }
}

/// A button over the width it gets: the main one filled, the others outlined.
struct ActionButton: View {
    enum Look { case main, plain, danger }

    let title: String
    var icon: String?
    var look: Look
    var tag: String?
    let action: () -> Void

    init(_ title: String, icon: String? = nil, look: Look = .plain, tag: String? = nil, action: @escaping () -> Void) {
        self.title = title
        self.icon = icon
        self.look = look
        self.tag = tag
        self.action = action
    }

    @Environment(\.isEnabled) private var enabled
    @Environment(\.dynamicTypeSize) private var textSize

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 12, style: .continuous)
        Button(action: action) {
            HStack(spacing: Tokens.Spacing.s) {
                if let icon { LucideIcon(name: icon, size: 18) }
                Text(title)
                    .font(.inter(size: 15, weight: .semibold))
                    .lineLimit(textSize > .large ? 2 : 1)
                    .minimumScaleFactor(0.8)
                    .multilineTextAlignment(.center)
            }
            .foregroundStyle(ink)
            .padding(.horizontal, Tokens.Spacing.m)
            .padding(.vertical, 6)
            .frame(maxWidth: .infinity, minHeight: 48)
            .background(look == .main ? Tokens.Palette.primary : Tokens.Palette.card, in: shape)
            .overlay { if look != .main { shape.strokeBorder(Tokens.Palette.mutedForeground.opacity(0.35), lineWidth: 1) } }
            .opacity(enabled ? 1 : 0.5)
            .contentShape(shape)
        }
        .buttonStyle(FormPressStyle())
        .tagged(tag)
    }

    private var ink: Color {
        switch look {
        case .main: Tokens.Palette.primaryForeground
        case .plain: Tokens.Palette.foreground
        case .danger: Tokens.Status.danger
        }
    }
}

/// Boxes or cards beside each other; under each other when the text is very
/// large, which leaves them no room.
struct SideBySide<Content: View>: View {
    private let content: Content

    @Environment(\.dynamicTypeSize) private var textSize

    init(@ViewBuilder content: () -> Content) { self.content = content() }

    var body: some View {
        let layout = textSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: Tokens.Spacing.l))
            : AnyLayout(HStackLayout(alignment: .top, spacing: Tokens.Spacing.m))
        layout { content }
    }
}

extension View {
    /// The width of a narrow box in a `SideBySide`; under each other they are all as wide.
    func widthBeside(_ width: CGFloat) -> some View { modifier(WidthBeside(width: width)) }
}

private struct WidthBeside: ViewModifier {
    let width: CGFloat

    @Environment(\.dynamicTypeSize) private var textSize

    func body(content: Content) -> some View { content.frame(width: textSize.isAccessibilitySize ? nil : width) }
}

/// A figure in a box: its coloured tile and name, the amount, a line under it.
/// With `onTap` it opens what the figure is about, and the box has an outline;
/// without, it is a grey area that doesn't look like a button.
struct KpiCard: View {
    let label: String
    let value: String
    var hint: String?
    var hintColor: Color?
    let icon: String
    let color: Color
    var tone: Color?
    var tag: String?
    var hintTag: String?
    var onTap: (() -> Void)?

    @Environment(\.dynamicTypeSize) private var textSize
    @ScaledMetric(relativeTo: .body) private var valueHeight: CGFloat = 25
    @ScaledMetric(relativeTo: .body) private var hintHeight: CGFloat = 17

    var body: some View {
        if let onTap {
            Button(action: onTap) { content }
                .buttonStyle(FormPressStyle())
                .tagged(tag)
        } else {
            content.accessibilityElement(children: .combine).tagged(tag)
        }
    }

    private var content: some View {
        let shape = RoundedRectangle(cornerRadius: Tokens.Radius.xlarge, style: .continuous)
        return VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: Tokens.Spacing.s) {
                IconTile(icon: icon, color: color, size: 28)
                Text(label)
                    .font(.inter(size: 14))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                    .lineLimit(textSize.isAccessibilitySize ? 2 : 1)
                    .minimumScaleFactor(0.8)
            }
            .padding(.bottom, 6)
            Text(value)
                .font(.inter(size: 20, weight: .semibold))
                .monospacedDigit()
                .foregroundStyle(tone ?? Tokens.Palette.foreground)
                .lineLimit(1)
                .minimumScaleFactor(0.4)
                // The same height when the text shrinks to fit, so the boxes of a row line up.
                .frame(height: valueHeight)
            if let hint {
                Text(hint)
                    .font(.inter(size: 13))
                    .foregroundStyle(hintColor ?? Tokens.Palette.mutedForeground)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
                    .frame(height: hintHeight)
                    .tagged(hintTag)
            }
        }
        .padding(Tokens.Spacing.m)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(onTap == nil ? Tokens.Palette.muted : Tokens.Palette.card, in: shape)
        .overlay { if onTap != nil { shape.strokeBorder(Tokens.Palette.border, lineWidth: 1) } }
        .contentShape(shape)
    }
}

/// Rows of amounts and a total under a rule (the platform's totals: muted labels,
/// a semibold total), then what comes after it (paid in green, the balance due).
struct TotalsBlock: View {
    let rows: [(String, String)]
    let total: (String, String)
    var after: [(String, String, Color?)] = []

    var body: some View {
        VStack(spacing: 10) {
            ForEach(rows.indices, id: \.self) { index in
                line(rows[index].0, rows[index].1, color: nil, strong: false)
            }
            Hairline()
            line(total.0, total.1, color: nil, strong: true)
            ForEach(after.indices, id: \.self) { index in
                let row = after[index]
                line(row.0, row.1, color: row.2, strong: row.2 == nil)
            }
        }
    }

    private func line(_ label: String, _ value: String, color: Color?, strong: Bool) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Text(label)
                .font(strong ? Font.inter(size: 17, weight: .semibold) : Font.inter(size: 15))
                .foregroundStyle(color ?? (strong ? Tokens.Palette.foreground : Tokens.Palette.mutedForeground))
            Spacer(minLength: Tokens.Spacing.m)
            Text(value)
                .font(strong ? Font.inter(size: 17, weight: .semibold) : Font.inter(size: 15))
                .monospacedDigit()
                .foregroundStyle(color ?? Tokens.Palette.foreground)
        }
        .accessibilityElement(children: .combine)
    }
}

/// A list row as the other apps draw it: a coloured tile, a medium title and one
/// muted line, the amount and a chip on the right. The list draws the line under it.
/// A long title takes a second line. With `onTap` the whole row is a button; else wrap it
/// in your own `Button`/`NavigationLink`.
struct RecordRow<Leading: View, Badge: View>: View {
    let title: String
    var subtitle: String?
    var meta: String?
    var amount: String?
    var amountColor: Color?
    var tag: String?
    var onTap: (() -> Void)?
    private let leading: Leading
    private let badge: Badge

    @Environment(\.dynamicTypeSize) private var textSize

    init(
        title: String,
        subtitle: String? = nil,
        meta: String? = nil,
        amount: String? = nil,
        amountColor: Color? = nil,
        tag: String? = nil,
        onTap: (() -> Void)? = nil,
        @ViewBuilder leading: () -> Leading,
        @ViewBuilder badge: () -> Badge
    ) {
        self.title = title
        self.subtitle = subtitle
        self.meta = meta
        self.amount = amount
        self.amountColor = amountColor
        self.tag = tag
        self.onTap = onTap
        self.leading = leading()
        self.badge = badge()
    }

    var body: some View {
        if let onTap {
            Button(action: onTap) { row }
                .buttonStyle(.plain)
                .tagged(tag)
        } else {
            row.tagged(tag)
        }
    }

    private var row: some View {
        HStack(alignment: textSize.isAccessibilitySize ? .top : .center, spacing: Tokens.Spacing.m) {
            leading
            if textSize.isAccessibilitySize {
                // Beside a very large amount there is no room for a name.
                VStack(alignment: .leading, spacing: 4) {
                    words
                    figure
                    badge
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            } else {
                VStack(alignment: .leading, spacing: 2) { words }
                    .frame(maxWidth: .infinity, alignment: .leading)
                VStack(alignment: .trailing, spacing: 4) {
                    figure
                    badge
                }
                .fixedSize(horizontal: true, vertical: false)
            }
        }
        .frame(minHeight: 44)
        .contentShape(Rectangle())
    }

    @ViewBuilder
    private var words: some View {
        Text(title)
            .font(.inter(.callout, weight: .medium))
            .foregroundStyle(Tokens.Palette.foreground)
            .lineLimit(textSize.isAccessibilitySize ? nil : 2)
        if let line {
            Text(line)
                .font(.inter(.footnote))
                .foregroundStyle(Tokens.Palette.mutedForeground)
                .lineLimit(textSize > .large ? nil : 1)
        }
    }

    @ViewBuilder
    private var figure: some View {
        if let amount {
            Text(amount)
                .font(.inter(.callout, weight: .medium))
                .monospacedDigit()
                .foregroundStyle(amountColor ?? Tokens.Palette.foreground)
                .lineLimit(1)
                .minimumScaleFactor(0.4)
        }
    }

    /// The one line under the title: "2026-0014 · 12 jan".
    private var line: String? {
        [subtitle, meta].compactMap { $0?.nilIfEmpty }.joined(separator: " · ").nilIfEmpty
    }
}

extension RecordRow where Badge == EmptyView {
    init(
        title: String,
        subtitle: String? = nil,
        meta: String? = nil,
        amount: String? = nil,
        amountColor: Color? = nil,
        tag: String? = nil,
        onTap: (() -> Void)? = nil,
        @ViewBuilder leading: () -> Leading
    ) {
        self.init(title: title, subtitle: subtitle, meta: meta, amount: amount, amountColor: amountColor, tag: tag, onTap: onTap, leading: leading) {
            EmptyView()
        }
    }
}

/// A group's header in a list: its name, how many it holds (not while there are `more` to
/// load: only part is counted then), and a line over the full width.
struct GroupHeader: View {
    let label: String
    var count: Int?
    var more: Bool = false

    var body: some View {
        HStack(spacing: Tokens.Spacing.s) {
            Text(label)
                .font(.inter(.callout, weight: .semibold))
                .foregroundStyle(Tokens.Palette.foreground)
            if let count, !more {
                Text("\(count)")
                    .font(.inter(.footnote))
                    .monospacedDigit()
                    .foregroundStyle(Tokens.Palette.mutedForeground)
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, Tokens.Spacing.l)
        .padding(.vertical, 6)
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        .background(Tokens.Palette.background)
        .overlay(alignment: .bottom) { RowLine() }
        .textCase(nil)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }
}

extension View {
    /// A `List` section header as the platform's group header, edge to edge.
    func groupHeaderInsets() -> some View {
        listRowInsets(EdgeInsets())
    }
}

/// An empty list or screen, as the platform draws one: the icon in a muted
/// rounded square, a semibold title, a muted line, and the action that fills it.
struct BooksEmptyState: View {
    /// A Lucide icon in the asset catalog.
    let icon: String
    let title: String
    var description: String?
    var action: String?
    var actionTag: String?
    var onAction: (() -> Void)?

    var body: some View {
        VStack(spacing: Tokens.Spacing.s) {
            LucideIcon(name: icon, size: 22)
                .foregroundStyle(Tokens.Palette.mutedForeground)
                .frame(width: 48, height: 48)
                .background(Tokens.Palette.muted, in: RoundedRectangle(cornerRadius: Tokens.Radius.large))
            Text(title)
                .font(.inter(.subheadline, weight: .semibold))
                .multilineTextAlignment(.center)
                .padding(.top, Tokens.Spacing.s)
            if let description {
                Text(description)
                    .font(.inter(.subheadline))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                    .multilineTextAlignment(.center)
            }
            if let action, let onAction {
                Button(action: onAction) {
                    Label(action, image: "lucide-plus").font(.inter(.subheadline, weight: .medium))
                }
                .buttonStyle(.prominent)
                .padding(.top, Tokens.Spacing.m)
                .tagged(actionTag)
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, Tokens.Spacing.xl)
        .padding(.vertical, 48)
    }
}

/// The colour of a status's chip (`Statuses.tone`, the platform's tones).
func statusColor(_ status: String) -> Color {
    Tones.of(Statuses.tone(status))
}

/// A status as the platform's coloured chip.
struct StatusPill: View {
    let status: String

    init(_ status: String) {
        self.status = status
    }

    var body: some View {
        StatusBadge(statusLabel(status), color: statusColor(status))
    }
}

/// A status in words; an unknown one made readable.
func statusLabel(_ status: String) -> String {
    switch status {
    case "draft": return BooksStrings.statusDraft
    case "finalized": return BooksStrings.statusFinalized
    case "sent": return BooksStrings.statusSent
    case "viewed": return BooksStrings.statusViewed
    case "partially_paid", "partial": return BooksStrings.statusPartiallyPaid
    case "paid": return BooksStrings.statusPaid
    case "overdue": return BooksStrings.statusOverdue
    case "cancelled": return BooksStrings.statusCancelled
    case "uncollectible": return BooksStrings.statusUncollectible
    case "pending": return BooksStrings.statusPending
    case "approved": return BooksStrings.statusApproved
    case "rejected": return BooksStrings.statusRejected
    case "submitted": return BooksStrings.statusSubmitted
    case "accepted": return BooksStrings.statusAccepted
    case "calculated": return BooksStrings.statusCalculated
    case "reviewed": return BooksStrings.statusReviewed
    case "filed": return BooksStrings.statusFiled
    default: return status.replacingOccurrences(of: "_", with: " ").capitalizedFirst
    }
}

/// A notice in the flow of a screen, as the platform's `InfoBanner`: `info`, `success`, `warning` or `error`.
struct Banner: View {
    let text: String
    var tone: String = "info"
    var title: String?
    var onClose: (() -> Void)?

    init(_ text: String, tone: String = "info", title: String? = nil, onClose: (() -> Void)? = nil) {
        self.text = text
        self.tone = tone
        self.title = title
        self.onClose = onClose
    }

    /// Border, fill, text and icon: the `InfoBanner` variant's colours.
    private var colors: (border: Color, fill: Color, text: Color, icon: Color) {
        switch tone {
        case "success":
            return (Color(dayHex: 0xBBF7D0, nightHex: 0x14532D), Color(dayHex: 0xF0FDF4, nightHex: 0x052E16), Color(dayHex: 0x14532D, nightHex: 0xDCFCE7), Color(dayHex: 0x16A34A, nightHex: 0x4ADE80))
        case "warning":
            return (Color(dayHex: 0xFEF08A, nightHex: 0x713F12), Color(dayHex: 0xFEFCE8, nightHex: 0x422006), Color(dayHex: 0x713F12, nightHex: 0xFEF9C3), Color(dayHex: 0xCA8A04, nightHex: 0xFACC15))
        case "error":
            let danger = Tokens.Status.danger
            return (danger.opacity(0.4), danger.opacity(0.1), danger, danger)
        default:
            return (Color(dayHex: 0xBFDBFE, nightHex: 0x1E3A8A), Color(dayHex: 0xEFF6FF, nightHex: 0x172554), Color(dayHex: 0x1E3A8A, nightHex: 0xDBEAFE), Color(dayHex: 0x2563EB, nightHex: 0x60A5FA))
        }
    }

    private var icon: String {
        switch tone {
        case "success": return "lucide-circle-check"
        case "warning", "error": return "lucide-triangle-alert"
        default: return "lucide-info"
        }
    }

    var body: some View {
        let palette = colors
        HStack(alignment: .top, spacing: Tokens.Spacing.m) {
            LucideIcon(name: icon)
                .foregroundStyle(palette.icon)
                .padding(.top, 2)
            VStack(alignment: .leading, spacing: 2) {
                if let title {
                    Text(title).font(.inter(.subheadline, weight: .semibold))
                }
                Text(text).font(.inter(.subheadline))
            }
            .foregroundStyle(palette.text)
            .frame(maxWidth: .infinity, alignment: .leading)
            if let onClose {
                Button(action: onClose) {
                    LucideIcon(name: "lucide-x").frame(width: 28, height: 28).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .foregroundStyle(palette.text)
                .accessibilityLabel(CoreStrings.commonClose)
            }
        }
        .padding(.horizontal, Tokens.Spacing.l)
        .padding(.vertical, Tokens.Spacing.m)
        .background(palette.fill, in: RoundedRectangle(cornerRadius: Tokens.Radius.large))
        .overlay(RoundedRectangle(cornerRadius: Tokens.Radius.large).strokeBorder(palette.border, lineWidth: 1))
        .padding(.horizontal, Tokens.Spacing.l)
        .padding(.vertical, Tokens.Spacing.xs)
    }
}

/// The label over a group of menu rows: the platform sidebar's group label, small, medium and muted.
struct GroupLabel: View {
    let text: String

    init(_ text: String) {
        self.text = text
    }

    var body: some View {
        Text(text)
            .font(.inter(.caption, weight: .medium))
            .foregroundStyle(Tokens.Palette.mutedForeground)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, Tokens.Spacing.l)
            .padding(.top, Tokens.Spacing.l)
            .padding(.bottom, Tokens.Spacing.s)
    }
}

/// A line of explanation under a field or a section.
struct HintText: View {
    let text: String

    init(_ text: String) {
        self.text = text
    }

    var body: some View {
        Text(text)
            .font(.inter(size: 13))
            .foregroundStyle(Tokens.Palette.mutedForeground)
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// Shown instead of a screen the company's country doesn't have (Android `FeatureUnavailable`).
struct FeatureUnavailableView: View {
    var body: some View {
        BooksEmptyState(
            icon: "lucide-lock",
            title: BooksStrings.commonNotAvailableTitle,
            description: BooksStrings.commonNotAvailableDescription
        )
        .frame(maxHeight: .infinity)
        .groupedBackground()
        .navigationTitle(BooksStrings.commonNotAvailableTitle)
        .navigationBarTitleDisplayMode(.inline)
    }
}

// MARK: - Loading

/// A screen's data: loaded once, refreshed by pull, realtime or after an
/// action; a failed refresh keeps what was shown (Android `Loaded`). Keep it in
/// `@State private var loaded = Loaded<T>()` and show it with `LoadedContent`.
@MainActor
@Observable
final class Loaded<T> {
    private(set) var data: T?
    private(set) var error: Error?
    private(set) var loading = true
    private(set) var refreshing = false

    @ObservationIgnored var fetch: (() async throws -> T)?
    @ObservationIgnored private var key: AnyHashable?

    init() {}

    /// Load with `fetch` for `key`. A different key starts over (a spinner, not the old data).
    func use(key: AnyHashable, fetch: @escaping () async throws -> T) {
        if self.key != key {
            if self.key != nil {
                data = nil
                error = nil
                loading = true
            }
            self.key = key
        }
        self.fetch = fetch
    }

    func load() async {
        guard let fetch else { return }
        do {
            let value = try await fetch()
            data = value
            error = nil
        } catch {
            // A screen that went away cancels its load; that isn't a failure to show.
            if !Task.isCancelled { self.error = error }
        }
        loading = false
        refreshing = false
    }

    /// Pull to refresh: keeps what is shown while loading.
    func refresh() async {
        refreshing = true
        await load()
    }

    /// After a failed first load.
    func retry() async {
        loading = true
        await load()
    }

    /// Change what is shown without a round trip (an item just handled).
    func update(_ change: (T) -> T) {
        if let data { self.data = change(data) }
    }
}

/// Loading, the error with a retry, or the content with pull to refresh. The
/// content should be a `List` or `ScrollView` for the pull to work.
///
/// ```swift
/// LoadedContent(loaded, loadError: BooksStrings.bankLoadError) {
///     try await books.store.bankAccounts()
/// } content: { accounts in
///     List(accounts) { … }
/// }
/// .realtimeRefresh(books.env, topics: BooksTopics.banking) { await loaded.load() }
/// ```
struct LoadedContent<T, Content: View>: View {
    let loaded: Loaded<T>
    let loadError: String
    let id: AnyHashable
    let fetch: () async throws -> T
    let content: (T) -> Content

    /// `id`: what the data depends on (a search, a period); a change loads again from scratch.
    init(
        _ loaded: Loaded<T>,
        loadError: String,
        id: AnyHashable = AnyHashable(0),
        fetch: @escaping () async throws -> T,
        @ViewBuilder content: @escaping (T) -> Content
    ) {
        self.loaded = loaded
        self.loadError = loadError
        self.id = id
        self.fetch = fetch
        self.content = content
    }

    var body: some View {
        Group {
            if let data = loaded.data {
                content(data)
            } else if loaded.loading {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity).groupedBackground()
            } else {
                VStack(spacing: 0) {
                    Banner(loadError, tone: "error")
                    LoadErrorView(error: apiError(loaded.error)) { await loaded.retry() }
                }
                .frame(maxHeight: .infinity, alignment: .top)
            }
        }
        .refreshable { await loaded.refresh() }
        .task(id: id) {
            loaded.use(key: id, fetch: fetch)
            await loaded.load()
        }
    }
}

/// A searchable, filterable list that loads page by page (Android `PagedList`).
/// Keep it in `@State`, set `fetch` before the first `load`, and call
/// `loadMore` when the last row appears.
@MainActor
@Observable
final class PagedList<T> {
    private(set) var items: [T] = []
    private(set) var loading = true
    private(set) var refreshing = false
    private(set) var loadingMore = false
    private(set) var hasMore = false
    private(set) var error: Error?

    /// `(page, search, status)` → a page, 1-based.
    @ObservationIgnored var fetch: ((Int, String?, String?) async throws -> Page<T>)?
    @ObservationIgnored private var page = 1
    /// Counts the first pages asked for: a next page of an earlier list isn't added to this one.
    @ObservationIgnored private var run = 0
    /// What `items` were asked with, `(search, status)`.
    @ObservationIgnored private var shown: (String?, String?)?

    init(fetch: ((Int, String?, String?) async throws -> Page<T>)? = nil) {
        self.fetch = fetch
    }

    /// The first page, and on until one holds an item that is `wanted`: a filter
    /// the server doesn't know can have its first match pages down.
    func load(search: String?, status: String?, refresh: Bool = false, wanted: (T) -> Bool = { _ in true }) async {
        guard let fetch else { return }
        run += 1
        let run = run
        if refresh { refreshing = true }
        do {
            let result = try await fetch(1, search, status)
            guard run == self.run else { return }
            loadingMore = false
            items = result.items
            hasMore = result.hasMore
            page = 1
            shown = (search, status)
            error = nil
        } catch {
            guard run == self.run else { return }
            // The look for a match this one took over from is off, and pages of
            // another filter don't go under the items that stay.
            loadingMore = false
            if let shown, shown != (search, status) { hasMore = false }
            if !Task.isCancelled { self.error = error }
            loading = false
            refreshing = false
            return
        }
        loading = false
        refreshing = false
        if !items.contains(where: wanted) { await loadMore(search: search, status: status, wanted: wanted) }
    }

    /// The next page, and on until one holds an item that is `wanted`.
    func loadMore(search: String?, status: String?, wanted: (T) -> Bool = { _ in true }) async {
        guard let fetch, hasMore, !loadingMore, !loading else { return }
        let run = run
        loadingMore = true
        var found = false
        while !found, hasMore {
            let result = try? await fetch(page + 1, search, status)
            guard run == self.run else { return }
            guard let result else { break }
            items += result.items
            hasMore = result.hasMore
            page += 1
            found = result.items.contains(where: wanted)
        }
        loadingMore = false
    }
}
