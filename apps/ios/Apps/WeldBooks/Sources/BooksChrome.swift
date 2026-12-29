import SwiftUI
import UIKit
import WeldCore
import WeldUI

// The header WeldMail, WeldChat, WeldPass and WeldDrive have, on WeldBooks'
// tabs: adding on the left; the list's filter, search and the signed-in
// person's avatar on the right, each in a round glass button of its own, and
// no page title. A pushed screen has its name and the system's back button.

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

/// The flat colours of the tiles in lists.
enum TileColors {
    static let blue = Color(dayHex: 0x3B82F6, nightHex: 0x3B82F6)
    static let green = Color(dayHex: 0x10B981, nightHex: 0x10B981)
    static let amber = Color(dayHex: 0xF59E0B, nightHex: 0xF59E0B)
    static let red = Color(dayHex: 0xEF4444, nightHex: 0xEF4444)
    static let violet = Color(dayHex: 0x8B5CF6, nightHex: 0x8B5CF6)
    static let indigo = Color(dayHex: 0x4F46E5, nightHex: 0x6366F1)
    static let cyan = Color(dayHex: 0x06B6D4, nightHex: 0x06B6D4)
    static let pink = Color(dayHex: 0xEC4899, nightHex: 0xEC4899)
    static let slate = Color(dayHex: 0x64748B, nightHex: 0x64748B)
}

/// A white icon on a flat colour, in the shape of the platform's avatars. A
/// contact's tile (`ContactTile`) is as large, in softer colours.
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

/// A coloured icon on a soft area of the same colour: whose it is, where there is no picture.
struct SoftTile: View {
    let icon: String
    let color: UInt32
    var size: CGFloat = IconTile.side

    var body: some View {
        LucideIcon(name: icon, size: size * 0.5)
            .foregroundStyle(Color(dayHex: Self.mix(color, 0x000000, 0.14), nightHex: Self.mix(color, 0xFFFFFF, 0.3)))
            .frame(width: size, height: size)
            .background(Color(dayHex: Self.mix(color, 0xFFFFFF, 0.86), nightHex: Self.mix(color, 0x0A0A0A, 0.72)), in: IconTile.shape(size))
            .accessibilityHidden(true)
    }

    /// `a` with `share` of `b` in it.
    private static func mix(_ a: UInt32, _ b: UInt32, _ share: Double) -> UInt32 {
        [16, 8, 0].reduce(0) { sum, shift in
            let from = Double((a >> UInt32(shift)) & 0xFF), to = Double((b >> UInt32(shift)) & 0xFF)
            return sum | UInt32((from + (to - from) * share).rounded()) << UInt32(shift)
        }
    }
}

/// A customer's or supplier's tile: the icon of what they do, read from the
/// name. A name that doesn't tell gets a building or a person, in the colour
/// the platform gives that name.
struct ContactTile: View {
    let name: String?
    /// `person` or `company`, where that is known.
    var kind: String?
    var size: CGFloat = IconTile.side

    /// Read once for each name: a list asks again for every row it draws.
    @MainActor private static var trades: [String: Trade?] = [:]

    private var trade: Trade? {
        guard kind != "person", let name else { return nil }
        if let known = Self.trades[name] { return known }
        let trade = Trade.of(name)
        Self.trades[name] = .some(trade)
        return trade
    }

