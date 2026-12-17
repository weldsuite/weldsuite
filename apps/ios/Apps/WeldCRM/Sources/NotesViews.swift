import SwiftUI
import WeldCore
import WeldUI

// The notes and a note: `ui/NotesScreens.kt` in the Android app.

/// A pinned note's star, as the platform's (amber).
private let pinColor = Color(argb: 0xFFF5_9E0B)

private func recordRoute(_ record: RecordRef) -> CRMRoute {
    record.kind == .company ? .company(id: record.id, name: record.name) : .person(id: record.id, name: record.name)
}

/// Every note in the workspace (the Expo app's `app/notes/index.tsx`), pinned
/// first, then by day, like the web's Notes page; search, "New note", and a
/// swipe (or long press) to pin or unpin one. `NotesScreen(repository, nav)`.
struct NotesView: View {
    let store: CRMStore
    let nav: CRMNav

    @State private var list = PagedList<Note>()
    @State private var members: [Member]?

    var body: some View {
        CRMPage(CRMStrings.notesTitle, onRefresh: { await list.refresh() }) {
            SearchField(text: list.searchBinding, placeholder: CRMStrings.notesSearch, tag: "notes-search")
        } content: {
            if list.items.isEmpty, list.loading {
                LoadingRow()
            } else if list.items.isEmpty, list.error != nil {
                FailedRow(error: list.error) { list.retry() }
            } else if list.items.isEmpty {
                EmptyRow(CRMStrings.notesEmptyTitle, description: CRMStrings.notesEmptyText)
            } else {
                ForEach(CRMLogic.groupNotes(list.items)) { group in
                    Section {
                        ForEach(group.notes) { note in
                            noteRow(note)
                        }
                    } header: {
                        SectionHeader(noteSectionLabel(group.section))
                    }
                }
                if list.hasMore {
                    Group {
                        if list.loadingMore {
                            ProgressView()
                        } else {
                            Button(CRMStrings.commonLoadMore) {
                                Task { await list.loadMore() }
                            }
                            .font(.inter(.subheadline, weight: .medium))
                            .tagged("load-more")
                        }
                    }
                    .frame(maxWidth: .infinity)
                    .padding(Tokens.Spacing.m)
                    .crmRow()
                    .listRowSeparator(.hidden)
                }
            }
        }
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button {
                    nav.open(.note(id: nil))
                } label: {
                    LucideIcon("lucide-plus")
                }
                .accessibilityLabel(CRMStrings.notesAdd)
                .tagged("note-new")
            }
        }
        .pages(list, store: store) { search, cursor in
            try await store.notes(search: search, cursor: cursor, limit: 50)
        }
        .task {
            if members == nil { members = await workspaceMembers(store) }
        }
    }

    private func noteRow(_ note: Note) -> some View {
        let preview = CRMLogic.htmlToText(note.html)
            .split(separator: "\n", omittingEmptySubsequences: false)
            .dropFirst()
            .joined(separator: " ")
            .trimmed
        let author = note.authorId.flatMap { id in members?.first { $0.userId == id }?.name }
        let time = timestampText(note.updatedAt)
        let meta = [note.record?.name, author, time.isEmpty ? nil : time].compactMap { $0 }.joined(separator: " · ")
        return MetaRow(
            note.subject,
            subtitle: preview.isEmpty ? nil : preview,
            meta: meta,
            tag: "note-row",
            actions: [
                SheetAction(
                    note.isFavorite ? CRMStrings.notesUnpin : CRMStrings.notesPin,
                    tag: "note-pin",
                    icon: note.isFavorite ? "lucide-star-off" : "lucide-star"
                ) {
                    setFavorite(note, !note.isFavorite)
                },
            ],
            onClick: { nav.open(.note(id: note.id)) }
        ) {
            if note.isFavorite {
                LucideIcon("lucide-star-filled")
                    .font(.system(size: 13))
                    .foregroundStyle(pinColor)
                    .accessibilityLabel(CRMStrings.notesSectionsPinned)
            }
        }
    }

    private func setFavorite(_ note: Note, _ favorite: Bool) {
        Task {
            do {
                try await store.setNoteFavorite(note.id, favorite: favorite)
            } catch {
                nav.notify(CRMStrings.notesSaveFailed)
            }
        }
    }
}

/// A note (the Expo app's `app/note/[id].tsx`): `id == nil` writes a new one
/// for `record`. A title and the text; pin, delete, and the company or person
/// it belongs to (fixed once written; tap to open it). A note the web
/// formatted is shown, not edited, so saving can't strip it.
/// `NoteScreen(repository, id, record, nav)`.
struct NoteView: View {
    let store: CRMStore
    let id: String?
    let record: RecordRef?
    let nav: CRMNav

    @State private var loader = Loader<Note?>()
    @State private var title = ""
    @State private var text = ""
    @State private var filled = false
    @State private var linked: RecordRef?
    @State private var favorite: Bool?
    @State private var error: String?
    @State private var saving = false
    @State private var confirmDelete = false

    init(store: CRMStore, id: String?, record: RecordRef?, nav: CRMNav) {
        self.store = store
        self.id = id
        self.record = record
        self.nav = nav
        _linked = State(initialValue: record)
    }

    private var isNew: Bool { id == nil }

    private var note: Note? {
        isNew ? nil : (loader.data ?? nil)
    }

    private var pinned: Bool {
        favorite ?? note?.isFavorite ?? false
    }

