import SwiftUI

// SwiftUI's controls as every WeldSuite app has them: buttons, pickers and
// links with a tap to feel, lists and forms on the web platform's dark theme.
// They take the same arguments as SwiftUI's own and draw the same views.
//
// Each app gets them under SwiftUI's names from `Shared/Sources/Controls.swift`,
// so a screen writes `Button { … }` as always. The names below do the same
// for WeldUI's own screens. `SwiftUI.Button` is still the bare one.

typealias Button = WeldButton
typealias Picker = WeldPicker
typealias NavigationLink = WeldNavigationLink
typealias NavigationStack = WeldNavigationStack
typealias List = WeldList
typealias Form = WeldForm
typealias Section = WeldSection

/// SwiftUI's `Button`, with a tap to feel.
public struct WeldButton<Label: View>: View {
    private let role: ButtonRole?
    private let action: @MainActor () -> Void
    private let label: Label

    public init(role: ButtonRole?, action: @escaping @MainActor () -> Void, @ViewBuilder label: () -> Label) {
        self.role = role
        self.action = action
        self.label = label()
    }

    public init(action: @escaping @MainActor () -> Void, @ViewBuilder label: () -> Label) {
        self.init(role: nil, action: action, label: label)
    }

    public var body: some View {
        SwiftUI.Button(role: role) { Haptics.feel(action) } label: { label }
    }
}

extension WeldButton where Label == Text {
    public init(_ title: LocalizedStringKey, role: ButtonRole? = nil, action: @escaping @MainActor () -> Void) {
        self.init(role: role, action: action) { Text(title) }
    }

    @_disfavoredOverload
    public init<S: StringProtocol>(_ title: S, role: ButtonRole? = nil, action: @escaping @MainActor () -> Void) {
        self.init(role: role, action: action) { Text(title) }
    }
}

extension WeldButton where Label == SwiftUI.Label<Text, Image> {
    @_disfavoredOverload
    public init<S: StringProtocol>(_ title: S, systemImage: String, role: ButtonRole? = nil, action: @escaping @MainActor () -> Void) {
        self.init(role: role, action: action) { SwiftUI.Label(title, systemImage: systemImage) }
    }
}

/// SwiftUI's `Picker`, which ticks when the choice changes.
public struct WeldPicker<Label: View, Selection: Hashable, Content: View>: View {
    private let selection: Binding<Selection>
    private let content: Content
    private let label: Label

    public init(selection: Binding<Selection>, @ViewBuilder content: () -> Content, @ViewBuilder label: () -> Label) {
        self.selection = selection.ticking()
        self.content = content()
        self.label = label()
    }

    public var body: some View {
        SwiftUI.Picker(selection: selection) { content } label: { label }
    }
}

extension WeldPicker where Label == Text {
    public init<S: StringProtocol>(_ title: S, selection: Binding<Selection>, @ViewBuilder content: () -> Content) {
        self.init(selection: selection, content: content) { Text(title) }
    }
}

/// SwiftUI's `NavigationLink`, with a tap to feel.
public struct WeldNavigationLink<Label: View, Destination: View>: View {
    private let link: SwiftUI.NavigationLink<Label, Destination>
    @State private var isRow = true

    public init(@ViewBuilder destination: () -> Destination, @ViewBuilder label: () -> Label) {
        link = SwiftUI.NavigationLink(destination: destination, label: label)
    }

    public var body: some View {
        // A list opens the link of the row it selects. A gesture on the row
        // would keep taps on its words from the list, so there the selection
        // is what vibrates; only a link elsewhere gets the gesture.
        link
            .background { RowSelection(isRow: $isRow) }
            .simultaneousGesture(TapGesture().onEnded { Haptics.tap() }, including: isRow ? .subviews : .all)
    }
}

/// Vibrates when the list selects the row it is in; tells whether it is in one.
private struct RowSelection: UIViewRepresentable {
    @Binding var isRow: Bool

    func makeUIView(context: Context) -> Probe { Probe() }

    func updateUIView(_ view: Probe, context: Context) {
        view.found = { row in
            guard row != isRow else { return }
            Task { @MainActor in isRow = row }
        }
    }

    final class Probe: UIView {
        var found: (Bool) -> Void = { _ in }
        private var watching: NSKeyValueObservation?

        override func didMoveToWindow() {
            super.didMoveToWindow()
            watching = nil
            guard window != nil else { return }
            var view = superview
            while let current = view, !(current is UICollectionViewCell) { view = current.superview }
            let cell = view as? UICollectionViewCell
            watching = cell?.observe(\.isSelected, options: [.old, .new]) { _, change in
                guard change.oldValue == false, change.newValue == true else { return }
                MainActor.assumeIsolated { Haptics.tap() }
            }
            found(cell != nil)
        }
    }
}

