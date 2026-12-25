import SwiftUI
import UIKit
import WeldCore
import WeldUI

// The header WeldMail, WeldChat and WeldDesk have: round glass buttons in the
// toolbar, the signed-in person's avatar among them, and the search field in
// the header's glass.

extension View {
    /// A tab's header: search, and the person's avatar with settings and the workspaces.
    func driveHeader(drive: Drive, workspaces: [WorkspaceRef]) -> some View {
        modifier(DriveHeader(drive: drive, workspaces: workspaces))
    }
}

private struct DriveHeader: ViewModifier {
    let drive: Drive
    let workspaces: [WorkspaceRef]

    @Environment(\.displayScale) private var displayScale
    @Environment(\.colorScheme) private var colorScheme

    func body(content: Content) -> some View {
        content.toolbar {
            ToolbarItem(placement: .topBarTrailing) { SearchButton(drive: drive) }
            trailingGap
            ToolbarItem(placement: .topBarTrailing) { avatarMenu }
        }
    }

    /// Keeps search and the avatar in two glass circles on iOS 26 and later,
    /// rather than one capsule.
    @ToolbarContentBuilder private var trailingGap: some ToolbarContent {
        if #available(iOS 26.0, *) {
            ToolbarSpacer(.fixed, placement: .topBarTrailing)
        }
    }

    /// The avatar drawn as an image: the toolbar sets an image in a round glass
    /// button, as search's, where it gives a view a wider capsule.
    private var avatarImage: Image {
        let renderer = ImageRenderer(content:
            AvatarView(name: drive.person.name ?? drive.person.email, size: 32)
                .clipShape(RoundedRectangle(cornerRadius: 13, style: .continuous))
                .environment(\.colorScheme, colorScheme)
        )
        renderer.scale = displayScale
        guard let image = renderer.uiImage else { return Image(systemName: "person.crop.circle") }
        return Image(uiImage: image).renderingMode(.original)
    }

    private var avatarMenu: some View {
        Menu {
            Section(drive.person.email ?? drive.person.name ?? "") {
                Button {
                    drive.open(.settings)
                } label: {
                    Label(CoreStrings.settingsTitle, systemImage: "gearshape")
                }
                .accessibilityIdentifier("open-settings")
                Button {
                    drive.open(.trash)
                } label: {
                    Label(DriveStrings.trashTitle, image: "lucide-trash-2")
                }
                .accessibilityIdentifier("open-trash")
            }
            Section(CoreStrings.settingsSwitchWorkspace) {
                ForEach(workspaces.isEmpty ? [drive.workspace] : workspaces) { option in
                    Button {
                        if option.id != drive.workspace.id { drive.env.chooseWorkspace(option.id) }
                    } label: {
                        let name = option.name.isEmpty ? CoreStrings.settingsWorkspace : option.name
                        if option.id == drive.workspace.id {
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

struct SearchButton: View {
    let drive: Drive

    var body: some View {
        Button {
            drive.open(.search)
        } label: {
            Image("lucide-search")
        }
        .accessibilityLabel(CoreStrings.commonSearch)
        .accessibilityIdentifier("search-open")
    }
}

/// The search field in the header's glass, beside the back button.
struct DriveSearchField: View {
    @Binding var query: String

    var body: some View {
        HStack(spacing: Tokens.Spacing.s) {
            Image(systemName: "magnifyingglass").font(.system(size: 16, weight: .medium)).foregroundStyle(Tokens.Palette.mutedForeground)
            TextField(DriveStrings.browserSearchPlaceholder, text: $query)
                .font(.inter(.subheadline))
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.search)
                .accessibilityIdentifier("search-field")
            if !query.isEmpty {
                Button {
                    query = ""
                } label: {
                    Image(systemName: "xmark.circle.fill").foregroundStyle(Tokens.Palette.mutedForeground)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(DriveStrings.browserClearSearch)
                .accessibilityIdentifier("search-field-clear")
            }
        }
        .padding(.leading, 14)
        .padding(.trailing, 12)
        .frame(maxWidth: .infinity)
        // As tall as the back button beside it, in the same glass.
        .frame(height: 44)
        .capsuleGlass(interactive: false)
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

        /// The first text field under the closest view that holds one.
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

/// The round button over a list that adds to it: a folder, files, photos.
struct AddButton: View {
    let drive: Drive
    /// Nil: My Drive.
    let folderID: String?

    var body: some View {
        Menu {
            Button { drive.sheet = .newFolder(folderID) } label: { Label(DriveStrings.addNewFolder, image: "lucide-folder-plus") }
                .accessibilityIdentifier("add-folder")
            Button { drive.pick(.files, for: folderID) } label: { Label(DriveStrings.addUploadFiles, image: "lucide-upload") }
                .accessibilityIdentifier("add-files")
            Button { drive.pick(.photos, for: folderID) } label: { Label(DriveStrings.addUploadPhotos, image: "lucide-image") }
                .accessibilityIdentifier("add-photos")
            if UIImagePickerController.isSourceTypeAvailable(.camera) {
                Button { takePhoto() } label: { Label(DriveStrings.addTakePhoto, image: "lucide-camera") }
                    .accessibilityIdentifier("add-camera")
            }
        } label: {
            Image("lucide-plus")
                .renderingMode(.template)
                .resizable()
                .frame(width: 24, height: 24)
                .foregroundStyle(Tokens.Palette.primaryForeground)
                .frame(width: 56, height: 56)
                .addGlass()
        }
        .accessibilityLabel(DriveStrings.addTitle)
        .accessibilityIdentifier("add")
        .padding(Tokens.Spacing.l)
    }

    private func takePhoto() {
        Task {
            if await CameraAccess.ask() {
                drive.pick(.camera, for: folderID)
            } else {
                drive.toaster.show(DriveStrings.addCameraDenied)
            }
        }
    }
}

/// How the uploads are going, in a capsule over the tabs.
struct UploadBar: View {
    let progress: UploadProgress

    var body: some View {
        HStack(spacing: Tokens.Spacing.m) {
            ProgressView(value: progress.fraction).progressViewStyle(.circular)
            Text(progress.total > 1 ? "\(DriveStrings.uploadUploading) \(progress.done + 1) / \(progress.total)" : DriveStrings.uploadUploading)
                .font(.inter(.subheadline))
        }
        .padding(.horizontal, Tokens.Spacing.l)
        .frame(height: 44)
        .capsuleGlass(interactive: false)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("upload-progress")
    }
}

extension View {
    /// Liquid Glass on iOS 26 and later, a flat grey capsule before that.
    @ViewBuilder
    func capsuleGlass(interactive: Bool) -> some View {
        if #available(iOS 26.0, *) {
            glassEffect(interactive ? .regular.interactive() : .regular, in: Capsule())
        } else {
            background(Tokens.Palette.muted, in: Capsule())
        }
    }

    /// The add button's round glass, in the platform's primary colour.
    @ViewBuilder
    fileprivate func addGlass() -> some View {
        if #available(iOS 26.0, *) {
            glassEffect(.regular.tint(Tokens.Palette.primary).interactive(), in: Circle())
        } else {
            background(Tokens.Palette.primary, in: Circle()).shadow(color: .black.opacity(0.18), radius: 8, y: 3)
        }
    }
}
