import SwiftUI
import WeldCore
import WeldUI

/// Who is signed in, and in which workspace: what the header's avatar menu shows.
@MainActor
@Observable
final class CalendarAccount {
    let env: AppEnvironment
    var person: Person
    var workspace: WorkspaceRef
    var workspaces: [WorkspaceRef]

    init(env: AppEnvironment, person: Person, workspace: WorkspaceRef, workspaces: [WorkspaceRef]) {
        self.env = env
        self.person = person
        self.workspace = workspace
        self.workspaces = workspaces
    }
}

extension View {
    /// The header every calendar screen has, as WeldChat's and WeldMail's: a
    /// new event on the left; the filter, search and the signed-in person's
    /// avatar on the right, each in the toolbar's own glass.
    func calendarHeader(store: CalendarStore, nav: CalendarNav, newDay: Day?) -> some View {
        modifier(CalendarHeader(store: store, nav: nav, newDay: newDay, modes: EmptyView()))
    }

    /// The header, with the screen's view options at the top of the filter's menu.
    func calendarHeader<Modes: View>(
        store: CalendarStore,
        nav: CalendarNav,
        newDay: Day?,
        @ViewBuilder modes: () -> Modes
    ) -> some View {
        modifier(CalendarHeader(store: store, nav: nav, newDay: newDay, modes: modes()))
    }
}

/// A screen's view options, ticked in the filter's menu.
struct ModePicker<Mode: Hashable & Identifiable>: View {
    @Binding var selection: Mode
    let modes: [Mode]
    let title: (Mode) -> String
    let image: (Mode) -> Image

    var body: some View {
        Picker(selection: $selection) {
            ForEach(modes) { mode in
                Label { Text(title(mode)) } icon: { image(mode) }.tag(mode)
            }
        } label: {
            Text(CalendarStrings.navViewOptions)
        }
        .pickerStyle(.inline)
    }
}

private struct CalendarHeader<Modes: View>: ViewModifier {
    let store: CalendarStore
    let nav: CalendarNav
    let newDay: Day?
    let modes: Modes

    @Environment(CalendarAccount.self) private var account
    @Environment(\.displayScale) private var displayScale
    @Environment(\.colorScheme) private var colorScheme

    func body(content: Content) -> some View {
        content.toolbar {
            ToolbarItem(placement: .topBarLeading) { newButton }
            ToolbarItem(placement: .topBarTrailing) { filterMenu }
            trailingGap
            ToolbarItem(placement: .topBarTrailing) { searchButton }
            trailingGap
            ToolbarItem(placement: .topBarTrailing) { avatarMenu }
        }
    }

    private var newButton: some View {
        Button { nav.form = .new(newDay) } label: {
            Image("lucide-plus").foregroundStyle(CalStyle.label)
        }
        .accessibilityLabel(CalendarStrings.navNewEvent)
        .accessibilityIdentifier("new-event")
    }

    private var searchButton: some View {
        Button { nav.searching = true } label: {
            Image("lucide-search").foregroundStyle(CalStyle.label)
        }
        .accessibilityLabel(CalendarStrings.navSearch)
        .accessibilityIdentifier("search")
    }

    /// The screen's view options, then a check per calendar to show or hide
    /// it, then the calendars sheet. Red while a calendar is hidden.
    private var filterMenu: some View {
        let calendars = store.calendars.data ?? []
        let filtered = calendars.contains { store.hidden.contains($0.id) }
        return Menu {
            modes
            Section {
                ForEach(calendars) { calendar in
                    Toggle(isOn: Binding(
                        get: { !store.hidden.contains(calendar.id) },
                        set: { _ in store.toggleHidden(calendar.id) }
                    )) {
                        Label { Text(calendar.name) } icon: { Self.dot(EventTint(hex: calendar.color).base) }
                    }
                    .accessibilityIdentifier("filter-calendar-\(calendar.id)")
                }
                Button { nav.showCalendars = true } label: {
                    Label(CalendarStrings.navCalendars, systemImage: "calendar")
                }
                .accessibilityIdentifier("calendars")
            }
        } label: {
            Image("lucide-list-filter")
                .renderingMode(.template)
                .foregroundStyle(filtered ? CalStyle.red : CalStyle.label)
        }
        // Menus draw their icons and checks in black, not in the app's red.
        .tint(CalStyle.label)
        .accessibilityLabel(CalendarStrings.navFilter)
        .accessibilityIdentifier("filter")
    }

    /// The avatar: the inbox and settings, then the workspaces, the current one ticked.
    private var avatarMenu: some View {
        let person = account.person
        let workspace = account.workspace
        return Menu {
            Section(person.email ?? person.name ?? "") {
                Button { nav.showInbox = true } label: {
                    Label(CalendarStrings.navInbox, systemImage: "tray")
                }
                .accessibilityIdentifier("inbox")
                Button { nav.push(.settings) } label: {
                    Label(CoreStrings.settingsTitle, systemImage: "gearshape")
                }
                .accessibilityIdentifier("settings")
            }
            Section(CoreStrings.settingsSwitchWorkspace) {
                ForEach(account.workspaces.isEmpty ? [workspace] : account.workspaces) { option in
                    Button {
                        if option.id != workspace.id { account.env.chooseWorkspace(option.id) }
                    } label: {
                        if option.id == workspace.id {
                            Label(option.name, systemImage: "checkmark")
                        } else {
                            Text(option.name)
                        }
                    }
                    .accessibilityIdentifier("workspace-\(option.id)")
                }
            }
        } label: {
            avatarImage
        }
        .tint(CalStyle.label)
        .accessibilityLabel(CoreStrings.settingsAccount)
        .accessibilityIdentifier("avatar")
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

    /// Keeps the filter, search and the avatar in their own glass circles on
    /// iOS 26 and later, rather than one capsule.
    @ToolbarContentBuilder private var trailingGap: some ToolbarContent {
        if #available(iOS 26.0, *) {
            ToolbarSpacer(.fixed, placement: .topBarTrailing)
        }
    }

    /// A calendar's dot in its colour: menus draw template icons in black.
    private static func dot(_ color: UIColor) -> Image {
        let size = CGSize(width: 14, height: 14)
        let image = UIGraphicsImageRenderer(size: size).image { _ in
            color.setFill()
            UIBezierPath(ovalIn: CGRect(origin: .zero, size: size).insetBy(dx: 1.5, dy: 1.5)).fill()
        }
        return Image(uiImage: image.withRenderingMode(.alwaysOriginal))
    }
}
