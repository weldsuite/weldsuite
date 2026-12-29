import SwiftUI
import WeldCore
import WeldUI

/// A list of items: all of them grouped by vault, as the platform's Passwords
/// page, one vault's, or what a search finds. The words and the type filter
/// run on the phone over what a list carries (titles, usernames, sites),
/// never a secret, so a keystroke costs no request.
struct ItemListView: View {
    let env: AppEnvironment
    let store: PassStore
    let vaultID: String?
    /// The type shown; nil for everything.
    let kind: PassItem.Kind?
    /// The words looked for; nil outside the search.
    var query: String?
    /// A search with nothing to look for yet: the list shows nothing.
    var idle = false
    var emptyTitle = PassStrings.itemsEmpty
    var emptyDescription = PassStrings.itemsEmptyDescription
    var note: String?
    /// "Add item" in the empty state, where the person may add one.
    var onAdd: ((NewItem) -> Void)?
    let onEdit: (ItemRoute) -> Void

    @Environment(ToastCenter.self) private var toast
    /// The item a held row's menu asks to delete.
    @State private var doomed: PassItem?
    @State private var confirmDelete = false

    var body: some View {
        let state = store.items
        let visible = idle ? [] : PassLogic.filterItems(state.data ?? [], query: query ?? "", kind: kind, vaultID: vaultID)
        // All items are grouped by vault, as on the platform; inside a vault they aren't.
        let groups: [PassLogic.VaultGroup] = {
            guard vaultID == nil, let vaults = store.vaults.data else { return [PassLogic.VaultGroup(vault: nil, items: visible)] }
            return PassLogic.groupByVault(visible, vaults: vaults)
        }()
        List {
            if query == nil, vaultID == nil, store.offline.isOffline, let copy = store.offline.readable {
                Label {
                    Text(PassStrings.itemsOfflineBanner(time: formatWhen(copy.syncedAt)))
                } icon: {
                    LucideIcon(name: "lucide-cloud-off")
                }
                .font(.inter(.footnote))
                .foregroundStyle(Tokens.Palette.mutedForeground)
                .plainListRow()
                .accessibilityIdentifier("offline-banner")
            }
            if let note {
                Text(note)
                    .font(.inter(.footnote))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                    .plainListRow()
            }

            if idle {
                EmptyView()
            } else if state.data == nil, state.error == nil {
                ProgressView().frame(maxWidth: .infinity).plainListRow()
            } else if state.data == nil {
                EmptyMessage(
                    icon: "lucide-triangle-alert",
                    title: passErrorMessage(state.error),
                    action: (label: PassStrings.commonTryAgain, id: "retry", run: { Task { await store.refresh() } })
                )
                .plainListRow()
            } else if visible.isEmpty {
                Group {
                    if query == nil, kind == nil {
                        EmptyMessage(
                            icon: "lucide-lock-keyhole",
                            title: emptyTitle,
                            description: emptyDescription,
                            add: onAdd
                        )
                    } else {
                        EmptyMessage(
                            icon: "lucide-search-x",
                            title: PassStrings.itemsNoMatches,
                            description: PassStrings.itemsNoMatchesDescription
                        )
                    }
                }
                .plainListRow()
            } else {
                ForEach(groups) { group in
                    if let vault = group.vault {
                        Section {
                            rows(group.items)
                        } header: {
                            GroupHeader(vault: vault, label: vaultLabel(vault), count: group.items.count)
                        }
                    } else {
                        Section { rows(group.items) }
                    }
                }
            }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .background(Tokens.Palette.background)
        .refreshable { await store.refresh() }
        .deleteItemAlert(doomed, vault: doomed.flatMap(vault(of:)), isPresented: $confirmDelete) {
            if let doomed { delete(doomed) }
        }
    }

    private func vault(of item: PassItem) -> PassVault? {
        store.vaults.data?.first { $0.id == item.vaultID }
    }

    private func delete(_ item: PassItem) {
        Task {
            do {
                try await store.delete(vaultID: item.vaultID, itemID: item.id)
                toast.show(PassStrings.itemDeleted)
            } catch {
                toast.show(passErrorMessage(error as? APIError))
            }
        }
    }

    /// A tap opens the item; holding its row shows what the ⋮ menu on its page has.
    private func rows(_ items: [PassItem]) -> some View {
        ForEach(items) { item in
            NavigationLink(value: PassScreen.item(ItemRoute(vaultID: item.vaultID, itemID: item.id))) {
                ItemRow(item: item)
            }
            .contextMenu {
                ItemMenuActions(
                    item: item, vault: vault(of: item), copier: ItemCopier(env: env, store: store, toast: toast),
                    onEdit: { onEdit(ItemRoute(vaultID: item.vaultID, itemID: item.id)) },
                    onDelete: {
                        doomed = item
                        confirmDelete = true
                    }
                )
            }
            .platformRow(last: item.id == items.last?.id)
            .accessibilityIdentifier("item-\(item.title)")
        }
    }
}

/// One item: its logo or coloured tile, the title with a green shield when it
/// has a 2FA code, and the username and site under it.
private struct ItemRow: View {
    let item: PassItem

    var body: some View {
        HStack(spacing: Tokens.Spacing.m) {
            ItemMark(item: item)
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(item.title)
                        .font(.inter(.callout, weight: .medium))
                        .foregroundStyle(Tokens.Palette.foreground)
                        .lineLimit(1)
                    if item.hasTotp {
                        LucideIcon(name: "lucide-shield-check", size: 14)
                            .foregroundStyle(Tokens.Status.success)
                            .accessibilityHidden(false)
                            .accessibilityLabel(PassStrings.itemsHasTotp)
                    }
                }
                let supporting = [item.subtitle, item.host].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
                if !supporting.isEmpty {
                    Text(supporting)
                        .font(.inter(.footnote))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                        .lineLimit(1)
                }
            }
        }
        .padding(.vertical, 2)
    }
}

