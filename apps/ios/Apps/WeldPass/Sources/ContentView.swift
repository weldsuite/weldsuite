import SwiftUI
import WeldCore
import WeldUI

/// WeldPass once signed in, in a workspace and unlocked.
struct ContentView: View {
    let env: AppEnvironment
    let store: PassStore
    let person: Person
    let workspace: WorkspaceRef
    let workspaces: [WorkspaceRef]

    /// The item form in a sheet: a new item, or an edit.
    @State private var form: ItemFormMode?
    @State private var tab = PassTab.items
    /// What each tab has open, so each keeps the screen it was left on.
    @State private var paths: [PassTab: [PassScreen]] = [:]
    /// The type the list of all items is filtered by; nil for everything.
    @State private var kind: PassItem.Kind?

    var body: some View {
        TabView(selection: $tab.ticking()) {
            stack(.items, filter: true) {
                ItemListView(
                    env: env,
                    store: store,
                    vaultID: nil,
                    kind: kind,
                    emptyTitle: PassStrings.itemsEmpty,
                    emptyDescription: PassStrings.itemsEmptyDescription,
                    onAdd: canAdd ? { addItem($0) } : nil,
                    onEdit: edit
                )
            }
            // Icons only, as WeldChat's tabs, and the platform sidebar's: LockKeyhole, Vault,
            // Wand2. The names are what VoiceOver says.
            .tabItem { Image("lucide-lock-keyhole", label: Text(PassStrings.tabsItems)) }
            .tag(PassTab.items)

            stack(.vaults) { VaultsView(store: store) }
                .tabItem { Image("lucide-vault", label: Text(PassStrings.tabsVaults)) }
                .tag(PassTab.vaults)

            stack(.generator) { GeneratorView() }
                .tabItem { Image("lucide-rotate-ccw-key", label: Text(PassStrings.tabsGenerator)) }
                .tag(PassTab.generator)
        }
        .sheet(item: $form) { mode in
            ItemFormView(env: env, store: store, mode: mode)
                .panelScreen("item-form")
        }
        .task(id: workspace.id) {
            // Shown only unlocked: open this workspace's copy (one Face ID opened
            // both), then the lists come from it, or from the server without one.
            store.use(workspace: workspace.id)
            await store.offline.open(person: person, workspace: workspace)
            if store.offline.readable == nil { await store.refresh() }
        }
        // Another workspace starts over: what is open belongs to the last one.
        .onChange(of: workspace.id) { _, _ in
            paths = [:]
            kind = nil
        }
    }

    /// One tab: its screen under the header the other apps have, with no title
    /// of its own, and whatever is opened from it on top.
    private func stack<Root: View>(_ tab: PassTab, filter: Bool = false, @ViewBuilder root: () -> Root) -> some View {
        NavigationStack(path: Binding(get: { paths[tab] ?? [] }, set: { paths[tab] = $0 })) {
            root()
                .solidHeader()
                .navigationTitle("")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .topBarLeading) { AddItemMenu(id: "add-item") { addItem($0) } }
                    if filter {
                        ToolbarItem(placement: .topBarTrailing) { TypeFilterMenu(kind: $kind) }
                        HeaderGap()
                    }
                    ToolbarItem(placement: .topBarTrailing) { SearchButton { open(.search(vaultID: nil), in: tab) } }
                    HeaderGap()
                    ToolbarItem(placement: .topBarTrailing) {
                        AccountMenu(env: env, person: person, workspace: workspace, workspaces: workspaces) {
                            open(.settings, in: tab)
                        }
                    }
                }
                .panelScreen(tab.rawValue)
                .navigationDestination(for: PassScreen.self) { screen in
                    destination(screen, in: tab).pageSurface().solidHeader(grouped: screen == .settings).panelScreen(screen.panelName)
                }
        }
        .accessibilityIdentifier("tab-\(tab.rawValue)")
    }

    private func open(_ screen: PassScreen, in tab: PassTab) {
        paths[tab, default: []].append(screen)
    }

    @ViewBuilder
    private func destination(_ screen: PassScreen, in tab: PassTab) -> some View {
        switch screen {
        case let .item(route):
            ItemView(env: env, store: store, route: route) { edit(route) }
        case let .vault(id):
            VaultView(
                env: env, store: store, vaultID: id,
                onSearch: { open(.search(vaultID: id), in: tab) },
                onAdd: { addItem($0, to: id) },
                onEdit: edit
            )
        case let .search(vaultID):
            SearchView(env: env, store: store, vaultID: vaultID, onEdit: edit)
        case .settings:
            SettingsView(env: env, store: store, person: person, workspace: workspace, workspaces: workspaces)
                .navigationTitle(PassStrings.settingsTitle)
                .navigationBarTitleDisplayMode(.inline)
        case .health:
            HealthView(store: store)
        }
    }

    /// The form for what was picked in the + menu; without a vault, for the default one.
    private func addItem(_ item: NewItem, to vaultID: String? = nil) {
        form = .new(item, vaultID: vaultID)
    }

    private func edit(_ route: ItemRoute) {
        form = .edit(vaultID: route.vaultID, itemID: route.itemID)
    }

    private var canAdd: Bool {
        (store.vaults.data ?? []).contains { PassLogic.canEdit($0) }
    }
}

private enum PassTab: String {
    case items, vaults, generator
}

/// What opens on top of a tab.
enum PassScreen: Hashable {
    case item(ItemRoute)
    case vault(String)
    /// Over every item, or one vault's.
    case search(vaultID: String?)
    case settings
    /// The password health, opened from the settings.
    case health

