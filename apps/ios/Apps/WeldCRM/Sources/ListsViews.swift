import SwiftUI
import WeldCore
import WeldUI

// The lists and a list's members: `ui/ListsScreens.kt` in the Android app.

/// The list tile's colours, as the Expo app's (indigo).
private let listTileBackground = Color(argb: 0xFFE0_E7FF)
private let listTileIcon = Color(argb: 0xFF4F_46E5)

/// A list's kind filter: all lists, or company or person lists.
private let kindAll = "all"

private func memberCountText(_ kind: RecordKind, _ count: Int) -> String {
    kind == .company ? CRMStrings.listsMemberCountCompany(count) : CRMStrings.listsMemberCountPerson(count)
}

/// The new-list kind chips' keys: the Android tags are `list-kind-COMPANY` and
/// `list-kind-PERSON` (Kotlin's enum names), so the Maestro flows match.
private func kindKey(_ kind: RecordKind) -> String {
    kind == .company ? "COMPANY" : "PERSON"
}

/// A list's icon in an indigo tile: a building for companies, a person (round) for people.
private struct ListTile: View {
    let kind: RecordKind

    var body: some View {
        Image(systemName: kind == .company ? "building.2" : "person")
            .font(.system(size: 17))
            .foregroundStyle(listTileIcon)
            .frame(width: 38, height: 38)
            .background(listTileBackground, in: shape)
            .accessibilityHidden(true)
    }

    private var shape: AnyShape {
        kind == .person ? AnyShape(Circle()) : AnyShape(RoundedRectangle(cornerRadius: 12))
    }
}

/// The lists (the Expo app's `app/lists/index.tsx`): search, a kind filter,
/// "New list" (a name and what it contains). Swiping (or a long press) renames
/// or deletes a list. `ListsScreen(repository, nav)`.
struct ListsView: View {
    let store: CRMStore
    let nav: CRMNav

    @State private var kind = kindAll
    @State private var creating = false
    @State private var created: CRMList?
    @State private var renaming: CRMList?
    @State private var deleting: CRMList?
    @State private var lists = PagedList<CRMList>()

    var body: some View {
        let filtered = !lists.searchText.trimmed.isEmpty || kind != kindAll
        CRMPage(CRMStrings.listsTitle, onRefresh: { await lists.refresh() }) {
            SearchField(text: lists.searchBinding, placeholder: CRMStrings.listsSearchPlaceholder, tag: "lists-search")
            FilterChips(
                [
                    Choice(kindAll, CRMStrings.listsFilterAll),
                    Choice(RecordKind.company.rawValue, CRMStrings.listsKindCompany),
                    Choice(RecordKind.person.rawValue, CRMStrings.listsKindPerson),
                ],
                selected: kind,
                tagPrefix: "lists-filter"
            ) { kind = $0 }
        } content: {
            PagedRows(
                lists,
                emptyTitle: filtered ? CRMStrings.listsEmptyFiltered : CRMStrings.listsEmpty,
                emptyDescription: filtered ? nil : CRMStrings.listsEmptyHint
            ) { list in
                let count = memberCountText(list.kind, list.memberCount)
                RecordRow(
                    list.name,
                    subtitle: list.description.map { "\(count) · \($0)" } ?? count,
                    tag: "list-row",
                    actions: [
                        SheetAction(CRMStrings.listsRename, tag: "list-rename", systemImage: "pencil") { renaming = list },
                        SheetAction(CRMStrings.listsDeleteList, tag: "list-delete", destructive: true, systemImage: "trash") { deleting = list },
                    ],
                    onClick: { open(list) }
                ) {
                    ListTile(kind: list.kind)
                }
            }
        }
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button {
                    creating = true
                } label: {
                    Image(systemName: "plus")
                }
                .accessibilityLabel(CRMStrings.listsAdd)
                .tagged("list-new")
            }
        }
        .pages(lists, store: store, id: AnyHashable(kind)) { search, cursor in
            try await store.lists(search: search, cursor: cursor, kind: RecordKind.of(kind))
        }
        .sheet(isPresented: $creating, onDismiss: openCreated) {
            NewListSheet(store: store) { list in
                created = list
                creating = false
            }
        }
        .sheet(item: $renaming) { list in
            TextPromptSheet(
                CRMStrings.listsRenameTitle,
                label: CRMStrings.listsNameLabel,
                initial: list.name,
                confirm: CRMStrings.commonSave,
                onConfirm: { name in rename(list, to: name) }
            )
        }
        .confirmDialog(
            item: $deleting,
            title: { _ in CRMStrings.listsDeleteTitle },
            message: { CRMStrings.listsDeleteMessage(name: $0.name) },
            confirm: CRMStrings.commonDelete,
            destructive: true
        ) { list in
            delete(list)
        }
    }

    private func open(_ list: CRMList) {
        nav.open(.listDetail(id: list.id, name: list.name, kind: list.kind))
    }

    /// A list just made opens once its sheet is down.
    private func openCreated() {
        guard let list = created else { return }
        created = nil
        nav.notify(CRMStrings.listsCreatedToast)
        open(list)
    }

    private func rename(_ list: CRMList, to name: String) {
        Task {
            do {
                _ = try await store.renameList(list.id, name: name)
                nav.notify(CRMStrings.listsRenamedToast)
            } catch {
                nav.notify(CRMStrings.listsRenameFailed)
            }
        }
    }

    private func delete(_ list: CRMList) {
        Task {
            do {
                try await store.deleteList(list.id)
                lists.remove { $0.id == list.id }
                nav.notify(CRMStrings.listsDeletedToast)
            } catch {
                nav.notify(CRMStrings.listsDeleteFailed)
            }
        }
    }
}

