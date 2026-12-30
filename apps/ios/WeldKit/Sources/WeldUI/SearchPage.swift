import SwiftUI
import UIKit
import WeldCore

// The icons (`lucide-search`, `lucide-x`) come from the app's own asset catalog,
// as every other icon in the apps' screens.

/// The search page an app opens from its header: the field in the header's
/// glass beside the back button, what to narrow the results to as glass chips
/// under it, and the results scrolling beneath both. The field takes the
/// keyboard once the page has slid in. Push it on the app's stack.
public struct SearchPage<Results: View, Chips: View>: View {
    @Binding private var query: String
    private let placeholder: String
    private let clearLabel: String
    private let results: Results
    private let chips: Chips
    @State private var width: CGFloat = 0

    /// - Parameters:
    ///   - clearLabel: how the field's clear button is read out.
    ///   - results: what was found, in one `List` or `ScrollView` that stays for every state,
    ///     also before a search and when nothing is found: another one in its place takes the
    ///     keyboard from the field while someone types.
    ///   - chips: a `SearchChip` per filter.
    public init(
        query: Binding<String>,
        placeholder: String,
        clearLabel: String,
        @ViewBuilder results: () -> Results,
        @ViewBuilder chips: () -> Chips
    ) {
        _query = query
        self.placeholder = placeholder
        self.clearLabel = clearLabel
        self.results = results()
        self.chips = chips()
    }

    public var body: some View {
        results
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .pageSurface()
            .navigationTitle(CoreStrings.commonSearch)
            .navigationBarTitleDisplayMode(.inline)
            // The field takes the title's place, beside the back button: wider
            // than the middle, so the bar lays it out up to the right edge.
            .toolbar {
                ToolbarItem(placement: .principal) {
                    SearchPageField(query: $query, placeholder: placeholder, clearLabel: clearLabel)
                        .frame(width: max(width - 88, 160))
                }
            }
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            .modifier(ChipBar(chips: chips))
    }
}

/// A filter under the search field: a glass capsule with its icon and semibold
/// text, black glass while it is on (white in dark mode).
public struct SearchChip<Icon: View>: View {
    private let title: String
    private let selected: Bool
    private let action: () -> Void
    private let icon: Icon
    @Environment(\.chipScroller) private var scroller

    public init(title: String, selected: Bool, action: @escaping () -> Void, @ViewBuilder icon: () -> Icon) {
        self.title = title
        self.selected = selected
        self.action = action
        self.icon = icon()
    }

    public var body: some View {
        Button(action: action) {
            HStack(spacing: 8) {
                icon.accessibilityHidden(true)
                Text(title)
                    .font(.inter(size: 14.5, weight: .semibold))
                    .lineLimit(1)
            }
            .foregroundStyle(selected ? Tokens.Palette.background : Tokens.Palette.foreground.opacity(0.8))
            .padding(.leading, 14)
            .padding(.trailing, 15)
            .frame(height: 34)
            .contentShape(Capsule())
            .modifier(ChipGlass(selected: selected))
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
        .id(title)
        // The chosen one is always in sight, also when the page opens with it.
        .onAppear { if selected { scroller?.scrollTo(title, anchor: .center) } }
        .onChange(of: selected) { _, on in
            if on { withAnimation(.easeOut(duration: 0.2)) { scroller?.scrollTo(title, anchor: .center) } }
        }
    }
}

private extension EnvironmentValues {
    /// Scrolls the row of chips.
    @Entry var chipScroller: ScrollViewProxy?
}

private struct SearchPageField: View {
    @Binding var query: String
    let placeholder: String
    let clearLabel: String

    var body: some View {
        HStack(spacing: Tokens.Spacing.s) {
            icon("lucide-search")
            TextField(placeholder, text: $query)
                .font(.inter(.subheadline))
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.search)
                .accessibilityIdentifier("search-field")
            if !query.isEmpty {
                Button { query = "" } label: {
                    icon("lucide-x")
                        .frame(width: 32, height: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(clearLabel)
                .accessibilityIdentifier("search-field-clear")
            }
        }
        .padding(.leading, 14)
        .padding(.trailing, query.isEmpty ? 14 : 6)
        .frame(maxWidth: .infinity)
        // As tall as the back button beside it, in the same glass.
        .frame(height: 44)
        .modifier(FieldGlass())
        .background(FocusOnAppear())
    }

    private func icon(_ name: String) -> some View {
        Image(decorative: name)
            .renderingMode(.template)
            .resizable()
            .scaledToFit()
            .frame(width: 18, height: 18)
            .foregroundStyle(Tokens.Palette.mutedForeground)
    }
}

/// The header's glass around the field; a flat grey capsule before iOS 26.
/// Not interactive: a field has no press to show.
private struct FieldGlass: ViewModifier {
    func body(content: Content) -> some View {
        if #available(iOS 26.0, *) {
            content.glassEffect(.regular, in: Capsule())
        } else {
            content.background(Tokens.Palette.muted, in: Capsule())
        }
    }
}

private struct ChipGlass: ViewModifier {
    let selected: Bool

    func body(content: Content) -> some View {
        if #available(iOS 26.0, *) {
            content.glassEffect(selected ? .regular.tint(Tokens.Palette.foreground).interactive() : .regular.interactive(), in: Capsule())
        } else {
            content.background(selected ? Tokens.Palette.foreground : Tokens.Palette.secondary, in: Capsule())
        }
    }
}

/// The chips under the header, which the results scroll beneath. The header and
/// the chips stand on the page's colour, which fades out just under them, so a
/// row is gone before it reaches the glass. Before iOS 26 the bar is opaque.
private struct ChipBar<Chips: View>: ViewModifier {
    let chips: Chips

    func body(content: Content) -> some View {
        if #available(iOS 26.0, *) {
            content
                .safeAreaBar(edge: .top, spacing: 0) {
                    row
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
            content.safeAreaInset(edge: .top, spacing: 0) { row.background(Tokens.Palette.background) }
        }
    }

    private var row: some View {
        VStack(spacing: 0) {
            // The top margin is a view of its own: a scroll view that touches the
            // header can be given the header's height as an inset, which draws
            // the chips that far down.
            Color.clear.frame(height: Tokens.Spacing.s)
            ScrollViewReader { proxy in
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: Tokens.Spacing.s) { chips }
                        .padding(.horizontal, Tokens.Spacing.l)
                        .padding(.bottom, Tokens.Spacing.s)
                        .environment(\.chipScroller, proxy)
                }
                // The glass's edge and its press reach past the row.
                .scrollClipDisabled()
            }
        }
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