/// The vaults the person can see: their personal vault first, then shared ones by name.
struct VaultsView: View {
    let store: PassStore

    var body: some View {
        let state = store.vaults
        let sorted = PassLogic.sortVaults(state.data ?? [])
        List {
            if state.data == nil, state.error == nil {
                ProgressView().frame(maxWidth: .infinity).plainListRow()
            } else if state.data == nil {
                EmptyMessage(
                    icon: "lucide-triangle-alert",
                    title: passErrorMessage(state.error),
                    action: (label: PassStrings.commonTryAgain, id: "retry", run: { Task { await store.refresh() } })
                )
                .plainListRow()
            } else if sorted.isEmpty {
                EmptyMessage(
                    icon: "lucide-lock-keyhole",
                    title: PassStrings.vaultsEmpty,
                    description: PassStrings.vaultsEmptyDescription
                )
                .plainListRow()
            } else {
                ForEach(sorted) { vault in
                    NavigationLink(value: PassScreen.vault(vault.id)) {
                        VaultRow(vault: vault)
                    }
                    .platformRow(last: vault.id == sorted.last?.id)
                    .accessibilityIdentifier("vault-\(vault.kind == .personal ? "personal" : vault.name)")
                }
            }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .background(Tokens.Palette.background)
        .refreshable { await store.refresh() }
    }
}

/// One vault: its tile, the name with the item and member counts under it, and
/// your role as a badge. Its description is on the platform only.
private struct VaultRow: View {
    let vault: PassVault

    var body: some View {
        HStack(spacing: Tokens.Spacing.m) {
            VaultMark(vault: vault)
            VStack(alignment: .leading, spacing: 2) {
                Text(vaultLabel(vault))
                    .font(.inter(.callout, weight: .medium))
                    .foregroundStyle(Tokens.Palette.foreground)
                    .lineLimit(1)
                if !counts.isEmpty {
                    Text(counts)
                        .font(.inter(.caption))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                }
            }
            Spacer(minLength: 0)
            roleBadge
        }
        .padding(.vertical, 2)
    }

    /// "Your role": a neutral badge, or an amber "Not a member" for an admin outside the vault.
    @ViewBuilder private var roleBadge: some View {
        switch vault.role {
        case nil: StatusBadge(PassStrings.vaultsRolesNone, color: Tokens.Status.warning)
        case .viewer: NeutralBadge(PassStrings.vaultsRolesViewer)
        case .editor: NeutralBadge(PassStrings.vaultsRolesEditor)
        case .manager: NeutralBadge(PassStrings.vaultsRolesManager)
        }
    }

    /// "12 items · 4 members": the platform's Items and Members columns. A
    /// personal vault has no members to count, and an admin outside a vault
    /// sees no items.
    private var counts: String {
        var parts: [String] = []
        if vault.role != nil { parts.append(PassStrings.itemsCount(vault.itemCount ?? 0)) }
        if vault.kind == .shared { parts.append(PassStrings.vaultsMembers(vault.memberCount ?? 0)) }
        return parts.joined(separator: " · ")
    }
}

/// One vault's items: the platform's vault page. Adding is offered where the person may write.
struct VaultView: View {
    let env: AppEnvironment
    let store: PassStore
    let vaultID: String
    let onSearch: () -> Void
    let onAdd: (NewItem) -> Void
    let onEdit: (ItemRoute) -> Void

    /// The type shown; nil for everything.
    @State private var kind: PassItem.Kind?

    var body: some View {
        let vault = store.vaults.data?.first { $0.id == vaultID }
        let canAdd = PassLogic.canEdit(vault)
        Group {
            if PassLogic.isNonMemberView(vault) {
                ScrollView {
                    EmptyMessage(
                        icon: "lucide-lock-keyhole",
                        title: PassStrings.vaultsNotMemberTitle,
                        description: PassStrings.vaultsNotMember
                    )
                }
            } else {
                ItemListView(
                    env: env,
                    store: store,
                    vaultID: vaultID,
                    kind: kind,
                    emptyTitle: PassStrings.vaultsNoItems,
                    // A personal vault isn't shared: its note says "Only you can see this vault".
                    emptyDescription: vault?.kind == .personal
                        ? PassStrings.vaultsNoItemsPersonalDescription
                        : PassStrings.vaultsNoItemsDescription,
                    note: note(vault),
                    onAdd: canAdd ? onAdd : nil,
                    onEdit: onEdit
                )
            }
        }
        .navigationTitle(vault.map(vaultLabel) ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if canAdd {
                ToolbarItem(placement: .topBarLeading) { AddItemMenu(id: "add-item-in-vault", add: onAdd) }
            }
            if !PassLogic.isNonMemberView(vault) {
                ToolbarItem(placement: .topBarTrailing) { TypeFilterMenu(kind: $kind) }
                HeaderGap()
                ToolbarItem(placement: .topBarTrailing) { SearchButton(action: onSearch) }
            }
        }
    }

    private func note(_ vault: PassVault?) -> String? {
        guard let vault else { return nil }
        if vault.kind == .personal { return PassStrings.vaultsPersonalDescription }
        return PassLogic.canEdit(vault) ? nil : PassStrings.vaultsReadOnly
    }
}