/// A name and kind for a new list; the kind is fixed once the list exists.
/// Cancel and Create are tagged `cancel` and `confirm`; a failure stays on it.
private struct NewListSheet: View {
    let store: CRMStore
    let onCreated: (CRMList) -> Void

    @State private var name = ""
    @State private var kind: RecordKind = .company
    @State private var error: String?
    @State private var saving = false
    @State private var failure: String?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let nameLabel = CRMStrings.listsNameLabel
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Tokens.Spacing.xs) {
                    FormField(
                        nameLabel,
                        text: Binding(get: { name }, set: { name = $0; error = nil }),
                        placeholder: CRMStrings.listsNamePlaceholder,
                        required: true,
                        error: error,
                        tag: "list-name"
                    )
                    FieldLabel(CRMStrings.listsKindLabel)
                    ChipChoices(
                        [
                            Choice(kindKey(.company), CRMStrings.listsKindCompany),
                            Choice(kindKey(.person), CRMStrings.listsKindPerson),
                        ],
                        selected: kindKey(kind),
                        tagPrefix: "list-kind"
                    ) { key in
                        kind = key == kindKey(.person) ? .person : .company
                    }
                    Text(CRMStrings.listsKindHint)
                        .font(.inter(.caption))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                    if let failure {
                        Text(failure)
                            .font(.inter(.caption))
                            .foregroundStyle(Tokens.Status.danger)
                    }
                }
                .padding(Tokens.Spacing.l)
            }
            .background(Tokens.Palette.background)
            .navigationTitle(CRMStrings.listsCreateTitle)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(CRMStrings.commonCancel) { dismiss() }
                        .disabled(saving)
                        .tagged("cancel")
                }
                ToolbarItem(placement: .confirmationAction) {
                    if saving {
                        ProgressView()
                    } else {
                        Button(CRMStrings.commonCreate) { submit(nameLabel) }
                            .tagged("confirm")
                    }
                }
            }
        }
        .presentationDetents([.medium, .large])
        .interactiveDismissDisabled(saving)
    }

    private func submit(_ nameLabel: String) {
        if saving { return }
        if name.trimmed.isEmpty {
            error = CRMStrings.validationRequired(field: nameLabel)
            return
        }
        saving = true
        failure = nil
        let chosen = kind
        let text = String(name.prefix(255))
        Task {
            do {
                let list = try await store.createList(name: text, kind: chosen)
                onCreated(list)
            } catch {
                failure = CRMStrings.listsCreateFailed
            }
            saving = false
        }
    }
}

