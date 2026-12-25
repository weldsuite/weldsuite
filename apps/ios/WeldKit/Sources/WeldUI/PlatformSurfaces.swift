import SwiftUI
import UIKit

// The web platform's dark theme on what iOS paints itself: the page behind a
// list, a form's cards, their lines, a sheet. Left alone those are black and
// iOS's own greys. Only dark mode changes; light keeps iOS's colours. `List`
// and `Form` do this on their own (see `Controls.swift`); a screen that draws
// its own page asks for it with `.pageSurface()`.

extension Tokens.Palette {
    /// What a control's icon and words are drawn in: the primary colour in
    /// light mode, white in dark, where the primary is the blue of filled
    /// buttons, switches and chosen dates.
    public static let ink = Color(light: 0x171717, dark: 0xFFFFFF)

    /// A link among those: the ink in light mode, the platform's link blue in dark.
    public static let inkLink = Color(light: 0x171717, dark: 0x709FF5)
}

extension Color {
    /// A platform colour in dark mode, iOS's own colour in light mode.
    public init(dark: Color, light: UIColor) {
        let night = UIColor(dark)
        self.init(uiColor: UIColor { traits in
            (traits.userInterfaceStyle == .dark ? night : light).resolvedColor(with: traits)
        })
    }
}

/// The page behind a screen, a plain list or a form (the platform's `--background`).
public struct PageSurface: ViewModifier {
    @Environment(\.colorScheme) private var scheme

    public func body(content: Content) -> some View {
        content
            .scrollContentBackground(scheme == .dark ? .hidden : .automatic)
            // The whole page, also behind a message that only fills its middle.
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            // Under the keyboard too: its rounded corners show what is behind it.
            .background { (scheme == .dark ? Tokens.Palette.background : Color.clear).ignoresSafeArea() }
    }
}

/// The rows of a list on that page, with the platform's border between them.
/// A row that sets its own background keeps it.
private struct PlatformRows: ViewModifier {
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        content
            .listRowBackground(scheme == .dark ? RowFill() : nil)
            .listRowSeparatorTint(scheme == .dark ? Tokens.Palette.border : nil)
    }
}

/// A row's colour: the page's own in a plain list, the platform's card where
/// iOS insets the rows as one. A row with its own background loses the shade
/// iOS gives it while it is pressed, so a card row turns to the platform's
/// `--accent` itself.
private struct RowFill: UIViewRepresentable {
    func makeUIView(context: Context) -> Fill { Fill() }
    func updateUIView(_ view: Fill, context: Context) {}

    final class Fill: UIView {
        private weak var cell: UICollectionViewCell?
        private weak var list: UICollectionView?
        private var watching: NSKeyValueObservation?

        override func didMoveToWindow() {
            super.didMoveToWindow()
            watching = nil
            cell = enclosing()
            list = enclosing()
            guard window != nil else { return }
            watching = cell?.observe(\.isHighlighted) { [weak self] _, _ in
                MainActor.assumeIsolated { self?.paint() }
            }
            paint()
        }

        override func layoutSubviews() {
            super.layoutSubviews()
            paint()
        }

        private func paint() {
            guard let cell, let list else { return }
            let isCard = cell.frame.width < list.bounds.width - 1
            let color = !isCard ? Tokens.Palette.background : cell.isHighlighted ? Tokens.Palette.accent : Tokens.Palette.card
            backgroundColor = UIColor(color)
        }

        private func enclosing<V: UIView>() -> V? {
            var view = superview
            while let current = view {
                if let match = current as? V { return match }
                view = current.superview
            }
            return nil
        }
    }
}

/// The platform's muted grey in dark mode, iOS's own level in light mode:
/// `.foregroundStyle(.quiet)` and `.foregroundStyle(.faint)`.
public struct QuietStyle: ShapeStyle {
    let level: HierarchicalShapeStyle
    let dark: Color

    public func resolve(in environment: EnvironmentValues) -> AnyShapeStyle {
        environment.colorScheme == .dark ? AnyShapeStyle(dark) : AnyShapeStyle(level)
    }
}

