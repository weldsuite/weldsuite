import SwiftUI
import UIKit
import WeldCore
import WeldUI

// The header WeldMail, WeldChat and WeldMeet have: adding on the left; the
// list's filter, search and the signed-in person's avatar on the right, each
// in a round glass button of its own. The search field is in the header's glass.

/// Keeps the buttons in glass circles of their own on iOS 26 and later, rather than one capsule.
struct HeaderGap: ToolbarContent {
    var body: some ToolbarContent {
        if #available(iOS 26.0, *) {
            ToolbarSpacer(.fixed, placement: .topBarTrailing)
        }
    }
}

/// The signed-in person's avatar: settings, the trash and the workspaces.
struct AccountMenu: View {
    let drive: Drive
    let workspaces: [WorkspaceRef]

    @Environment(\.displayScale) private var displayScale
    @Environment(\.colorScheme) private var colorScheme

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

    var body: some View {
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

/// WeldMail's quick filter, in Liquid Glass: a glass capsule with a Lucide
/// icon and semibold text, black glass while on (white in dark mode).
struct QuickFilter: View {
    let title: String
    /// A Lucide icon in the asset catalog, such as `lucide-folder`.
    let icon: String
    let selected: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 8) {
                Image(icon)
                    .renderingMode(.template)
                    .resizable()
                    .scaledToFit()
                    .frame(width: 17, height: 17)
                Text(title)
                    .font(.inter(size: 14.5, weight: .semibold))
                    .lineLimit(1)
            }
            .foregroundStyle(selected ? Tokens.Palette.background : Tokens.Palette.foreground.opacity(0.8))
            .padding(.leading, 14)
            .padding(.trailing, 15)
            .frame(height: 34)
            .contentShape(Capsule())
            .quickFilterGlass(selected: selected)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

/// A row of quick filters under the header, as WeldMail's.
struct QuickFilterRow<Content: View>: View {
    @ViewBuilder let content: Content

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Tokens.Spacing.s) { content }
                .padding(.horizontal, Tokens.Spacing.l)
                // The top margin is the filter bar's.
                .padding(.bottom, Tokens.Spacing.s)
        }
        // The glass's edge and its press reach past the row.
        .scrollClipDisabled()
    }
}

private extension View {
    /// Liquid Glass on iOS 26 and later, tinted black while on; a flat capsule before that.
    @ViewBuilder
    func quickFilterGlass(selected: Bool) -> some View {
        if #available(iOS 26.0, *) {
            glassEffect(selected ? .regular.tint(Tokens.Palette.foreground).interactive() : .regular.interactive(), in: Capsule())
        } else {
            background(selected ? Tokens.Palette.foreground : Tokens.Palette.secondary, in: Capsule())
        }
    }
}

extension View {
    /// A bar under the header that the list scrolls beneath, as WeldChat's.
    /// On iOS 26 and later the header and the bar stand on the page's
    /// colour, which fades out under the chips; before that the bar is opaque.
    @ViewBuilder
    func filterBar<Bar: View>(@ViewBuilder _ bar: () -> Bar) -> some View {
        if #available(iOS 26.0, *) {
            safeAreaBar(edge: .top, spacing: 0) {
                barStack(bar)
                    .padding(.bottom, Tokens.Spacing.s)
                    .background {
                        VStack(spacing: 0) {
                            Tokens.Palette.background
                            LinearGradient(
                                colors: [Tokens.Palette.background, Tokens.Palette.background.opacity(0)],
                                startPoint: .top,
                                endPoint: .bottom
                            )
                            .frame(height: Tokens.Spacing.l)
                        }
                        .ignoresSafeArea(edges: .top)
                        .allowsHitTesting(false)
                    }
            }
            .scrollEdgeEffectHidden(true, for: .top)
        } else {
            safeAreaInset(edge: .top, spacing: 0) { barStack(bar).background(Tokens.Palette.background) }
        }
    }

    /// The bar with the chips' top margin as a view of its own above it, so
    /// the chips' scroll view never touches the header (see WeldChat's `filterBar`).
    private func barStack<Bar: View>(_ bar: () -> Bar) -> some View {
        VStack(spacing: 0) {
            Color.clear.frame(height: Tokens.Spacing.s)
            bar()
        }
    }
}

/// The search field in the header's glass, beside the back button.
struct DriveSearchField: View {
    @Binding var query: String

    var body: some View {
        HStack(spacing: Tokens.Spacing.s) {
            LucideIcon(name: "lucide-search", size: 18).foregroundStyle(Tokens.Palette.mutedForeground)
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

/// The header's plus, which adds to a list: a folder, files, photos.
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
        }
        .accessibilityLabel(DriveStrings.addTitle)
        .accessibilityIdentifier("add")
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
}
