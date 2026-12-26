import ImageIO
import SwiftUI
import UIKit
import WeldCore
import WeldUI

private func rgb(_ hex: UInt32) -> Color {
    Color(red: Double(hex >> 16 & 0xFF) / 255, green: Double(hex >> 8 & 0xFF) / 255, blue: Double(hex & 0xFF) / 255)
}

/// A kind's outline icon, for the search buttons, and its name.
extension FileKind {
    var icon: String {
        switch self {
        case .image: "lucide-file-image"
        case .video: "lucide-file-video"
        case .audio: "lucide-file-audio"
        case .pdf: "file-pdf-mono"
        case .document, .richDocument: "lucide-file-text"
        case .spreadsheet: "lucide-file-spreadsheet"
        case .presentation: "lucide-presentation"
        case .recording: "lucide-mic"
        case .whiteboard: "lucide-pen-tool"
        case .archive: "lucide-file-archive"
        case .code: "lucide-file-code"
        case .other: "lucide-file"
        }
    }

    /// Nil for a file of no known kind.
    var label: String? {
        switch self {
        case .image: DriveStrings.typesImage
        case .video: DriveStrings.typesVideo
        case .audio: DriveStrings.typesAudio
        case .pdf: DriveStrings.typesPdf
        case .document: DriveStrings.typesDocument
        case .richDocument: DriveStrings.typesRichDocument
        case .spreadsheet: DriveStrings.typesSpreadsheet
        case .presentation: DriveStrings.typesPresentation
        case .recording: DriveStrings.typesRecording
        case .whiteboard: DriveStrings.typesWhiteboard
        case .archive: DriveStrings.typesArchive
        case .code: DriveStrings.typesCode
        case .other: nil
        }
    }
}

extension SearchFilter {
    var icon: String {
        switch self {
        case .all: "lucide-list"
        case .folders: "lucide-folder"
        case let .kind(kind): kind.icon
        }
    }

    var label: String {
        switch self {
        case .all: DriveStrings.browserFilterAll
        case .folders: DriveStrings.typesFolder
        case let .kind(kind): kind.label ?? ""
        }
    }
}

extension EditorApp {
    var logo: String { "app-\(rawValue)" }

    /// The logo's own colours, by day and by night.
    var color: Color {
        switch self {
        case .weldsheets: Color(light: 0x16A34A, dark: 0x4ADE80)
        case .welddocs: Color(light: 0x2563EB, dark: 0x60A5FA)
        case .weldboard: Color(light: 0xD97706, dark: 0xFBBF24)
        case .weldslides: Color(light: 0xEA580C, dark: 0xFB923C)
        }
    }
}

extension DriveFolder {
    /// By the name the platform stores; blue without one.
    var tint: Color {
        switch color {
        case "gray": rgb(0x6B7280)
        case "red": rgb(0xEF4444)
        case "orange": rgb(0xF97316)
        case "amber": rgb(0xF59E0B)
        case "yellow": rgb(0xEAB308)
        case "green": rgb(0x22C55E)
        case "teal": rgb(0x14B8A6)
        case "indigo": rgb(0x6366F1)
        case "violet": rgb(0x8B5CF6)
        case "purple": rgb(0xA855F7)
        case "pink": rgb(0xEC4899)
        default: rgb(0x3B82F6)
        }
    }
}

extension DriveItem {
    /// "PDF", "Image"; a file of no known kind by its extension ("TXT file").
    var kindLabel: String {
        guard let file else { return DriveStrings.typesFolder }
        if let label = file.kind.label { return label }
        let suffix = DriveLogic.fileExtension(file.name)
        return suffix.isEmpty ? DriveStrings.typesFile : DriveStrings.typesNamed(fileType: suffix.uppercased())
    }

