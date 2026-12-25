import SwiftUI
import WeldCore
import WeldUI

/// The months one under another under a big month title, each day with its
/// events in one of four styles; the list style shows one month over the
/// chosen day's events.
struct MonthView: View {
    let store: CalendarStore
    @Bindable var nav: CalendarNav
    @Environment(EventCache.self) private var cache

    @State private var visible: YearMonth?

    var body: some View {
        let month = visible ?? YearMonth(nav.focus)
        VStack(spacing: 0) {
            Text(AppleDates.month(month))
                .font(.system(size: 33, weight: .bold))
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.leading, 20)
                .frame(height: 41)
                .padding(.top, 5.3)
                .contentTransition(.identity)
            WeekdayLetters()
                .frame(height: 16.7)
                .padding(.top, 5.9)
            Hairline(thickness: 1)
            if nav.monthMode == .list {
                MonthListMode(store: store, nav: nav, visible: $visible)
            } else {
                MonthScroll(store: store, nav: nav, mode: nav.monthMode, visible: $visible)
            }
        }
        .eventsFailure(store: store)
        .backTitle(AppleDates.month(month), back: String(month.year))
        .calendarHeader(store: store, nav: nav, newDay: nav.focus) {
            ModePicker(selection: $nav.monthMode, modes: MonthMode.allCases, title: { $0.title }, image: { $0.image })
        }
        .task(id: "\(month.id)|\(store.loadKey)") {
            await cache.ensure([month.adding(months: -1), month, month.adding(months: 1), month.adding(months: 2)], store: store)
        }
        .onChange(of: visible) { _, month in
            guard let month, month != YearMonth(nav.focus) else { return }
            nav.focus = month == YearMonth(nav.today) ? nav.today : month.firstDay
        }
    }
}

/// M D W D V Z Z, the weekend in grey.
struct WeekdayLetters: View {
    var size: CGFloat = 10

    var body: some View {
        HStack(spacing: 0) {
            ForEach(Array(AppleDates.weekdayLetters.enumerated()), id: \.offset) { index, letter in
                Text(letter)
                    .font(.system(size: size, weight: .semibold))
                    .foregroundStyle(index >= 5 ? CalStyle.secondary : CalStyle.label)
                    .frame(maxWidth: .infinity)
            }
        }
    }
}

// MARK: - The scrolling months

private struct MonthScroll: View {
    let store: CalendarStore
    let nav: CalendarNav
    let mode: MonthMode
    @Binding var visible: YearMonth?

    @State private var position: YearMonth?
    private let anchor: YearMonth

    init(store: CalendarStore, nav: CalendarNav, mode: MonthMode, visible: Binding<YearMonth?>) {
        self.store = store
        self.nav = nav
        self.mode = mode
        _visible = visible
        anchor = YearMonth(nav.today)
        _position = State(initialValue: YearMonth(nav.focus))
    }

    var body: some View {
        ScrollView {
            LazyVStack(spacing: 0) {
                ForEach(-120...120, id: \.self) { offset in
                    let month = anchor.adding(months: offset)
                    MonthSection(month: month, mode: mode, store: store, nav: nav)
                        .id(month)
                }
            }
            .scrollTargetLayout()
            .padding(.bottom, 60)
        }
        .scrollPosition(id: $position, anchor: .top)
        .scrollIndicators(.hidden)
        .onAppear { visible = position }
        .onChange(of: position) { _, month in visible = month }
        .onChange(of: nav.focus) { _, day in
            let target = YearMonth(day)
            if target != position { withAnimation { position = target } }
        }
        .onChange(of: nav.todayTaps) {
            withAnimation { position = YearMonth(nav.today) }
        }
    }
}

/// One month's weeks, then the next month's short name over its first day.
private struct MonthSection: View {
    let month: YearMonth
    let mode: MonthMode
    let store: CalendarStore
    let nav: CalendarNav

    var body: some View {
        let weeks = month.weeks
        VStack(spacing: 0) {
            ForEach(weeks, id: \.first) { week in
                MonthWeekRow(week: week, month: month, mode: mode, store: store, nav: nav)
            }
            NextMonthLabel(month: month.adding(months: 1))
        }
    }
}

private struct NextMonthLabel: View {
    let month: YearMonth

