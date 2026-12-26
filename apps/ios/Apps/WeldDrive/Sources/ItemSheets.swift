import SwiftUI
import WeldCore
import WeldUI

/// Asks for a name, checks it, and stays open while `submit` says what is wrong with it.
private struct NameSheet: View {
    let title: String
    let label: String
    let confirm: String
    var placeholder = ""
    /// Kept out of the field, and put back: a file's extension.
    var suffix = ""
    /// Returns what went wrong, or nil.
    let submit: (String) async -> String?

    @State private var text: String
    @State private var problem: String?
    @State private var busy = false
    @FocusState private var focused: Bool
    @Environment(\.dismiss) private var dismiss

    init(title: String, label: String, confirm: String, initial: String = "", placeholder: String = "", suffix: String = "", submit: @escaping (String) async -> String?) {
        self.title = title
        self.label = label
        self.confirm = confirm
        self.placeholder = placeholder
        self.suffix = suffix
        self.submit = submit
        _text = State(initialValue: initial)
    }

    private var name: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var ready: Bool { !busy && !name.isEmpty && DriveLogic.isValidName(name + suffix) }

    private var message: String? {
        if DriveLogic.hasInvalidCharacters(text) { return DriveStrings.renameInvalidCharacters(chars: DriveLogic.invalidCharactersLabel) }
        return problem
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    HStack(spacing: 2) {
                        TextField(placeholder.isEmpty ? label : placeholder, text: $text)
                            .focused($focused)
                            .autocorrectionDisabled()
                            .submitLabel(.done)
                            .onSubmit(save)
                            .accessibilityLabel(label)
                            .accessibilityIdentifier("name-field")
                        if !suffix.isEmpty { Text(suffix).foregroundStyle(Tokens.Palette.mutedForeground) }
                    }
                } footer: {
                    if let message { Text(message).foregroundStyle(Tokens.Status.danger) }
                }
            }
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(CoreStrings.commonCancel) { dismiss() }.accessibilityIdentifier("dialog-cancel")
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(confirm, action: save).disabled(!ready).accessibilityIdentifier("dialog-confirm")
                }
            }
        }
        .presentationDetents([.medium])
        .onAppear { focused = true }
        .onChange(of: text) { _, _ in problem = nil }
    }

    private func save() {
        guard ready else { return }
        busy = true
        Task {
            problem = await submit(name + suffix)
            busy = false
            if problem == nil { dismiss() }
        }
    }
}

/// Nil when `action` worked, else what to tell the person; the server answers 409 for a name that is taken.
@MainActor
private func problem(taken: String, failed: String, _ action: () async throws -> Void) async -> String? {
    do {
        try await action()
        return nil
    } catch {
        return APIError.from(error).status == 409 ? taken : failed
    }
}

struct RenameSheet: View {
    let drive: Drive
    let item: DriveItem

    var body: some View {
        let isFile = item.file != nil
        let parts = isFile ? DriveLogic.splitExtension(item.name) : (base: item.name, suffix: "")
        NameSheet(
            title: isFile ? DriveStrings.renameTitleFile : DriveStrings.renameTitleFolder,
            label: DriveStrings.renameName,
            confirm: DriveStrings.renameConfirm,
            initial: parts.base,
            suffix: parts.suffix
        ) { name in
            if name == item.name { return nil }
            return await problem(
                taken: isFile ? DriveStrings.renameNameTaken : DriveStrings.renameFolderNameTaken,
                failed: DriveStrings.renameFailed
            ) {
                try await drive.store.rename(item, to: name)
                drive.toaster.show(isFile ? DriveStrings.renameFileRenamed : DriveStrings.renameFolderRenamed)
            }
        }
    }
}

struct NewFolderSheet: View {
    let drive: Drive
    let parentID: String?

    var body: some View {
        NameSheet(
            title: DriveStrings.addNewFolder,
            label: DriveStrings.addFolderName,
            confirm: DriveStrings.addCreate,
            placeholder: DriveStrings.addFolderPlaceholder
        ) { name in
            await problem(taken: DriveStrings.renameFolderNameTaken, failed: DriveStrings.addFolderFailed) {
                try await drive.store.createFolder(name: name, parentID: parentID)
                if parentID == nil { drive.showMyDrive() }
            }
        }
    }
}