    /// A row's second line: when it changed, and how large a file is.
    var subtitle: String {
        let date = changedAt.map { WeldDate.short($0) }
        let size = file.flatMap { DriveLogic.webPath($0) == nil ? $0.size : nil }.map { DriveLogic.formatSize($0) }
        return [date, size].compactMap { $0 }.joined(separator: " · ")
    }
}

/// A one-colour icon from the asset catalog, Lucide's or an app's logo, in the text's colour.
struct LucideIcon: View {
    let name: String
    var size: CGFloat = 20
    /// What it says to VoiceOver, when nothing beside it does.
    var label: String?

    var body: some View {
        Image(name)
            .renderingMode(.template)
            .resizable()
            .scaledToFit()
            .frame(width: size, height: size)
            .accessibilityLabel(label ?? "")
            .accessibilityHidden(label == nil)
    }
}

struct ItemIcon: View {
    let item: DriveItem
    var size: CGFloat = 24

    var body: some View {
        switch item {
        case let .folder(folder): LucideIcon(name: "lucide-folder-filled", size: size).foregroundStyle(folder.tint)
        case let .file(file):
            if let app = DriveLogic.app(file) {
                LucideIcon(name: app.logo, size: size).foregroundStyle(app.color)
            } else if let icon = DriveLogic.icon(file) {
                // In its own colours, the same by day and by night.
                Image("file-\(icon.rawValue)").resizable().scaledToFit().frame(width: size, height: size).accessibilityHidden(true)
            } else {
                LucideIcon(name: file.kind.icon, size: size).foregroundStyle(rgb(0x8B5CF6))
            }
        }
    }
}

/// An image's own picture once it is here; every other item's icon.
private struct ItemPicture: View {
    let drive: Drive
    let item: DriveItem
    let iconSize: CGFloat
    /// The longest side it is drawn at, in points.
    let side: CGFloat
    @State private var picture: UIImage?
    @Environment(\.displayScale) private var scale

    var body: some View {
        ZStack {
            if let picture {
                Image(uiImage: picture).resizable().scaledToFill()
            } else {
                ItemIcon(item: item, size: iconSize)
            }
        }
        .accessibilityHidden(true)
        .task(id: item) {
            guard let file = item.file, DriveLogic.hasThumbnail(file), let url = try? await drive.files.get(file) else { return }
            picture = await Thumbnail.load(url, pixels: side * scale)
        }
    }
}

/// Reads an image no larger than a list needs it, off the main thread.
private enum Thumbnail {
    static func load(_ url: URL, pixels: CGFloat) async -> UIImage? {
        await Task.detached(priority: .utility) {
            let options: [CFString: Any] = [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceThumbnailMaxPixelSize: pixels,
            ]
            guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
                  let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
            else { return nil }
            return UIImage(cgImage: image)
        }.value
    }
}

/// A teammate's picture, or the first letter of their name.
struct PersonAvatar: View {
    let person: DrivePerson
    let size: CGFloat

    var body: some View {
        AvatarView(name: person.label, url: person.picture.flatMap(URL.init(string:)), size: size)
    }
}

/// Who can open an item: the owner, a line, and the people it is shared with.
struct AccessAvatars: View {
    let sharing: SharingInfo
    private let most = 6

    var body: some View {
        let people = sharing.people
        HStack(spacing: Tokens.Spacing.s) {
            ForEach(Array(people.prefix(most).enumerated()), id: \.element.id) { index, person in
                if index == 1, sharing.owner != nil {
                    Rectangle().fill(Tokens.Palette.border).frame(width: 1, height: 24)
                }
                PersonAvatar(person: person, size: 32)
            }
            if people.count > most {
                Text("+\(people.count - most)").font(.inter(.subheadline)).foregroundStyle(Tokens.Palette.mutedForeground)
            }
        }
        .accessibilityElement()
        .accessibilityLabel(people.map(\.label).formatted(.list(type: .and)))
    }
}

/// Starred and restricted marks after an item's second line.
private struct ItemMarks: View {
    let item: DriveItem

