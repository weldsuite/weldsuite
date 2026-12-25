import SwiftUI
import UIKit
import WeldUI

/// One action behind a swiped row.
struct SwipeAction: Identifiable {
    /// Also the accessibility identifier.
    let id: String
    let title: String
    let systemImage: String
    let tint: Color
    let perform: () -> Void
}

extension View {
    /// A row's swipe actions, the first on each side the outermost and the one
    /// a full swipe runs. From iOS 26 the buttons are as tall as the row, the
    /// row's shape rounded beside them; before that the system's swipe, whose
    /// buttons already fill the row.
    func deskSwipeActions(id: String, leading: [SwipeAction], trailing: [SwipeAction]) -> some View {
        modifier(DeskSwipeActions(id: id, leading: leading, trailing: trailing))
    }

    /// On a list of swiped rows: one row open at a time, and scrolling closes it.
    func swipeRows() -> some View {
        modifier(SwipeRowsHost())
    }
}

/// Which row of the list has its actions out.
@MainActor
@Observable
final class SwipeRows {
    var openID: String?
}

private struct SwipeRowsHost: ViewModifier {
    @State private var rows = SwipeRows()

    func body(content: Content) -> some View {
        if #available(iOS 26.0, *) {
            content
                .environment(rows)
                .onScrollPhaseChange { _, phase in
                    if phase != .idle, rows.openID != nil { rows.openID = nil }
                }
        } else {
            content
        }
    }
}

private struct DeskSwipeActions: ViewModifier {
    let id: String
    let leading: [SwipeAction]
    let trailing: [SwipeAction]

    func body(content: Content) -> some View {
        if #available(iOS 26.0, *) {
            SwipeRow(id: id, leading: leading, trailing: trailing) { content }
        } else {
            content
                .swipeActions(edge: .leading, allowsFullSwipe: true) {
                    ForEach(leading) { systemButton($0) }
                }
                .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                    ForEach(trailing) { systemButton($0) }
                }
        }
    }

    private func systemButton(_ action: SwipeAction) -> some View {
        Button(action: action.perform) {
            Label(action.title, systemImage: action.systemImage)
        }
        .tint(action.tint)
        .accessibilityIdentifier(action.id)
    }
}

/// A row that slides aside to show its actions as rounded buttons the row's
/// height, iOS 26's look with the height of the row it sits beside.
///
/// The row follows the finger one to one. The buttons share the room it
/// leaves: each grows from a faint sliver, its label (never reflowed) fading
/// in once there is room for it; past the buttons the outermost takes the
/// extra. Well past them a full swipe arms: the outermost fills the room and
/// letting go runs it. Letting go short of that springs open or shut, carrying
/// the finger's speed.
@available(iOS 26.0, *)
private struct SwipeRow<Content: View>: View {
    let id: String
    let leading: [SwipeAction]
    let trailing: [SwipeAction]
    @ViewBuilder let content: () -> Content

    @Environment(SwipeRows.self) private var rows: SwipeRows?
    @State private var offset: CGFloat = 0
    /// Where the row was when the finger came down.
    @State private var dragStart: CGFloat?
    /// Pulled far enough that letting go runs the outermost action.
    @State private var full = false
    /// `full` as the buttons show it, from 0 to 1, animated on its own while the finger moves.
    @State private var arm: CGFloat = 0
    /// A full swipe running: the row stays aside until the action has its effect.
    @State private var committing = false
    @State private var size: CGSize = .zero

    private var width: CGFloat { size.width }

    /// How far past the open buttons a full swipe arms, at the least.
    static var fullPastButtons: CGFloat { 60 }
    /// The share of the row's width a full swipe needs, at the least.
    static var fullShare: CGFloat { 0.6 }

    private var leadingWidth: CGFloat { reveal(leading.count) }
    private var trailingWidth: CGFloat { reveal(trailing.count) }

    private func reveal(_ count: Int) -> CGFloat {
        count == 0 ? 0 : CGFloat(count) * (SwipeMetrics.buttonWidth + SwipeMetrics.gap) + SwipeMetrics.inset
    }

    /// Where a full swipe arms on the side the row is pulled to.
    private func fullPoint(leadingSide: Bool) -> CGFloat {
        max((leadingSide ? leadingWidth : trailingWidth) + Self.fullPastButtons, width * Self.fullShare)
    }

    var body: some View {
        content()
            .overlay {
                // A tap while a row is open closes it instead of opening the conversation.
                if rows?.openID != nil {
                    Color.clear
                        .contentShape(Rectangle())
                        .onTapGesture { rows?.openID = nil }
                }
            }
            .modifier(SwipeLayer(offset: offset, arm: arm, leading: leading, trailing: trailing, height: size.height, onTap: run))
            .gesture(HorizontalPan(onChange: changed, onEnd: ended))
            .onGeometryChange(for: CGSize.self) { $0.size } action: { size = $0 }
            .onChange(of: rows?.openID) { _, open in
                if open != id, dragStart == nil, !committing, offset != 0 { settle(0) }
            }
            .haptic(trigger: full) { _, now in now ? .impact(weight: .medium) : nil }
            .accessibilityActions {
                ForEach(leading + trailing) { action in
                    Button(action.title, action: action.perform)
                }
            }
    }