    var body: some View {
        if let trade {
            SoftTile(icon: "lucide-\(trade.icon)", color: trade.color, size: size)
        } else {
            let company = kind == "company" || (kind != "person" && Trade.isCompany(name ?? ""))
            SoftTile(icon: company ? "lucide-building-2" : "lucide-user-round", color: PlatformColors.avatarHex(name ?? ""), size: size)
        }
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
    func solidHeader() -> some View {
        overlay(alignment: .top) {
            Color.clear
                .frame(height: 0)
                .background { Tokens.Palette.background.ignoresSafeArea(edges: .top) }
                .allowsHitTesting(false)
        }
        .modifier(NoTopFade())
    }

    /// The tab bar stands on the page's colour: what scrolls ends above it,
    /// rather than showing through the bar's glass.
    func solidTabBar() -> some View {
        overlay {
            GeometryReader { page in
                // Without the bar only the home indicator is there, which the page runs under.
                if page.safeAreaInsets.bottom > 50 {
                    Color.clear
                        .frame(height: 0)
                        .background { Tokens.Palette.background.ignoresSafeArea(.container, edges: .bottom) }
                        .frame(maxHeight: .infinity, alignment: .bottom)
                }
            }
            .allowsHitTesting(false)
        }
    }

    /// A tab's first screen: the round buttons, no title.
    func tabHeader(search: SearchKind, filters: [Choice] = [], selected: Binding<String>? = nil) -> some View {
        modifier(TabHeader(search: search, filters: filters, selected: selected))
    }
}

/// The buttons get the app's objects handed to them: when a tab comes back from
/// behind the scanner the bar measures them on their own, before the tab's
/// environment reaches them, and reading a missing object ends the app.
private struct TabHeader: ViewModifier {
    let search: SearchKind
    let filters: [Choice]
    let selected: Binding<String>?

    @Environment(Books.self) private var books
    @Environment(BooksNavigator.self) private var navigator
    @Environment(\.booksAccount) private var account

    func body(content: Content) -> some View {
        content
            .navigationTitle("")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { AddMenu().environment(navigator) }
                if let selected {
                    ToolbarItem(placement: .topBarTrailing) { FilterMenu(choices: filters, selected: selected) }
                    HeaderGap()
                }
                ToolbarItem(placement: .topBarTrailing) { SearchButton(kind: search).environment(navigator) }
                HeaderGap()
                ToolbarItem(placement: .topBarTrailing) {
                    AccountMenu()
                        .environment(books)
                        .environment(navigator)
                        .environment(\.booksAccount, account)
                }
            }
            .solidHeader()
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

/// The plus: what can be added, in a short menu.
struct AddMenu: View {
    @Environment(BooksNavigator.self) private var navigator

    var body: some View {
        Menu {
            entry(BooksStrings.dashboardInvoice, "lucide-receipt-text", .newInvoice, tag: "action-invoice")
            entry(BooksStrings.dashboardExpense, "lucide-credit-card", Route.quickExpenseBlank, tag: "action-expense")
            entry(BooksStrings.reconciliationBill, "lucide-file-text", Route.newBillBlank, tag: "action-bill")
            entry(BooksStrings.scanScanReceipt, "lucide-camera", .scan, tag: "action-scan")
            entry(BooksStrings.contactNewContact, "lucide-user-plus", .newContact, tag: "action-contact")
        } label: {
            Image("lucide-plus")
        }
        .menuOrder(.fixed)
        .accessibilityLabel(BooksStrings.lineItemsAdd)
        .accessibilityIdentifier("add-menu")
    }

    private func entry(_ label: String, _ icon: String, _ route: Route, tag: String) -> some View {
        Button { navigator.open(route) } label: { Label(label, image: icon) }
            .accessibilityIdentifier(tag)
    }
}

/// The plus of a list that adds one thing.
struct AddButton: View {
    let label: String
    let tag: String
    let action: () -> Void

    var body: some View {
        Button(action: action) { Image("lucide-plus") }
            .accessibilityLabel(label)
            .accessibilityIdentifier(tag)
    }
}

struct SearchButton: View {
    let kind: SearchKind

    @Environment(BooksNavigator.self) private var navigator

    var body: some View {
        Button { navigator.open(.search(kind)) } label: { Image("lucide-search") }
            .accessibilityLabel(CoreStrings.commonSearch)
            .accessibilityIdentifier("search-open")
    }
}

/// The list's filter. The first choice is everything; the icon is blue while another one is on.
struct FilterMenu: View {
    let choices: [Choice]
    @Binding var selected: String

    private var filtering: Bool { selected != choices.first?.key }

