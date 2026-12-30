import Foundation
import OSLog
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers
import WeldCore
import WeldUI

// Photos and files in the meeting chat, as WeldChat's (Apps/WeldChat/Sources/Media
// and Channel/MessageRow): the composer's "+", the files about to be sent, a
// photo or file in a message, and the photos full screen.

/// A file picked to send with a message, copied into the app's temporary folder.
struct PendingFile: Identifiable, Equatable {
    let id = UUID()
    var name: String
    var url: URL
    var mimeType: String

    var isImage: Bool { mimeType.hasPrefix("image/") }
}

enum PickedFiles {
    /// The most a chat file may be: the server's upload limit
    /// (`MAX_UPLOAD_BYTES` in core-files' storage).
    static let maxBytes = 100 * 1024 * 1024

    /// What became of a picked file.
    enum Picked {
        case file(PendingFile)
        /// Over `maxBytes`: never copied or read.
        case tooLarge(String)
        case unreadable
    }

    /// A copy of a file the person picked, in a folder of its own in the
    /// temporary folder; one over `maxBytes` isn't copied.
    static func copy(_ url: URL) -> Picked {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        if let size = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize, size > maxBytes {
            return .tooLarge(url.lastPathComponent)
        }
        let target = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: target, withIntermediateDirectories: true)
            let destination = target.appendingPathComponent(url.lastPathComponent)
            try FileManager.default.copyItem(at: url, to: destination)
            return .file(PendingFile(name: url.lastPathComponent, url: destination, mimeType: mimeType(forExtension: url.pathExtension)))
        } catch {
            return .unreadable
        }
    }

    /// Deletes a picked file's copy once it's sent or taken off the message:
    /// a copied file's own folder, or a photo's file.
    static func discard(_ file: PendingFile) {
        let temporary = FileManager.default.temporaryDirectory.standardizedFileURL
        let folder = file.url.deletingLastPathComponent().standardizedFileURL
        if folder.deletingLastPathComponent() == temporary, UUID(uuidString: folder.lastPathComponent) != nil {
            try? FileManager.default.removeItem(at: folder)
        } else if folder == temporary {
            try? FileManager.default.removeItem(at: file.url)
        }
    }

    /// Photo library data written to a file.
    static func write(_ data: Data, type: UTType?) -> PendingFile? {
        let ext = type?.preferredFilenameExtension ?? "jpg"
        let name = "photo_\(Int(Date().timeIntervalSince1970 * 1000)).\(ext)"
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(name)
        do {
            try data.write(to: url)
        } catch {
            return nil
        }
        return PendingFile(name: name, url: url, mimeType: type?.preferredMIMEType ?? "image/jpeg")
    }

    static func mimeType(forExtension ext: String) -> String {
        UTType(filenameExtension: ext)?.preferredMIMEType ?? "application/octet-stream"
    }
}

/// The composer's "+": photos from the library, or any file. Files over the
/// server's limit come back by name, to say so.
private struct AttachmentPicker: ViewModifier {
    @Binding var isPresented: Bool
    let onPicked: (_ files: [PendingFile], _ tooLarge: [String]) -> Void

    @State private var showPhotos = false
    @State private var showFiles = false
    @State private var photoItems: [PhotosPickerItem] = []

    func body(content: Content) -> some View {
        content
            .confirmationDialog(MeetStrings.chatAttachTitle, isPresented: $isPresented, titleVisibility: .visible) {
                Button(MeetStrings.chatPhotoLibrary) { showPhotos = true }
                Button(MeetStrings.chatFile) { showFiles = true }
                Button(CoreStrings.commonCancel, role: .cancel) {}
            }
            .photosPicker(isPresented: $showPhotos, selection: $photoItems, maxSelectionCount: 10, matching: .images)
            .fileImporter(isPresented: $showFiles, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
                guard case let .success(urls) = result else { return }
                var files: [PendingFile] = []
                var tooLarge: [String] = []
                for url in urls {
                    switch PickedFiles.copy(url) {
                    case let .file(file): files.append(file)
                    case let .tooLarge(name): tooLarge.append(name)
                    case .unreadable: break
                    }
                }
                if !files.isEmpty || !tooLarge.isEmpty { onPicked(files, tooLarge) }
            }
            .onChange(of: photoItems) { _, items in
                guard !items.isEmpty else { return }
                photoItems = []
                Task {
                    var files: [PendingFile] = []
                    for item in items {
                        guard let data = try? await item.loadTransferable(type: Data.self), data.count <= PickedFiles.maxBytes else { continue }
                        if let file = PickedFiles.write(data, type: item.supportedContentTypes.first) { files.append(file) }
                    }
                    if !files.isEmpty { onPicked(files, []) }
                }
            }
    }
}

extension View {
    func attachmentPicker(isPresented: Binding<Bool>, onPicked: @escaping (_ files: [PendingFile], _ tooLarge: [String]) -> Void) -> some View {
        modifier(AttachmentPicker(isPresented: isPresented, onPicked: onPicked))
    }
}

