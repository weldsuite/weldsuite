import SwiftUI
import UIKit
import WeldCore
import WeldUI

// The header WeldMail, WeldChat, WeldMeet and WeldDrive have: adding on the
// left; the list's filter, search and the signed-in person's avatar on the
// right, each in a round glass button of its own.

/// A Lucide icon from the asset catalog, in the text's colour.
struct LucideIcon: View {
    let name: String
    var size: CGFloat = 16

    var body: some View {
        Image(name)
            .renderingMode(.template)
            .resizable()
            .scaledToFit()
            .frame(width: size, height: size)
            .accessibilityHidden(true)
    }
}

/// Keeps the buttons in glass circles of their own on iOS 26 and later, rather than one capsule.
struct HeaderGap: ToolbarContent {
    var body: some ToolbarContent {
        if #available(iOS 26.0, *) {
            ToolbarSpacer(.fixed, placement: .topBarTrailing)
        }
    }
}

extension View {
    /// The header's area in the page's own colour: what scrolls ends under it,
    /// rather than showing between the glass buttons and the list's pinned
    /// group. In place of the system's fade, which lets the rows through.
    /// `grouped` for a form, whose page is the system's light grey by day.
    func solidHeader(grouped: Bool = false) -> some View {
        overlay(alignment: .top) {
            Color.clear
                .frame(height: 0)
                .background { HeaderFill(grouped: grouped).ignoresSafeArea(edges: .top) }
                .allowsHitTesting(false)
        }
        .modifier(NoTopFade())
    }
}

private struct HeaderFill: View {
    let grouped: Bool
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        grouped && scheme == .light ? Color(uiColor: .systemGroupedBackground) : Tokens.Palette.background
    }
}

private struct NoTopFade: ViewModifier {
    func body(content: Content) -> some View {
        if #available(iOS 26.0, *) {
            content.scrollEdgeEffectHidden(true, for: .top)
        } else {
            content
        }
    }
}

extension NewItem {
    /// Its name in the menu, which is the form's title.
    var name: String {
        switch self {
        case .login: PassStrings.formPassword
        case .note: PassStrings.typesNote
        case .card: PassStrings.newItemCard
        case .contact: PassStrings.newItemContact
        case .idCard: PassStrings.newItemIdCard
        case .driversLicense: PassStrings.newItemDriversLicense
        case .passport: PassStrings.newItemPassport
        case .otherDocument: PassStrings.newItemOtherDocument
        }
    }

    var icon: String {
        switch self {
        case .login: "lucide-lock-keyhole"
        case .note, .card: typeSymbol(kind)
        case .contact: "lucide-contact"
        case .idCard: "lucide-id-card"
        case .driversLicense: "lucide-car"
        case .passport: "lucide-book-user"
        case .otherDocument: "lucide-file"
        }
    }
}

/// "Add item": a menu with what it can be. "Document" opens the kinds of document.
struct AddItemMenu<Face: View>: View {
    let id: String
    let add: (NewItem) -> Void
    @ViewBuilder let face: Face

    var body: some View {
        Menu {
            entries([.login, .note, .card, .contact])
            Menu {
                entries(NewItem.documents)
            } label: {
                Label(PassStrings.newItemDocument, image: "lucide-file-text")
            }
            .accessibilityIdentifier("new-document")
        } label: {
            face
        }
        .menuOrder(.fixed)
        .accessibilityLabel(PassStrings.itemsAdd)
        .accessibilityIdentifier(id)
    }

    private func entries(_ items: [NewItem]) -> some View {
        ForEach(items) { item in
            Button { add(item) } label: { Label(item.name, image: item.icon) }
                .accessibilityIdentifier("new-\(item.id)")
        }
    }
}

extension AddItemMenu where Face == Image {
    /// The plus in the header.
    init(id: String, add: @escaping (NewItem) -> Void) {
        self.init(id: id, add: add) { Image("lucide-plus") }
    }
}