    var body: some View {
        let calendar = CalendarDates.calendar()
        let weekday = calendar.component(.weekday, from: month.firstDay.start(calendar))
        let column = (weekday - 2 + 7) % 7
        GeometryReader { geometry in
            let width = geometry.size.width / 7
            Text(AppleDates.shortMonth(month))
                .font(.system(size: 20, weight: .semibold))
                .foregroundStyle(month == YearMonth(Day(Date(), calendar: calendar)) ? CalStyle.red : CalStyle.label)
                .fixedSize()
                .frame(width: width)
                .offset(x: CGFloat(column) * width)
                .frame(maxHeight: .infinity)
        }
        .frame(height: 25)
    }
}

/// How tall a week is and where its events start, per style.
private enum MonthMetrics {
    static func rowHeight(_ mode: MonthMode) -> CGFloat {
        switch mode {
        case .compact: return 69
        case .list: return 51
        case .stacked, .details: return 119
        }
    }

    static let firstLane: CGFloat = 55

    static func lane(_ mode: MonthMode) -> (height: CGFloat, pitch: CGFloat) {
        mode == .stacked ? (6, 8) : (16, 19.5)
    }

    static func capacity(_ mode: MonthMode) -> Int {
        let (_, pitch) = lane(mode)
        return Int((rowHeight(mode) - firstLane - 4) / pitch)
    }
}

/// One week: the line over the month's days, the dates, and the events in lanes.
private struct MonthWeekRow: View {
    let week: [Day]
    let month: YearMonth
    let mode: MonthMode
    let store: CalendarStore
    let nav: CalendarNav

    @Environment(EventCache.self) private var cache
    @Environment(\.displayScale) private var displayScale

    var body: some View {
        let today = nav.today
        let inMonth = week.indices.filter { YearMonth(week[$0]) == month }
        let height = MonthMetrics.rowHeight(mode)
        GeometryReader { geometry in
            let column = geometry.size.width / 7
            ZStack(alignment: .topLeading) {
                if let first = inMonth.first, let last = inMonth.last {
                    Rectangle()
                        .fill(CalStyle.listLine)
                        .frame(width: CGFloat(last - first + 1) * column, height: 1)
                        .offset(x: CGFloat(first) * column)
                }
                ForEach(inMonth, id: \.self) { index in
                    let day = week[index]
                    MonthDayNumber(day: day, today: today, size: 18, circle: 40)
                        .frame(width: column, height: 55.3)
                        .offset(x: CGFloat(index) * column)
                }
                switch mode {
                case .compact:
                    ForEach(inMonth, id: \.self) { index in
                        DayDots(events: cache.events(on: week[index]), store: store)
                            .frame(width: column)
                            .offset(x: CGFloat(index) * column, y: 52)
                    }
                case .details, .stacked:
                    WeekLanes(week: week, inMonth: Set(inMonth), mode: mode, column: column, store: store)
                        .offset(y: MonthMetrics.firstLane)
                case .list:
                    EmptyView()
                }
                // A tap anywhere on a day opens it.
                HStack(spacing: 0) {
                    ForEach(week.indices, id: \.self) { index in
                        Color.clear
                            .contentShape(Rectangle())
                            .onTapGesture { if inMonth.contains(index) { Haptics.tap(); nav.open(day: week[index]) } }
                    }
                }
            }
        }
        .frame(height: height)
    }
}

struct MonthDayNumber: View {
    let day: Day
    let today: Day
    var size: CGFloat
    var circle: CGFloat
    var selected = false

    var body: some View {
        let isToday = day == today
        ZStack {
            if isToday || selected {
                Circle()
                    .fill(isToday ? CalStyle.red : CalStyle.label)
                    .frame(width: circle, height: circle)
            }
            Text("\(day.day)")
                .font(.system(size: size, weight: isToday || selected ? .bold : .semibold))
                .foregroundStyle(
                    isToday ? Color.white : selected ? CalStyle.background : day.isWeekend ? CalStyle.secondary : CalStyle.label
                )
        }
    }
}

/// The compact style: a dot per event in its colour, three at most.
private struct DayDots: View {
    let events: [CalendarEvent]
    let store: CalendarStore

    var body: some View {
        HStack(spacing: 3) {
            ForEach(events.prefix(3)) { event in
                Circle().fill(store.tint(event).bar).frame(width: 6, height: 6)
            }
        }
    }
}