    // MARK: The gesture

    private func changed(_ translation: CGFloat) {
        guard !committing else { return }
        if dragStart == nil {
            dragStart = offset
            if rows?.openID != id { rows?.openID = id }
        }
        var next = (dragStart ?? 0) + translation
        if leading.isEmpty { next = min(next, 0) }
        if trailing.isEmpty { next = max(next, 0) }
        // Past the row's width it resists.
        if width > 0, abs(next) > width {
            let over = abs(next) - width
            next = (next > 0 ? 1 : -1) * (width + over * 0.25)
        }
        offset = next
        // Armed past the full point; a little back from it disarms.
        let point = fullPoint(leadingSide: next > 0)
        let armed = full ? abs(next) > point - 24 : abs(next) > point
        if armed != full {
            full = armed
            // Animations started inside the recognizer's callback are dropped:
            // the next turn of the run loop animates.
            DispatchQueue.main.async {
                withAnimation(.smooth(duration: 0.22)) { arm = armed ? 1 : 0 }
            }
        }
    }

    private func ended(_ translation: CGFloat, _ velocity: CGFloat) {
        guard dragStart != nil else { return }
        dragStart = nil
        if full, let action = offset > 0 ? leading.first : trailing.first {
            commit(action, velocity: velocity)
            return
        }
        // Where a flick would carry it: open on that side past half its buttons.
        let projected = offset + velocity * 0.18
        if offset > 0, projected > leadingWidth / 2 {
            settle(leadingWidth, velocity: velocity)
        } else if offset < 0, projected < -trailingWidth / 2 {
            settle(-trailingWidth, velocity: velocity)
        } else {
            settle(0, velocity: velocity)
            if rows?.openID == id { rows?.openID = nil }
        }
    }

    /// A full swipe: the row slides off the way it went with the outermost
    /// button filling the room, the action runs, and a row still in the list
    /// comes back once it has had its effect.
    private func commit(_ action: SwipeAction, velocity: CGFloat) {
        committing = true
        let away = offset > 0 ? width + SwipeMetrics.inset : -(width + SwipeMetrics.inset)
        withAnimation(.easeOut(duration: 0.18)) {
            offset = away
        } completion: {
            action.perform()
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) {
                committing = false
                full = false
                arm = 0
                if rows?.openID == id { rows?.openID = nil }
                settle(0)
            }
        }
    }

    private func run(_ action: SwipeAction) {
        rows?.openID = nil
        settle(0)
        action.perform()
    }

    /// Springs to `target`, starting at the finger's speed.
    private func settle(_ target: CGFloat, velocity: CGFloat = 0) {
        let distance = target - offset
        let relative = abs(distance) > 1 ? min(max(Double(velocity / distance), -3), 12) : 0
        withAnimation(.interpolatingSpring(.smooth(duration: 0.34), initialVelocity: relative)) {
            offset = target
        }
    }
}

/// The swipe's sizes.
private enum SwipeMetrics {
    static let buttonWidth: CGFloat = 104
    static let gap: CGFloat = 6
    /// From the buttons to the screen's edge.
    static let inset: CGFloat = 8
    static let radius: CGFloat = 22
}

/// Draws a row where it is: its rounded shape, its buttons in the room it
/// leaves and the row itself, moved as one piece in one layer. Animatable,
/// so while the row springs open or shut (or a full swipe arms) every frame
/// lays the buttons out for where the row is in that frame, never for where
/// it is going.
@available(iOS 26.0, *)
private struct SwipeLayer: ViewModifier, Animatable {
    var offset: CGFloat
    var arm: CGFloat
    let leading: [SwipeAction]
    let trailing: [SwipeAction]
    let height: CGFloat
    let onTap: (SwipeAction) -> Void

    var animatableData: AnimatablePair<CGFloat, CGFloat> {
        get { AnimatablePair(offset, arm) }
        set { (offset, arm) = (newValue.first, newValue.second) }
    }

    func body(content: Content) -> some View {
        content
            .background {
                // The row's rounded shape while it is aside, as iOS 26 draws it.
                RoundedRectangle(cornerRadius: SwipeMetrics.radius, style: .continuous)
                    .fill(Color(dark: Tokens.Palette.accent, light: .systemGray5))
                    .opacity(min(abs(offset) / 30, 1))
            }
            // The buttons ride just outside the row's edges.
            .overlay(alignment: .leading) {
                SwipeButtons(actions: leading, edge: .leading, shown: max(offset, 0), height: height, arm: arm, onTap: onTap)
                    .alignmentGuide(.leading) { $0[.trailing] }
            }
            .overlay(alignment: .trailing) {
                SwipeButtons(actions: trailing, edge: .trailing, shown: max(-offset, 0), height: height, arm: arm, onTap: onTap)
                    .alignmentGuide(.trailing) { $0[.leading] }
            }
            .compositingGroup()
            .offset(x: offset)
    }
}

