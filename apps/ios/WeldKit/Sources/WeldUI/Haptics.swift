import SwiftUI
import UIKit

/// The short vibration under a tap, in every app. On unless the person turns
/// it off in the app's settings (`@AppStorage(Haptics.storageKey)`), and iOS
/// keeps it quiet when System Haptics are off.
///
/// Buttons, pickers and links vibrate by themselves (see `Controls.swift`).
/// Call these only where a tap means more than a tap (`action`, `success`) or
/// where the control is the app's own gesture.
@MainActor
public enum Haptics {
    public static let storageKey = "haptics.taps"

    public static var isOn: Bool {
        UserDefaults.standard.object(forKey: storageKey) as? Bool ?? true
    }

    private static let light = UIImpactFeedbackGenerator(style: .light)
    private static let medium = UIImpactFeedbackGenerator(style: .medium)
    private static let selection = UISelectionFeedbackGenerator()
    private static let outcome = UINotificationFeedbackGenerator()

    /// Whether something vibrated since the current button was tapped, and when.
    private static var felt = false
    private static var lastFelt = Date.distantPast

    /// Whether a change on screen may vibrate: not when the tap that caused it just did.
    static var isQuiet: Bool { isOn && -lastFelt.timeIntervalSinceNow > 0.15 }

    /// A button, a row, a chip.
    public static func tap() { vibrate { light.impactOccurred() } }

    /// An action that does something to the record: send, archive, delete.
    public static func action() { vibrate { medium.impactOccurred() } }

    /// Another choice in a picker.
    public static func change() { vibrate { selection.selectionChanged() } }

    public static func success() { vibrate { outcome.notificationOccurred(.success) } }
    public static func warning() { vibrate { outcome.notificationOccurred(.warning) } }
    public static func error() { vibrate { outcome.notificationOccurred(.error) } }

    private static func vibrate(_ play: () -> Void) {
        felt = true
        lastFelt = .now
        if isOn { play() }
    }

    /// Runs a button's action with a tap to feel, unless the action vibrates
    /// in its own way.
    static func feel(_ action: () -> Void) {
        felt = false
        action()
        if !felt { tap() }
    }
}

extension View {
    /// `sensoryFeedback` that keeps to the person's choice in Settings, and
    /// stays out of the way of the button that changed `trigger`.
    public func haptic<T: Equatable>(_ feedback: SensoryFeedback, trigger: T) -> some View {
        sensoryFeedback(feedback, trigger: trigger) { _, _ in Haptics.isQuiet }
    }

    /// `sensoryFeedback` that keeps to the person's choice in Settings; nil plays nothing.
    public func haptic<T: Equatable>(trigger: T, _ feedback: @escaping (_ old: T, _ new: T) -> SensoryFeedback?) -> some View {
        sensoryFeedback(trigger: trigger) { old, new in Haptics.isQuiet ? feedback(old, new) : nil }
    }
}

extension Binding where Value: Equatable {
    /// The same choice, with a tick when the person changes it: a tab bar's
    /// tab. A change from code stays silent.
    public func ticking() -> Binding<Value> {
        Binding(
            get: { wrappedValue },
            set: { choice, transaction in
                if choice != wrappedValue { Haptics.change() }
                self.transaction(transaction).wrappedValue = choice
            }
        )
    }
}