/// The files picked so far, above the composer's field, each with a remove button.
struct PendingFilesBar: View {
    let files: [PendingFile]
    let onRemove: (PendingFile) -> Void

    var body: some View {
        if !files.isEmpty {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: Tokens.Spacing.s) {
                    ForEach(files) { file in
                        HStack(spacing: Tokens.Spacing.xs) {
                            Image(systemName: file.isImage ? "photo" : "doc")
                                .foregroundStyle(.quiet)
                            Text(file.name).font(.inter(.caption)).lineLimit(1).frame(maxWidth: 140)
                            Button {
                                onRemove(file)
                            } label: {
                                Image(systemName: "xmark.circle.fill").foregroundStyle(.quiet)
                            }
                            .accessibilityLabel(MeetStrings.chatRemoveAttachment)
                        }
                        .padding(.horizontal, Tokens.Spacing.s)
                        .padding(.vertical, Tokens.Spacing.xs)
                        .background(Color(dark: Tokens.Palette.accent, light: .quaternaryLabel), in: Capsule())
                    }
                }
                .padding(.horizontal, Tokens.Spacing.m)
            }
            .accessibilityIdentifier("pending-files")
        }
    }
}

// MARK: - In a message

/// An attachment: a photo (tap for the viewer), or a file that opens.
struct MeetAttachmentView: View {
    let attachment: ChatFile
    let openImage: (String) -> Void

    var body: some View {
        if attachment.isImage {
            MeetImageAttachment(attachment: attachment, openImage: openImage)
        } else {
            MeetFileAttachment(attachment: attachment)
        }
    }
}

/// A photo at its own shape, fitted in 260×200, in a bordered frame. While
/// it loads a muted frame holds its place; one that can't load shows as a
/// file that opens.
private struct MeetImageAttachment: View {
    let attachment: ChatFile
    let openImage: (String) -> Void

    @State private var image: UIImage?
    @State private var failed = false

    private static let log = Logger(subsystem: "com.weldsuite.weldmeet", category: "attachments")

    var body: some View {
        Group {
            if failed {
                MeetFileAttachment(attachment: attachment)
            } else if let image {
                let size = Self.fitted(image.size)
                Button {
                    openImage(attachment.url)
                } label: {
                    Image(uiImage: image)
                        .resizable()
                        .scaledToFill()
                        .frame(width: size.width, height: size.height)
                        .clipShape(RoundedRectangle(cornerRadius: Tokens.Radius.large))
                        .overlay(RoundedRectangle(cornerRadius: Tokens.Radius.large).stroke(Tokens.Palette.border, lineWidth: 1))
                }
                .buttonStyle(.plain)
            } else {
                RoundedRectangle(cornerRadius: Tokens.Radius.large)
                    .fill(Tokens.Palette.muted)
                    .frame(width: 200, height: 150)
            }
        }
        .accessibilityLabel(attachment.fileName)
        .accessibilityIdentifier("attachment-image-\(attachment.id)")
        .task(id: attachment.url) { await load() }
    }

    private func load() async {
        guard image == nil else { return }
        guard let url = URL(string: attachment.url) else {
            failed = true
            return
        }
        do {
            let (data, response) = try await URLSession.shared.data(from: url)
            let status = (response as? HTTPURLResponse)?.statusCode ?? 200
            guard (200..<300).contains(status), let loaded = UIImage(data: data) else {
                Self.report(host: url.host(), reason: "HTTP \(status)")
                failed = true
                return
            }
            image = loaded
        } catch is CancellationError {
            return
        } catch let error as URLError where error.code == .cancelled {
            return
        } catch {
            Self.report(host: url.host(), reason: error.localizedDescription)
            failed = true
        }
    }

    /// Debug builds only, and the host without the path: a storage key is as good as a link to the file.
    private static func report(host: String?, reason: String) {
        #if DEBUG
        log.debug("Image attachment on \(host ?? "?", privacy: .public) did not load: \(reason, privacy: .public)")
        #endif
    }

    /// The image's own shape, fitted in 260×200.
    private static func fitted(_ size: CGSize) -> CGSize {
        guard size.width > 0, size.height > 0 else { return CGSize(width: 200, height: 150) }
        let aspect = size.width / size.height
        let width = min(260, 200 * aspect)
        return CGSize(width: width, height: width / aspect)
    }
}

/// A file: its icon, name and size in a bordered frame; a tap opens it.
private struct MeetFileAttachment: View {
    let attachment: ChatFile
    @Environment(\.openURL) private var openURL