    var body: some View {
        content
            .toolbar {
                if note != nil {
                    ToolbarItemGroup(placement: .primaryAction) {
                        Button {
                            toggleFavorite()
                        } label: {
                            LucideIcon(pinned ? "lucide-star-filled" : "lucide-star")
                                .foregroundStyle(pinned ? pinColor : Tokens.Palette.foreground)
                        }
                        .accessibilityLabel(pinned ? CRMStrings.notesUnpin : CRMStrings.notesPin)
                        .tagged("note-pin")
                        Button(role: .destructive) {
                            confirmDelete = true
                        } label: {
                            LucideIcon("lucide-trash-2")
                                .foregroundStyle(Tokens.Status.danger)
                        }
                        .accessibilityLabel(CRMStrings.commonDelete)
                        .tagged("note-delete")
                    }
                }
            }
            .loads(loader, store: store, id: AnyHashable(id)) {
                guard let id else { return nil }
                return try await store.note(id)
            }
            // The editor's text comes from the note once; a later quiet reload leaves what is being typed.
            .onChange(of: note, initial: true) { _, loaded in
                fill(loaded)
            }
            .confirmDialog(
                CRMStrings.notesDeleteTitle,
                isPresented: $confirmDelete,
                message: CRMStrings.notesDeleteMessage(title: note?.subject ?? ""),
                confirm: CRMStrings.commonDelete,
                destructive: true
            ) {
                delete()
            }
    }

    @ViewBuilder
    private var content: some View {
        if !isNew, note == nil {
            Group {
                if loader.state.error != nil {
                    VStack(spacing: Tokens.Spacing.m) {
                        Text(CRMStrings.notesLoadNoteFailed)
                            .font(.inter(.headline))
                            .foregroundStyle(Tokens.Palette.foreground)
                            .multilineTextAlignment(.center)
                        Button(CRMStrings.commonTryAgain) { loader.retry() }
                            .buttonStyle(.bordered)
                            .tagged("note-retry")
                    }
                    .padding(Tokens.Spacing.xl)
                } else {
                    ProgressView()
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Tokens.Palette.background)
            .navigationTitle(CRMStrings.notesTitle)
            .navigationBarTitleDisplayMode(.inline)
        } else if let note, !CRMLogic.isPlainNoteHtml(note.html) {
            ScrollView {
                VStack(alignment: .leading, spacing: Tokens.Spacing.m) {
                    Text(CRMStrings.notesFormattedHint)
                        .font(.inter(.caption))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                    Text(CRMLogic.htmlToText(note.html))
                        .font(.inter(.body))
                        .foregroundStyle(Tokens.Palette.foreground)
                        .textSelection(.enabled)
                        .tagged("note-text")
                    if let owner = note.record {
                        DetailRow(CRMStrings.notesFieldRecord, value: owner.name, tag: "note-record") {
                            nav.open(recordRoute(owner))
                        }
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(Tokens.Spacing.l)
            }
            .background(Tokens.Palette.background)
            .navigationTitle(note.subject)
            .navigationBarTitleDisplayMode(.inline)
        } else {
            FormScreen(
                isNew ? CRMStrings.notesNewTitle : CRMStrings.notesEditTitle,
                submitLabel: CRMStrings.commonSave,
                submitting: saving,
                submitTag: "note-save",
                onSubmit: save
            ) {
                FormField(
                    CRMStrings.notesFieldTitle,
                    text: $title,
                    placeholder: CRMStrings.notesTitlePlaceholder,
                    error: error,
                    tag: "note-title"
                )
                FormField(
                    CRMStrings.notesFieldBody,
                    text: $text,
                    placeholder: CRMStrings.notesBodyPlaceholder,
                    multiline: true,
                    tag: "note-body"
                )
                if isNew {
                    RecordRefField(
                        store: store,
                        label: CRMStrings.notesFieldRecord,
                        value: linked,
                        tag: "note-record-field"
                    ) { linked = $0 }
                } else {
                    // The record a note belongs to is set when it is written; the web doesn't move notes either.
                    let owner = note?.record
                    let open: (() -> Void)? = owner.map { owner -> () -> Void in
                        return { nav.open(recordRoute(owner)) }
                    }
                    DetailRow(CRMStrings.notesFieldRecord, value: owner?.name, tag: "note-record", onClick: open)
                }
                BottomSpace()
            }
        }
    }

    private func fill(_ loaded: Note?) {
        guard let loaded, !filled else { return }
        let parts = CRMLogic.splitNote(loaded.html)
        title = parts.title.isEmpty ? (parts.text.isEmpty ? loaded.subject : "") : parts.title
        text = parts.text
        filled = true
    }

    private func toggleFavorite() {
        guard let current = note else { return }
        let next = !pinned
        favorite = next
        Task {
            do {
                try await store.setNoteFavorite(current.id, favorite: next)
            } catch {
                favorite = !next
                nav.notify(CRMStrings.notesSaveFailed)
            }
        }
    }

    private func save() {
        if !isNew, note == nil { return }
        if title.trimmed.isEmpty, text.trimmed.isEmpty {
            error = CRMStrings.notesEmptyError
            return
        }
        error = nil
        saving = true
        let parts = NoteParts(title: title, text: text)
        let target = linked
        let creating = isNew
        Task {
            do {
                if let id {
                    try await store.updateNote(id, parts)
                } else {
                    _ = try await store.createNote(parts, record: target)
                }
                nav.notify(creating ? CRMStrings.notesCreatedToast : CRMStrings.notesSavedToast)
                nav.back()
            } catch {
                nav.notify(failureText(error, fallback: CRMStrings.notesSaveFailed))
            }
            saving = false
        }
    }

    private func delete() {
        guard let current = note else { return }
        Task {
            do {
                try await store.deleteActivity(current.id)
                nav.notify(CRMStrings.notesDeletedToast)
                nav.back()
            } catch {
                nav.notify(CRMStrings.notesDeleteFailed)
            }
        }
    }
}