    var body: some View {
        if item.file?.isStarred == true {
            LucideIcon(name: "lucide-star-filled", size: 12, label: DriveStrings.browserStarredLabel)
                .foregroundStyle(rgb(0xEAB308))
        }
        if item.access == .restricted {
            LucideIcon(name: "lucide-lock", size: 12, label: DriveStrings.shareRestricted)
                .foregroundStyle(Tokens.Palette.mutedForeground)
        }
    }
}

/// One item of a list; its menu is `menu`, behind the dots and a long press.
struct ItemRow<MenuContent: View>: View {
    let drive: Drive
    let item: DriveItem
    var subtitle: String?
    let open: () -> Void
    @ViewBuilder let menu: () -> MenuContent

    var body: some View {
        HStack(spacing: Tokens.Spacing.m) {
            Button(action: open) {
                HStack(spacing: Tokens.Spacing.m) {
                    ItemPicture(drive: drive, item: item, iconSize: 30, side: 40)
                        .frame(width: 40, height: 40)
                        .clipShape(RoundedRectangle(cornerRadius: Tokens.Radius.small))
                    VStack(alignment: .leading, spacing: 2) {
                        Text(item.name)
                            .font(.inter(.body))
                            .foregroundStyle(Tokens.Palette.foreground)
                            .lineLimit(1)
                            .truncationMode(.middle)
                        HStack(spacing: 6) {
                            let owner = drive.store.owner(of: item)
                            if let owner { PersonAvatar(person: owner, size: 18) }
                            Text([owner?.label ?? "", subtitle ?? item.subtitle].filter { !$0.isEmpty }.joined(separator: " · "))
                                .font(.inter(.footnote))
                                .foregroundStyle(Tokens.Palette.mutedForeground)
                                .lineLimit(1)
                            ItemMarks(item: item)
                        }
                    }
                    Spacer(minLength: 0)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier(item.folder == nil ? "file-row" : "folder-row")
            MoreMenu(content: menu)
        }
        .frame(minHeight: 60)
        .contextMenu(menuItems: menu)
    }
}

struct ItemCard<MenuContent: View>: View {
    let drive: Drive
    let item: DriveItem
    let open: () -> Void
    @ViewBuilder let menu: () -> MenuContent

    var body: some View {
        VStack(spacing: 0) {
            if item.folder == nil {
                Button(action: open) {
                    Color.clear
                        .aspectRatio(1.35, contentMode: .fit)
                        .overlay { ItemPicture(drive: drive, item: item, iconSize: 44, side: 240) }
                        .background(Tokens.Palette.muted)
                        .clipped()
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityHidden(true)
            }
            HStack(spacing: Tokens.Spacing.s) {
                Button(action: open) {
                    HStack(spacing: Tokens.Spacing.s) {
                        ItemIcon(item: item, size: 18)
                        Text(item.name)
                            .font(.inter(.subheadline))
                            .foregroundStyle(Tokens.Palette.foreground)
                            .lineLimit(1)
                            .truncationMode(.middle)
                        Spacer(minLength: 0)
                        if let owner = drive.store.owner(of: item) {
                            PersonAvatar(person: owner, size: 20)
                                .accessibilityElement()
                                .accessibilityLabel(owner.label)
                        }
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier(item.folder == nil ? "file-row" : "folder-row")
                MoreMenu(content: menu)
            }
            .padding(.leading, Tokens.Spacing.m)
        }
        .background(Tokens.Palette.card)
        .clipShape(RoundedRectangle(cornerRadius: Tokens.Radius.xlarge))
        .overlay { RoundedRectangle(cornerRadius: Tokens.Radius.xlarge).strokeBorder(Tokens.Palette.border) }
        .contextMenu(menuItems: menu)
    }
}

private struct MoreMenu<Content: View>: View {
    @ViewBuilder let content: () -> Content

    var body: some View {
        Menu(content: content) {
            LucideIcon(name: "lucide-ellipsis-vertical")
                .foregroundStyle(Tokens.Palette.mutedForeground)
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .accessibilityLabel(DriveStrings.browserMoreOptions)
        .accessibilityIdentifier("item-more")
    }
}

/// Everything that can be done with an item.
struct ItemMenu: View {
    let drive: Drive
    let item: DriveItem

    var body: some View {
        Section {
            action(DriveStrings.actionsShare, "lucide-user-plus", "action-share") { drive.open(.share(item.ref)) }
            if let file = item.file, file.source == "drive" {
                action(
                    file.isStarred ? DriveStrings.actionsRemoveFromStarred : DriveStrings.actionsAddToStarred,
                    file.isStarred ? "lucide-star-off" : "lucide-star",
                    "action-star"
                ) { drive.toggleStar(file) }
            }
            action(DriveStrings.actionsCopyLink, "lucide-link", "action-copy-link") { drive.copyLink(item) }
            if let file = item.file, DriveLogic.webPath(file) == nil {
                action(DriveStrings.actionsSendCopy, "lucide-share-2", "action-send") { drive.send(file) }
                action(DriveStrings.actionsDownload, "lucide-download", "action-download") { drive.download(file) }
            }
        }
        Section {
            if item.canChange {
                action(DriveStrings.actionsRename, "lucide-pencil", "action-rename") { drive.sheet = .rename(item) }
                action(DriveStrings.actionsMoveToFolder, "lucide-folder-input", "action-move") { drive.sheet = .move(item) }
            }
            action(DriveStrings.actionsDetails, "lucide-info", "action-details") { drive.open(.details(item.ref)) }
        }
        if item.canChange {
            Section {
                Button(role: .destructive) {
                    drive.question = .trash(item)
                } label: {
                    Label(DriveStrings.actionsMoveToTrash, image: "lucide-trash-2")
                }
                .accessibilityIdentifier("action-trash")
            }
        }
    }

    private func action(_ title: String, _ icon: String, _ id: String, run: @escaping () -> Void) -> some View {
        Button(action: run) { Label(title, image: icon) }
            .accessibilityIdentifier(id)
    }
}

/// What a list says when there is nothing in it.
struct EmptyText {
    let icon: String
    let title: String
    var description: String?

    static var files: EmptyText {
        EmptyText(icon: "lucide-folder-open", title: DriveStrings.browserEmpty, description: DriveStrings.browserEmptyDescription)
    }

    static var recent: EmptyText {
        EmptyText(icon: "lucide-clock", title: DriveStrings.browserNoRecent, description: DriveStrings.browserNoRecentDescription)
    }

    static var starred: EmptyText {
        EmptyText(icon: "lucide-star", title: DriveStrings.browserNoStarred, description: DriveStrings.browserNoStarredDescription)
    }

    static var shared: EmptyText {
        EmptyText(icon: "lucide-users", title: DriveStrings.browserNothingShared, description: DriveStrings.browserNothingSharedDescription)
    }
}

struct EmptyListView: View {
    let text: EmptyText

    var body: some View {
        VStack(spacing: Tokens.Spacing.s) {
            LucideIcon(name: text.icon, size: 26)
                .foregroundStyle(Tokens.Palette.mutedForeground)
                .frame(width: 56, height: 56)
                .background(Tokens.Palette.muted, in: RoundedRectangle(cornerRadius: Tokens.Radius.xlarge))
                .padding(.bottom, Tokens.Spacing.xs)
            Text(text.title).font(.inter(.headline))
            if let description = text.description {
                Text(description).font(.inter(.subheadline)).foregroundStyle(Tokens.Palette.mutedForeground)
            }
        }
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity)
        .padding(.horizontal, Tokens.Spacing.xl)
        .padding(.vertical, 64)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("list-empty")
    }
}
