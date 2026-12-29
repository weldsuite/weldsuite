import AVFoundation
import CoreImage
import CoreImage.CIFilterBuiltins
import SwiftUI
import UIKit
import Vision
import WeldUI

// The scanner's own camera: the picture fills the screen, a receipt in it gets
// an outline, and a photo is cut to that receipt and straightened.

// MARK: - The receipt in a picture

/// A receipt's four corners in a picture, as parts of its width and height, from the top left.
struct ReceiptOutline: Equatable, Sendable {
    var topLeft: CGPoint
    var topRight: CGPoint
    var bottomRight: CGPoint
    var bottomLeft: CGPoint
}

enum ReceiptFinder {
    /// The receipt in a picture; nil when there is none to be sure of.
    static func outline(_ handler: VNImageRequestHandler) -> ReceiptOutline? {
        let request = VNDetectDocumentSegmentationRequest()
        try? handler.perform([request])
        guard let found = request.results?.first, found.confidence > 0.7, found.boundingBox.width * found.boundingBox.height > 0.04 else { return nil }
        func flipped(_ point: CGPoint) -> CGPoint { CGPoint(x: point.x, y: 1 - point.y) }
        return ReceiptOutline(
            topLeft: flipped(found.topLeft), topRight: flipped(found.topRight),
            bottomRight: flipped(found.bottomRight), bottomLeft: flipped(found.bottomLeft)
        )
    }

    /// The photo cut to its receipt and straightened; the whole photo when no receipt is found in it.
    static func straightened(_ photo: Data) -> UIImage? {
        guard let picture = CIImage(data: photo, options: [.applyOrientationProperty: true]) else { return nil }
        let area = picture.extent
        var result = picture
        if let outline = outline(VNImageRequestHandler(ciImage: picture)) {
            let corners = [outline.topLeft, outline.topRight, outline.bottomRight, outline.bottomLeft]
            let middle = CGPoint(x: corners.map(\.x).reduce(0, +) / 4, y: corners.map(\.y).reduce(0, +) / 4)
            /// A hair inside the paper, so nothing of the table is left along its sides.
            func corner(_ point: CGPoint) -> CGPoint {
                let x = point.x + (middle.x - point.x) * 0.012, y = point.y + (middle.y - point.y) * 0.012
                return CGPoint(x: area.minX + x * area.width, y: area.minY + (1 - y) * area.height)
            }
            let filter = CIFilter.perspectiveCorrection()
            filter.inputImage = picture
            filter.topLeft = corner(outline.topLeft)
            filter.topRight = corner(outline.topRight)
            filter.bottomRight = corner(outline.bottomRight)
            filter.bottomLeft = corner(outline.bottomLeft)
            result = filter.outputImage ?? picture
        }
        return CIContext().createCGImage(result, from: result.extent).map { UIImage(cgImage: $0) }
    }
}

// MARK: - The camera

/// What the scanner shows and does with the camera.
@MainActor
@Observable
final class ReceiptCamera {
    enum Phase { case starting, running, denied, missing }

    private(set) var phase: Phase = .starting
    /// The receipt the camera sees now.
    private(set) var outline: ReceiptOutline?
    /// The size of the camera's picture, for placing the outline over it.
    private(set) var pictureSize = CGSize(width: 3, height: 4)
    private(set) var hasLight = false
    private(set) var lightOn = false
    /// A photo is being made.
    private(set) var taking = false

    @ObservationIgnored let feed = CameraFeed()
    @ObservationIgnored private var wanted = false
    @ObservationIgnored private var misses = 0

    func start() async {
        wanted = true
        guard CameraFeed.device != nil else {
            phase = .missing
            return
        }
        var allowed = AVCaptureDevice.authorizationStatus(for: .video) == .authorized
        if !allowed { allowed = await AVCaptureDevice.requestAccess(for: .video) }
        guard allowed else {
            phase = .denied
            return
        }
        guard wanted else { return }
        feed.onLook = { [weak self] outline, size in
            Task { @MainActor in self?.saw(outline, size) }
        }
        let running = await feed.start()
        // Closed while it was starting.
        guard wanted else {
            feed.stop()
            return
        }
        hasLight = feed.hasLight
        withAnimation(.easeOut(duration: 0.2)) { phase = running ? .running : .missing }
    }