    var body: some View {
        Button {
            if let url = URL(string: attachment.url) { openURL(url) }
        } label: {
            HStack(spacing: Tokens.Spacing.s) {
                Image(systemName: "doc.text").font(.system(size: 18)).foregroundStyle(Tokens.Palette.mutedForeground)
                VStack(alignment: .leading, spacing: 2) {
                    Text(attachment.fileName).font(.inter(.subheadline)).lineLimit(1)
                    if attachment.fileSize > 0 {
                        Text(ByteCountFormatter.string(fromByteCount: Int64(attachment.fileSize), countStyle: .file))
                            .font(.inter(.caption)).foregroundStyle(Tokens.Palette.mutedForeground)
                    }
                }
            }
            .padding(.horizontal, Tokens.Spacing.m)
            .padding(.vertical, Tokens.Spacing.s)
            .frame(maxWidth: 280, alignment: .leading)
            .background(Tokens.Palette.background, in: RoundedRectangle(cornerRadius: Tokens.Radius.large))
            .overlay(RoundedRectangle(cornerRadius: Tokens.Radius.large).stroke(Tokens.Palette.border, lineWidth: 1))
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("attachment-file-\(attachment.id)")
    }
}

// MARK: - Full screen

/// A photo of the chat, for the viewer.
struct MeetViewerImage: Identifiable, Equatable {
    let url: String
    let authorName: String
    let date: Date?

    var id: String { url }
}

/// What the viewer opens on: every photo of the chat, at one of them.
struct MeetViewerState: Identifiable {
    let images: [MeetViewerImage]
    let start: String

    var id: String { start }

    init(messages: [ChatMessage], start: String) {
        images = messages.flatMap { message in
            message.attachments.filter(\.isImage).map { MeetViewerImage(url: $0.url, authorName: message.authorName, date: message.createdAt) }
        }
        self.start = start
    }
}

/// The chat's photos full screen: swipe between them, pinch or double-tap
/// to zoom, the sender and the time below.
struct MeetImageViewer: View {
    let state: MeetViewerState
    @State private var selection: String
    @Environment(\.dismiss) private var dismiss

    init(state: MeetViewerState) {
        self.state = state
        _selection = State(initialValue: state.start)
    }

    var body: some View {
        ZStack(alignment: .top) {
            Color.black.ignoresSafeArea()
            TabView(selection: $selection) {
                ForEach(state.images) { image in
                    MeetZoomableImage(url: URL(string: image.url))
                        .tag(image.url)
                }
            }
            .tabViewStyle(.page(indexDisplayMode: state.images.count > 1 ? .automatic : .never))

            HStack {
                Button {
                    dismiss()
                } label: {
                    Image(systemName: "xmark")
                        .font(.system(size: 18, weight: .semibold))
                        .foregroundStyle(.white)
                        .padding(10)
                        .background(Color.black.opacity(0.4), in: Circle())
                }
                .accessibilityLabel(CoreStrings.commonClose)
                .accessibilityIdentifier("image-viewer-close")
                Spacer()
                if let url = URL(string: selection) {
                    ShareLink(item: url) {
                        Image("lucide-share")
                            .resizable()
                            .frame(width: 20, height: 20)
                            .foregroundStyle(.white)
                            .padding(10)
                            .background(Color.black.opacity(0.4), in: Circle())
                    }
                    .accessibilityLabel(MeetStrings.meetingShare)
                }
            }
            .padding()

            if let current = state.images.first(where: { $0.url == selection }) {
                VStack(spacing: 2) {
                    Spacer()
                    Text(current.authorName).font(.inter(.subheadline, weight: .semibold))
                    if let date = current.date {
                        Text(WeldDate.relative(date)).font(.inter(.caption))
                    }
                }
                .foregroundStyle(.white)
                .padding(.bottom, 40)
                .allowsHitTesting(false)
            }
        }
    }
}

private struct MeetZoomableImage: View {
    let url: URL?

    var body: some View {
        AsyncImage(url: url) { phase in
            if let image = phase.image {
                image.resizable().scaledToFit()
            } else if phase.error != nil {
                Image(systemName: "photo").foregroundStyle(Color.white.opacity(0.6))
            } else {
                ProgressView().tint(.white)
            }
        }
        .modifier(MeetZoomable())
    }
}

/// Pinch to zoom (up to 5×), drag to move once zoomed, double-tap to zoom in
/// or back out: the image viewer and the full-screen shared screen.
struct MeetZoomable: ViewModifier {
    @State private var scale: CGFloat = 1
    @State private var lastScale: CGFloat = 1
    @State private var offset: CGSize = .zero
    @State private var lastOffset: CGSize = .zero

    func body(content: Content) -> some View {
        content
        .scaleEffect(scale)
        .offset(offset)
        .gesture(
            MagnifyGesture()
                .onChanged { value in scale = max(1, min(5, lastScale * value.magnification)) }
                .onEnded { _ in
                    lastScale = scale
                    if scale <= 1 { reset() }
                }
        )
        .simultaneousGesture(
            DragGesture()
                .onChanged { value in
                    guard scale > 1 else { return }
                    offset = CGSize(width: lastOffset.width + value.translation.width, height: lastOffset.height + value.translation.height)
                }
                .onEnded { _ in lastOffset = offset }
        )
        .onTapGesture(count: 2) {
            MeetFeel.select()
            withAnimation {
                if scale > 1 {
                    reset()
                } else {
                    scale = 2.5
                    lastScale = 2.5
                }
            }
        }
    }

    private func reset() {
        scale = 1
        lastScale = 1
        offset = .zero
        lastOffset = .zero
    }
}