/// The folders to move an item to, one level at a time.
struct MoveSheet: View {
    let drive: Drive
    let item: DriveItem
    @State private var folders: [DriveFolder]?
    @State private var error: APIError?
    @State private var at: String?
    @Environment(\.dismiss) private var dismiss

    init(drive: Drive, item: DriveItem) {
        self.drive = drive
        self.item = item
        _at = State(initialValue: item.parentID)
    }

    var body: some View {
        NavigationStack {
            Group {
                if let folders {
                    list(folders)
                } else if error != nil {
                    LoadErrorView(error: error) { await load() }
                } else {
                    ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
            .navigationTitle(DriveStrings.moveTitle(name: item.name))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(CoreStrings.commonCancel) { dismiss() }.accessibilityIdentifier("dialog-cancel")
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("move-sheet")
        .task { await load() }
    }

    private func load() async {
        error = nil
        do {
            folders = try await drive.store.folders()
        } catch is CancellationError {
        } catch {
            self.error = APIError.from(error)
        }
    }

    private func list(_ all: [DriveFolder]) -> some View {
        let target = all.first { $0.id == at }
        let shown = DriveLogic.folders(all, in: target?.id).sorted { DriveLogic.nameBefore($0.name, $1.name) }
        return List {
            Section {
                if shown.isEmpty {
                    Text(DriveStrings.moveNoFolders).foregroundStyle(Tokens.Palette.mutedForeground)
                }
                ForEach(shown) { folder in
                    Button {
                        at = folder.id
                    } label: {
                        HStack(spacing: Tokens.Spacing.m) {
                            ItemIcon(item: .folder(folder), size: 22)
                            Text(folder.name).foregroundStyle(Tokens.Palette.foreground).lineLimit(1)
                            Spacer(minLength: 0)
                            if let note = note(folder) {
                                Text(note).font(.inter(.footnote)).foregroundStyle(Tokens.Palette.mutedForeground)
                            }
                            LucideIcon(name: "lucide-chevron-right", size: 16).foregroundStyle(Tokens.Palette.mutedForeground)
                        }
                    }
                    // Not into the folder that is being moved.
                    .disabled(folder.id == item.folder?.id)
                    .accessibilityIdentifier("move-folder")
                }
            } header: {
                HStack(spacing: Tokens.Spacing.s) {
                    if let target {
                        Button {
                            // A parent the person can't open isn't in the list: up from there is My Drive.
                            at = all.first { $0.id == target.parentID }?.id
                        } label: {
                            LucideIcon(name: "lucide-arrow-left", size: 18)
                        }
                        .accessibilityLabel(DriveStrings.browserBack)
                        .accessibilityIdentifier("move-up")
                    }
                    Text(target?.name ?? DriveStrings.browserMyDrive).font(.inter(.headline)).foregroundStyle(Tokens.Palette.foreground)
                }
                .textCase(nil)
            }
        }
        .safeAreaInset(edge: .bottom) {
            Button {
                move(to: target)
            } label: {
                Text(DriveStrings.moveMoveHere).frame(maxWidth: .infinity)
            }
            .buttonStyle(.prominent)
            .controlSize(.large)
            .disabled(!DriveLogic.canMove(item, to: target, folders: all))
            .padding(Tokens.Spacing.l)
            .accessibilityIdentifier("move-here")
        }
    }

    private func note(_ folder: DriveFolder) -> String? {
        if folder.id == item.parentID { return DriveStrings.moveCurrent }
        return folder.canChange ? nil : DriveStrings.moveViewOnly
    }

    private func move(to target: DriveFolder?) {
        dismiss()
        drive.attempt(item.file != nil ? DriveStrings.moveFileFailed : DriveStrings.moveFolderFailed) {
            try await drive.store.move(item, to: target?.id)
            drive.toaster.show(target.map { DriveStrings.moveMovedToFolder(folderName: $0.name) } ?? DriveStrings.moveMovedToMyDrive)
        }
    }
}
