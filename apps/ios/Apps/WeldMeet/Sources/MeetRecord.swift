import SwiftUI
import WeldUI

// A record's page as WeldCRM draws a company or a person (`RecordView.swift`
// there, after the platform's object panel): the avatar and name beside the
// back button, one glass ⋮, the panel's tabs with their icons pinned under the
// bar, and the Details tab as property rows.

/// A Lucide icon from the asset catalog, sized like an SF Symbol in the same
/// font: an invisible symbol holds the size and the drawing fills it.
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
                    .renderingMode(.template)
                    .resizable()
                    .scaledToFit()
            }
    }
}

/// One of the page's tabs: its key, words, Lucide icon and a count.
struct RecordTab: Identifiable, Hashable {
    let key: String
    let label: String
    let icon: String
    var count: Int?

    var id: String { key }
}

/// The panel's tabs: a 16-point icon and 14-point medium words, the open tab
/// in the foreground over a 2-point underline, the others muted, a count chip
/// where the tab has one. As many as fit show; the rest go under "+N more",
/// which names the open tab when it's one of them. Tags `tab-<key>`, the menu
/// `tab-more`.
struct RecordTabs: View {
    let tabs: [RecordTab]
    let active: String
    let onChange: (String) -> Void

    var body: some View {
        ViewThatFits(in: .horizontal) {
            ForEach(Array(stride(from: tabs.count, through: 1, by: -1)), id: \.self) { shown in
                row(shown: shown)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Tokens.Palette.border).frame(height: 1)
        }
        .sensoryFeedback(.selection, trigger: active)
    }

