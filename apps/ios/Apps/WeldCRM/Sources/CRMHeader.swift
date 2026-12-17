import SwiftUI
import UIKit
import WeldCore
import WeldUI

// The header WeldMail, WeldChat and WeldDesk have: round glass buttons in the
// toolbar (+ on the left; the filter, search and the signed-in person's avatar
// on the right, each in its own glass), glass chips floating under it, and on
// a tab's search screen the field in the header's glass beside the back button.

/// The + in a tab's header.
struct CRMHeaderAdd {
    let label: String
    let tag: String
    let action: () -> Void
}

extension View {
    /// A tab's header: + on the left; the filter menu (blue while it is off its
    /// default), search and the signed-in person's avatar on the right, each
    /// in the toolbar's own glass. On the tab's search screen (`searching`), the
    /// search field in the header instead.
    func crmHeader<Filter: View>(
        tab: CRMTab,
        searching: Bool,
        query: Binding<String>,
        placeholder: String,
        nav: CRMNav,
        filterActive: Bool = false,
        add: CRMHeaderAdd? = nil,
        @ViewBuilder filter: () -> Filter
    ) -> some View {
        modifier(CRMHeader(
            tab: tab,
            searching: searching,
            query: query,
            placeholder: placeholder,
            nav: nav,
            filterActive: filterActive,
            add: add,
            filter: filter()
        ))
    }

    /// A tab's header without a filter.
    func crmHeader(
        tab: CRMTab,
        searching: Bool,
        query: Binding<String>,
        placeholder: String,
        nav: CRMNav,
        add: CRMHeaderAdd? = nil
    ) -> some View {
        modifier(CRMHeader<EmptyView>(
            tab: tab,
            searching: searching,
            query: query,
            placeholder: placeholder,
            nav: nav,
            filterActive: false,
            add: add,
            filter: nil
        ))
    }

    /// What the screen shows, under its title (iOS 26 and later): the list or
    /// pipeline the filter picked.
    @ViewBuilder
    func crmSubtitle(_ text: String?) -> some View {
        if #available(iOS 26.0, *), let text, !text.isEmpty {
            navigationSubtitle(text)
        } else {
            self
        }
    }

    /// A bar under the header that the list scrolls beneath: on iOS 26 and
    /// later it joins the header's scroll edge effect, before that it is opaque.
    @ViewBuilder
    func topBar<Bar: View>(@ViewBuilder _ bar: () -> Bar) -> some View {
        if #available(iOS 26.0, *) {
            safeAreaBar(edge: .top, spacing: 0, content: bar)
        } else {
            safeAreaInset(edge: .top, spacing: 0) { bar().background(Tokens.Palette.background) }
        }
    }
}

private struct CRMHeader<Filter: View>: ViewModifier {
    let tab: CRMTab
    let searching: Bool
    let query: Binding<String>
    let placeholder: String
    let nav: CRMNav
    let filterActive: Bool
    let add: CRMHeaderAdd?
    let filter: Filter?

    @State private var width: CGFloat = 0
    @Environment(\.crmAccount) private var account

    func body(content: Content) -> some View {
        content
            .toolbar {
                if searching {
                    // The field takes the title's place, beside the back button: wider
                    // than the middle, so the bar lays it out up to the right edge.
                    ToolbarItem(placement: .principal) {
                        CRMSearchField(text: query, placeholder: placeholder)
                            .frame(width: max(width - 88, 160))
                    }
                } else {
                    // Add on the left; filter, search and the avatar on the right,
                    // each in its own glass circle.
                    if let add {
                        ToolbarItem(placement: .topBarLeading) {
                            Button(action: add.action) {
                                Image("lucide-plus")
                            }
                            .accessibilityLabel(add.label)
                            .tagged(add.tag)
                        }
                    }
                    if let filter {
                        ToolbarItem(placement: .topBarTrailing) {
                            Menu {
                                filter
                            } label: {
                                Image("lucide-list-filter")
                                    .renderingMode(.template)
                                    .foregroundStyle(filterActive ? Tokens.Palette.link : Tokens.Palette.foreground)
                            }
                            .accessibilityLabel(CRMStrings.commonFilter)
                            .tagged("header-filter")
                        }
                        CRMToolbarGap()
                    }
                    ToolbarItem(placement: .topBarTrailing) {
                        Button {
                            nav.open(.search(tab))
                        } label: {
                            Image("lucide-search")
                        }
                        .accessibilityLabel(CoreStrings.commonSearch)
                        .tagged("header-search")
                    }
                    if let account {
                        CRMToolbarGap()
                        ToolbarItem(placement: .topBarTrailing) {
                            CRMAvatarMenu(account: account, nav: nav)
                        }
                    }
                }
            }
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
    }
}

