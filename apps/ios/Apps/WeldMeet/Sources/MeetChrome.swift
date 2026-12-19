import SwiftUI
import UIKit
import WeldCore
import WeldUI

// The header, quick filters and search field WeldMail, WeldChat and WeldDesk
// have: round glass buttons in the toolbar (the signed-in person's avatar
// among them), glass chips floating under it, and the search field in the
// header's glass.

// MARK: - Navigation

enum MeetTab: Hashable {
    case upcoming, history, people
}

/// Where the app is: the tab, and the screens on each tab's stack.
@MainActor
@Observable
final class MeetNavigator {
    var tab = MeetTab.upcoming
    var upcomingPath: [MeetPath] = []
    var historyPath: [MeetPath] = []
    var peoplePath: [MeetPath] = []
    /// "Start a meeting now" from the header's menu; the app sets it.
    @ObservationIgnored var startNow: () -> Void = {}

    /// A screen on top of the current tab's stack.
    func push(_ screen: MeetPath) {
        switch tab {
        case .upcoming: upcomingPath.append(screen)
        case .history: historyPath.append(screen)
        case .people: peoplePath.append(screen)
        }
    }

    /// The screen on top of the current tab's stack, swapped for another.
    func replaceTop(with screen: MeetPath) {
        switch tab {
        case .upcoming: upcomingPath = Self.replacing(upcomingPath, with: screen)
        case .history: historyPath = Self.replacing(historyPath, with: screen)
        case .people: peoplePath = Self.replacing(peoplePath, with: screen)
        }
    }

    func pop() {
        switch tab {
        case .upcoming: if !upcomingPath.isEmpty { upcomingPath.removeLast() }
        case .history: if !historyPath.isEmpty { historyPath.removeLast() }
        case .people: if !peoplePath.isEmpty { peoplePath.removeLast() }
        }
    }

    private static func replacing(_ path: [MeetPath], with screen: MeetPath) -> [MeetPath] {
        var next = path
        if !next.isEmpty { next.removeLast() }
        next.append(screen)
        return next
    }
}

/// Who is signed in, where: what the header's avatar menu shows.
struct MeetAccount {
    let env: AppEnvironment
    let person: Person
    let workspace: WorkspaceRef
    let workspaces: [WorkspaceRef]
}

// MARK: - The header

extension View {
    /// The header every tab's first screen has, as WeldChat's: the create
    /// menu on the left (now, later, with a code); the list's filter, search
    /// and the signed-in person's avatar on the right, each in the toolbar's
    /// own glass. The avatar is the menu for settings and the workspaces.
    func meetHeader(_ account: MeetAccount) -> some View {
        modifier(MeetHeader<EmptyView>(account: account, filter: nil))
    }

    /// The header with the list's filter (`HeaderFilterMenu`) in its own glass circle before search.
    func meetHeader<Filter: View>(_ account: MeetAccount, @ViewBuilder filter: () -> Filter) -> some View {
        modifier(MeetHeader(account: account, filter: filter()))
    }
}

private struct MeetHeader<Filter: View>: ViewModifier {
    let account: MeetAccount
    let filter: Filter?

    @Environment(MeetNavigator.self) private var nav
    @Environment(\.displayScale) private var displayScale
    @Environment(\.colorScheme) private var colorScheme