    func stop() {
        wanted = false
        // The shutter waits until the camera runs again.
        if phase == .running { phase = .starting }
        outline = nil
        lightOn = false
        feed.stop()
    }

    func switchLight() {
        lightOn.toggle()
        feed.light(lightOn)
    }

    /// A photo, cut to the receipt and straightened; nil when it failed.
    func take() async -> UIImage? {
        guard phase == .running, !taking else { return nil }
        taking = true
        defer { taking = false }
        return await feed.take()
    }

    /// The outline follows the receipt, and goes only after a few looks without one.
    private func saw(_ next: ReceiptOutline?, _ size: CGSize) {
        guard wanted else { return }
        if size != pictureSize { pictureSize = size }
        misses = next == nil ? misses + 1 : 0
        guard next != nil || misses > 3, next != outline else { return }
        withAnimation(.easeOut(duration: 0.15)) { outline = next }
    }
}

/// The capture session behind it. Its state is only touched on `queue`.
final class CameraFeed: NSObject, AVCaptureVideoDataOutputSampleBufferDelegate, AVCapturePhotoCaptureDelegate, @unchecked Sendable {
    static var device: AVCaptureDevice? { .default(.builtInWideAngleCamera, for: .video, position: .back) }

    let session = AVCaptureSession()
    /// Called a few times a second with the receipt in view; set before `start`.
    var onLook: (@Sendable (ReceiptOutline?, CGSize) -> Void)?
    private(set) var hasLight = false

    private let queue = DispatchQueue(label: "com.weldsuite.weldbooks.scanner")
    private let looks = DispatchQueue(label: "com.weldsuite.weldbooks.scanner.looks")
    private let photos = AVCapturePhotoOutput()
    private let frames = AVCaptureVideoDataOutput()
    private var camera: AVCaptureDevice?
    private var angle: CGFloat = 90
    private var waiting: CheckedContinuation<UIImage?, Never>?
    /// Only touched on `looks`.
    private var lastLook: CFTimeInterval = 0

    func start() async -> Bool {
        await withCheckedContinuation { done in
            queue.async { [self] in
                if camera == nil { setUp() }
                if camera != nil, !session.isRunning { session.startRunning() }
                done.resume(returning: camera != nil && session.isRunning)
            }
        }
    }

    func stop() {
        queue.async { [self] in
            if session.isRunning { session.stopRunning() }
        }
    }

    func light(_ on: Bool) {
        queue.async { [self] in
            guard let camera, camera.hasTorch, (try? camera.lockForConfiguration()) != nil else { return }
            camera.torchMode = on ? .on : .off
            camera.unlockForConfiguration()
        }
    }

    /// Which way up the pictures come; the preview knows how the screen is turned.
    func turn(_ next: CGFloat) {
        queue.async { [self] in
            guard next != angle else { return }
            angle = next
            applyAngle()
        }
    }

    func take() async -> UIImage? {
        await withCheckedContinuation { done in
            queue.async { [self] in
                guard session.isRunning, waiting == nil, photos.connection(with: .video)?.isActive == true else {
                    done.resume(returning: nil)
                    return
                }
                waiting = done
                photos.capturePhoto(with: AVCapturePhotoSettings(format: [AVVideoCodecKey: AVVideoCodecType.jpeg]), delegate: self)
            }
        }
    }

    private func setUp() {
        guard let device = Self.device, let input = try? AVCaptureDeviceInput(device: device) else { return }
        session.beginConfiguration()
        defer { session.commitConfiguration() }
        session.sessionPreset = .photo
        guard session.canAddInput(input), session.canAddOutput(photos) else { return }
        session.addInput(input)
        session.addOutput(photos)
        frames.alwaysDiscardsLateVideoFrames = true
        frames.setSampleBufferDelegate(self, queue: looks)
        if session.canAddOutput(frames) { session.addOutput(frames) }
        camera = device
        hasLight = device.hasTorch
        applyAngle()
    }

