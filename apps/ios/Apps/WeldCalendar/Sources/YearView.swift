import SwiftUI
import WeldCore
import WeldUI

/// The years one under another, twelve small months each; a month opens the month screen.
struct YearView: View {
    let store: CalendarStore
    let nav: CalendarNav

    /// The year whose section is under the bar, for the month screen's back button.
    @State private var visible: Int
    @State private var positioned = false
    private let anchor: Int

    init(store: CalendarStore, nav: CalendarNav) {
        self.store = store
        self.nav = nav
        anchor = nav.today.year
        _visible = State(initialValue: nav.focus.year)
    }

    var body: some View {
        let today = nav.today
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(spacing: 0) {
                    ForEach((anchor - 30)...(anchor + 30), id: \.self) { year in
                        YearSection(year: year, today: today) { month in nav.open(month: month) }
                            .id(year)
                            .onGeometryChange(for: Bool.self) { geometry in
                                let frame = geometry.frame(in: .global)
                                return frame.minY <= 200 && frame.maxY > 200
                            } action: { onTop in
                                if onTop, positioned { visible = year }
                            }
                    }
                }
                .padding(.bottom, 60)
            }
            .scrollIndicators(.hidden)
            .task {
                // Once the bars have taken their room, so the year lands just under them.
                try? await Task.sleep(for: .milliseconds(20))
                proxy.scrollTo(nav.focus.year, anchor: .top)
                positioned = true
            }
            .onChange(of: nav.focus) { _, day in
                if day.year != visible { proxy.scrollTo(day.year, anchor: .top) }
            }
            .onChange(of: nav.todayTaps) {
                withAnimation { proxy.scrollTo(today.year, anchor: .top) }
            }
        }
        .backTitle(String(visible))
        .calendarHeader(store: store, nav: nav, newDay: nil)
    }
}

private struct YearSection: View {
    let year: Int
    let today: Day
    let onTap: (YearMonth) -> Void

    private let columns = Array(repeating: GridItem(.flexible(), spacing: 14, alignment: .top), count: 3)

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(verbatim: String(year))
                .font(.system(size: 34, weight: .bold))
                .foregroundStyle(year == today.year ? CalStyle.red : CalStyle.label)
                .padding(.leading, 20.6)
                .frame(height: 41)
                .padding(.top, 8)
            Hairline()
                .padding(.top, 6)
            LazyVGrid(columns: columns, alignment: .leading, spacing: 22) {
                ForEach(1...12, id: \.self) { number in
                    let month = YearMonth(year: year, month: number)
                    Button { onTap(month) } label: {
                        MiniMonth(month: month, today: today)
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 14)
            .padding(.top, 14)
            .padding(.bottom, 24)
        }
    }
}

/// A month in the year: its name, then its dates in seven columns.
private struct MiniMonth: View {
    let month: YearMonth
    let today: Day

    var body: some View {
        let isCurrent = month == YearMonth(today)
        VStack(alignment: .leading, spacing: 6) {
            Text(AppleDates.shortMonth(month))
                .font(.system(size: 21, weight: .semibold))
                .foregroundStyle(isCurrent ? CalStyle.red : CalStyle.label)
                .padding(.leading, 2)
            VStack(spacing: 0) {
                ForEach(0..<6, id: \.self) { row in
                    let week = row < month.weeks.count ? month.weeks[row] : nil
                    HStack(spacing: 0) {
                        ForEach(0..<7, id: \.self) { column in
                            if let day = week?[column], YearMonth(day) == month {
                                ZStack {
                                    if day == today {
                                        Circle().fill(CalStyle.red).frame(width: 15, height: 15)
                                    }
                                    Text(verbatim: "\(day.day)")
                                        .font(.system(size: 10, weight: day == today ? .bold : .medium))
                                        .foregroundStyle(day == today ? Color.white : CalStyle.label)
                                }
                                .frame(maxWidth: .infinity)
                            } else {
                                Color.clear.frame(maxWidth: .infinity)
                            }
                        }
                    }
                    .frame(height: 15)
                }
            }
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(AppleDates.month(month))
    }
}