    var body: some View {
        Menu {
            Picker(selection: $selected) {
                ForEach(choices) { choice in
                    Text(choice.label).tag(choice.key)
                }
            } label: {
                EmptyView()
            }
            .pickerStyle(.inline)
        } label: {
            Image("lucide-list-filter")
                .renderingMode(.template)
                .foregroundStyle(filtering ? Color(dayHex: 0x2563EB, nightHex: 0x3B82F6) : Tokens.Palette.foreground)
        }
        .accessibilityLabel(BooksStrings.documentStatus)
        .accessibilityValue(choices.first { $0.key == selected }?.label ?? "")
        .accessibilityIdentifier("list-filter")
    }
}

/// Who is signed in, for the avatar's menu.
struct BooksAccount: Equatable {
    let person: Person
    let workspace: WorkspaceRef
    let workspaces: [WorkspaceRef]
}

extension EnvironmentValues {
    @Entry var booksAccount: BooksAccount?
}

/// The signed-in person's avatar: settings, the companies whose books are
/// kept (and adding one), and the workspaces when there are more.
struct AccountMenu: View {
    @Environment(Books.self) private var books
    @Environment(BooksNavigator.self) private var navigator
    @Environment(\.booksAccount) private var account
    @Environment(\.displayScale) private var displayScale
    @Environment(\.colorScheme) private var colorScheme

    /// The avatar drawn as an image: the toolbar sets an image in a round glass
    /// button, as search's, where it gives a view a wider capsule.
    private var avatarImage: Image {
        drawn(account?.person.name ?? account?.person.email, size: 32, corner: 13) ?? Image("lucide-settings")
    }

    /// An avatar as a picture, for the toolbar and the menu, which take no views.
    private func drawn(_ name: String?, size: CGFloat, corner: CGFloat) -> Image? {
        let renderer = ImageRenderer(content:
            AvatarView(name: name, size: size)
                .clipShape(RoundedRectangle(cornerRadius: corner, style: .continuous))
                .environment(\.colorScheme, colorScheme)
        )
        renderer.scale = displayScale
        return renderer.uiImage.map { Image(uiImage: $0).renderingMode(.original) }
    }

    /// Whose books are open; choosing another opens those.
    private var company: Binding<String> {
        Binding(
            get: { books.entities.activeId ?? "" },
            set: { id in if id != books.entities.activeId { books.entities.select(id) } }
        )
    }

    var body: some View {
        Menu {
            Section(account?.person.email ?? account?.person.name ?? "") {
                Button { navigator.open(.settings) } label: {
                    Label(CoreStrings.settingsTitle, image: "lucide-settings")
                }
                .accessibilityIdentifier("open-settings")
            }
            Section(BooksStrings.administrationsTitle) {
                Picker(selection: company) {
                    ForEach(books.entities.entities) { entity in
                        Label { Text(entity.name) } icon: { drawn(entity.name, size: 24, corner: 7) }
                            .tag(entity.id)
                            .accessibilityIdentifier("company-\(entity.id)")
                    }
                } label: {
                    EmptyView()
                }
                .pickerStyle(.inline)
                Button { books.entities.openSwitcher() } label: {
                    Label(BooksStrings.administrationsAdd, image: "lucide-plus")
                }
                .accessibilityIdentifier("company-add")
            }
            if let account, account.workspaces.count > 1 {
                Section(CoreStrings.settingsSwitchWorkspace) {
                    ForEach(account.workspaces) { workspace in
                        option(
                            workspace.name.isEmpty ? CoreStrings.settingsWorkspace : workspace.name,
                            on: workspace.id == account.workspace.id, tag: "workspace-\(workspace.id)"
                        ) {
                            books.env.chooseWorkspace(workspace.id)
                        }
                    }
                }
            }
        } label: {
            avatarImage
        }
        .accessibilityLabel(CoreStrings.settingsAccount)
        .accessibilityIdentifier("open-account")
    }

    @ViewBuilder
    private func option(_ name: String, on: Bool, tag: String, choose: @escaping () -> Void) -> some View {
        Button { if !on { choose() } } label: {
            if on { Label(name, image: "lucide-check") } else { Text(name) }
        }
        .accessibilityIdentifier(tag)
    }
}