    func body(content: Content) -> some View {
        content
            // No title: the tabs' header is the top, as WeldChat's.
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { createMenu }
                if let filter {
                    ToolbarItem(placement: .topBarTrailing) { filter }
                    trailingGap
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        nav.push(.search)
                    } label: {
                        Image("lucide-search")
                    }
                    .accessibilityLabel(CoreStrings.commonSearch)
                    .accessibilityIdentifier("header-search")
                }
                trailingGap
                ToolbarItem(placement: .topBarTrailing) { avatarMenu }
            }
    }

    /// Keeps the buttons in glass circles of their own on iOS 26 and later, rather than one capsule.
    @ToolbarContentBuilder private var trailingGap: some ToolbarContent {
        if #available(iOS 26.0, *) {
            ToolbarSpacer(.fixed, placement: .topBarTrailing)
        }
    }

    /// New: a meeting now, one for later, or joining someone else's with a code.
    private var createMenu: some View {
        Menu {
            Button {
                nav.startNow()
            } label: {
                Label(MeetStrings.newMeetingStartNow, systemImage: "video")
            }
            .accessibilityIdentifier("create-now")
            Button {
                nav.push(.new)
            } label: {
                Label(MeetStrings.newMeetingSchedule, systemImage: "calendar.badge.plus")
            }
            .accessibilityIdentifier("create-schedule")
            Button {
                nav.push(.join(nil))
            } label: {
                Label(MeetStrings.upcomingJoinWithCode, systemImage: "keyboard")
            }
            .accessibilityIdentifier("create-join")
        } label: {
            Image("lucide-plus")
        }
        .accessibilityLabel(MeetStrings.upcomingNewMeeting)
        .accessibilityIdentifier("header-create")
    }

    /// The avatar drawn as an image: the toolbar sets an image in a round glass
    /// button, as search's, where it gives a view a wider capsule.
    private var avatarImage: Image {
        let person = account.person
        let renderer = ImageRenderer(content:
            AvatarView(name: person.name ?? person.email, size: 32)
                .clipShape(RoundedRectangle(cornerRadius: 13, style: .continuous))
                .environment(\.colorScheme, colorScheme)
        )
        renderer.scale = displayScale
        guard let image = renderer.uiImage else { return Image(systemName: "person.crop.circle") }
        return Image(uiImage: image).renderingMode(.original)
    }

    /// The avatar: settings, then the workspaces, the current one ticked (shown even when it is the only one).
    private var avatarMenu: some View {
        let person = account.person
        let workspace = account.workspace
        return Menu {
            Section(person.email ?? person.name ?? "") {
                Button {
                    nav.push(.settings)
                } label: {
                    Label(CoreStrings.settingsTitle, systemImage: "gearshape")
                }
                .accessibilityIdentifier("open-settings")
            }
            Section(CoreStrings.settingsSwitchWorkspace) {
                ForEach(account.workspaces.isEmpty ? [workspace] : account.workspaces) { option in
                    Button {
                        if option.id != workspace.id { account.env.chooseWorkspace(option.id) }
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

/// A list's filter in the header: the filter icon, a menu of choices; the
/// icon blue while a choice is off its default, as WeldChat's and WeldDesk's.
struct HeaderFilterMenu<Choices: View>: View {
    let active: Bool
    var identifier = "list-filter"
    @ViewBuilder let choices: Choices

    var body: some View {
        Menu {
            choices
        } label: {
            Image("lucide-list-filter")
                .renderingMode(.template)
                .foregroundStyle(active ? Self.activeTint : Tokens.Palette.foreground)
        }
        .accessibilityLabel(MeetStrings.filterTitle)
        .accessibilityIdentifier(identifier)
    }

    /// WeldChat's list blue.
    static var activeTint: Color {
        Color(UIColor { traits in
            traits.userInterfaceStyle == .dark
                ? UIColor(red: 0x3B / 255, green: 0x82 / 255, blue: 0xF6 / 255, alpha: 1)
                : UIColor(red: 0x25 / 255, green: 0x63 / 255, blue: 0xEB / 255, alpha: 1)
        })
    }
}

/// One choice of a filter menu: the options inline, the chosen one ticked.
struct FilterPicker<Option: Hashable>: View {
    let options: [Option]
    @Binding var selection: Option
    let label: (Option) -> String

    var body: some View {
        Picker(selection: $selection) {
            ForEach(options, id: \.self) { option in
                Text(label(option)).tag(option)
            }
        } label: {
            EmptyView()
        }
        .pickerStyle(.inline)
    }
}

// MARK: - Quick filters

/// WeldMail's quick filter, in Liquid Glass: a glass capsule with a Lucide
/// icon and semibold text, black glass while on (white in dark mode).
struct QuickFilter: View {
    let title: String
    /// A Lucide icon in the asset catalog, such as `lucide-user`.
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
                // The top margin is the filter bar's.
                .padding(.bottom, Tokens.Spacing.s)
        }
        // The glass's edge and its press reach past the row.
        .scrollClipDisabled()
    }
}

extension View {
    /// A bar under the header that the list scrolls beneath, as WeldChat's.
    /// On iOS 26 and later the header and the bar stand on the page's
    /// colour, which fades out under the chips; before that the bar is opaque.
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

    /// The bar with the chips' top margin as a view of its own above it, so
    /// the chips' scroll view never touches the header (see WeldChat's `filterBar`).
    private func barStack<Bar: View>(_ bar: () -> Bar) -> some View {
        VStack(spacing: 0) {
            Color.clear.frame(height: Tokens.Spacing.s)
            bar()
        }
    }

    /// A row of a meeting list: edge to edge, the line under it full width.
    /// The last row of a group draws no line of its own when another group's
    /// band follows: the band's top line is the one between them.
    func meetListRow(first: Bool, bandBelow: Bool = false) -> some View {
        listRowInsets(EdgeInsets())
            .listRowSeparatorTint(Tokens.Palette.border.opacity(0.55))
            .listRowSeparator(first ? .hidden : .automatic, edges: .top)
            .listRowSeparator(bandBelow ? .hidden : .automatic, edges: .bottom)
            .alignmentGuide(.listRowSeparatorLeading) { _ in 0 }
            .alignmentGuide(.listRowSeparatorTrailing) { $0[.trailing] }
    }
}

// MARK: - Group headers

/// A group's band in a list, as WeldMail's dates: the label and how many.
struct GroupHeaderRow: View {
    let label: String
    let count: Int

    var body: some View {
        HStack(spacing: Tokens.Spacing.s) {
            Text(label)
                .font(.inter(.caption, weight: .medium))
                .foregroundStyle(Tokens.Palette.mutedForeground)
                .lineLimit(1)
            Text("\(count)")
                .font(.inter(size: 10, weight: .medium).monospacedDigit())
                .foregroundStyle(Tokens.Palette.mutedForeground)
                .padding(.horizontal, 3)
                .frame(minWidth: 16, minHeight: 16)
                .background(Tokens.Palette.muted, in: RoundedRectangle(cornerRadius: 5))
                .overlay(RoundedRectangle(cornerRadius: 5).stroke(Tokens.Palette.border, lineWidth: 1))
            Spacer(minLength: 0)
        }
        .padding(.horizontal, Tokens.Spacing.l)
        .frame(height: 32)
        .background(Tokens.Palette.muted.opacity(0.5))
        .overlay(alignment: .top) { Rectangle().fill(Tokens.Palette.border.opacity(0.7)).frame(height: 1) }
        .overlay(alignment: .bottom) { Rectangle().fill(Tokens.Palette.border.opacity(0.7)).frame(height: 1) }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
        .listRowInsets(EdgeInsets())
        .listRowSeparator(.hidden)
    }
}

// MARK: - The search field

/// The search field in the header's glass, beside the back button, as WeldMail's.
struct HeaderSearchField: View {
    @Binding var query: String
    let placeholder: String

    var body: some View {
        HStack(spacing: Tokens.Spacing.s) {
            Image(systemName: "magnifyingglass").font(.system(size: 16, weight: .medium)).foregroundStyle(Tokens.Palette.mutedForeground)
            TextField(placeholder, text: $query)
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
                .accessibilityLabel(MeetStrings.historySearchClear)
                .accessibilityIdentifier("search-clear")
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

    /// The search field's glass capsule, as the header's buttons; a grey capsule before iOS 26.
    @ViewBuilder
    func fieldGlass() -> some View {
        if #available(iOS 26.0, *) {
            glassEffect(.regular, in: Capsule())
        } else {
            background(Tokens.Palette.muted, in: Capsule())
        }
    }
}