/// The week's events in lanes: days-long events as one capsule across their
/// days, then each day's timed events; a day with more than fit ends in "+N".
private struct WeekLanes: View {
    let week: [Day]
    let inMonth: Set<Int>
    let mode: MonthMode
    let column: CGFloat
    let store: CalendarStore

    @Environment(EventCache.self) private var cache

    private struct Item: Identifiable {
        let event: CalendarEvent
        let first: Int
        let last: Int
        let lane: Int
        let spans: Bool
        var id: String { event.id }
    }

    var body: some View {
        let layout = lanes()
        let (laneHeight, pitch) = MonthMetrics.lane(mode)
        ZStack(alignment: .topLeading) {
            ForEach(layout.shown) { item in
                pill(item, height: laneHeight)
                    .offset(y: CGFloat(item.lane) * pitch)
            }
            ForEach(layout.more, id: \.column) { more in
                Text(verbatim: "+\(more.count)")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(CalStyle.secondary)
                    .frame(width: column, height: laneHeight)
                    .offset(x: CGFloat(more.column) * column, y: CGFloat(more.lane) * pitch)
            }
        }
        .frame(maxWidth: .infinity, alignment: .topLeading)
    }

    @ViewBuilder private func pill(_ item: Item, height: CGFloat) -> some View {
        let tint = store.tint(item.event)
        let inset: CGFloat = item.spans ? 3.6 : 2.5
        let width = CGFloat(item.last - item.first + 1) * column - inset * 2
        Group {
            if mode == .stacked {
                Capsule().fill(item.spans ? tint.monthFill : tint.dot)
            } else if item.spans {
                HStack(spacing: 3) {
                    AllDayMark(color: tint.bar, size: 12)
                    Text(item.event.title)
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(tint.title)
                        .lineLimit(1)
                        .fixedSize()
                    Spacer(minLength: 0)
                }
                .padding(.leading, 2)
                .frame(width: width, height: height, alignment: .leading)
                .modifier(FadeOut(width: 8))
                .background(Capsule().fill(tint.monthFill))
            } else {
                Text(item.event.title)
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(tint.title)
                    .lineLimit(1)
                    .fixedSize()
                    .padding(.leading, 4)
                    .frame(width: width, height: height, alignment: .leading)
                    .modifier(FadeOut(width: 8))
                    .background(RoundedRectangle(cornerRadius: 4, style: .continuous).fill(tint.monthFill))
            }
        }
        .frame(width: width, height: height)
        .clipped()
        .offset(x: CGFloat(item.first) * column + inset)
    }

    private func lanes() -> (shown: [Item], more: [(column: Int, lane: Int, count: Int)]) {
        let capacity = MonthMetrics.capacity(mode)
        let calendar = CalendarDates.calendar()
        var occupied: [[Bool]] = []
        func free(_ lane: Int, _ first: Int, _ last: Int) -> Bool {
            guard lane < occupied.count else { return true }
            return (first...last).allSatisfy { !occupied[lane][$0] }
        }
        func take(_ lane: Int, _ first: Int, _ last: Int) {
            while occupied.count <= lane { occupied.append(Array(repeating: false, count: 7)) }
            for column in first...last { occupied[lane][column] = true }
        }

        var items: [Item] = []
        var seen = Set<String>()
        // Days-long events first, longest first.
        var spanning: [(CalendarEvent, Int, Int)] = []
        for index in week.indices where inMonth.contains(index) {
            for event in cache.events(on: week[index]) where EventLists.spansDays(event) && !seen.contains(event.id) {
                seen.insert(event.id)
                let range = EventLists.dayRange(event, calendar)
                let columns = week.indices.filter { inMonth.contains($0) && week[$0] >= range.first && week[$0] <= range.last }
                spanning.append((event, columns.first ?? index, columns.last ?? index))
            }
        }
        spanning.sort { ($0.1, -($0.2 - $0.1)) < ($1.1, -($1.2 - $1.1)) }
        for (event, first, last) in spanning {
            var lane = 0
            while !free(lane, first, last) { lane += 1 }
            take(lane, first, last)
            items.append(Item(event: event, first: first, last: last, lane: lane, spans: true))
        }
        for index in week.indices where inMonth.contains(index) {
            for event in cache.events(on: week[index]) where !EventLists.spansDays(event) {
                var lane = 0
                while !free(lane, index, index) { lane += 1 }
                take(lane, index, index)
                items.append(Item(event: event, first: index, last: index, lane: lane, spans: false))
            }
        }

        // A day with more than fit keeps capacity - 1 lanes and says how many more.
        var overflow: [Int: Int] = [:]
        for index in week.indices {
            let count = items.filter { $0.first <= index && $0.last >= index }.count
            if count > capacity { overflow[index] = count }
        }
        var shown: [Item] = []
        var hidden: [Int: Int] = [:]
        for item in items {
            let days = item.first...item.last
            let limit = days.contains { overflow[$0] != nil } ? capacity - 1 : capacity
            if item.lane < limit {
                shown.append(item)
            } else {
                for day in days { hidden[day, default: 0] += 1 }
            }
        }
        let more = hidden.keys.sorted().compactMap { day -> (column: Int, lane: Int, count: Int)? in
            guard let count = hidden[day], count > 0 else { return nil }
            return (day, capacity - 1, count)
        }
        return (shown, more)
    }
}