extension WeldNavigationLink where Destination == Never {
    public init<Value: Hashable>(value: Value?, @ViewBuilder label: () -> Label) {
        link = SwiftUI.NavigationLink(value: value, label: label)
    }
}

extension WeldNavigationLink where Destination == Never, Label == Text {
    public init<S: StringProtocol, Value: Hashable>(_ title: S, value: Value?) {
        link = SwiftUI.NavigationLink(title, value: value)
    }
}

/// SwiftUI's `List`, on the platform's page colour in dark mode.
public struct WeldList<Content: View>: View {
    private let content: Content

    public init(@ViewBuilder content: () -> Content) {
        self.content = content()
    }

    public init<Data: RandomAccessCollection, Row: View>(_ data: Data, @ViewBuilder rowContent: @escaping (Data.Element) -> Row)
        where Data.Element: Identifiable, Content == ForEach<Data, Data.Element.ID, Row>
    {
        content = ForEach(data, content: rowContent)
    }

    public init<Data: RandomAccessCollection, ID: Hashable, Row: View>(
        _ data: Data, id: KeyPath<Data.Element, ID>, @ViewBuilder rowContent: @escaping (Data.Element) -> Row
    ) where Content == ForEach<Data, ID, Row> {
        content = ForEach(data, id: id, content: rowContent)
    }

    public var body: some View {
        SwiftUI.List { content.platformRows() }.pageSurface()
    }
}

/// SwiftUI's `Form`, with the platform's cards in dark mode.
public struct WeldForm<Content: View>: View {
    private let content: Content

    public init(@ViewBuilder content: () -> Content) {
        self.content = content()
    }

    public var body: some View {
        SwiftUI.Form { content.platformRows() }.pageSurface()
    }
}

/// The platform's filled button: its primary colour, or the one passed.
public struct ProminentButtonStyle: PrimitiveButtonStyle {
    let fill: Color
    @Environment(\.isEnabled) private var isEnabled

    public func makeBody(configuration: Configuration) -> some View {
        SwiftUI.Button(role: configuration.role, action: configuration.trigger) {
            configuration.label.darkText(isEnabled ? Tokens.Palette.primaryForeground : Tokens.Palette.mutedForeground)
        }
        .buttonStyle(.borderedProminent)
        .tint(fill)
    }
}

extension PrimitiveButtonStyle where Self == ProminentButtonStyle {
    public static var prominent: ProminentButtonStyle { ProminentButtonStyle(fill: Tokens.Palette.primary) }
    public static func prominent(_ fill: Color) -> ProminentButtonStyle { ProminentButtonStyle(fill: fill) }
}

/// The platform's secondary button: SwiftUI's `.bordered`, on the platform's
/// grey in dark mode, where a white tint would fill it far lighter.
public struct SoftButtonStyle: PrimitiveButtonStyle {
    @Environment(\.colorScheme) private var scheme
    @Environment(\.isEnabled) private var isEnabled

    public func makeBody(configuration: Configuration) -> some View {
        let button = SwiftUI.Button(role: configuration.role, action: configuration.trigger) {
            configuration.label.darkText(isEnabled ? Tokens.Palette.foreground : Tokens.Palette.mutedForeground)
        }
        .buttonStyle(.bordered)
        if scheme == .dark {
            // iOS fills it with a part of the tint: this one comes out as the platform's `--secondary`.
            button.tint(Color(light: 0x5C6878, dark: 0x5C6878))
        } else {
            button
        }
    }
}

extension PrimitiveButtonStyle where Self == SoftButtonStyle {
    public static var soft: SoftButtonStyle { SoftButtonStyle() }
}

/// SwiftUI's `NavigationStack`, whose first screen stands on the platform's
/// page. A screen it pushes asks for that itself, where the app builds it.
public struct WeldNavigationStack<Path, Root: View>: View {
    public typealias Page = ModifiedContent<Root, PageSurface>

    private let stack: SwiftUI.NavigationStack<Path, Page>

    public init(@ViewBuilder root: () -> Root) where Path == NavigationPath {
        stack = SwiftUI.NavigationStack { root().modifier(PageSurface()) }
    }

    public init(path: Binding<Path>, @ViewBuilder root: () -> Root)
        where Path: MutableCollection, Path: RandomAccessCollection, Path: RangeReplaceableCollection, Path.Element: Hashable {
        stack = SwiftUI.NavigationStack(path: path) { root().modifier(PageSurface()) }
    }

    public var body: some View { stack }
}