extension ShapeStyle where Self == QuietStyle {
    /// Secondary words and icons (the platform's `--muted-foreground`).
    public static var quiet: QuietStyle { QuietStyle(level: .secondary, dark: Tokens.Palette.mutedForeground) }
    /// A step quieter still.
    public static var faint: QuietStyle { QuietStyle(level: .tertiary, dark: Tokens.Palette.mutedForeground.opacity(0.6)) }
}

extension Color {
    /// `.quiet` where a colour is asked for.
    public static let quiet = Color(dark: Tokens.Palette.mutedForeground, light: UIColor(Color.secondary))
}

/// The colours of the controls below: icons and words in the ink, switches in
/// the primary colour, the value of a `LabeledContent` in the quiet grey. A
/// text colour set here instead would also paint red and coloured buttons.
struct PlatformInk: ViewModifier {
    func body(content: Content) -> some View {
        content
            .tint(Tokens.Palette.ink)
            .toggleStyle(SwitchToggleStyle(tint: Tokens.Palette.primary))
            .labeledContentStyle(QuietValue())
    }
}

private struct QuietValue: LabeledContentStyle {
    func makeBody(configuration: Configuration) -> some View {
        LabeledContent {
            configuration.content.quietText()
        } label: {
            configuration.label
        }
    }
}

/// A form's section with its heading and explanation in the platform's grey.
public struct WeldSection<Header: View, Content: View, Footer: View>: View {
    private let header: Header
    private let content: Content
    private let footer: Footer

    public init(@ViewBuilder content: () -> Content, @ViewBuilder header: () -> Header, @ViewBuilder footer: () -> Footer) {
        self.content = content()
        self.header = header()
        self.footer = footer()
    }

    // A section without a heading must not have an empty one: a plain list
    // keeps room for it.
    public var body: some View {
        if Header.self == EmptyView.self, Footer.self == EmptyView.self {
            SwiftUI.Section { content }
        } else if Header.self == EmptyView.self {
            SwiftUI.Section { content } footer: { footer.quietText() }
        } else if Footer.self == EmptyView.self {
            SwiftUI.Section { content } header: { header.quietText() }
        } else {
            SwiftUI.Section { content } header: { header.quietText() } footer: { footer.quietText() }
        }
    }
}

extension WeldSection where Header == EmptyView, Footer == EmptyView {
    public init(@ViewBuilder content: () -> Content) {
        self.init(content: content, header: { EmptyView() }, footer: { EmptyView() })
    }
}

extension WeldSection where Footer == EmptyView {
    public init(@ViewBuilder content: () -> Content, @ViewBuilder header: () -> Header) {
        self.init(content: content, header: header, footer: { EmptyView() })
    }
}

extension WeldSection where Header == EmptyView {
    public init(@ViewBuilder content: () -> Content, @ViewBuilder footer: () -> Footer) {
        self.init(content: content, header: { EmptyView() }, footer: footer)
    }
}

extension WeldSection where Header == Text, Footer == EmptyView {
    public init(_ title: String, @ViewBuilder content: () -> Content) {
        self.init(content: content, header: { Text(title) }, footer: { EmptyView() })
    }
}

/// Words in one of the platform's colours in dark mode; otherwise as iOS draws them.
private struct DarkText: ViewModifier {
    let color: Color
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        if scheme == .dark {
            content.foregroundStyle(color)
        } else {
            content
        }
    }
}

extension View {
    /// The page colour behind a screen that draws its own: a `ScrollView`, a sheet.
    public func pageSurface() -> some View { modifier(PageSurface()) }

    func platformRows() -> some View { modifier(PlatformRows()) }

    /// Words in this colour in dark mode, such as the white on a blue button.
    public func darkText(_ color: Color) -> some View { modifier(DarkText(color: color)) }

    /// A form's quiet words: a section's heading or explanation, the value in a `LabeledContent`.
    func quietText() -> some View { darkText(Tokens.Palette.mutedForeground) }
}