/// A list with its members.
private struct ListWithMembers {
    var list: CRMList
    var members: [ListMember]
}

@MainActor
private func loadListDetail(_ store: CRMStore, id: String, kindHint: RecordKind?) async throws -> ListWithMembers {
    // A list's kind never changes, so a hint from the previous screen lets both requests go out together.
    async let listCall = store.list(id)
    let hinted: Task<[ListMember], Error>? = kindHint.map { kind in
        Task { @MainActor in try await store.listMembers(id, kind: kind) }
    }
    let list: CRMList
    do {
        list = try await listCall
    } catch {
        hinted?.cancel()
        throw error
    }
    if let hinted, kindHint == list.kind {
        return ListWithMembers(list: list, members: try await hinted.value)
    }
    hinted?.cancel()
    return ListWithMembers(list: list, members: try await store.listMembers(id, kind: list.kind))
}

/// A list (the Expo app's `app/lists/[id].tsx`): its members (tap one to
/// open it, × to take it out), "Add to list" through the company or person
/// picker, and rename or delete the list. `ListDetailScreen(repository, id, name, kind, nav)`.
struct ListDetailView: View {
    let store: CRMStore
    let id: String
    let name: String?
    let kind: RecordKind?
    let nav: CRMNav

    @State private var loader = Loader<ListWithMembers>()
    @State private var picking = false
    @State private var menuOpen = false
    @State private var renaming = false
    @State private var confirmDelete = false
    @State private var removing: ListMember?
    @State private var adding = false

