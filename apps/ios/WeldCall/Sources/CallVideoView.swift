import LiveKit
import SwiftUI

/// A camera or a shared screen. Cameras fill their frame; a shared screen is
/// shown whole (`fit`), so nothing on it is cut off. The phone's own front
/// camera is mirrored, as LiveKit does by default.
public struct CallVideoView: View {
    private let track: VideoTrack
    private let fit: Bool

    public init(_ track: VideoTrack, fit: Bool = false) {
        self.track = track
        self.fit = fit
    }

    public var body: some View {
        SwiftUIVideoView(track, layoutMode: fit ? .fit : .fill)
    }
}