struct SearchButton: View {
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image("lucide-search")
        }
        .accessibilityLabel(CoreStrings.commonSearch)
        .accessibilityIdentifier("search-open")
    }
}

/// The list's filter: logins, notes or cards. The icon is blue while one is chosen.
struct TypeFilterMenu: View {
    @Binding var kind: PassItem.Kind?

    var body: some View {
        Menu {
            Picker(selection: $kind) {
                ForEach(TypeFilter.all) { filter in
                    Text(filter.label).tag(filter.kind)
                }
            } label: {
                EmptyView()
            }
            .pickerStyle(.inline)
        } label: {
            Image("lucide-list-filter")
                .renderingMode(.template)
                .foregroundStyle(kind == nil ? Tokens.Palette.foreground : Color(light: 0x2563EB, dark: 0x3B82F6))
        }
        .accessibilityLabel(PassStrings.formType)
        .accessibilityValue(TypeFilter(kind: kind).label)
        .accessibilityIdentifier("list-filter")
    }
}

/// Every item, or those of one type.
struct TypeFilter: Identifiable {
    let kind: PassItem.Kind?

    static let all = [nil, .login, .note, .card].map(TypeFilter.init)

    var id: String { kind.map { "\($0)" } ?? "all" }

    var label: String {
        switch kind {
        case nil: PassStrings.itemsAll
        case .login: PassStrings.typesLoginPlural
        case .note: PassStrings.typesNotePlural
        case .card: PassStrings.typesCardPlural
        }
    }

    var icon: String { kind.map(typeSymbol) ?? "lucide-list" }
}

/// The signed-in person's avatar: settings and the workspaces.
struct AccountMenu: View {
    let env: AppEnvironment
    let person: Person
    let workspace: WorkspaceRef
    let workspaces: [WorkspaceRef]
    let openSettings: () -> Void

    @Environment(\.displayScale) private var displayScale
    @Environment(\.colorScheme) private var colorScheme

    /// The avatar drawn as an image: the toolbar sets an image in a round glass
    /// button, as search's, where it gives a view a wider capsule.
    private var avatarImage: Image {
        let renderer = ImageRenderer(content:
            AvatarView(name: person.name ?? person.email, size: 32)
                .clipShape(RoundedRectangle(cornerRadius: 13, style: .continuous))
                .environment(\.colorScheme, colorScheme)
        )
        renderer.scale = displayScale
        guard let image = renderer.uiImage else { return Image("lucide-settings") }
        return Image(uiImage: image).renderingMode(.original)
    }

    var body: some View {
        Menu {
            Section(person.email ?? person.name ?? "") {
                Button(action: openSettings) {
                    Label(CoreStrings.settingsTitle, image: "lucide-settings")
                }
                .accessibilityIdentifier("open-settings")
            }
            Section(CoreStrings.settingsSwitchWorkspace) {
                ForEach(workspaces.isEmpty ? [workspace] : workspaces) { option in
                    Button {
                        if option.id != workspace.id { env.chooseWorkspace(option.id) }
                    } label: {
                        let name = option.name.isEmpty ? CoreStrings.settingsWorkspace : option.name
                        if option.id == workspace.id {
                            Label(name, image: "lucide-check")
                        } else {
                            Text(name)
                        }
                    }
                    .accessibilityIdentifier("workspace-\(option.id)")
                }
            }
        } label: {
            avatarImage
        }
        .accessibilityLabel(CoreStrings.settingsAccount)
        .accessibilityIdentifier("open-account")
    }
}

// MARK: - Search

/// The search, over every item or one vault's: the field in the header's
/// glass beside the back button, the types under it. It runs on the phone
/// over what a list carries, never a secret, so a keystroke costs no request.
struct SearchView: View {
    let env: AppEnvironment
    let store: PassStore
    let vaultID: String?
    let onEdit: (ItemRoute) -> Void

    @State private var query = ""
    @State private var kind: PassItem.Kind?
    @State private var width: CGFloat = 0

    /// Nothing to look for until there are words or a type.
    private var idle: Bool { query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && kind == nil }

