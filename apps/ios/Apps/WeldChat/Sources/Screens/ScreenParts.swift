import SwiftUI
import WeldCore
import WeldUI

/// A search box: the glass, the text, and a clear button while it holds text.
struct ChatSearchField: View {
    let placeholder: String
    @Binding var text: String
    var identifier: String
    var focus: FocusState<Bool>.Binding?

    var body: some View {
        HStack(spacing: Tokens.Spacing.s) {
            Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
            field
            if !text.isEmpty {
                Button {
                    text = ""
                } label: {
                    Image(systemName: "xmark.circle.fill").foregroundStyle(.secondary)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(CoreStrings.commonClose)
            }
        }
        .padding(.horizontal, Tokens.Spacing.m)
        .padding(.vertical, 9)
        .background(Tokens.Palette.muted, in: RoundedRectangle(cornerRadius: Tokens.Radius.medium))
    }

    @ViewBuilder
    private var field: some View {
        if let focus {
            TextField(placeholder, text: $text)
                .focused(focus)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.search)
                .accessibilityIdentifier(identifier)
        } else {
            TextField(placeholder, text: $text)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.search)
                .accessibilityIdentifier(identifier)
        }
    }
}

/// A person to pick: the avatar, the name (and e-mail), a tick when picked.
struct PickPersonRow: View {
    let name: String
    var email: String?
    var picture: String?
    let selected: Bool

    var body: some View {
        HStack(spacing: Tokens.Spacing.m) {
            ChatAvatar(name: name, url: picture, size: 36)
            VStack(alignment: .leading, spacing: 1) {
                Text(name).lineLimit(1).foregroundStyle(Color.primary)
                if let email, !email.isEmpty, email != name {
                    Text(email).font(.inter(.caption)).foregroundStyle(.secondary).lineLimit(1)
                }
            }
            Spacer(minLength: 0)
            Image(systemName: selected ? "checkmark.circle.fill" : "circle")
                .font(.inter(.title3))
                .foregroundStyle(selected ? Tokens.Palette.primary : Color.secondary)
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

/// A row of chips that scrolls sideways.
struct ChipRow<Item: Identifiable & Hashable>: View {
    let items: [Item]
    let selected: Item
    let title: (Item) -> String
    var symbol: (Item) -> String? = { _ in nil }
    let identifier: (Item) -> String
    let onSelect: (Item) -> Void

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Tokens.Spacing.s) {
                ForEach(items) { item in
                    FilterChip(title: title(item), selected: item == selected, symbol: symbol(item)) {
                        onSelect(item)
                    }
                    .accessibilityIdentifier(identifier(item))
                }
            }
            .padding(.vertical, 2)
        }
    }
}

/// WeldMail's quick filter, in Liquid Glass: a glass capsule with a Lucide
/// icon and semibold text, black glass while on (white in dark mode); the
/// red count after the text when there is one.
struct QuickFilter: View {
    let title: String
    /// A Lucide icon in the asset catalog, such as `lucide-users`.
    let icon: String
    let selected: Bool
    var count = 0
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 8) {
                Image(icon)
                    .renderingMode(.template)
                    .resizable()
                    .scaledToFit()
                    .frame(width: 17, height: 17)
                Text(title)
                    .font(.inter(size: 14.5, weight: .semibold))
                    .lineLimit(1)
                CountBadge(count: count)
            }
            .foregroundStyle(selected ? Tokens.Palette.background : Tokens.Palette.foreground.opacity(0.8))
            .padding(.leading, 14)
            .padding(.trailing, 15)
            .frame(height: 34)
            .contentShape(Capsule())
            .quickFilterGlass(selected: selected)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

extension View {
    /// A bar under the header that the list scrolls beneath, as WeldMail's
    /// quick filters. On iOS 26 and later the header and the bar stand on
    /// the page's colour, which fades out over the 16pt under the chips:
    /// a row fades away before it reaches them, rather than showing half
    /// faded behind the glass (the system's soft edge is too thin for
    /// that). Before iOS 26 the bar is opaque.
    @ViewBuilder
    func filterBar<Bar: View>(@ViewBuilder _ bar: () -> Bar) -> some View {
        if #available(iOS 26.0, *) {
            safeAreaBar(edge: .top, spacing: 0) {
                barStack(bar)
                    .padding(.bottom, Tokens.Spacing.s)
                    .background {
                        VStack(spacing: 0) {
                            Tokens.Palette.background
                            LinearGradient(
                                colors: [Tokens.Palette.background, Tokens.Palette.background.opacity(0)],
                                startPoint: .top,
                                endPoint: .bottom
                            )
                            .frame(height: Tokens.Spacing.l)
                        }
                        .ignoresSafeArea(edges: .top)
                        .allowsHitTesting(false)
                    }
            }
            .scrollEdgeEffectHidden(true, for: .top)
        } else {
            safeAreaInset(edge: .top, spacing: 0) { barStack(bar).background(Tokens.Palette.background) }
        }
    }

    /// The bar with the chips' top margin as a view of its own above it. The
    /// bar's scroll view must not touch the header: if it does, SwiftUI can
    /// give it the header's height as a top inset (and does, whenever the row
    /// is made after the screen has settled), which draws the chips that far
    /// down, over the list's rows, while they still answer to touches in
    /// their own place.
    private func barStack<Bar: View>(_ bar: () -> Bar) -> some View {
        VStack(spacing: 0) {
            Color.clear.frame(height: Tokens.Spacing.s)
            bar()
        }
    }
}

private extension View {
    /// Liquid Glass on iOS 26 and later, tinted black while on; a flat capsule before that.
    @ViewBuilder
    func quickFilterGlass(selected: Bool) -> some View {
        if #available(iOS 26.0, *) {
            glassEffect(selected ? .regular.tint(Tokens.Palette.foreground).interactive() : .regular.interactive(), in: Capsule())
        } else {
            background(selected ? Tokens.Palette.foreground : Tokens.Palette.secondary, in: Capsule())
        }
    }
}

/// An inline message under a form: what went wrong, in red.
struct InlineError: View {
    let text: String

    var body: some View {
        Text(text)
            .font(.inter(.footnote))
            .foregroundStyle(Tokens.Status.danger)
            .accessibilityIdentifier("inline-error")
    }
}
