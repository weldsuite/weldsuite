import SwiftUI
import WeldCore
import WeldUI

/// The day screen's measurements, from Calendar at 3x: fifty points an hour,
/// the hour lines from 63 points in, the labels ending at 53.
enum DayMetrics {
    static let hour: CGFloat = 50
    static let gutter: CGFloat = 63
    static let labelEdge: CGFloat = 54.3
    static let top: CGFloat = 12
    static let gap: CGFloat = 1.7
    static var height: CGFloat { top * 2 + hour * 24 }

    static func y(minutes: Double) -> CGFloat {
        top + CGFloat(minutes / 60) * hour
    }
}

/// One day, or two side by side, on a timeline.
struct DayView: View {
    let store: CalendarStore
    @Bindable var nav: CalendarNav
    @Environment(EventCache.self) private var cache

    var body: some View {
        let span = nav.dayMode == .one ? 1 : 2
        DayTimelineScreen(nav: nav, store: store, span: span)
            .id(span)
            .eventsFailure(store: store)
            .backTitle(AppleDates.dayTitle(nav.focus), back: AppleDates.month(YearMonth(nav.focus)))
            .calendarHeader(store: store, nav: nav, newDay: nav.focus) {
                ModePicker(selection: $nav.dayMode, modes: DayMode.allCases, title: { $0.title }, image: { Image(systemName: $0.image) })
            }
        .task(id: "\(YearMonth(nav.focus).id)|\(store.loadKey)") {
            let month = YearMonth(nav.focus)
            await cache.ensure([month.adding(months: -1), month, month.adding(months: 1)], store: store)
        }
    }
}

// MARK: - The timeline

/// The week strip, the day's heading and all-day events, and the hours, paged by day.
private struct DayTimelineScreen: View {
    let nav: CalendarNav
    let store: CalendarStore
    let span: Int

    @Environment(EventCache.self) private var cache
    @State private var page: Int
    private let anchor: Day
    private let calendar = CalendarDates.calendar()

    init(nav: CalendarNav, store: CalendarStore, span: Int) {
        self.nav = nav
        self.store = store
        self.span = span
        let today = nav.today
        anchor = today
        _page = State(initialValue: Self.page(of: nav.focus, anchor: today, span: span))
    }

    private static func page(of day: Day, anchor: Day, span: Int) -> Int {
        let calendar = CalendarDates.calendar()
        let days = calendar.dateComponents([.day], from: anchor.start(calendar), to: day.start(calendar)).day ?? 0
        return Int((Double(days) / Double(span)).rounded(.down))
    }

    private func firstDay(of page: Int) -> Day {
        anchor.adding(days: page * span, calendar)
    }

    private var shown: [Day] {
        let first = firstDay(of: page)
        return (0..<span).map { first.adding(days: $0, calendar) }
    }

    var body: some View {
        let days = shown
        VStack(spacing: 0) {
            WeekStrip(nav: nav, selection: days)
            Hairline(thickness: 1)
            if span == 1, let day = days.first {
                Text(AppleDates.dayHeading(day))
                    .font(.system(size: 15, weight: .semibold))
                    .offset(y: -1.3)
                    .frame(maxWidth: .infinity)
                    .frame(height: 37.7)
            } else {
                HStack(spacing: 0) {
                    Color.clear.frame(width: DayMetrics.gutter)
                    ForEach(days) { day in
                        Text(AppleDates.columnHeading(day))
                            .font(.system(size: 15, weight: .semibold))
                            .offset(y: -1.3)
                            .foregroundStyle(day == nav.today ? CalStyle.red : CalStyle.label)
                            .frame(maxWidth: .infinity)
                    }
                }
                .frame(height: 37.7)
            }
            AllDayArea(days: days, store: store, nav: nav)
            Rectangle().fill(CalStyle.listLine).frame(height: 1)
            timeline(days)
        }
        .onChange(of: nav.focus) { _, day in
            let target = Self.page(of: day, anchor: anchor, span: span)
            if target != page { page = target }
        }
    }

