import SwiftUI
import WeldCore
import WeldUI

/// A file as Quick Look shows it; what it can't show goes to another app.
struct PreviewView: View {
    let drive: Drive
    let id: String
    @State private var file: DriveFile?
    @State private var local: URL?
    @State private var error: APIError?

    var body: some View {
        Group {
            if let local {
                if QuickLookView.canShow(local) {
                    QuickLookView(url: local).ignoresSafeArea(edges: .bottom)
                } else if let file {
                    unshowable(file)
                }
            } else if let file, let path = DriveLogic.webPath(file) {
                onTheWeb(file, path)
            } else if error != nil {
                LoadErrorView(error: error) { await load() }
            } else {
                ProgressView(DriveStrings.previewLoading)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("preview")
        .navigationTitle(file?.name ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.hidden, for: .tabBar)
        .toolbar {
            if let file {
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        drive.open(.share(ItemRef(id: file.id, isFolder: false)))
                    } label: {
                        Image("lucide-user-plus")
                    }
                    .accessibilityLabel(DriveStrings.actionsShare)
                    .accessibilityIdentifier("preview-share")
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Menu {
                        ItemMenu(drive: drive, item: .file(file))
                    } label: {
                        Image("lucide-ellipsis-vertical")
                    }
                    .accessibilityLabel(DriveStrings.browserMoreOptions)
                    .accessibilityIdentifier("preview-more")
                }
            }
        }
        // Renamed or starred from here: the title and the menu follow.
        .task(id: drive.store.changes) { await load() }
    }

    private func load() async {
        error = nil
        do {
            let loaded = try await drive.store.file(id)
            file = loaded
            if DriveLogic.webPath(loaded) == nil { local = try await drive.files.get(loaded) }
        } catch is CancellationError {
        } catch {
            // In the trash since, or offline after it was opened: what is on screen stays.
            self.error = APIError.from(error)
        }
    }

    private func onTheWeb(_ file: DriveFile, _ path: String) -> some View {
        message(file, title: file.name, description: DriveItem.file(file).kindLabel) {
            Button(DriveStrings.previewOpenOnWeb) { drive.openWeb(path) }
                .buttonStyle(.borderedProminent)
                .accessibilityIdentifier("open-on-web")
        }
    }

    private func unshowable(_ file: DriveFile) -> some View {
        message(file, title: DriveStrings.previewUnavailable, description: DriveStrings.previewUnavailableDescription) {
            Button(DriveStrings.previewOpenWith) { drive.send(file) }
                .buttonStyle(.borderedProminent)
                .accessibilityIdentifier("open-with")
            Button(DriveStrings.actionsDownload) { drive.download(file) }
                .buttonStyle(.bordered)
                .accessibilityIdentifier("preview-download")
        }
    }

    private func message<Actions: View>(_ file: DriveFile, title: String, description: String, @ViewBuilder actions: () -> Actions) -> some View {
        VStack(spacing: Tokens.Spacing.m) {
            ItemIcon(item: .file(file), size: 56)
            Text(title).font(.inter(.headline))
            Text(description).font(.inter(.subheadline)).foregroundStyle(Tokens.Palette.mutedForeground)
            actions()
        }
        .multilineTextAlignment(.center)
        .padding(Tokens.Spacing.xl)
    }
}
