import SwiftUI
import UIKit
import WeldCore
import WeldUI

// The header, quick filters and search field WeldMail and WeldChat have:
// round glass buttons in the toolbar (the signed-in person's avatar among
// them), glass chips floating under it, and the search field in the
// header's glass.

// MARK: - Navigation

/// A screen pushed on the app's stack, above the inbox.
enum DeskScreen: Hashable {
    case conversation(ConversationRoute)
    case search
    case settings
}

/// Where the app is: the screens above the inbox.
@MainActor
@Observable
final class DeskNavigator {
    var path: [DeskScreen] = []

    func open(_ screen: DeskScreen) {
        path.append(screen)
    }
}

// MARK: - The header

extension View {
    /// The inbox's header, as WeldMail's and WeldChat's: the list's filter on
    /// the left; search and the signed-in person's avatar on the right, each
    /// in the toolbar's own glass. The avatar is the menu for settings and
    /// the workspaces.
    func deskHeader<Filter: View>(
        env: AppEnvironment,
        person: Person,
        workspace: WorkspaceRef,
        workspaces: [WorkspaceRef],
        @ViewBuilder filter: () -> Filter
    ) -> some View {
        modifier(DeskHeader(env: env, person: person, workspace: workspace, workspaces: workspaces, filter: filter()))
    }
}

private struct DeskHeader<Filter: View>: ViewModifier {
    let env: AppEnvironment
    let person: Person
    let workspace: WorkspaceRef
    let workspaces: [WorkspaceRef]
    let filter: Filter

    @Environment(DeskNavigator.self) private var nav
    @Environment(\.displayScale) private var displayScale
    @Environment(\.colorScheme) private var colorScheme

    func body(content: Content) -> some View {
        content.toolbar {
            ToolbarItem(placement: .topBarLeading) { filter }
            ToolbarItem(placement: .topBarTrailing) {
                Button {
                    nav.open(.search)
                } label: {
                    Image("lucide-search")
                }
                .accessibilityLabel(CoreStrings.commonSearch)
                .accessibilityIdentifier("inbox-search")
            }
            trailingGap
            ToolbarItem(placement: .topBarTrailing) { avatarMenu }
        }
    }

    /// The avatar drawn as an image: the toolbar sets an image in a round glass
    /// button, as search's, where it gives a view a wider capsule.
    private var avatarImage: Image {
        let renderer = ImageRenderer(content:
            AvatarView(name: person.name ?? person.email, size: 32)
                .clipShape(RoundedRectangle(cornerRadius: 13, style: .continuous))
                .environment(\.colorScheme, colorScheme)
        )
        renderer.scale = displayScale
        guard let image = renderer.uiImage else { return Image(systemName: "person.crop.circle") }
        return Image(uiImage: image).renderingMode(.original)
    }

    /// Keeps search and the avatar in two glass circles on iOS 26 and later,
    /// rather than one capsule.
    @ToolbarContentBuilder private var trailingGap: some ToolbarContent {
        if #available(iOS 26.0, *) {
            ToolbarSpacer(.fixed, placement: .topBarTrailing)
        }
    }

    /// The avatar: settings, then the workspaces, the current one ticked
    /// (shown even when it is the only one).
    private var avatarMenu: some View {
        Menu {
            Section(person.email ?? person.name ?? "") {
                Button {
                    nav.open(.settings)
                } label: {
                    Label(CoreStrings.settingsTitle, systemImage: "gearshape")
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
                            Label(name, systemImage: "checkmark")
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

// MARK: - Quick filters

/// WeldMail's quick filter, in Liquid Glass: a glass capsule with a Lucide
/// icon and semibold text, black glass while on (white in dark mode).
struct QuickFilter: View {
    let title: String
    /// A Lucide icon in the asset catalog, such as `lucide-inbox`.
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
struct DeskSearchField: View {
    @Binding var query: String

    var body: some View {
        HStack(spacing: Tokens.Spacing.s) {
            Image(systemName: "magnifyingglass").font(.system(size: 16, weight: .medium)).foregroundStyle(Tokens.Palette.mutedForeground)
            TextField(DeskStrings.inboxSearchPlaceholder, text: $query)
                .font(.inter(.subheadline))
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.search)
                .accessibilityIdentifier("search-input")
            if !query.isEmpty {
                Button {
                    query = ""
                } label: {
                    Image(systemName: "xmark.circle.fill").foregroundStyle(Tokens.Palette.mutedForeground)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(DeskStrings.inboxSearchClear)
                .accessibilityIdentifier("inbox-search-clear")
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

extension View {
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
