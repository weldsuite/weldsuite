import SwiftUI
import WeldUI

/// One size for every glass control in WeldMail. iOS draws the header's glass
/// buttons (close, back, the mailbox menu, Send) 44pt tall and won't make them
/// taller, so the compose button and the composer's tool pills are that tall too.
enum GlassControl {
    static let size: CGFloat = 44
    /// The inbox's compose button: the one large floating action, a size up.
    static let compose: CGFloat = 52
    /// A button inside a glass pill: the pill's height less its padding.
    static let inner: CGFloat = size - 2 * Tokens.Spacing.xs
}
