import SwiftUI
import UIKit
import WeldUI

// The calendar's look, taken from Apple's Calendar app on iOS 26: the system
// font and colours (the web platform's in dark mode), red as the accent, and events drawn in their calendar's
// colour over a light tint of it. Measured from the app's screenshots at 3x.

enum CalStyle {
    static let red = Color(uiColor: .systemRed)
    static let label = Color(dark: Tokens.Palette.foreground, light: .label)
    static let secondary = Color(dark: Tokens.Palette.mutedForeground, light: .secondaryLabel)
    static let tertiary = Color(dark: Tokens.Palette.mutedForeground.opacity(0.6), light: .tertiaryLabel)
    static let separator = Color(dark: Tokens.Palette.border, light: .separator)
    static let background = Color(dark: Tokens.Palette.background, light: .systemBackground)
    static let grouped = Color(dark: Tokens.Palette.background, light: .systemGroupedBackground)
    static let cell = Color(dark: Tokens.Palette.card, light: .secondarySystemGroupedBackground)
    static let fill = Color(dark: Tokens.Palette.accent, light: .tertiarySystemFill)

    /// The day's hour lines and the month's week lines.
    static let gridLine = Color(dark: Tokens.Palette.border, light: UIColor(white: 0.871, alpha: 1))
    /// The lighter lines between a list's rows.
    static let listLine = Color(dark: Tokens.Palette.border, light: UIColor(white: 0.91, alpha: 1))

    /// An event that's over fades to this in the lists.
    static let pastOpacity = 0.65

    /// The width of one weekday column on the phone's screen.
    static func column(_ width: CGFloat) -> CGFloat { width / 7 }
}

extension UIColor {
    /// `#RRGGBB` as a colour; the platform's default calendar blue for anything else.
    convenience init(calendarHex hex: String?) {
        let value = parseHex(hex) ?? parseHex(defaultCalendarHex) ?? 0
        self.init(
            red: CGFloat((value >> 16) & 0xFF) / 255,
            green: CGFloat((value >> 8) & 0xFF) / 255,
            blue: CGFloat(value & 0xFF) / 255,
            alpha: 1
        )
    }

    /// `self` laid over `background` at `amount` (0 is the background, 1 is `self`).
    func over(_ background: UIColor, _ amount: CGFloat) -> UIColor {
        var r1: CGFloat = 0, g1: CGFloat = 0, b1: CGFloat = 0, a1: CGFloat = 0
        var r2: CGFloat = 0, g2: CGFloat = 0, b2: CGFloat = 0, a2: CGFloat = 0
        getRed(&r1, green: &g1, blue: &b1, alpha: &a1)
        background.getRed(&r2, green: &g2, blue: &b2, alpha: &a2)
        return UIColor(
            red: r2 + (r1 - r2) * amount,
            green: g2 + (g1 - g2) * amount,
            blue: b2 + (b1 - b2) * amount,
            alpha: 1
        )
    }
}

/// The colours one event is drawn in, from its calendar's colour. Light
/// mode: the bar is the colour itself, the day view's block the colour at
/// 17% over white, the month's pills at 25%, the title the colour at 53% over
/// black and the block's other lines at 80%.
struct EventTint {
    /// What a tint lies on in dark mode: the platform's page.
    private static let night = UIColor(Tokens.Palette.background)
        .resolvedColor(with: UITraitCollection(userInterfaceStyle: .dark))

    let base: UIColor

    init(hex: String?) {
        base = UIColor(calendarHex: hex)
    }

    var bar: Color { Color(uiColor: base) }

    /// The day view's blocks: a see-through tint, so the hour lines show faintly through it.
    /// Over white it is the same colour as `fill`.
    var blockFill: Color {
        dynamic(light: base.over(.white, 0.396).withAlphaComponent(0.417), dark: base.withAlphaComponent(0.32))
    }

    /// The all-day pills.
    var fill: Color { dynamic(light: base.over(.white, 0.17), dark: base.over(EventTint.night, 0.32)) }

    /// The month's pills.
    var monthFill: Color { dynamic(light: base.over(.white, 0.25), dark: base.over(EventTint.night, 0.38)) }

    /// A title on the tint.
    var title: Color { dynamic(light: base.over(.black, 0.53), dark: base.over(.white, 0.62)) }

    /// The location and time lines on the tint.
    var detail: Color { dynamic(light: base.over(.black, 0.80), dark: base.over(.white, 0.82)) }

    /// The compact month's dots and bars.
    var dot: Color { dynamic(light: base.over(.white, 0.6), dark: base.over(.black, 0.75)) }

