import SwiftUI
import UIKit
import WeldUI

// The web platform's building blocks that WeldPass needs and WeldUI doesn't
// have yet: its colours, the list's group header, the empty state and the
// neutral badge. Candidates for WeldUI.

/// Tailwind colours the platform's WeldPass code uses by name.
enum PassColors {
    /// `text-emerald-500`: the copy button's check.
    static let copied = rgb(0x10B981)

    /// The tiles in the lists: a note, a card and the personal vault (WeldPass's own colour).
    static let note = rgb(0xF59E0B)
    static let card = rgb(0x3B82F6)
    static let brand = rgb(0x4F46E5)

    /// The main button in glass. Glass lets a tenth of what is behind it through, which turns
    /// the palette's near-black grey, so by day it is black. By night it is the palette's blue.
    static let primaryGlass = dynamic(light: 0x000000, dark: 0x266DF0)

    /// Digits and symbols in a generated password.
    static let digit = dynamic(light: 0x2563EB, dark: 0x709FF5)
    static let symbol = dynamic(light: 0xD97706, dark: 0xF5B900)

    /// `text-red-600 dark:text-red-400` and the amber and emerald pairs: the strength word.
    static let weakText = dynamic(light: 0xDC2626, dark: 0xF87171)
    static let fairText = dynamic(light: 0xD97706, dark: 0xFBBF24)
    static let strongText = dynamic(light: 0x059669, dark: 0x34D399)

    static func rgb(_ value: UInt32) -> Color {
        Color(uiColor: uiColor(value))
    }

    static func dynamic(light: UInt32, dark: UInt32) -> Color {
        Color(uiColor: UIColor { traits in uiColor(traits.userInterfaceStyle == .dark ? dark : light) })
    }

    private static func uiColor(_ value: UInt32) -> UIColor {
        UIColor(
            red: CGFloat((value >> 16) & 0xFF) / 255,
            green: CGFloat((value >> 8) & 0xFF) / 255,
            blue: CGFloat(value & 0xFF) / 255,
            alpha: 1
        )
    }
}

extension View {
    /// A list row: on the background, with a line under it from edge to edge.
    /// The last of a group has none. With its tile and the row's own 2 points
    /// it is 66 high, easy to hit with a thumb.
    func platformRow(last: Bool) -> some View {
        listRowInsets(EdgeInsets(top: 11, leading: Tokens.Spacing.l, bottom: 11, trailing: Tokens.Spacing.l))
            .listRowBackground(
                Tokens.Palette.background.overlay(alignment: .bottom) {
                    if !last { RowLine() }
                }
            )
            .listRowSeparator(.hidden)
    }

    /// A row that holds a message or a control, not an item: no separator, no inset background.
    func plainListRow() -> some View {
        listRowBackground(Tokens.Palette.background)
            .listRowSeparator(.hidden)
    }
}

/// A thin line in the border colour, as wide as what it is in: two of the
/// screen's pixels, or one where they are larger. The list's own separators
/// can't reach the screen's edges.
struct RowLine: View {
    @Environment(\.displayScale) private var displayScale

    var body: some View {
        Rectangle().fill(Tokens.Palette.border).frame(height: (displayScale > 2 ? 2 : 1) / displayScale)
    }
}

/// A group's header in a list: its name, with the vault's tile when it is one,
/// how many it holds, and a line over the full width.
struct GroupHeader: View {
    var vault: PassVault?
    let label: String
    let count: Int

    var body: some View {
        HStack(spacing: Tokens.Spacing.s) {
            if let vault { VaultMark(vault: vault, size: 22) }
            Text(label)
                .font(.inter(.callout, weight: .semibold))
                .foregroundStyle(Tokens.Palette.foreground)
                .lineLimit(1)
            Text("\(count)")
                .font(.inter(.footnote))
                .monospacedDigit()
                .foregroundStyle(Tokens.Palette.mutedForeground)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, Tokens.Spacing.l)
        .frame(height: 44)
        .background(Tokens.Palette.background)
        .overlay(alignment: .bottom) {
            RowLine()
        }
        .listRowInsets(EdgeInsets())
        .textCase(nil)
        .accessibilityElement(children: .combine)
    }
}

/// What a list shows when it has nothing: the icon in a muted rounded square,
/// a semibold title, a muted description and, maybe, the main action.
struct EmptyMessage: View {
    /// A Lucide icon in the asset catalog.
    let icon: String
    let title: String
    var description: String?
    var action: (label: String, id: String, run: () -> Void)?
    /// "Add item" with its menu, in place of an action.
    var add: ((NewItem) -> Void)?

    var body: some View {
        VStack(spacing: 0) {
            LucideIcon(name: icon, size: 22)
                .foregroundStyle(Tokens.Palette.mutedForeground)
                .frame(width: 48, height: 48)
                .background(Tokens.Palette.muted, in: RoundedRectangle(cornerRadius: Tokens.Radius.large))
            Text(title)
                .font(.inter(size: 15, weight: .semibold))
                .foregroundStyle(Tokens.Palette.foreground)
                .multilineTextAlignment(.center)
                .padding(.top, Tokens.Spacing.l)
            if let description {
                Text(description)
                    .font(.inter(.subheadline))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: 320)
                    .padding(.top, 6)
            }
            if let action {
                Button(action.label, action: action.run)
                    .buttonStyle(.prominent)
                    .padding(.top, Tokens.Spacing.l)
                    .accessibilityIdentifier(action.id)
            }
            if let add {
                AddItemMenu(id: "empty-add-item", add: add) { Text(PassStrings.itemsAdd) }
                    .menuStyle(.button)
                    .buttonStyle(.prominent)
                    .padding(.top, Tokens.Spacing.l)
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, Tokens.Spacing.xl)
        .padding(.vertical, 48)
    }
}

/// A neutral badge: the platform's `secondary` variant.
struct NeutralBadge: View {
    let text: String

    init(_ text: String) {
        self.text = text
    }

    var body: some View {
        StatusBadge(text, color: Tokens.Palette.mutedForeground)
    }
}