    var panelName: String {
        switch self {
        case .item: "item"
        case .vault: "vault"
        case .search: "search"
        case .settings: "settings"
        case .health: "health"
        }
    }
}

struct ItemRoute: Hashable {
    let vaultID: String
    let itemID: String
}

/// What went wrong with a WeldPass request, in words the person can act on.
func passErrorMessage(_ error: APIError?) -> String {
    guard let error else { return PassStrings.errorsGeneric }
    if error.isNetwork { return PassStrings.errorsOffline }
    if error.code == "CRYPTO_ERROR" { return PassStrings.errorsCrypto }
    switch error.status {
    case 403: return PassStrings.errorsForbidden
    case 404: return PassStrings.errorsNotFound
    default: return PassStrings.errorsGeneric
    }
}

/// A server timestamp as the phone shows dates and times.
func formatWhen(_ iso: String) -> String {
    guard let date = PassLogic.parseDate(iso) else { return iso }
    return date.formatted(date: .abbreviated, time: .shortened)
}

/// The personal vault is named by what it is, not by its stored name.
func vaultLabel(_ vault: PassVault) -> String {
    vault.kind == .personal ? PassStrings.vaultsPersonal : vault.name
}

func typeLabel(_ kind: PassItem.Kind) -> String {
    switch kind {
    case .login: PassStrings.typesLogin
    case .note: PassStrings.typesNote
    case .card: PassStrings.typesCard
    }
}

/// The platform's icon for an item type (`ItemTypeIcon`: globe, sticky note, credit card).
func typeSymbol(_ kind: PassItem.Kind) -> String {
    switch kind {
    case .login: "lucide-globe"
    case .note: "lucide-sticky-note"
    case .card: "lucide-credit-card"
    }
}

/// The item type's icon, plain, in the muted colour unless told otherwise.
struct TypeIcon: View {
    let kind: PassItem.Kind
    var size: CGFloat = 18
    var color: Color = Tokens.Palette.mutedForeground

    var body: some View {
        LucideIcon(name: typeSymbol(kind), size: size)
            .foregroundStyle(color)
    }
}

extension PassItem {
    /// The logo the app has for it: a login's site, or the company in a card's title.
    var logo: String? {
        switch kind {
        case .login: PassBrands.logo(host: host)
        case .card: PassBrands.logo(cardTitle: title)
        case .note: nil
        }
    }
}

/// What stands in front of an item in a list: the company's logo on a white
/// tile, by day and by night, as an app icon. A login of any other site has
/// its first letter, in the company's own colour when we know it and else the
/// one the platform gives that name; a note or a card has its type's icon.
struct ItemMark: View {
    let item: PassItem
    var size: CGFloat = IconTile.side

    var body: some View {
        if let logo = item.logo {
            Image(logo)
                .resizable()
                .scaledToFit()
                .frame(width: size * 22 / 36, height: size * 22 / 36)
                .frame(width: size, height: size)
                .background(.white, in: IconTile.shape(size))
                .overlay(IconTile.shape(size).strokeBorder(Tokens.Palette.border, lineWidth: 1))
                .accessibilityHidden(true)
        } else {
            switch item.kind {
            case .login: AvatarView(name: item.title, size: size, fill: PassBrands.color(host: item.host).map(PassColors.rgb))
            case .note: IconTile(icon: typeSymbol(.note), color: PassColors.note, size: size)
            case .card: IconTile(icon: typeSymbol(.card), color: PassColors.card, size: size)
            }
        }
    }
}

/// The item's mark in its page's header, inside the glass circle: a logo
/// stands on the glass itself, without the lists' white tile. By night the
/// circle is white behind it, or a black logo would be gone.
struct ItemHeaderMark: View {
    let item: PassItem

    @Environment(\.colorScheme) private var scheme

    var body: some View {
        if let logo = item.logo {
            Image(logo)
                .resizable()
                .scaledToFit()
                .frame(width: 24, height: 24)
                .frame(width: 44, height: 44)
                .background(scheme == .dark ? Color.white : Color.clear, in: Circle())
                .accessibilityHidden(true)
        } else {
            ItemMark(item: item, size: 30)
        }
    }
}

/// A vault's tile: the personal one in WeldPass's own colour, a shared one in
/// the colour the platform gives its name.
struct VaultMark: View {
    let vault: PassVault
    var size: CGFloat = IconTile.side

    var body: some View {
        if vault.kind == .personal {
            IconTile(icon: "lucide-lock-keyhole", color: PassColors.brand, size: size)
        } else {
            IconTile(icon: "lucide-vault", color: PlatformColors.avatar(vault.name), size: size)
        }
    }
}

/// A white icon on a flat colour, in the shape of the platform's avatars.
struct IconTile: View {
    static let side: CGFloat = 40

    let icon: String
    let color: Color
    var size: CGFloat = IconTile.side

    static func shape(_ size: CGFloat) -> RoundedRectangle {
        RoundedRectangle(cornerRadius: size * 0.32, style: .continuous)
    }

    var body: some View {
        LucideIcon(name: icon, size: size * 0.5)
            .foregroundStyle(.white)
            .frame(width: size, height: size)
            .background(color, in: Self.shape(size))
            .accessibilityHidden(true)
    }
}

/// A server timestamp as time ago ("5 minutes ago", "yesterday"), like the platform's `TimeAgo`.
func formatAgo(_ iso: String) -> String {
    guard let date = PassLogic.parseDate(iso) else { return iso }
    return date.formatted(.relative(presentation: .named))
}