// MARK: - The list style

/// One month, small, over the chosen day's events; swipe for the next month.
private struct MonthListMode: View {
    let store: CalendarStore
    let nav: CalendarNav
    @Binding var visible: YearMonth?

    @State private var page: Int?
    @Environment(EventCache.self) private var cache
    private let anchor: YearMonth

    init(store: CalendarStore, nav: CalendarNav, visible: Binding<YearMonth?>) {
        self.store = store
        self.nav = nav
        _visible = visible
        let anchor = YearMonth(nav.today)
        self.anchor = anchor
        let focus = YearMonth(nav.focus)
        _page = State(initialValue: (focus.year - anchor.year) * 12 + focus.month - anchor.month)
    }

    var body: some View {
        let today = nav.today
        VStack(spacing: 0) {
            GeometryReader { geometry in
                ScrollView(.horizontal) {
                    LazyHStack(spacing: 0) {
                        ForEach(-120...120, id: \.self) { offset in
                            SmallMonth(month: anchor.adding(months: offset), selected: nav.focus, today: today, store: store) { day in
                                nav.focus = day
                            }
                            .frame(width: geometry.size.width, alignment: .top)
                        }
                    }
                    .scrollTargetLayout()
                }
                .scrollTargetBehavior(.paging)
                .scrollPosition(id: $page)
                .scrollIndicators(.hidden)
            }
            .frame(height: MonthMetrics.rowHeight(.list) * 6)
            Hairline()
            ScrollView {
                DayListSection(day: nav.focus, today: today, first: true, store: store, nav: nav)
                    .padding(.bottom, 80)
            }
        }
        .onAppear { visible = anchor.adding(months: page ?? 0) }
        .onChange(of: page) { _, new in
            guard let new else { return }
            let month = anchor.adding(months: new)
            visible = month
            if YearMonth(nav.focus) != month { nav.focus = month == YearMonth(today) ? today : month.firstDay }
        }
        .onChange(of: nav.focus) { _, day in
            let month = YearMonth(day)
            let target = (month.year - anchor.year) * 12 + month.month - anchor.month
            if target != page { withAnimation { page = target } }
        }
    }
}

private struct SmallMonth: View {
    let month: YearMonth
    let selected: Day
    let today: Day
    let store: CalendarStore
    let onTap: (Day) -> Void

    @Environment(EventCache.self) private var cache

    var body: some View {
        VStack(spacing: 0) {
            ForEach(month.weeks, id: \.first) { week in
                HStack(spacing: 0) {
                    ForEach(week) { day in
                        if YearMonth(day) == month {
                            VStack(spacing: 3) {
                                MonthDayNumber(day: day, today: today, size: 18, circle: 32, selected: day == selected && day != today)
                                    .frame(height: 34)
                                Circle()
                                    .fill(CalStyle.secondary)
                                    .frame(width: 5, height: 5)
                                    .opacity(cache.events(on: day).isEmpty ? 0 : 1)
                            }
                            .frame(maxWidth: .infinity)
                            .contentShape(Rectangle())
                            .onTapGesture { Haptics.tap(); onTap(day) }
                        } else {
                            Color.clear.frame(maxWidth: .infinity)
                        }
                    }
                }
                .frame(height: MonthMetrics.rowHeight(.list))
            }
        }
    }
}