/// One side's buttons in the room the row leaves, the outermost at the screen's edge.
@available(iOS 26.0, *)
private struct SwipeButtons: View {
    let actions: [SwipeAction]
    let edge: HorizontalEdge
    /// How far the row is aside on this side.
    let shown: CGFloat
    let height: CGFloat
    /// From 0 to 1 as a full swipe arms: the outermost takes the room of the others.
    let arm: CGFloat
    let onTap: (SwipeAction) -> Void

    var body: some View {
        if shown > 0, !actions.isEmpty {
            let widths = slots()
            // Left to right: on the leading side the outermost first.
            let order = edge == .leading ? Array(actions.indices) : Array(actions.indices.reversed())
            HStack(spacing: 0) {
                ForEach(order, id: \.self) { index in
                    let slot = widths[index]
                    button(actions[index], width: max(slot - SwipeMetrics.gap, 0))
                        // The gap is on the row's side of each button.
                        .padding(edge == .leading ? .trailing : .leading, min(SwipeMetrics.gap, slot))
                        .frame(width: slot)
                }
            }
            .padding(edge == .leading ? .leading : .trailing, SwipeMetrics.inset)
            .frame(width: max(shown, SwipeMetrics.inset), height: height, alignment: edge == .leading ? .leading : .trailing)
        }
    }

    /// Each button's share of the room, the outermost first: an equal share
    /// up to their width, then the outermost takes the extra; as a full swipe
    /// arms it takes the others' room too.
    private func slots() -> [CGFloat] {
        let count = actions.count
        let room = max(shown - SwipeMetrics.inset, 0)
        let each = SwipeMetrics.buttonWidth + SwipeMetrics.gap
        let normal: [CGFloat] = room <= CGFloat(count) * each
            ? Array(repeating: room / CGFloat(count), count: count)
            : [room - CGFloat(count - 1) * each] + Array(repeating: each, count: count - 1)
        let armed = [room] + Array(repeating: CGFloat(0), count: count - 1)
        return zip(normal, armed).map { $0 + ($1 - $0) * arm }
    }

    /// A button grows out of a dot: as wide as its share, it is first as
    /// tall as it is wide and stretches to the row's height by 70 points,
    /// its label (laid out at a button's width always, so it never wraps
    /// differently) fading in after that.
    private func button(_ action: SwipeAction, width: CGFloat) -> some View {
        let shape = RoundedRectangle(cornerRadius: SwipeMetrics.radius, style: .continuous)
        let tall = min(height, max(width, width * (height / 70)))
        let label = min(max((width - 64) / 30, 0), 1)
        // Wider than a button (the outermost past the others, or a full
        // swipe), the label stays at the row's side, following it.
        let alignment: Alignment = width <= SwipeMetrics.buttonWidth ? .center : (edge == .trailing ? .leading : .trailing)
        return Button {
            onTap(action)
        } label: {
            shape
                .fill(action.tint)
                .overlay(alignment: alignment) {
                    VStack(spacing: 5) {
                        Image(systemName: action.systemImage)
                            .font(.system(size: 19, weight: .semibold))
                        Text(action.title)
                            .font(.inter(.caption, weight: .medium))
                            .multilineTextAlignment(.center)
                            .lineLimit(2)
                    }
                    .foregroundStyle(.white)
                    .padding(.horizontal, 6)
                    .frame(width: SwipeMetrics.buttonWidth)
                    .opacity(label)
                    .scaleEffect(0.85 + 0.15 * label)
                }
                .clipShape(shape)
                .frame(width: width, height: tall)
                .opacity(min(width / 16, 1))
                .frame(maxHeight: .infinity)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(action.id)
    }
}

/// A pan that only starts sideways, so the list still scrolls under a vertical drag.
@available(iOS 26.0, *)
private struct HorizontalPan: UIGestureRecognizerRepresentable {
    let onChange: (CGFloat) -> Void
    let onEnd: (CGFloat, CGFloat) -> Void

    func makeCoordinator(converter: CoordinateSpaceConverter) -> Delegate {
        Delegate()
    }

    func makeUIGestureRecognizer(context: Context) -> UIPanGestureRecognizer {
        let pan = UIPanGestureRecognizer()
        pan.delegate = context.coordinator
        return pan
    }

    func handleUIGestureRecognizerAction(_ pan: UIPanGestureRecognizer, context: Context) {
        let x = pan.translation(in: pan.view).x
        switch pan.state {
        case .began, .changed:
            onChange(x)
        // Animations started inside this callback are dropped, so the row
        // settles on the next turn of the run loop.
        case .ended:
            let velocity = pan.velocity(in: pan.view).x
            DispatchQueue.main.async { onEnd(x, velocity) }
        case .cancelled, .failed:
            DispatchQueue.main.async { onEnd(x, 0) }
        default:
            break
        }
    }

    final class Delegate: NSObject, UIGestureRecognizerDelegate {
        func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
            guard let pan = recognizer as? UIPanGestureRecognizer else { return false }
            let velocity = pan.velocity(in: pan.view)
            return abs(velocity.x) > abs(velocity.y) * 1.2
        }
    }
}