    private func timeline(_ days: [Day]) -> some View {
        GeometryReader { geometry in
            let pagerWidth = max(geometry.size.width - DayMetrics.gutter, 1)
            ScrollViewReader { proxy in
                ScrollView(.vertical) {
                    TimelineView(.everyMinute) { context in
                        let showsToday = days.contains(Day(context.date, calendar: calendar))
                        let nowY = DayMetrics.y(minutes: minutesIntoDay(context.date))
                        ZStack(alignment: .topLeading) {
                            HourGrid(hiddenNear: showsToday ? nowY : nil)
                            SwipePages(width: pagerWidth) { step in
                                page += step
                                nav.focus = firstDay(of: page)
                            } page: { step in
                                HStack(spacing: 0) {
                                    ForEach(0..<span, id: \.self) { offset in
                                        DayColumn(
                                            day: firstDay(of: page + step).adding(days: offset, calendar),
                                            store: store,
                                            nav: nav,
                                            leading: span == 1 ? 6.3 : 2,
                                            trailing: span == 1 ? 4 : 2
                                        )
                                        .frame(width: pagerWidth / CGFloat(span))
                                        .overlay(alignment: .leading) {
                                            if span > 1, offset > 0 {
                                                Rectangle().fill(CalStyle.gridLine).frame(width: 0.5)
                                            }
                                        }
                                    }
                                }
                                .frame(height: DayMetrics.height)
                            }
                            .frame(height: DayMetrics.height)
                            .offset(x: DayMetrics.gutter)
                            if showsToday {
                                NowLine(date: context.date)
                                    .offset(y: nowY - 8)
                                    .allowsHitTesting(false)
                            }
                            VStack(spacing: 0) {
                                ForEach(0..<24, id: \.self) { hour in
                                    Color.clear.frame(height: DayMetrics.hour).id("hour-\(hour)")
                                }
                            }
                            // Each hour's anchor starts a little above its line, so its label shows in full.
                            .padding(.top, DayMetrics.top - 16.7)
                            .allowsHitTesting(false)
                        }
                        .frame(width: geometry.size.width, height: DayMetrics.height, alignment: .topLeading)
                    }
                }
                .scrollIndicators(.hidden)
                .onAppear { proxy.scrollTo("hour-\(startHour(days))", anchor: .top) }
                .onChange(of: nav.todayTaps) {
                    withAnimation { proxy.scrollTo("hour-\(startHour([nav.today]))", anchor: .top) }
                }
            }
        }
    }

    private func minutesIntoDay(_ date: Date) -> Double {
        date.timeIntervalSince(calendar.startOfDay(for: date)) / 60
    }

    /// An hour before now on today, else an hour before the first event, else seven.
    private func startHour(_ days: [Day]) -> Int {
        let now = Date()
        if days.contains(Day(now, calendar: calendar)) {
            return max(0, min(calendar.component(.hour, from: now) - 2, 16))
        }
        let firsts = days.flatMap { day in cache.events(on: day).filter { !EventLists.spansDays($0) && Day($0.start, calendar: calendar) == day } }
        if let first = firsts.map(\.start).min() {
            return max(0, min(calendar.component(.hour, from: first) - 1, 16))
        }
        return 7
    }
}

/// The hour labels and lines; the label under the now line steps aside.
private struct HourGrid: View {
    let hiddenNear: CGFloat?
    @Environment(\.displayScale) private var displayScale

    private static let labels: [String] = {
        let calendar = CalendarDates.calendar()
        let midnight = calendar.startOfDay(for: Date())
        return (0...24).map { hour in
            let date = calendar.date(byAdding: .hour, value: hour % 24, to: midnight) ?? midnight
            return AppleDates.time(date)
        }
    }()

