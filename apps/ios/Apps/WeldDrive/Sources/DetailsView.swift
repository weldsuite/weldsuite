import SwiftUI
import WeldCore
import WeldUI

extension GeneralAccess {
    var label: String {
        switch self {
        case .workspaceEdit: DriveStrings.shareWorkspaceEdit
        case .workspaceView: DriveStrings.shareWorkspaceView
        case .restricted: DriveStrings.shareRestricted
        }
    }

    var hint: String {
        switch self {
        case .workspaceEdit: DriveStrings.shareWorkspaceEditHint
        case .workspaceView: DriveStrings.shareWorkspaceViewHint
        case .restricted: DriveStrings.shareRestrictedHint
        }
    }
}

/// Everything about one file or folder.
struct DetailsView: View {
    let drive: Drive
    let ref: ItemRef
    @State private var item: DriveItem?
    /// The folders from My Drive down.
    @State private var location: [String] = []
    /// Who can open it; nil for a module's file, or when it can't be read.
    @State private var sharing: SharingInfo?
    @State private var error: APIError?
    @State private var editing = false
    @State private var description = ""

    var body: some View {
        Group {
            if let item {
                form(item)
            } else if error != nil {
                LoadErrorView(error: error) { await load() }
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .navigationTitle(DriveStrings.detailsTitle)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.hidden, for: .tabBar)
        .task(id: drive.store.changes) { await load() }
        .sheet(isPresented: $editing) { editor }
    }

    private func load() async {
        error = nil
        do {
            let loaded = try await drive.store.item(ref)
            let folders = loaded.parentID == nil ? [] : try await drive.store.folders()
            location = DriveLogic.path(folders, to: loaded.parentID).map(\.name)
            sharing = loaded.access == nil ? nil : try? await drive.store.sharing(ref)
            item = loaded
        } catch is CancellationError {
        } catch {
            self.error = APIError.from(error)
        }
    }

    private func form(_ item: DriveItem) -> some View {
        Form {
            Section {
                HStack(spacing: Tokens.Spacing.m) {
                    ItemIcon(item: item, size: 32)
                    Text(item.name).font(.inter(.headline))
                }
            }
            Section {
                LabeledContent(DriveStrings.detailsType, value: item.kindLabel)
                if let file = item.file, DriveLogic.webPath(file) == nil, let size = file.size {
                    LabeledContent(DriveStrings.detailsSize, value: DriveLogic.formatSize(size))
                }
                LabeledContent(DriveStrings.detailsLocation, value: ([DriveStrings.browserMyDrive] + location).joined(separator: " / "))
                if let created = item.createdAt {
                    LabeledContent(DriveStrings.detailsCreated, value: created.formatted(date: .abbreviated, time: .shortened))
                }
                if let updated = item.updatedAt {
                    LabeledContent(DriveStrings.detailsUpdated, value: updated.formatted(date: .abbreviated, time: .shortened))
                }
            }
            if let access = item.access {
                Section(DriveStrings.detailsWhoHasAccess) {
                    Button {
                        drive.open(.share(item.ref))
                    } label: {
                        HStack {
                            VStack(alignment: .leading, spacing: Tokens.Spacing.s) {
                                if let sharing, !sharing.people.isEmpty { AccessAvatars(sharing: sharing) }
                                Text(access.label).foregroundStyle(Tokens.Palette.foreground)
                            }
                            Spacer(minLength: 0)
                            LucideIcon(name: "lucide-chevron-right", size: 16).foregroundStyle(Tokens.Palette.mutedForeground)
                        }
                    }
                    .accessibilityIdentifier("details-access")
                }
            }
            if let file = item.file {
                let text = file.description?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                if file.canChange || !text.isEmpty {
                    Section(DriveStrings.detailsDescription) {
                        Button {
                            description = text
                            editing = true
                        } label: {
                            Text(text.isEmpty ? DriveStrings.detailsAddDescription : text)
                                .foregroundStyle(text.isEmpty ? Tokens.Palette.mutedForeground : Tokens.Palette.foreground)
                                .multilineTextAlignment(.leading)
                        }
                        .disabled(!file.canChange)
                        .accessibilityIdentifier("details-description")
                    }
                }
            }
        }
        .accessibilityIdentifier("details")
    }

    private var editor: some View {
        NavigationStack {
            Form {
                TextField(DriveStrings.detailsAddDescription, text: $description, axis: .vertical)
                    .lineLimit(4 ... 10)
                    .accessibilityIdentifier("description-field")
            }
            .navigationTitle(DriveStrings.detailsDescription)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(CoreStrings.commonCancel) { editing = false } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(CoreStrings.commonSave) {
                        editing = false
                        guard let file = item?.file else { return }
                        let (store, text) = (drive.store, description.trimmingCharacters(in: .whitespacesAndNewlines))
                        drive.attempt(DriveStrings.detailsDescriptionFailed) { try await store.describe(file, as: text) }
                    }
                    .accessibilityIdentifier("dialog-confirm")
                }
            }
        }
        .presentationDetents([.medium])
    }
}