    var body: some View {
        // The list is there before a search too, empty: putting it in while
        // someone types takes the keyboard from the field.
        ItemListView(
            env: env, store: store, vaultID: vaultID, kind: kind, query: query, idle: idle, onEdit: onEdit
        )
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Tokens.Palette.background)
        .navigationTitle(CoreStrings.commonSearch)
        .navigationBarTitleDisplayMode(.inline)
        // The field takes the title's place, beside the back button: wider
        // than the middle, so the bar lays it out up to the right edge.
        .toolbar {
            ToolbarItem(placement: .principal) {
                PassSearchField(query: $query).frame(width: max(width - 88, 160))
            }
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .filterBar {
            QuickFilterRow {
                ForEach(TypeFilter.all) { filter in
                    QuickFilter(title: filter.label, icon: filter.icon, selected: kind == filter.kind) { kind = filter.kind }
                        .accessibilityIdentifier("search-filter-\(filter.id)")
                }
            }
        }
    }
}

private struct PassSearchField: View {
    @Binding var query: String

    var body: some View {
        HStack(spacing: Tokens.Spacing.s) {
            LucideIcon(name: "lucide-search", size: 18).foregroundStyle(Tokens.Palette.mutedForeground)
            TextField(PassStrings.itemsSearch, text: $query)
                .font(.inter(.subheadline))
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.search)
                .accessibilityIdentifier("search-field")
            if !query.isEmpty {
                Button {
                    query = ""
                } label: {
                    LucideIcon(name: "lucide-x", size: 18)
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                        .frame(width: 32, height: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(PassStrings.commonClose)
                .accessibilityIdentifier("search-field-clear")
            }
        }
        .padding(.leading, 14)
        .padding(.trailing, query.isEmpty ? 14 : 6)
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

// MARK: - Quick filters

/// WeldMail's quick filter, in Liquid Glass: a glass capsule with a Lucide
/// icon and semibold text, black glass while on (white in dark mode).
private struct QuickFilter: View {
    let title: String
    let icon: String
    let selected: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 8) {
                LucideIcon(name: icon, size: 17)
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
private struct QuickFilterRow<Content: View>: View {
    @ViewBuilder let content: Content

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Tokens.Spacing.s) { content }
                .padding(.horizontal, Tokens.Spacing.l)
                // The top margin is the filter bar's.
                .padding(.bottom, Tokens.Spacing.s)
        }
        // The glass's edge and its press reach past the row.
        .scrollClipDisabled()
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

    /// The header's glass around the search field; a flat grey capsule before iOS 26.
    @ViewBuilder
    func fieldGlass() -> some View {
        if #available(iOS 26.0, *) {
            glassEffect(.regular, in: Capsule())
        } else {
            background(Tokens.Palette.muted, in: Capsule())
        }
    }

    /// A bar under the header that the list scrolls beneath, as WeldChat's.
    /// The header and the bar stand on the page's own colour, without a fade
    /// under the chips: a pinned group follows right under it, and rows would
    /// show between the two.
    @ViewBuilder
    func filterBar<Bar: View>(@ViewBuilder _ bar: () -> Bar) -> some View {
        if #available(iOS 26.0, *) {
            safeAreaBar(edge: .top, spacing: 0) {
                barStack(bar)
                    .padding(.bottom, Tokens.Spacing.s)
                    .background { Tokens.Palette.background.ignoresSafeArea(edges: .top).allowsHitTesting(false) }
            }
            .scrollEdgeEffectHidden(true, for: .top)
        } else {
            safeAreaInset(edge: .top, spacing: 0) { barStack(bar).background(Tokens.Palette.background) }
        }
    }

    /// The bar with the chips' top margin as a view of its own above it, so
    /// the chips' scroll view never touches the header (see WeldChat's `filterBar`).
    func barStack<Bar: View>(_ bar: () -> Bar) -> some View {
        VStack(spacing: 0) {
            Color.clear.frame(height: Tokens.Spacing.s)
            bar()
        }
    }
}