    private func row(shown: Int) -> some View {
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
            if shown < tabs.count {
                more(Array(tabs.dropFirst(shown)))
            }
        }
        .fixedSize(horizontal: true, vertical: false)
        .padding(.horizontal, Tokens.Spacing.l)
    }

    private func more(_ rest: [RecordTab]) -> some View {
        let open = rest.first { $0.key == active }
        return Menu {
            Picker(selection: Binding(get: { active }, set: { onChange($0) })) {
                ForEach(rest) { tab in
                    Label(tab.count.map { "\(tab.label) (\($0))" } ?? tab.label, image: tab.icon).tag(tab.key)
                }
            } label: {
                EmptyView()
            }
            .pickerStyle(.inline)
        } label: {
            Group {
                if let open {
                    HStack(spacing: 6) {
                        LucideIcon(open.icon)
                            .font(.system(size: 16))
                            .accessibilityHidden(true)
                        Text(open.label)
                            .font(.inter(size: 14, weight: .medium))
                            .lineLimit(1)
                        if let count = open.count {
                            RecordTabCount(count: count)
                        }
                        if rest.count > 1 {
                            Text("+\(rest.count - 1)")
                                .font(.inter(size: 12))
                                .foregroundStyle(Tokens.Palette.mutedForeground)
                        }
                    }
                    .foregroundStyle(Tokens.Palette.foreground)
                } else {
                    Text(MeetStrings.meetingMoreCount(count: rest.count))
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
        .accessibilityLabel(MeetStrings.meetingMoreTabs)
        .accessibilityIdentifier("tab-more")
    }
}

/// One tab: icon, words and count, underlined while open.
private struct RecordTabLabel: View {
    let tab: RecordTab
    let on: Bool

    var body: some View {
        HStack(spacing: 6) {
            LucideIcon(tab.icon)
                .font(.system(size: 16))
                .accessibilityHidden(true)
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

/// The tabs as the list's pinned section header.
extension View {
    /// The record's tabs above its list, the page's colour filling everything
    /// from the top of the screen down to them: what scrolls by never shows
    /// behind the header's glass buttons.
    @ViewBuilder
    func recordTabsOnTop(_ tabs: RecordTabs) -> some View {
        let bar = safeAreaInset(edge: .top, spacing: 0) {
            RecordTabsHeader(tabs: tabs)
                .background {
                    Tokens.Palette.background
                        .ignoresSafeArea(edges: .top)
                        .allowsHitTesting(false)
                }
        }
        if #available(iOS 26.0, *) {
            bar.scrollEdgeEffectHidden(true, for: .top)
        } else {
            bar
        }
    }
}

struct RecordTabsHeader: View {
    let tabs: RecordTabs

    var body: some View {
        tabs
            .frame(maxWidth: .infinity)
            .background(Tokens.Palette.background)
            .listRowInsets(EdgeInsets())
            .textCase(nil)
    }
}

/// One row of the Details tab: `[icon label | value]`, 132 points for the
/// label (WeldCRM's 120, and room for "Deelnamecode"), at least 32 high. With `onTap` the whole row is the button.
struct PropertyRow<Value: View>: View {
    let icon: String
    let label: String
    let tag: String
    var onTap: (() -> Void)?
    @ViewBuilder let value: () -> Value

    var body: some View {
        if let onTap {
            Button(action: onTap) { content }
                .buttonStyle(PropertyRowStyle())
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier(tag)
        } else {
            content
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier(tag)
        }
    }

    private var content: some View {
        HStack(alignment: .center, spacing: 8) {
            HStack(spacing: 8) {
                LucideIcon(icon)
                    .font(.system(size: 16))
                    .frame(width: 16, height: 16)
                Text(label)
                    .font(.inter(size: 14))
                    .lineLimit(1)
            }
            .foregroundStyle(Tokens.Palette.mutedForeground)
            .frame(width: 132, alignment: .leading)
            value()
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .frame(minHeight: 32)
        .contentShape(Rectangle())
    }
}

/// The row lights up under the finger, like the platform's hover box.
struct PropertyRowStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .padding(.horizontal, 8)
            .background(
                RoundedRectangle(cornerRadius: 9, style: .continuous)
                    .fill(configuration.isPressed ? Tokens.Palette.muted : Color.clear)
            )
            .padding(.horizontal, -8)
    }
}

/// The grid's avatar: the house's rounded square, a hairline border and the
/// record's letters on the muted fill.
struct RecordAvatar: View {
    let initials: String
    var size: CGFloat = 22
    /// Points added to the corner radius (WeldChat's header avatar adds 3).
    var extraRounding: CGFloat = 0
    /// The letters' size as a share of the avatar's.
    var letterScale: CGFloat = 0.45

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: size * 0.32 + extraRounding, style: .continuous)
        Text(initials)
            .font(.inter(size: size * letterScale, weight: .medium))
            .foregroundStyle(Tokens.Palette.foreground)
            .frame(width: size, height: size)
            .background(Tokens.Palette.muted, in: shape)
            .overlay(shape.stroke(Tokens.Palette.border, lineWidth: 1))
            .accessibilityHidden(true)
    }
}

/// Gives the bar's name its own width up to `cap`, then cuts it off: the bar
/// proposes no width to a toolbar item.
struct RecordNameWidth: Layout {
    let cap: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        guard let child = subviews.first else { return .zero }
        let width = min(child.sizeThatFits(.unspecified).width, cap)
        return child.sizeThatFits(ProposedViewSize(width: width, height: nil))
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        subviews.first?.place(at: bounds.origin, proposal: ProposedViewSize(width: bounds.width, height: bounds.height))
    }
}

extension View {
    /// The header avatar's glass circle, WeldChat's `headerGlass`.
    @ViewBuilder
    func avatarGlass() -> some View {
        if #available(iOS 26.0, *) {
            glassEffect(.regular.interactive(), in: Circle())
        } else {
            background(Tokens.Palette.secondary, in: Circle())
        }
    }

    /// A list row of the page's own: full width, the page colour, a border-coloured
    /// hairline from edge to edge. The side margin is the content's own padding, so
    /// the row (and its line) starts at the screen's edge.
    func recordRow(insets: EdgeInsets = recordRowInsets) -> some View {
        padding(.leading, insets.leading)
            .padding(.trailing, insets.trailing)
            .listRowInsets(EdgeInsets(top: insets.top, leading: 0, bottom: insets.bottom, trailing: 0))
            .listRowBackground(Tokens.Palette.background)
            .listRowSeparatorTint(Tokens.Palette.border)
            .alignmentGuide(.listRowSeparatorLeading) { _ in 0 }
            .alignmentGuide(.listRowSeparatorTrailing) { $0[.trailing] }
    }
}

/// The insets of a full-width list row: the page's side margin.
let recordRowInsets = EdgeInsets(top: Tokens.Spacing.m, leading: Tokens.Spacing.l, bottom: Tokens.Spacing.m, trailing: Tokens.Spacing.l)