/// Keeps the header's trailing buttons in their own glass circles on iOS 26
/// and later, rather than one capsule.
struct CRMToolbarGap: ToolbarContent {
    var body: some ToolbarContent {
        if #available(iOS 26.0, *) {
            ToolbarSpacer(.fixed, placement: .topBarTrailing)
        }
    }
}

// MARK: - Filter menus

/// An option in a header's filter menu, ticked with Lucide's check while it is on.
struct FilterOption: View {
    let title: String
    let selected: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            if selected {
                Label(title, image: "lucide-check")
            } else {
                Text(title)
            }
        }
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

// MARK: - Quick filters

/// WeldMail's quick filter, in Liquid Glass: a glass capsule with a Lucide
/// icon and semibold text, black glass while on (white in dark mode).
struct QuickFilter: View {
    let title: String
    /// A Lucide icon in the asset catalog, such as `lucide-users`.
    let icon: String
    let selected: Bool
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

/// A row of quick filters under the header, as WeldMail's.
struct QuickFilterRow<Content: View>: View {
    @ViewBuilder let content: Content

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Tokens.Spacing.s) { content }
                .padding(.horizontal, Tokens.Spacing.l)
                .padding(.vertical, Tokens.Spacing.s)
        }
        // The glass's edge and its press reach past the row.
        .scrollClipDisabled()
    }
}

// MARK: - The search field

/// The search field in the header's glass, beside the back button, as WeldMail's.
struct CRMSearchField: View {
    @Binding var text: String
    let placeholder: String

    var body: some View {
        HStack(spacing: Tokens.Spacing.s) {
            Image("lucide-search")
                .renderingMode(.template)
                .resizable()
                .frame(width: 18, height: 18)
                .foregroundStyle(Tokens.Palette.mutedForeground)
                .accessibilityHidden(true)
            TextField(placeholder, text: $text)
                .font(.inter(.subheadline))
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.search)
                .accessibilityLabel(placeholder)
                .tagged("search-input")
            if !text.isEmpty {
                Button {
                    text = ""
                } label: {
                    Image("lucide-circle-x")
                        .renderingMode(.template)
                        .resizable()
                        .frame(width: 18, height: 18)
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(CRMStrings.commonClear)
                .tagged("search-clear")
            }
        }
        .padding(.leading, 14)
        .padding(.trailing, 12)
        .frame(maxWidth: .infinity)
        // As tall as the back button beside it, in the same glass.
        .frame(height: 44)
        .fieldGlass()
        .background(FocusOnAppear())
    }
}

/// Gives the text field beside it the keyboard once it is on screen: SwiftUI's
/// focus does not reach a field in the navigation bar.
private struct FocusOnAppear: UIViewRepresentable {
    func makeUIView(context: Context) -> Probe { Probe() }
    func updateUIView(_ uiView: Probe, context: Context) {}

    final class Probe: UIView {
        private var asked = false

        override func didMoveToWindow() {
            super.didMoveToWindow()
            guard window != nil, !asked else { return }
            asked = true
            // After the push has settled: a field still sliding in refuses.
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { [weak self] in
                self?.nearestField()?.becomeFirstResponder()
            }
        }

        /// The first text field under the closest view that holds one.
        private func nearestField() -> UITextField? {
            var node = superview
            while let view = node {
                if let field = Self.field(in: view) { return field }
                node = view.superview
            }
            return nil
        }

        private static func field(in view: UIView) -> UITextField? {
            if let field = view as? UITextField { return field }
            for child in view.subviews {
                if let field = field(in: child) { return field }
            }
            return nil
        }
    }
}

// MARK: - Glass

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

    /// The search field's Liquid Glass capsule, as the header's buttons, on iOS
    /// 26 and later; a grey capsule before that. Not interactive: a field has
    /// no press to show.
    @ViewBuilder
    func fieldGlass() -> some View {
        if #available(iOS 26.0, *) {
            glassEffect(.regular, in: Capsule())
        } else {
            background(Tokens.Palette.muted, in: Capsule())
        }
    }
}