    private func dynamic(light: UIColor, dark: UIColor) -> Color {
        Color(uiColor: UIColor { $0.userInterfaceStyle == .dark ? dark : light })
    }
}

extension CalendarStore {
    /// The colour an event is drawn in: its own, else its calendar's, else its type's.
    func tint(_ event: CalendarEvent) -> EventTint {
        let calendarColor = calendars.data?.first { $0.id == event.calendarID }?.color
        return EventTint(hex: eventColor(event.color, event.type, calendarColor: calendarColor))
    }

    func calendarInfo(_ id: String) -> CalendarInfo? {
        calendars.data?.first { $0.id == id }
    }

    /// What makes the screens ask again: the shown calendars and every change made in the app.
    var loadKey: String {
        "\(visibleCalendarIDs ?? "*")|\(changes)|\(calendars.data != nil)"
    }
}

// MARK: - Dates, as Apple's Calendar writes them

enum AppleDates {
    private static func formatter(_ template: String) -> DateFormatter {
        let formatter = DateFormatter()
        formatter.locale = .current
        formatter.calendar = CalendarDates.calendar()
        formatter.timeZone = .current
        formatter.setLocalizedDateFormatFromTemplate(template)
        return formatter
    }

    private static let weekday = formatter("EEEE")
    private static let shortWeekday = formatter("EEE")
    private static let dayMonth = formatter("dMMM")
    private static let dayMonthYear = formatter("dMMMy")
    private static let longDate = formatter("EEEEdMMMy")
    private static let monthName: DateFormatter = {
        let formatter = DateFormatter()
        formatter.locale = .current
        formatter.dateFormat = "LLLL"
        return formatter
    }()
    private static let shortMonthName: DateFormatter = {
        let formatter = DateFormatter()
        formatter.locale = .current
        formatter.dateFormat = "LLL"
        return formatter
    }()

    private static func capitalized(_ text: String) -> String {
        text.prefix(1).uppercased(with: .current) + text.dropFirst()
    }

    /// Strips the dot some languages put after an abbreviated month ("dec." → "dec"), as the app writes them.
    private static func bare(_ text: String) -> String {
        text.replacingOccurrences(of: ".", with: "")
    }

    /// "Dinsdag – 15 dec 2026": the day view's heading.
    static func dayHeading(_ day: Day) -> String {
        let date = day.start(CalendarDates.calendar())
        return "\(capitalized(weekday.string(from: date))) – \(bare(dayMonthYear.string(from: date)))"
    }

    /// "Dinsdag – 15 dec": a list's day heading.
    static func listHeading(_ day: Day) -> String {
        let date = day.start(CalendarDates.calendar())
        return "\(capitalized(weekday.string(from: date))) – \(bare(dayMonth.string(from: date)))"
    }

    /// "di – 15 dec": a column of the multi-day view.
    static func columnHeading(_ day: Day) -> String {
        let date = day.start(CalendarDates.calendar())
        return "\(bare(shortWeekday.string(from: date))) – \(bare(dayMonth.string(from: date)))"
    }

    /// "15 dec": the day view's title, which the event's back button shows.
    static func dayTitle(_ day: Day) -> String {
        bare(dayMonth.string(from: day.start(CalendarDates.calendar())))
    }

    /// "dinsdag 15 dec 2026": the event's date.
    static func longDate(_ day: Day) -> String {
        bare(longDate.string(from: day.start(CalendarDates.calendar())))
    }

    /// "December".
    static func month(_ month: YearMonth) -> String {
        capitalized(monthName.string(from: month.firstDay.start(CalendarDates.calendar())))
    }

    /// "Dec": the year's months and the label over a month's first day.
    static func shortMonth(_ month: YearMonth) -> String {
        capitalized(bare(shortMonthName.string(from: month.firstDay.start(CalendarDates.calendar()))))
    }

    /// "08:45": the short time style, which keeps the leading zero where the locale writes one;
    /// the format style ("8:45") doesn't.
    static func time(_ date: Date) -> String {
        shortTime.string(from: date)
    }

    private static let shortTime: DateFormatter = {
        let formatter = DateFormatter()
        formatter.calendar = CalendarDates.calendar()
        formatter.timeZone = formatter.calendar.timeZone
        formatter.dateStyle = .none
        formatter.timeStyle = .short
        return formatter
    }()

    /// "10:30 – 12:00", with the thin spaces the app puts around the dash.
    static func timeRange(_ start: Date, _ end: Date?) -> String {
        guard let end, end > start else { return time(start) }
        return "\(time(start))\u{2009}–\u{2009}\(time(end))"
    }