    var body: some View {
        let detail = loader.data
        let listKind = detail?.list.kind ?? kind ?? .company
        let title = detail?.list.name ?? name ?? CRMStrings.listsTitle
        CRMPage(title, onRefresh: { await loader.refresh() }) {
            if let detail {
                VStack(alignment: .leading, spacing: 2) {
                    Text(memberCountText(listKind, detail.members.count))
                        .font(.inter(.subheadline, weight: .semibold))
                        .foregroundStyle(Tokens.Palette.foreground)
                    if let description = detail.list.description {
                        Text(description)
                            .font(.inter(.caption))
                            .foregroundStyle(Tokens.Palette.mutedForeground)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, Tokens.Spacing.l)
                .padding(.vertical, Tokens.Spacing.m)
                .accessibilityElement(children: .combine)
                .tagged("list-summary")
                Rectangle()
                    .fill(Tokens.Palette.border)
                    .frame(height: 1)
            }
        } content: {
            QueryRows(loader) { data in
                if data.members.isEmpty {
                    EmptyRow(
                        listKind == .company ? CRMStrings.listsEmptyMembersCompany : CRMStrings.listsEmptyMembersPerson,
                        description: CRMStrings.listsEmptyMembersHint
                    )
                } else {
                    ForEach(data.members) { member in
                        MetaRow(
                            member.name,
                            subtitle: member.subtitle,
                            tag: "list-member-row",
                            onClick: {
                                nav.open(member.kind == .company ? .company(id: member.id, name: member.name) : .person(id: member.id, name: member.name))
                            },
                            leading: {
                                InitialsTile(name: member.name, round: member.kind == .person)
                            },
                            trailing: {
                                Button {
                                    removing = member
                                } label: {
                                    Image(systemName: "xmark")
                                        .font(.system(size: 15, weight: .medium))
                                        .foregroundStyle(Tokens.Palette.mutedForeground)
                                        .frame(width: 32, height: 32)
                                        .contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)
                                .accessibilityLabel(CRMStrings.listsRemoveMember(name: member.name))
                                .tagged("list-member-remove")
                            }
                        )
                    }
                }
            }
        }
        .toolbar {
            if detail != nil {
                ToolbarItemGroup(placement: .primaryAction) {
                    Button {
                        picking = true
                    } label: {
                        Image(systemName: "plus")
                    }
                    .accessibilityLabel(CRMStrings.listsAddMember)
                    .tagged("list-add-member")
                    Button {
                        menuOpen = true
                    } label: {
                        Image(systemName: "ellipsis.circle")
                    }
                    .accessibilityLabel(CRMStrings.listsActionsFor(name: title))
                    .tagged("list-actions")
                }
            }
        }
        .loads(loader, store: store, id: AnyHashable(id)) {
            try await loadListDetail(store, id: id, kindHint: kind)
        }
        .onChange(of: loader.state.error) { _, error in
            if error != nil {
                nav.notify(loader.data != nil ? CRMStrings.listsMembersLoadFailed : CRMStrings.listsNotFound)
            }
        }
        .sheet(isPresented: $picking) {
            if let detail {
                RecordPickerSheet(store: store, kind: listKind, excludeIds: Set(detail.members.map(\.id))) { picked in
                    picking = false
                    addMember(picked)
                }
            }
        }
        .actionsDialog(
            title,
            isPresented: $menuOpen,
            actions: [
                SheetAction(CRMStrings.listsRename, tag: "list-rename") { renaming = true },
                SheetAction(CRMStrings.listsDeleteList, tag: "list-delete", destructive: true) { confirmDelete = true },
            ]
        )
        .sheet(isPresented: $renaming) {
            if let detail {
                TextPromptSheet(
                    CRMStrings.listsRenameTitle,
                    label: CRMStrings.listsNameLabel,
                    initial: detail.list.name,
                    confirm: CRMStrings.commonSave,
                    onConfirm: { newName in rename(to: newName) }
                )
            }
        }
        .confirmDialog(
            CRMStrings.listsDeleteTitle,
            isPresented: $confirmDelete,
            message: CRMStrings.listsDeleteMessage(name: title),
            confirm: CRMStrings.commonDelete,
            destructive: true
        ) {
            deleteList()
        }
        .confirmDialog(
            item: $removing,
            title: { _ in CRMStrings.listsRemoveTitle },
            message: { CRMStrings.listsRemoveMessage(name: $0.name) },
            confirm: CRMStrings.commonDelete,
            destructive: true
        ) { member in
            remove(member)
        }
    }

    private func addMember(_ picked: PickedRecord) {
        if adding { return }
        adding = true
        let memberName = picked.ref.name ?? ""
        Task {
            do {
                let added = try await store.addListMembers(id, entityIds: [picked.ref.id])
                if added == 0 {
                    nav.notify(CRMStrings.listsAlreadyInList(name: memberName))
                } else {
                    if var current = loader.data {
                        let member = ListMember(
                            id: picked.ref.id,
                            memberId: "",
                            kind: picked.ref.kind,
                            name: memberName,
                            subtitle: picked.subtitle,
                            email: picked.email,
                            addedAt: WeldDate.timestampString(Date())
                        )
                        current.members = [member] + current.members.filter { $0.id != member.id }
                        loader.set(current)
                    }
                    nav.notify(CRMStrings.listsAddedToast(name: memberName))
                }
            } catch {
                nav.notify(CRMStrings.listsAddFailed)
            }
            adding = false
        }
    }

    private func rename(to newName: String) {
        Task {
            do {
                let renamed = try await store.renameList(id, name: newName)
                if var current = loader.data {
                    let list = current.list
                    current.list = CRMList(
                        id: list.id,
                        name: renamed.name,
                        kind: list.kind,
                        description: list.description,
                        memberCount: list.memberCount,
                        createdAt: list.createdAt,
                        updatedAt: renamed.updatedAt
                    )
                    loader.set(current)
                }
                nav.notify(CRMStrings.listsRenamedToast)
            } catch {
                nav.notify(CRMStrings.listsRenameFailed)
            }
        }
    }

    private func deleteList() {
        Task {
            do {
                try await store.deleteList(id)
                nav.notify(CRMStrings.listsDeletedToast)
                nav.back()
            } catch {
                nav.notify(CRMStrings.listsDeleteFailed)
            }
        }
    }

    private func remove(_ member: ListMember) {
        Task {
            do {
                try await store.removeListMember(id, entityId: member.id)
                if var current = loader.data {
                    current.members = current.members.filter { $0.id != member.id }
                    loader.set(current)
                }
                nav.notify(CRMStrings.listsRemovedToast)
            } catch {
                nav.notify(CRMStrings.listsRemoveFailed)
            }
        }
    }
}