    var body: some View {
        ZStack(alignment: .topLeading) {
            ForEach(0...24, id: \.self) { hour in
                let y = DayMetrics.top + CGFloat(hour) * DayMetrics.hour
                Rectangle()
                    .fill(CalStyle.listLine)
                    .frame(height: 1)
                    .padding(.leading, DayMetrics.gutter)
                    .offset(y: y - 0.5)
                Text(Self.labels[hour])
                    .font(.system(size: 11))
                    .foregroundStyle(CalStyle.secondary)
                    .frame(width: DayMetrics.labelEdge, height: 16, alignment: .trailing)
                    .offset(y: y - 8)
                    .opacity(hiddenNear.map { abs($0 - y) < 17 } == true ? 0 : 1)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}

/// The red pill with the time and the line across the day.
private struct NowLine: View {
    let date: Date

    var body: some View {
        HStack(spacing: 0) {
            Text(AppleDates.time(date))
                .font(.system(size: 12, weight: .semibold))
                .monospacedDigit()
                .foregroundStyle(.white)
                .frame(width: 42, height: 16)
                .background(Capsule().fill(CalStyle.red))
            Rectangle()
                .fill(CalStyle.red)
                .frame(height: 2)
        }
        .padding(.leading, 16)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// One day's timed events, side by side where they overlap.
private struct DayColumn: View {
    let day: Day
    let store: CalendarStore
    let nav: CalendarNav
    let leading: CGFloat
    let trailing: CGFloat

    @Environment(EventCache.self) private var cache

    var body: some View {
        GeometryReader { geometry in
            let area = geometry.size.width - leading - trailing
            ZStack(alignment: .topLeading) {
                ForEach(DayLayout.place(cache.events(on: day), on: day)) { placed in
                    let width = (area - DayMetrics.gap * CGFloat(placed.columns - 1)) / CGFloat(placed.columns)
                    Button { nav.open(event: placed.event.id) } label: {
                        EventBlock(event: placed.event, tint: store.tint(placed.event), height: placed.height)
                            .frame(width: max(width, 1), height: placed.height)
                    }
                    .buttonStyle(.plain)
                    .offset(x: leading + CGFloat(placed.column) * (width + DayMetrics.gap), y: placed.top)
                }
            }
        }
        .frame(height: DayMetrics.height)
    }
}

/// Where each timed event of a day goes.
enum DayLayout {
    struct Placed: Identifiable {
        let event: CalendarEvent
        let top: CGFloat
        let height: CGFloat
        let column: Int
        let columns: Int
        var id: String { event.id }
    }

    static func place(_ events: [CalendarEvent], on day: Day, y: (Double) -> CGFloat = DayMetrics.y(minutes:)) -> [Placed] {
        let calendar = CalendarDates.calendar()
        let dayStart = day.start(calendar)
        struct Item {
            let event: CalendarEvent
            let start: Double
            let end: Double
        }
        let items: [Item] = events.filter { !EventLists.spansDays($0) }.map { event in
            let start = max(0, event.start.timeIntervalSince(dayStart) / 60)
            let rawEnd = (event.end ?? event.start.addingTimeInterval(3600)).timeIntervalSince(dayStart) / 60
            let end = min(24 * 60, max(rawEnd, start + 15))
            return Item(event: event, start: min(start, 24 * 60 - 15), end: end)
        }
        .sorted { $0.start == $1.start ? $0.end > $1.end : $0.start < $1.start }

        var placed: [Placed] = []
        var cluster: [(Item, Int)] = []
        var columnEnds: [Double] = []
        var clusterEnd = -Double.infinity

        func flush() {
            let count = max(columnEnds.count, 1)
            for (item, column) in cluster {
                let top = y(item.start) + 1.7
                let bottom = y(item.end) - 2
                placed.append(Placed(event: item.event, top: top, height: max(bottom - top, 8), column: column, columns: count))
            }
            cluster = []
            columnEnds = []
            clusterEnd = -Double.infinity
        }

        for item in items {
            if !cluster.isEmpty, item.start >= clusterEnd { flush() }
            let column: Int
            if let free = columnEnds.firstIndex(where: { $0 <= item.start }) {
                column = free
                columnEnds[free] = item.end
            } else {
                column = columnEnds.count
                columnEnds.append(item.end)
            }
            cluster.append((item, column))
            clusterEnd = max(clusterEnd, item.end)
        }
        flush()
        return placed
    }
}

/// An event on the timeline: a tint of its colour, a bar down its left, its title, place and time.
struct EventBlock: View {
    let event: CalendarEvent
    let tint: EventTint
    let height: CGFloat

    var body: some View {
        // Only a block too short for a 15-point line gets the small title; half an hour keeps the big one.
        let tiny = height < 16
        ZStack(alignment: .topLeading) {
            RoundedRectangle(cornerRadius: 4.5, style: .continuous).fill(tint.blockFill)
            Capsule()
                .fill(tint.bar)
                .frame(width: 3)
                .padding(.vertical, tiny ? 2 : 4)
                .padding(.leading, 4)
            if tiny {
                Text(event.title)
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundStyle(tint.title)
                    .lineLimit(1)
                    .padding(.leading, 11)
                    .padding(.trailing, 3)
                    .frame(maxHeight: .infinity)
            } else {
                FittingStack {
                    Text(event.title)
                        .font(.system(size: 13, weight: .semibold))
                        .lineSpacing(0.8)
                        .foregroundStyle(tint.title)
                    if let location = event.location {
                        BlockLine(icon: LocationMark.small, text: location, color: tint.detail)
                    }
                    BlockLine(
                        icon: Image(systemName: "clock").font(.system(size: 8.5, weight: .medium)),
                        text: AppleDates.timeRange(event.start, event.end),
                        color: tint.detail
                    )
                }
                .padding(.leading, 11.7)
                .padding(.trailing, 4)
                .padding(.top, 2.3)
                .padding(.bottom, 2)
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: 4.5, style: .continuous))
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

private struct BlockLine<Icon: View>: View {
    let icon: Icon
    let text: String
    let color: Color

    var body: some View {
        HStack(spacing: 3.7) {
            icon
            Text(text).font(.system(size: 11)).lineLimit(1)
        }
        .padding(.top, 0.5)
        .foregroundStyle(color)
    }
}

/// Lines top to bottom, leaving out every line that doesn't fit whole; the first always shows, as many of its lines as fit.
struct FittingStack: Layout {
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        CGSize(width: proposal.width ?? 0, height: proposal.height ?? 0)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var y = bounds.minY
        var fits = true
        for (index, subview) in subviews.enumerated() {
            let available = bounds.maxY - y
            let size = subview.sizeThatFits(ProposedViewSize(width: bounds.width, height: index == 0 ? available : nil))
            if index == 0 || (fits && size.height <= available + 0.5) {
                subview.place(at: CGPoint(x: bounds.minX, y: y), proposal: ProposedViewSize(width: bounds.width, height: size.height))
                y += size.height
            } else {
                fits = false
                subview.place(at: CGPoint(x: bounds.minX, y: bounds.maxY + 1000), proposal: ProposedViewSize(width: bounds.width, height: size.height))
            }
        }
    }
}

// MARK: - All day

/// The all-day events over the hours, "hele dag" beside them.
private struct AllDayArea: View {
    let days: [Day]
    let store: CalendarStore
    let nav: CalendarNav
    @Environment(EventCache.self) private var cache

    var body: some View {
        let lists = days.map { day in cache.events(on: day).filter(EventLists.spansDays) }
        if lists.contains(where: { !$0.isEmpty }) {
            HStack(alignment: .top, spacing: 0) {
                // Two lines that hang over the first pill without making the row taller.
                Text(CalendarStrings.dayViewAllDay)
                    .font(.system(size: 11))
                    .foregroundStyle(CalStyle.secondary)
                    .multilineTextAlignment(.trailing)
                    .frame(width: 40, alignment: .trailing)
                    .fixedSize()
                    .offset(y: 0.6)
                    .frame(width: 56.4, height: AllDayPill.height(15), alignment: .trailing)
                HStack(alignment: .top, spacing: 4) {
                    ForEach(Array(lists.enumerated()), id: \.offset) { _, list in
                        VStack(spacing: 2) {
                            ForEach(list) { event in
                                Button { nav.open(event: event.id) } label: {
                                    AllDayPill(event: event, tint: store.tint(event), size: 15)
                                }
                                .buttonStyle(.plain)
                            }
                        }
                        .frame(maxWidth: .infinity, alignment: .top)
                    }
                }
                .padding(.leading, 12.9)
                .padding(.trailing, 2)
            }
            .padding(.top, 2.3)
            .padding(.bottom, 3.3)
        }
    }
}

/// An all-day event: a capsule in its tint, the calendar mark and the title.
struct AllDayPill: View {
    let event: CalendarEvent
    let tint: EventTint
    var size: CGFloat = 15

    static func height(_ size: CGFloat) -> CGFloat { size + 8.7 }

    var body: some View {
        HStack(spacing: 5) {
            AllDayMark(color: tint.bar, size: size)
            Text(event.title)
                .font(.system(size: size, weight: .semibold))
                .foregroundStyle(tint.title)
                .lineLimit(1)
            Spacer(minLength: 0)
        }
        .padding(.leading, 4)
        .frame(height: Self.height(size))
        .background(Capsule().fill(tint.fill))
        .contentShape(Capsule())
    }
}

// MARK: - The week strip

/// The week's letters and dates over the day: today in red, the shown day in a circle.
private struct WeekStrip: View {
    let nav: CalendarNav
    let selection: [Day]

    private let calendar = CalendarDates.calendar()

    var body: some View {
        let monday = (selection.first ?? nav.focus).weekStart
        VStack(spacing: 0) {
            HStack(spacing: 0) {
                ForEach(Array(AppleDates.weekdayLetters.enumerated()), id: \.offset) { index, letter in
                    Text(letter)
                        .font(.system(size: 10, weight: .semibold))
                        .foregroundStyle(index >= 5 ? CalStyle.secondary : CalStyle.label)
                        .frame(maxWidth: .infinity)
                }
            }
            .frame(height: 16)
            GeometryReader { geometry in
                SwipePages(width: geometry.size.width) { step in
                    nav.focus = nav.focus.adding(days: step * 7, calendar)
                } page: { step in
                    WeekRow(
                        monday: monday.adding(days: step * 7, calendar),
                        selection: selection,
                        today: nav.today
                    ) { day in nav.focus = day }
                }
            }
            .frame(height: 40)
            .padding(.top, 2.33)
            .padding(.bottom, 8)
        }
    }
}

private struct WeekRow: View {
    let monday: Day
    let selection: [Day]
    let today: Day
    let onTap: (Day) -> Void

    private let calendar = CalendarDates.calendar()

    var body: some View {
        let days = (0..<7).map { monday.adding(days: $0, calendar) }
        let selected = days.indices.filter { selection.contains(days[$0]) }
        GeometryReader { geometry in
            let column = geometry.size.width / 7
            ZStack(alignment: .leading) {
                // Several days shown: a grey capsule behind them.
                if selection.count > 1, let first = selected.first, let last = selected.last {
                    Capsule()
                        .fill(CalStyle.fill)
                        .frame(width: CGFloat(last - first + 1) * column - 8, height: 35)
                        .offset(x: CGFloat(first) * column + 4)
                }
                HStack(spacing: 0) {
                    ForEach(days) { day in
                        DayNumber(
                            day: day,
                            circled: selection.count == 1 ? selection.first == day : day == today && selection.contains(day),
                            today: today
                        )
                        .frame(width: column, height: geometry.size.height)
                        .contentShape(Rectangle())
                        .onTapGesture { Haptics.tap(); onTap(day) }
                    }
                }
            }
        }
    }
}

private struct DayNumber: View {
    let day: Day
    let circled: Bool
    let today: Day

    var body: some View {
        let isToday = day == today
        ZStack {
            if circled {
                Circle()
                    .fill(isToday ? CalStyle.red : CalStyle.label)
                    .frame(width: 35, height: 35)
            }
            Text("\(day.day)")
                .font(.system(size: 18, weight: circled ? .semibold : .regular))
                .foregroundStyle(
                    circled ? (isToday ? Color.white : CalStyle.background)
                        : isToday ? CalStyle.red : day.isWeekend ? CalStyle.secondary : CalStyle.label
                )
        }
        .accessibilityAddTraits(circled ? .isSelected : [])
    }
}

// MARK: - The list

/// The list tab: the days that have events, each with its events, from
/// two months back; it opens on today.
struct ListScreen: View {
    let store: CalendarStore
    let nav: CalendarNav

    var body: some View {
        DayList(store: store, nav: nav)
            .eventsFailure(store: store)
            // No title: the header is the top, as WeldChat's tabs.
            .backTitle(CalendarStrings.tabsList)
            .calendarHeader(store: store, nav: nav, newDay: nil)
    }
}

/// The days as a list, each with its events.
struct DayList: View {
    let store: CalendarStore
    let nav: CalendarNav
    @Environment(EventCache.self) private var cache

    /// The day at the top. Held by identity, so the days that load above it don't push it down.
    @State private var position: Day?
    private let calendar = CalendarDates.calendar()

    init(store: CalendarStore, nav: CalendarNav) {
        self.store = store
        self.nav = nav
        _position = State(initialValue: nav.listFocus)
    }

    var body: some View {
        let today = nav.today
        let focus = nav.listFocus
        let first = focus.adding(days: -60, calendar)
        let days = (0...180).map { first.adding(days: $0, calendar) }
            .filter { !cache.events(on: $0).isEmpty || $0 == today || $0 == focus }
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    ForEach(Array(days.enumerated()), id: \.element) { index, day in
                        DayListSection(day: day, today: today, first: index == 0, store: store, nav: nav)
                            .id(day)
                    }
                }
                .scrollTargetLayout()
                .padding(.bottom, 80)
            }
            .scrollPosition(id: $position, anchor: .top)
            .onChange(of: nav.todayTaps) {
                withAnimation { proxy.scrollTo(nav.today, anchor: .top) }
            }
            .task(id: "\(focus.key)|\(store.loadKey)") {
                let start = YearMonth(first)
                await cache.ensure((0...7).map { start.adding(months: $0) }, store: store)
                // Once the loaded days are laid out, put the day just under the bar.
                try? await Task.sleep(for: .milliseconds(40))
                proxy.scrollTo(focus, anchor: .top)
            }
        }
    }
}

struct DayListSection: View {
    let day: Day
    let today: Day
    let first: Bool
    let store: CalendarStore
    let nav: CalendarNav
    @Environment(EventCache.self) private var cache

    var body: some View {
        let events = cache.events(on: day)
        VStack(alignment: .leading, spacing: 0) {
            Text(AppleDates.listHeading(day))
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(day == today ? CalStyle.red : CalStyle.label)
                .padding(.leading, 16)
                .frame(height: 22)
                .padding(.bottom, 6.7)
            ListSeparator()
            if events.isEmpty {
                Text(CalendarStrings.dayViewNoEvents)
                    .font(.system(size: 17))
                    .foregroundStyle(CalStyle.secondary)
                    .padding(.leading, 20.6)
                    .frame(height: 42)
            }
            ForEach(Array(events.enumerated()), id: \.element.id) { index, event in
                Button { nav.open(event: event.id) } label: {
                    EventListRow(event: event, day: day, tint: store.tint(event))
                }
                .buttonStyle(.plain)
                if index < events.count - 1 { ListSeparator() }
            }
        }
        // Most of the gap between days hangs under the day above, so a day scrolled to the top
        // keeps its heading just under the bar, as Calendar's do.
        .padding(.top, first ? 16.5 : 6.6)
        .padding(.bottom, 20.9)
    }
}

/// A row of the lists: the colour bar, title and place, the start over the end.
struct EventListRow: View {
    let event: CalendarEvent
    let day: Day
    let tint: EventTint

    var body: some View {
        Group {
            if EventLists.spansDays(event) {
                HStack(spacing: 0) {
                    AllDayMark(color: tint.bar, size: 19.2)
                        .padding(.leading, 20.6)
                    Text(event.title)
                        .font(.system(size: 17, weight: .semibold))
                        .lineLimit(1)
                        .padding(.leading, 7.2)
                    Spacer(minLength: 8)
                    Text(CalendarStrings.dayViewAllDay)
                        .font(.system(size: 17))
                        .padding(.trailing, 21)
                }
                .frame(height: 42)
            } else {
                HStack(alignment: .top, spacing: 0) {
                    Capsule()
                        .fill(tint.bar)
                        .frame(width: 3.4)
                        .padding(.top, 12)
                        .padding(.bottom, 11.3)
                        .padding(.leading, 20)
                    VStack(alignment: .leading, spacing: 0) {
                        Text(event.title)
                            .font(.system(size: 17, weight: .semibold))
                            .lineLimit(1)
                            .frame(height: 22)
                        if let location = event.location {
                            HStack(spacing: 3.8) {
                                LocationMark.image.padding(.leading, 1)
                                Text(location).font(.system(size: 15)).lineLimit(1)
                            }
                            .foregroundStyle(CalStyle.secondary)
                            .frame(height: 16.5)
                        }
                    }
                    .padding(.leading, 6.2)
                    .padding(.top, 12)
                    Spacer(minLength: 8)
                    VStack(alignment: .trailing, spacing: 0) {
                        Text(times.start)
                            .font(.system(size: 15))
                            .monospacedDigit()
                            .frame(height: 22)
                        if let end = times.end {
                            Text(end)
                                .font(.system(size: 15))
                                .monospacedDigit()
                                .foregroundStyle(CalStyle.secondary)
                                .frame(height: 16.5)
                        }
                    }
                    .padding(.top, 12)
                    .padding(.trailing, 20.4)
                }
                .frame(height: 62.3)
            }
        }
        .foregroundStyle(CalStyle.label)
        .opacity(EventLists.isPast(event, now: Date()) ? CalStyle.pastOpacity : 1)
        .contentShape(Rectangle())
    }

    /// The start and end on this day; a day an event only passes through starts at midnight.
    private var times: (start: String, end: String?) {
        let calendar = CalendarDates.calendar()
        let dayStart = day.start(calendar)
        let dayEnd = day.adding(days: 1, calendar).start(calendar)
        let start = max(event.start, dayStart)
        let end = event.end.map { min($0, dayEnd) }
        return (AppleDates.time(start), end.map(AppleDates.time))
    }
}

struct ListSeparator: View {
    @Environment(\.displayScale) private var displayScale

    var body: some View {
        Rectangle()
            .fill(CalStyle.listLine)
            .frame(height: 1)
            .padding(.horizontal, 12)
    }
}