    /// The weekday letters, Monday first: "M D W D V Z Z".
    static var weekdayLetters: [String] {
        let symbols = CalendarDates.calendar().veryShortStandaloneWeekdaySymbols
        return (Array(symbols.dropFirst()) + Array(symbols.prefix(1))).map { $0.uppercased(with: .current) }
    }
}

extension Day {
    /// Saturday or Sunday: drawn in grey.
    var isWeekend: Bool {
        let weekday = CalendarDates.calendar().component(.weekday, from: start(CalendarDates.calendar()))
        return weekday == 1 || weekday == 7
    }

    /// Monday of this day's week.
    var weekStart: Day {
        let calendar = CalendarDates.calendar()
        let weekday = calendar.component(.weekday, from: start(calendar)) // 1 = Sunday
        return adding(days: -((weekday - 2 + 7) % 7), calendar)
    }
}

extension YearMonth: Comparable, Identifiable {
    var id: String { String(format: "%04ld-%02ld", year, month) }

    static func < (lhs: YearMonth, rhs: YearMonth) -> Bool {
        (lhs.year, lhs.month) < (rhs.year, rhs.month)
    }

    /// The Monday-first weeks that hold a day of this month, as rows of seven.
    var weeks: [[Day]] {
        CalendarDates.monthMatrix(self, CalendarDates.calendar()).filter { week in week.contains { YearMonth($0) == self } }
    }
}

// MARK: - Pieces

/// A hairline in the separator colour.
struct Hairline: View {
    /// Calendar's lines are a full point, never a single pixel.
    var thickness: CGFloat = 1

    var body: some View {
        Rectangle().fill(CalStyle.gridLine).frame(height: thickness)
    }
}

/// Fades the last points of a line out rather than ending it with an ellipsis, as the month's pills do.
struct FadeOut: ViewModifier {
    var width: CGFloat = 10

    func body(content: Content) -> some View {
        content.mask {
            HStack(spacing: 0) {
                Rectangle()
                LinearGradient(colors: [.black, .clear], startPoint: .leading, endPoint: .trailing).frame(width: width)
            }
        }
    }
}

/// The all-day mark: the calendar's colour in a circle with a white calendar.
struct AllDayMark: View {
    let color: Color
    var size: CGFloat

    var body: some View {
        Image(systemName: "calendar.circle.fill")
            .resizable()
            .symbolRenderingMode(.palette)
            .foregroundStyle(.white, color)
            .frame(width: size, height: size)
            .accessibilityHidden(true)
    }
}

extension View {
    /// A title the bar doesn't show: the next screen's back button does.
    /// `back` names the screen below, for its back button, before that screen has ever been drawn.
    func backTitle(_ title: String, back: String? = nil) -> some View {
        navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .background(BackButtonTitle(title: title, back: back).frame(width: 0, height: 0))
            .toolbar {
                ToolbarItem(placement: .principal) {
                    Color.clear.frame(width: 1, height: 1).accessibilityHidden(true)
                }
                .hiddenSharedBackground()
            }
    }
}

extension ToolbarItem {
    /// No glass behind an item that shows nothing.
    @ToolbarContentBuilder func hiddenSharedBackground() -> some ToolbarContent {
        if #available(iOS 26.0, *) {
            sharedBackgroundVisibility(.hidden)
        } else {
            self
        }
    }
}

/// Calendar's location glyph, a map pin around an arrow, which no public symbol draws.
/// Takes the text colour.
enum LocationMark {
    static var image: some View {
        Image(uiImage: glyph).renderingMode(.template)
    }

    /// The size the day view's blocks use, beside 11-point text.
    static var small: some View {
        Image(uiImage: glyph).renderingMode(.template).resizable().frame(width: 7.7, height: 9.25)
    }

    private static let glyph: UIImage = {
        let size = CGSize(width: 10.4, height: 12.5)
        let image = UIGraphicsImageRenderer(size: size).image { _ in
            UIColor.black.set()
            let center = CGPoint(x: 5.2, y: 5.2)
            let radius: CGFloat = 4.65
            let tip = CGPoint(x: 5.2, y: 12)
            // Where the lines from the tip touch the circle.
            let spread = acos(radius / (tip.y - center.y))
            let left = CGFloat.pi / 2 + spread
            let right = CGFloat.pi / 2 - spread
            let pin = UIBezierPath()
            pin.move(to: tip)
            pin.addLine(to: CGPoint(x: center.x + radius * cos(left), y: center.y + radius * sin(left)))
            pin.addArc(withCenter: center, radius: radius, startAngle: left, endAngle: right, clockwise: true)
            pin.close()
            pin.lineWidth = 1.05
            pin.lineJoinStyle = .round
            pin.stroke()
            let arrow = UIBezierPath()
            arrow.move(to: CGPoint(x: 7.7, y: 3.3))
            arrow.addLine(to: CGPoint(x: 2.4, y: 5.5))
            arrow.addLine(to: CGPoint(x: 4.85, y: 5.85))
            arrow.addLine(to: CGPoint(x: 5.2, y: 8.3))
            arrow.close()
            arrow.lineJoinStyle = .round
            arrow.lineWidth = 0.4
            arrow.fill()
            arrow.stroke()
        }
        return image.withRenderingMode(.alwaysTemplate)
    }()
}