    private func applyAngle() {
        for connection in [photos.connection(with: .video), frames.connection(with: .video)].compactMap({ $0 })
        where connection.isVideoRotationAngleSupported(angle) {
            connection.videoRotationAngle = angle
        }
    }

    private func finish(_ picture: UIImage?) {
        queue.async { [self] in
            waiting?.resume(returning: picture)
            waiting = nil
        }
    }

    func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
        let now = CACurrentMediaTime()
        guard now - lastLook > 0.15, let pixels = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
        lastLook = now
        let size = CGSize(width: CVPixelBufferGetWidth(pixels), height: CVPixelBufferGetHeight(pixels))
        onLook?(ReceiptFinder.outline(VNImageRequestHandler(cvPixelBuffer: pixels)), size)
    }

    func photoOutput(_ output: AVCapturePhotoOutput, didFinishProcessingPhoto photo: AVCapturePhoto, error: Error?) {
        finish(error == nil ? photo.fileDataRepresentation().flatMap(ReceiptFinder.straightened) : nil)
    }

    /// Always comes last, also when no photo did.
    func photoOutput(_ output: AVCapturePhotoOutput, didFinishCaptureFor resolvedSettings: AVCaptureResolvedPhotoSettings, error: Error?) {
        finish(nil)
    }
}

// MARK: - Its picture

/// What the camera sees, filling the screen, with an outline around the receipt.
struct CameraPicture: View {
    let camera: ReceiptCamera

    var body: some View {
        GeometryReader { space in
            ZStack {
                if camera.phase == .running {
                    CameraPreview(feed: camera.feed)
                        .transition(.opacity)
                }
            }
            .frame(width: space.size.width, height: space.size.height)
            .clipped()
            .overlay {
                if let outline = camera.outline {
                    let shape = OutlineShape(outline, picture: camera.pictureSize, space: space.size)
                    ZStack {
                        shape.fill(PlatformColors.primaryGlass.opacity(0.22))
                        shape.stroke(PlatformColors.primaryGlass, style: StrokeStyle(lineWidth: 3, lineJoin: .round))
                    }
                    .transition(.opacity)
                }
            }
        }
        .accessibilityHidden(true)
    }
}

/// The receipt's four sides, over a picture that fills its space.
@Animatable
private struct OutlineShape: Shape {
    var topLeft: CGPoint
    var topRight: CGPoint
    var bottomRight: CGPoint
    var bottomLeft: CGPoint

    init(_ outline: ReceiptOutline, picture: CGSize, space: CGSize) {
        let scale = max(space.width / max(picture.width, 1), space.height / max(picture.height, 1))
        let shown = CGSize(width: picture.width * scale, height: picture.height * scale)
        func place(_ point: CGPoint) -> CGPoint {
            CGPoint(x: point.x * shown.width - (shown.width - space.width) / 2, y: point.y * shown.height - (shown.height - space.height) / 2)
        }
        topLeft = place(outline.topLeft)
        topRight = place(outline.topRight)
        bottomRight = place(outline.bottomRight)
        bottomLeft = place(outline.bottomLeft)
    }

    func path(in rect: CGRect) -> Path {
        Path { path in
            path.addLines([topLeft, topRight, bottomRight, bottomLeft])
            path.closeSubpath()
        }
    }
}

private struct CameraPreview: UIViewRepresentable {
    let feed: CameraFeed

    func makeUIView(context: Context) -> Screen {
        let screen = Screen()
        screen.feed = feed
        screen.picture.session = feed.session
        screen.picture.videoGravity = .resizeAspectFill
        return screen
    }

    func updateUIView(_ screen: Screen, context: Context) {}

    final class Screen: UIView {
        var feed: CameraFeed?

        override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }

        // swiftlint:disable:next force_cast
        var picture: AVCaptureVideoPreviewLayer { layer as! AVCaptureVideoPreviewLayer }

        /// An iPad turns; the picture stays upright.
        override func layoutSubviews() {
            super.layoutSubviews()
            let angle: CGFloat = switch window?.windowScene?.effectiveGeometry.interfaceOrientation {
            case .landscapeRight: 0
            case .landscapeLeft: 180
            case .portraitUpsideDown: 270
            default: 90
            }
            if let connection = picture.connection, connection.isVideoRotationAngleSupported(angle) {
                connection.videoRotationAngle = angle
            }
            feed?.turn(angle)
        }
    }
}

// MARK: - Over the picture

/// Four corners to hold the receipt between.
struct ScanFrame: Shape {
    func path(in rect: CGRect) -> Path {
        let radius: CGFloat = 24, arm: CGFloat = 20
        var path = Path()
        for (x, y, dx, dy) in [(rect.minX, rect.minY, 1.0, 1.0), (rect.maxX, rect.minY, -1.0, 1.0), (rect.maxX, rect.maxY, -1.0, -1.0), (rect.minX, rect.maxY, 1.0, -1.0)] {
            path.move(to: CGPoint(x: x, y: y + dy * (radius + arm)))
            path.addLine(to: CGPoint(x: x, y: y + dy * radius))
            path.addQuadCurve(to: CGPoint(x: x + dx * radius, y: y), control: CGPoint(x: x, y: y))
            path.addLine(to: CGPoint(x: x + dx * (radius + arm), y: y))
        }
        return path
    }
}

extension View {
    /// The scanner's glass: clear, or in the app's main colour.
    @ViewBuilder
    func scanGlass(_ shape: some Shape, primary: Bool = false, interactive: Bool = true) -> some View {
        if #available(iOS 26.0, *) {
            glassEffect((primary ? Glass.regular.tint(PlatformColors.primaryGlass) : .regular).interactive(interactive), in: shape)
        } else if primary {
            background(Tokens.Palette.primary, in: shape)
        } else {
            background(.ultraThinMaterial, in: shape)
        }
    }
}

/// A round glass button with an icon.
struct ScanRoundButton: View {
    let icon: String
    let label: String
    let tag: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            LucideIcon(name: icon, size: 24)
                .foregroundStyle(Tokens.Palette.foreground)
                .frame(width: 60, height: 60)
                .contentShape(Circle())
                .scanGlass(Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityIdentifier(tag)
    }
}

/// Makes the photo: a white disc in a ring of glass.
struct ScanShutter: View {
    let busy: Bool
    let action: () -> Void
    @Environment(\.isEnabled) private var enabled

    var body: some View {
        Button(action: action) {
            Circle()
                .fill(.white.opacity(enabled || busy ? 1 : 0.35))
                .frame(width: 66, height: 66)
                .overlay { if busy { ProgressView().tint(.black) } }
                .frame(width: 84, height: 84)
                .contentShape(Circle())
                .scanGlass(Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(BooksStrings.scanTakePhoto)
        .accessibilityIdentifier("scan-camera")
    }
}

/// A wide glass button.
struct ScanWideButton: View {
    let title: String
    let icon: String
    var primary = false
    let tag: String
    let action: () -> Void
    @Environment(\.isEnabled) private var enabled

    var body: some View {
        Button(action: action) {
            HStack(spacing: Tokens.Spacing.s) {
                LucideIcon(name: icon, size: 20)
                Text(title)
                    .font(.inter(size: 16, weight: .semibold))
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
            }
            .foregroundStyle((primary ? Tokens.Palette.primaryForeground : Tokens.Palette.foreground).opacity(enabled ? 1 : 0.45))
            .padding(.horizontal, Tokens.Spacing.l)
            .frame(maxWidth: .infinity, minHeight: 54)
            .contentShape(Capsule())
            .scanGlass(Capsule(), primary: primary && enabled, interactive: enabled)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(tag)
    }
}