/// Three pages side by side, the middle one on screen, turned by a sideways swipe like Calendar's
/// days and weeks. Past a quarter of the width, or a flick, `onStep` gets -1 or 1 once the page has
/// slid over, and the pages are drawn again around the new middle.
struct SwipePages<Page: View>: View {
    let width: CGFloat
    let onStep: (Int) -> Void
    @ViewBuilder let page: (Int) -> Page

    @State private var drag: CGFloat = 0
    @State private var dragging = false

    var body: some View {
        HStack(spacing: 0) {
            ForEach(-1...1, id: \.self) { step in
                page(step).frame(width: width)
            }
        }
        .offset(x: -width + drag)
        .frame(width: width, alignment: .leading)
        .clipped()
        .contentShape(Rectangle())
        .simultaneousGesture(swipe)
    }

    private var swipe: some Gesture {
        DragGesture(minimumDistance: 12)
            .onChanged { value in
                if !dragging, abs(value.translation.width) < abs(value.translation.height) { return }
                dragging = true
                drag = value.translation.width
            }
            .onEnded { value in
                guard dragging else { return }
                dragging = false
                let moved = value.translation.width
                let predicted = value.predictedEndTranslation.width
                let step = moved < -width / 4 || predicted < -width / 2 ? 1
                    : moved > width / 4 || predicted > width / 2 ? -1 : 0
                withAnimation(.snappy(duration: 0.28)) {
                    drag = -CGFloat(step) * width
                } completion: {
                    var instant = Transaction()
                    instant.disablesAnimations = true
                    withTransaction(instant) {
                        if step != 0 { onStep(step) }
                        drag = 0
                    }
                }
            }
    }
}

/// Has the next screen's back button read this screen's title, as
/// Calendar's do ("‹ December"); SwiftUI shows only the chevron on iOS 26.
private struct BackButtonTitle: UIViewControllerRepresentable {
    let title: String
    let back: String?

    func makeUIViewController(context: Context) -> Controller { Controller() }

    func updateUIViewController(_ controller: Controller, context: Context) {
        controller.backTitle = title
        controller.previousTitle = back
        controller.apply()
    }

    final class Controller: UIViewController {
        var backTitle = ""
        var previousTitle: String?

        override func didMove(toParent parent: UIViewController?) {
            super.didMove(toParent: parent)
            apply()
        }

        override func viewWillAppear(_ animated: Bool) {
            super.viewWillAppear(animated)
            apply()
        }

        /// The screen's own controller is the one the navigation controller holds.
        func apply() {
            var current: UIViewController? = self
            while let controller = current, !(controller.parent is UINavigationController) {
                current = controller.parent
            }
            guard let screen = current else { return }
            screen.navigationItem.backButtonDisplayMode = .default
            screen.navigationItem.backButtonTitle = backTitle
            if let previousTitle, let stack = screen.navigationController?.viewControllers,
               let index = stack.firstIndex(of: screen), index > 0 {
                let below = stack[index - 1].navigationItem
                below.backButtonDisplayMode = .default
                if below.backButtonTitle != previousTitle { below.backButtonTitle = previousTitle }
            }
        }

        override func viewDidAppear(_ animated: Bool) {
            super.viewDidAppear(animated)
            apply()
        }
    }
}

/// The bars UIKit draws, back to the system's look: WeldUI styles them with
/// Inter for the other apps, the calendar looks like Apple's.
enum SystemBars {
    static func reset() {
        let navigation = UINavigationBar.appearance()
        let standard = UINavigationBarAppearance()
        standard.configureWithDefaultBackground()
        navigation.standardAppearance = standard
        navigation.compactAppearance = nil
        navigation.scrollEdgeAppearance = nil
        UIBarButtonItem.appearance().setTitleTextAttributes(nil, for: .normal)
        UIBarButtonItem.appearance().setTitleTextAttributes(nil, for: .highlighted)
        UISegmentedControl.appearance().setTitleTextAttributes(nil, for: .normal)
    }
}
