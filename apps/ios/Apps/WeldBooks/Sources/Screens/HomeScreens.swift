import SwiftUI
import WeldCore
import WeldUI

// The tab roots: the dashboard, the invoice and expense lists, and the More
// menu (Android `ui/HomeScreens.kt`), laid out as the platform's WeldBooks.

// MARK: - Dashboard

/// The open company at a glance, as the platform's WeldBooks overview: this
/// year's running total of a figure against last year's, the balances to act
/// on, then what is due this week and the latest payments. Captures still
/// waiting for a connection are named at the top. Which company it is, and
/// switching to another, is in the avatar's menu.
struct DashboardView: View {
    @Environment(Books.self) private var books
    @Environment(BooksNavigator.self) private var navigator
    @State private var data: Dashboard?
    @State private var error: Error?
    @State private var ready: Ready?

    init() {}

    var body: some View {
        content
            .tabHeader(search: .all)
            .task { await load() }
            // Beside the figures, so neither waits for the other.
            .task { await loadReady() }
            .realtimeRefresh(books.env, topics: BooksTopics.dashboard) {
                await load()
                await loadReady()
            }
    }

    @ViewBuilder
    private var content: some View {
        if data == nil, let error {
            LoadErrorView(error: apiError(error)) { await load() }
        } else {
            ScrollView {
                VStack(spacing: 0) {
                    queueBanner
                    if let ready { ReadySection(ready: ready) }
                    if let data {
                        HomeTodaySection(data: data)
                        HomeBalances(data: data)
                        HomeDueThisWeek(items: data.dueThisWeek)
                        HomeLatestPayments(payments: data.recentPayments, currency: data.currency)
                    } else {
                        ProgressView()
                            .frame(maxWidth: .infinity)
                            .padding(Tokens.Spacing.xl)
                    }
                }
                .padding(.bottom, Tokens.Spacing.xl)
            }
            .groupedBackground()
            .refreshable {
                await load()
                await loadReady()
            }
            .tagged("dashboard")
        }
    }

    /// Offline, or captures still waiting to be stored.
    @ViewBuilder
    private var queueBanner: some View {
        let online = books.queue.isOnline
        let waiting = books.queue.items.filter { $0.workspaceId == books.workspaceId }.count
        if !online || waiting > 0 {
            Banner(
                online ? BooksStrings.dashboardItemsWaiting(waiting) : BooksStrings.dashboardOfflineQueued(waiting),
                tone: online ? "info" : "warning"
            )
        }
    }

    private func loadReady() async {
        let next = await books.store.ready()
        // A screen that went away knows nothing: what was there stays.
        if !Task.isCancelled { ready = next }
    }

    private func load() async {
        do {
            data = try await books.store.dashboard()
            error = nil
        } catch {
            // A failed refresh keeps the figures shown; a screen that went away isn't a failure.
            if !Task.isCancelled { self.error = error }
        }
    }
}

/// `Jan`, or `Nov 2026` with the year, in the company's language.
private func monthText(year: Int, month: Int, withYear: Bool, locale: Locale) -> String {
    var components = DateComponents()
    components.year = year
    components.month = month
    components.day = 1
    let calendar = Calendar(identifier: .gregorian)
    guard let date = calendar.date(from: components) else { return "" }
    let formatter = DateFormatter()
    formatter.calendar = calendar
    formatter.locale = locale
    formatter.setLocalizedDateFormatFromTemplate(withYear ? "MMMyyyy" : "MMM")
    return formatter.string(from: date)
}

/// "Jan – Nov 2026": January of `year` up to the trend's last month.
private func yearSpan(_ year: Int, through: String?, locale: Locale) -> String {
    guard let through, through.count >= 7, let month = Int(through.dropping(5).take(2)) else { return "" }
    guard month > 1 else { return monthText(year: year, month: 1, withYear: true, locale: locale) }
    return "\(monthText(year: year, month: 1, withYear: false, locale: locale)) – \(monthText(year: year, month: month, withYear: true, locale: locale))"
}

/// A figure picked from a menu: this year's running total large, last year's
/// under it, and the two as lines. With a finger on the lines the totals are
/// those up to that month.
private struct HomeTodaySection: View {
    let data: Dashboard

    @Environment(Books.self) private var books
    @Environment(\.dynamicTypeSize) private var textSize
    @State private var metric = "revenue"
    /// The month under the finger, 0 for January.
    @State private var month: Int?

    private var labels: [Choice] {
        [
            Choice("revenue", BooksStrings.dashboardRevenue),
            Choice("expenses", BooksStrings.dashboardExpenses),
            Choice("profit", BooksStrings.dashboardNetProfit),
        ]
    }

    var body: some View {
        let hasTrend = DashboardSeries.hasTrend(data.trend)
        let active = hasTrend ? metric : "revenue"
        let ytd = DashboardSeries.yearToDate(data.trend, metric: active)
        let activeLabel = labels.first { $0.key == active }?.label ?? BooksStrings.dashboardRevenue
        // A month still to come has no total of its own yet: the totals stay as they were.
        let picked = month.flatMap { ytd.month($0) }.flatMap { $0.value == nil ? nil : $0 }
        let total = picked?.value ?? ytd.total
        let lastYear = picked.map { $0.lastYear ?? 0 } ?? ytd.lastYearTotal
        let through = picked != nil ? month.map { String(format: "%04ld-%02ld", ytd.year, $0 + 1) } : ytd.throughMonth
        VStack(alignment: .leading, spacing: 0) {
            Menu {
                Picker(selection: $metric) {
                    ForEach(labels) { option in Text(option.label).tag(option.key) }
                } label: {
                    EmptyView()
                }
                .pickerStyle(.inline)
            } label: {
                HStack(spacing: 4) {
                    Text(activeLabel).font(.inter(size: 15, weight: .medium))
                    if hasTrend { LucideIcon(name: "lucide-chevron-down") }
                }
                .foregroundStyle(Tokens.Palette.mutedForeground)
                .frame(minHeight: 32)
                .contentShape(Rectangle())
            }
            .disabled(!hasTrend)
            .accessibilityLabel(BooksStrings.dashboardMetric)
            .accessibilityValue(activeLabel)
            .tagged("dashboard-metric")
            Text(books.money(total, currency: data.currency))
                .font(.inter(size: 34, weight: .semibold))
                .monospacedDigit()
                .foregroundStyle(total < 0 ? Tokens.Status.danger : Tokens.Palette.foreground)
                .lineLimit(1)
                .minimumScaleFactor(0.4)
                .tagged("kpi-profit")
            let legends = textSize.isAccessibilitySize
                ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4)) : AnyLayout(HStackLayout(spacing: Tokens.Spacing.l))
            legends {
                legend(yearSpan(ytd.year, through: through, locale: books.locale), color: Tones.chart)
                legend("\(BooksStrings.dashboardLastYear) \(books.money(lastYear, currency: data.currency))", color: Tokens.Palette.mutedForeground)
            }
            .padding(.top, 6)
            HomeComparisonChart(ytd: ytd, label: activeLabel, currency: data.currency, month: $month)
                .padding(.top, 38)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, Tokens.Spacing.l)
        .padding(.top, Tokens.Spacing.s)
    }

    /// A line of the chart in words, behind a dot in its colour.
    private func legend(_ text: String, color: Color) -> some View {
        HStack(spacing: 6) {
            Circle().fill(color).frame(width: 8, height: 8)
            Text(text)
                .font(.inter(size: 13))
                .monospacedDigit()
                .foregroundStyle(Tokens.Palette.mutedForeground)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
        }
    }
}

/// The platform's hero comparison chart: this year's running total as a line in
/// the chart colour, last year's dashed and muted, one baseline, the first and
/// last month under the ends. A finger over it picks a month: a line and dots
/// stand there, with what that month itself brought in a label above it.
private struct HomeComparisonChart: View {
    let ytd: YearToDate
    let label: String
    let currency: String
    @Binding var month: Int?

    @Environment(Books.self) private var books
    @State private var hiding: Task<Void, Never>?

    private static let height: CGFloat = 160

    /// Where the values stand in the chart: the highest near its top, the lowest at its foot.
    private struct Scale {
        let top: Double
        let range: Double

        init(_ points: [YearToDate.Point]) {
            let values = points.flatMap { [$0.value, $0.lastYear].compactMap { $0 } }.map(chartNumber) + [0]
            let top = values.max() ?? 0, bottom = values.min() ?? 0
            self.top = top
            range = top - bottom > 0 ? top - bottom : 1
        }

        func spot(_ index: Int, _ value: Decimal, in size: CGSize) -> CGPoint {
            CGPoint(
                x: size.width * CGFloat(index) / 11,
                y: 4 + (size.height - 5) * CGFloat((top - chartNumber(value)) / range)
            )
        }
    }

    var body: some View {
        let scale = Scale(ytd.points)
        VStack(spacing: 6) {
            lines(scale)
                .frame(height: Self.height)
                .overlay {
                    if let month, let picked = ytd.month(month) {
                        marker(month, picked, scale: scale).transition(.opacity)
                    }
                }
                .animation(.easeOut(duration: 0.15), value: month == nil)
                .overlay {
                    ChartFinger(onMove: { pick(at: $0) }, onEnd: { clear(after: 0) }, onTap: { pick(at: $0); clear(after: 3) })
                        // A little room above and below, for a finger that lands beside the lines.
                        .padding(.vertical, -16)
                }
            HStack {
                Text(monthText(year: ytd.year, month: 1, withYear: false, locale: books.locale))
                Spacer()
                Text(monthText(year: ytd.year, month: 12, withYear: false, locale: books.locale))
            }
            .font(.inter(.caption))
            .foregroundStyle(Tokens.Palette.mutedForeground)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(label)
        .accessibilityValue(spoken)
        .accessibilityAdjustableAction { direction in
            let last = ytd.points.lastIndex { $0.value != nil } ?? 0
            switch direction {
            case .increment: show(month.map { $0 + 1 } ?? last)
            case .decrement: show(month.map { $0 - 1 } ?? last)
            @unknown default: break
            }
        }
        .tagged("dashboard-chart")
        .onDisappear { clear(after: 0) }
    }

    private func lines(_ scale: Scale) -> some View {
        let points = ytd.points
        return Canvas { context, size in
            func path(_ pick: (YearToDate.Point) -> Decimal?) -> Path {
                var path = Path()
                var started = false
                for (index, point) in points.enumerated() {
                    guard let value = pick(point) else {
                        started = false
                        continue
                    }
                    if started {
                        path.addLine(to: scale.spot(index, value, in: size))
                    } else {
                        path.move(to: scale.spot(index, value, in: size))
                        started = true
                    }
                }
                return path
            }
            var baseline = Path()
            baseline.move(to: CGPoint(x: 0, y: size.height - 0.5))
            baseline.addLine(to: CGPoint(x: size.width, y: size.height - 0.5))
            context.stroke(baseline, with: .color(Tokens.Palette.border), lineWidth: 1)
            context.stroke(path { $0.lastYear }, with: .color(Tokens.Palette.mutedForeground), style: StrokeStyle(lineWidth: 1.5, dash: [4, 4]))
            context.stroke(path { $0.value }, with: .color(Tones.chart), style: StrokeStyle(lineWidth: 2, lineJoin: .round))
        }
    }

    // MARK: The picked month

    private func marker(_ index: Int, _ picked: YearToDate.Month, scale: Scale) -> some View {
        GeometryReader { box in
            let share = CGFloat(index) / 11
            let x = box.size.width * share
            Rectangle()
                .fill(Tokens.Palette.mutedForeground.opacity(0.4))
                .frame(width: 1, height: box.size.height + 6)
                .position(x: x, y: box.size.height / 2 - 3)
            if let value = picked.lastYear { dot(Tokens.Palette.mutedForeground).position(scale.spot(index, value, in: box.size)) }
            if let value = picked.value { dot(Tones.chart).position(scale.spot(index, value, in: box.size)) }
            // Over the line, and never past the chart's sides: at its left end in January, at its right end in December.
            monthLabel(index, picked)
                .fixedSize()
                .alignmentGuide(.leading) { $0.width * share - x }
                .frame(width: box.size.width, alignment: .leading)
                .offset(y: -31)
        }
        .allowsHitTesting(false)
    }

    private func dot(_ color: Color) -> some View {
        Circle()
            .fill(color)
            .frame(width: 8, height: 8)
            .background(Circle().fill(Tokens.Palette.background).padding(-2))
    }

    /// What the month itself brought, this year and last: "May ● €21,300 ● €18,900".
    private func monthLabel(_ index: Int, _ picked: YearToDate.Month) -> some View {
        HStack(spacing: Tokens.Spacing.m) {
            Text(monthText(year: ytd.year, month: index + 1, withYear: false, locale: books.locale))
                .fontWeight(.semibold)
            if let own = picked.own { amount(own, Tones.chart) }
            if let own = picked.ownLastYear { amount(own, Tokens.Palette.mutedForeground) }
        }
        .font(.inter(size: 13))
        .monospacedDigit()
        .foregroundStyle(Tokens.Palette.foreground)
        .lineLimit(1)
        .padding(.horizontal, 10)
        .frame(height: 26)
        .background(Tokens.Palette.secondary, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
    }

    private func amount(_ value: Decimal, _ color: Color) -> some View {
        HStack(spacing: 6) {
            Circle().fill(color).frame(width: 7, height: 7)
            Text(books.money(value, currency: currency))
        }
    }

    /// The picked month in words for VoiceOver, or the year so far.
    private var spoken: String {
        guard let month, let picked = ytd.month(month) else {
            return [
                yearSpan(ytd.year, through: ytd.throughMonth, locale: books.locale), books.money(ytd.total, currency: currency),
                "\(BooksStrings.dashboardLastYear) \(books.money(ytd.lastYearTotal, currency: currency))",
            ].joined(separator: ", ")
        }
        return [
            monthText(year: ytd.year, month: month + 1, withYear: true, locale: books.locale),
            picked.own.map { books.money($0, currency: currency) },
            picked.ownLastYear.map { "\(BooksStrings.dashboardLastYear) \(books.money($0, currency: currency))" },
        ].compactMap { $0 }.joined(separator: ", ")
    }

    // MARK: Picking

    /// The month nearest to a finger at `share` of the width.
    private func pick(at share: CGFloat) {
        show(Int((min(max(share, 0), 1) * 11).rounded()))
    }

    private func show(_ index: Int) {
        hiding?.cancel()
        guard index != month, ytd.month(index) != nil else { return }
        month = index
        Haptics.change()
    }

    private func clear(after seconds: Double) {
        hiding?.cancel()
        guard seconds > 0 else {
            month = nil
            return
        }
        hiding = Task {
            try? await Task.sleep(for: .seconds(seconds))
            if !Task.isCancelled { month = nil }
        }
    }
}

/// Follows a finger over a chart, as a share of its width: sideways at once, or
/// after a short hold; a tap points at one spot. A finger that goes up or down
/// scrolls the page, which a `DragGesture` here would stop.
private struct ChartFinger: UIViewRepresentable {
    let onMove: (CGFloat) -> Void
    let onEnd: () -> Void
    let onTap: (CGFloat) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> UIView {
        let view = UIView()
        let follow = #selector(Coordinator.follow(_:))
        let drag = UIPanGestureRecognizer(target: context.coordinator, action: follow)
        drag.maximumNumberOfTouches = 1
        drag.delegate = context.coordinator
        let hold = UILongPressGestureRecognizer(target: context.coordinator, action: follow)
        hold.minimumPressDuration = 0.15
        view.addGestureRecognizer(drag)
        view.addGestureRecognizer(hold)
        view.addGestureRecognizer(UITapGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.tapped(_:))))
        return view
    }

    func updateUIView(_ view: UIView, context: Context) {
        context.coordinator.finger = self
    }

    @MainActor
    final class Coordinator: NSObject, UIGestureRecognizerDelegate {
        var finger: ChartFinger

        init(_ finger: ChartFinger) {
            self.finger = finger
        }

        private func share(_ gesture: UIGestureRecognizer) -> CGFloat {
            guard let view = gesture.view, view.bounds.width > 0 else { return 0 }
            return gesture.location(in: view).x / view.bounds.width
        }

        @objc func follow(_ gesture: UIGestureRecognizer) {
            switch gesture.state {
            case .began, .changed: finger.onMove(share(gesture))
            case .ended, .cancelled, .failed: finger.onEnd()
            default: break
            }
        }

        @objc func tapped(_ gesture: UITapGestureRecognizer) {
            finger.onTap(share(gesture))
        }

        func gestureRecognizerShouldBegin(_ gesture: UIGestureRecognizer) -> Bool {
            guard let drag = gesture as? UIPanGestureRecognizer else { return true }
            let speed = drag.velocity(in: drag.view)
            return abs(speed.x) > abs(speed.y)
        }

        /// The page waits with scrolling until this is no sideways drag.
        func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldBeRequiredToFailBy other: UIGestureRecognizer) -> Bool {
            gesture is UIPanGestureRecognizer && other is UIPanGestureRecognizer && other.view is UIScrollView
        }
    }
}

/// A chart value as a plain number.
private func chartNumber(_ value: Decimal) -> Double {
    NSDecimalNumber(decimal: value).doubleValue
}

/// Cash, to receive and to pay: outlined boxes, each opening its list; and documents
/// to process. Two beside each other, or one with very large text.
private struct HomeBalances: View {
    let data: Dashboard

    @Environment(Books.self) private var books
    @Environment(BooksNavigator.self) private var navigator
    @Environment(\.dynamicTypeSize) private var textSize

    var body: some View {
        Group {
            if textSize.isAccessibilitySize {
                VStack(spacing: Tokens.Spacing.m) {
                    money
                    todo
                }
            } else {
                Grid(horizontalSpacing: Tokens.Spacing.m, verticalSpacing: Tokens.Spacing.m) {
                    GridRow { money }
                    GridRow { todo }
                }
            }
        }
        .padding(.horizontal, Tokens.Spacing.l)
        .padding(.top, Tokens.Spacing.xl)
        .padding(.bottom, Tokens.Spacing.l)
    }

    @ViewBuilder
    private var money: some View {
        let overdue = data.overdue > 0
        KpiCard(
            label: BooksStrings.dashboardCashBalance,
            value: books.money(data.cashBalance, currency: data.currency),
            hint: BooksStrings.dashboardBankAccountCount(data.bankAccountCount),
            icon: "lucide-landmark", color: TileColors.blue,
            tag: "kpi-cash"
        ) { navigator.open(.bank) }
        KpiCard(
            label: BooksStrings.dashboardToReceive,
            value: books.money(data.outstanding, currency: data.currency),
            hint: overdue
                ? BooksStrings.dashboardOverdueAmount(amount: books.money(data.overdue, currency: data.currency))
                : BooksStrings.dashboardOpenInvoiceCount(data.outstandingCount),
            hintColor: overdue ? Tokens.Status.danger : nil,
            icon: "lucide-arrow-down-left", color: TileColors.green,
            tag: "kpi-outstanding",
            hintTag: "kpi-overdue"
        ) { navigator.open(.invoices) }
    }

    @ViewBuilder
    private var todo: some View {
        KpiCard(
            label: BooksStrings.dashboardToPay,
            value: books.money(data.payables, currency: data.currency),
            hint: BooksStrings.dashboardOpenBillCount(data.payablesCount),
            icon: "lucide-arrow-up-right", color: TileColors.amber,
            tag: "kpi-payables"
        ) { navigator.open(.expenses) }
        KpiCard(
            label: BooksStrings.dashboardDocuments,
            value: String(data.pendingDocuments),
            hint: BooksStrings.dashboardDocumentsWaiting,
            icon: "lucide-file-text", color: TileColors.violet,
            tag: "kpi-documents"
        )
    }
}

/// A named list on Home: the lists' group header, and rows with lines from edge to edge.
private struct HomeSection<Content: View>: View {
    let title: String
    let empty: String
    let count: Int
    let tag: String
    @ViewBuilder let content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            GroupHeader(label: title, count: count == 0 ? nil : count)
            if count == 0 {
                Text(empty)
                    .font(.inter(size: 15))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                    .padding(Tokens.Spacing.l)
            } else {
                content
            }
        }
        .padding(.top, Tokens.Spacing.s)
        .tagged(tag)
    }
}

/// Invoices falling due and bills to pay in the next seven days (and late ones), soonest first.
private struct HomeDueThisWeek: View {
    let items: [DueItem]

    @Environment(Books.self) private var books
    @Environment(BooksNavigator.self) private var navigator

    var body: some View {
        HomeSection(title: BooksStrings.dashboardDueThisWeek, empty: BooksStrings.dashboardNoDueThisWeek, count: items.count, tag: "due-this-week") {
            ForEach(items, id: \.rowId) { item in
                let invoice = item.kind == "invoice"
                RecordRow(
                    title: item.contactName ?? item.number ?? BooksStrings.commonDash,
                    subtitle: item.contactName == nil ? nil : item.number,
                    meta: books.shortDate(item.dueDate),
                    amount: books.money(item.amount, currency: item.currency),
                    tag: invoice ? "due-invoice" : "due-bill",
                    onTap: { navigator.open(invoice ? .invoice(id: item.id) : .bill(id: item.id)) },
                    leading: { ContactTile(name: item.contactName ?? item.number) },
                    badge: {
                        if item.isLate() {
                            StatusBadge(BooksStrings.dashboardOverdue, color: Tones.red)
                        } else {
                            StatusBadge(
                                invoice ? BooksStrings.dashboardToReceive : BooksStrings.dashboardToPay,
                                color: invoice ? Tones.green : Tones.amber
                            )
                        }
                    }
                )
                .pageRow(last: item.rowId == items.last?.rowId)
            }
        }
    }
}

/// The latest payments: from or to whom, for what and when, and the amount. A payment opens what it paid.
private struct HomeLatestPayments: View {
    let payments: [RecentPayment]
    let currency: String

    @Environment(Books.self) private var books
    @Environment(BooksNavigator.self) private var navigator

    var body: some View {
        HomeSection(
            title: BooksStrings.dashboardLatestPayments, empty: BooksStrings.dashboardNoRecentPayments, count: payments.count, tag: "latest-payments"
        ) {
            ForEach(payments) { payment in
                let received = payment.type == "received"
                RecordRow(
                    title: payment.contactName ?? payment.reference ?? word(received),
                    subtitle: payment.contactName == nil ? nil : payment.reference,
                    meta: how(payment),
                    amount: (received ? "+" : "−") + books.money(payment.amount, currency: payment.currency ?? currency),
                    amountColor: received ? Tones.positive : nil,
                    tag: "payment-row",
                    onTap: onTap(payment),
                    leading: {
                        IconTile(
                            icon: received ? "lucide-arrow-down-left" : "lucide-arrow-up-right",
                            color: received ? TileColors.green : TileColors.amber
                        )
                    }
                )
                // Beside what the row says itself: the tile's arrow tells it to those who see.
                .accessibilityValue(word(received))
                .pageRow(last: payment.id == payments.last?.id)
            }
        }
    }

    private func word(_ received: Bool) -> String {
        received ? BooksStrings.dashboardPaymentReceived : BooksStrings.dashboardPaymentSent
    }

    /// "12 Jan", or without a name above it "12 Jan · Bank transfer".
    private func how(_ payment: RecentPayment) -> String {
        [books.shortDate(payment.date), payment.contactName == nil ? payment.method.map { paymentMethodLabel($0) } : nil]
            .compactMap { $0 }.joined(separator: " · ")
    }

    /// Opens the invoice the payment was recorded on, else the bill; nil for neither.
    private func onTap(_ payment: RecentPayment) -> (() -> Void)? {
        let route: Route
        if let id = payment.invoiceId {
            route = .invoice(id: id)
        } else if let id = payment.billId {
            route = .bill(id: id)
        } else {
            return nil
        }
        return { navigator.open(route) }
    }
}

/// An invoice in a list: who it is for, its number and due date, the amount and
/// how it stands; the caller wraps it in a link. Held, it offers its document,
/// a copy of it and its customer.
struct InvoiceRow: View {
    let invoice: Invoice
    /// On the contact's own page the number is the title.
    var showsContact = true

    @Environment(Books.self) private var books
    @Environment(BooksNavigator.self) private var navigator
    @Environment(Toaster.self) private var toaster

    var body: some View {
        DocumentRow(
            contact: showsContact ? invoice.contactName : nil,
            number: invoice.number ?? BooksStrings.commonDraft,
            dueDate: invoice.dueDate,
            // A credit note is money going back.
            amount: books.money(invoice.isCreditNote ? -invoice.total.magnitude : invoice.total, currency: invoice.currency),
            status: invoice.displayStatus(),
            icon: "lucide-receipt-text"
        )
        .contextMenu {
            Button { navigator.open(.invoiceDocument(id: invoice.id)) } label: {
                Label(BooksStrings.invoiceDetailViewDocument, image: "lucide-file-text")
            }
            Button(action: duplicate) {
                Label(BooksStrings.invoiceDetailDuplicate, image: "lucide-copy")
            }
            if showsContact, let name = invoice.contactName { OpenContactButton(name: name, id: invoice.contactId) }
        }
    }

    private func duplicate() {
        let store = books.store, id = invoice.id
        Task {
            do {
                let copy = try await store.duplicateInvoice(id: id)
                toaster.show(BooksStrings.invoiceDetailDuplicated)
                navigator.open(.invoice(id: copy))
            } catch {
                toaster.show(ErrorTexts.describe(error, fallback: BooksStrings.commonActionFailed))
            }
        }
    }
}

/// "Open Van Dijk" in the menu of a held row.
private struct OpenContactButton: View {
    let name: String
    let id: String

    @Environment(BooksNavigator.self) private var navigator

    var body: some View {
        Button { navigator.open(.contact(id: id)) } label: {
            Label(BooksStrings.commonOpenNamed(name: name), image: "lucide-user-round")
        }
    }
}

/// A bill in a list; the caller wraps it in a link. Held, it offers to approve
/// it where that is awaited, and its supplier.
struct BillRow: View {
    let bill: Bill
    var showsContact = true

    @Environment(Books.self) private var books
    @Environment(Toaster.self) private var toaster
    /// It once approved here, until the list it is in loads again.
    @State private var approved: Bill?

    var body: some View {
        let bill = approved ?? bill
        DocumentRow(
            contact: showsContact ? bill.contactName ?? BooksStrings.expensesUnknownVendor(supplier: books.labels.supplierLower) : nil,
            number: bill.number ?? BooksStrings.commonDraft,
            dueDate: bill.dueDate,
            amount: books.money(bill.total, currency: bill.currency),
            status: bill.displayStatus(),
            icon: "lucide-credit-card"
        )
        .contextMenu {
            if Statuses.billAwaitsApproval(bill) {
                Button(action: approve) {
                    Label(BooksStrings.billDetailApprove, image: "lucide-check")
                }
            }
            if showsContact, let name = bill.contactName { OpenContactButton(name: name, id: bill.contactId) }
        }
        .onChange(of: self.bill) { approved = nil }
    }

    private func approve() {
        let store = books.store, id = bill.id
        Task {
            do {
                _ = try await store.approveBill(id: id)
                approved = try await store.bill(id: id)
                toaster.show(BooksStrings.billDetailApproved)
            } catch {
                toaster.show(ErrorTexts.describe(error, fallback: BooksStrings.commonActionFailed))
            }
        }
    }
}

private struct DocumentRow: View {
    let contact: String?
    let number: String
    let dueDate: String
    let amount: String
    let status: String
    let icon: String

    @Environment(Books.self) private var books

    var body: some View {
        RecordRow(
            title: contact ?? number,
            subtitle: contact == nil ? BooksStrings.commonDueOn(date: books.shortDate(dueDate)) : number,
            meta: contact == nil ? nil : books.shortDate(dueDate),
            amount: amount,
            leading: {
                if let contact {
                    ContactTile(name: contact)
                } else {
                    IconTile(icon: icon, color: TileColors.blue)
                }
            },
            badge: { StatusPill(status) }
        )
        .accessibilityElement(children: .combine)
    }
}

/// The groups of the invoice list, most urgent first, as on the platform.
private func invoiceGroups() -> [Choice] {
    [
        Choice("overdue", BooksStrings.groupsOverdue),
        Choice("finalized", BooksStrings.groupsFinalized),
        Choice("sent", BooksStrings.groupsSent),
        Choice("partial", BooksStrings.groupsPartiallyPaid),
        Choice("draft", BooksStrings.groupsDraft),
        Choice("paid", BooksStrings.groupsPaid),
        Choice("other", BooksStrings.groupsOther),
    ]
}

private func invoiceGroup(_ invoice: Invoice) -> String {
    switch invoice.displayStatus() {
    case "overdue": return "overdue"
    case "finalized": return "finalized"
    case "sent", "viewed": return "sent"
    case "partially_paid": return "partial"
    case "draft": return "draft"
    case "paid": return "paid"
    default: return "other"
    }
}

/// The groups of the bill list: overdue, approved (partly paid too), awaiting approval, paid.
private func billGroups() -> [Choice] {
    [
        Choice("overdue", BooksStrings.groupsOverdue),
        Choice("approved", BooksStrings.groupsApproved),
        Choice("draft", BooksStrings.groupsDraft),
        Choice("paid", BooksStrings.groupsPaid),
        Choice("other", BooksStrings.groupsOther),
    ]
}

private func billGroup(_ bill: Bill) -> String {
    switch bill.displayStatus() {
    case "overdue": return "overdue"
    case "approved", "partially_paid": return "approved"
    case "draft", "pending": return "draft"
    case "paid": return "paid"
    default: return "other"
    }
}

// MARK: - Invoices

/// Every invoice, filtered by status (`overdue` is worked out here: the server derives it).
struct InvoicesView: View {
    @Environment(Books.self) private var books

    init() {}

    var body: some View {
        let store = books.store
        HomeDocumentList(
            config: HomeListConfig<Invoice>(
                newLabel: BooksStrings.invoicesNewInvoice,
                newRoute: .newInvoice,
                search: .invoices,
                filters: [
                    Choice("all", BooksStrings.invoicesFilterAll),
                    Choice("draft", BooksStrings.invoicesFilterDraft),
                    Choice("sent", BooksStrings.invoicesFilterSent),
                    Choice("overdue", BooksStrings.invoicesFilterOverdue),
                    Choice("paid", BooksStrings.invoicesFilterPaid),
                ],
                topics: BooksTopics.invoices,
                // `overdue` is derived, not a stored status, and an invoice the customer
                // has viewed counts as sent, as in its group: found here.
                statusFor: { key in ["draft", "paid"].contains(key) ? key : nil },
                fetch: { page, search, status in
                    try await store.invoices(page: page, pageSize: 20, search: search, status: status)
                },
                keep: { invoice, filter in filter == "all" || invoiceGroup(invoice) == filter },
                groups: invoiceGroups(),
                groupOf: { invoiceGroup($0) },
                route: { invoice in Route.invoice(id: invoice.id) },
                rowTag: "invoice-row",
                emptyIcon: "lucide-receipt-text",
                emptyTitle: BooksStrings.invoicesEmptyTitle,
                emptyDescription: BooksStrings.invoicesEmptyDescription,
                noMatchTitle: BooksStrings.invoicesNoMatchTitle,
                noMatchDescription: BooksStrings.invoicesNoMatchDescription,
                loadError: BooksStrings.invoicesLoadError,
                tag: "invoices"
            )
        ) { invoice in
            InvoiceRow(invoice: invoice)
        }
    }
}

// MARK: - Expenses

/// Every bill, filtered by status.
struct ExpensesView: View {
    @Environment(Books.self) private var books

    init() {}

    var body: some View {
        let store = books.store
        HomeDocumentList(
            config: HomeListConfig<Bill>(
                newLabel: BooksStrings.expensesAddExpense,
                newRoute: Route.quickExpenseBlank,
                search: .expenses,
                filters: [
                    Choice("all", BooksStrings.expensesFilterAll),
                    // Awaiting approval is a draft too: one filter for both, as they share a group.
                    Choice("draft", BooksStrings.expensesFilterDraft),
                    Choice("approved", BooksStrings.expensesFilterApproved),
                    Choice("overdue", BooksStrings.expensesFilterOverdue),
                    Choice("paid", BooksStrings.expensesFilterPaid),
                ],
                topics: BooksTopics.bills,
                // `overdue` is derived, and a draft and approved are each more than one
                // status on the server: found here.
                statusFor: { key in key == "paid" ? key : nil },
                fetch: { page, search, status in
                    try await store.bills(page: page, pageSize: 20, search: search, status: status)
                },
                keep: { bill, filter in filter == "all" || billGroup(bill) == filter },
                groups: billGroups(),
                groupOf: { billGroup($0) },
                route: { bill in Route.bill(id: bill.id) },
                rowTag: "bill-row",
                emptyIcon: "lucide-credit-card",
                emptyTitle: BooksStrings.expensesEmptyTitle,
                emptyDescription: BooksStrings.expensesEmptyDescription,
                noMatchTitle: BooksStrings.expensesNoMatchTitle,
                noMatchDescription: BooksStrings.expensesNoMatchDescription,
                loadError: BooksStrings.expensesLoadError,
                tag: "expenses"
            )
        ) { bill in
            BillRow(bill: bill)
        }
    }
}

// MARK: - The document lists

/// What tells the invoice list from the expense list.
private struct HomeListConfig<T: Identifiable> {
    var newLabel: String
    var newRoute: Route
    var search: SearchKind
    var filters: [Choice]
    var topics: [String]
    /// The server status a filter chip asks for; nil for all (or a status worked out here).
    var statusFor: (String) -> String?
    var fetch: (Int, String?, String?) async throws -> Page<T>
    /// Whether a loaded item shows under a filter: the ones in its group.
    var keep: (T, String) -> Bool
    /// The platform's status groups, in order, and the group of an item.
    var groups: [Choice]
    var groupOf: (T) -> String
    var route: (T) -> Route
    var rowTag: String
    var emptyIcon: String
    var emptyTitle: String
    var emptyDescription: String
    var noMatchTitle: String
    var noMatchDescription: String
    var loadError: String
    /// The list's identifier; `<tag>-empty-new` for the button that adds the first.
    var tag: String
}

/// A filterable list that loads page by page, with pull to refresh, realtime
/// updates and empty states (Android `DocumentList`). Under "All" the rows sit
/// under the platform's status groups. Searching is the header's search page.
private struct HomeDocumentList<T: Identifiable, Row: View>: View {
    let config: HomeListConfig<T>
    let row: (T) -> Row

    @Environment(Books.self) private var books
    @Environment(BooksNavigator.self) private var navigator
    @State private var list = PagedList<T>()
    @State private var filter = "all"

    init(config: HomeListConfig<T>, @ViewBuilder row: @escaping (T) -> Row) {
        self.config = config
        self.row = row
    }

    private var status: String? { config.statusFor(filter) }

    var body: some View {
        content
            .groupedBackground()
            .tabHeader(search: config.search, filters: config.filters, selected: $filter)
            .task(id: filter) { await reload() }
            .realtimeRefresh(books.env, topics: config.topics) { await reload() }
    }

    /// The first page for the filter.
    private func reload() async {
        list.fetch = config.fetch
        await list.load(search: nil, status: status, wanted: shows)
    }

    /// Whether the chosen filter shows an item.
    private var shows: (T) -> Bool {
        let filter = filter, keep = config.keep
        return { keep($0, filter) }
    }

    @ViewBuilder
    private var content: some View {
        let visible = list.items.filter(shows)
        if list.loading || (visible.isEmpty && list.loadingMore) {
            ProgressView()
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else if list.error != nil, visible.isEmpty {
            VStack(spacing: 0) {
                Banner(config.loadError, tone: "error")
                LoadErrorView(error: apiError(list.error)) { await reload() }
            }
            .frame(maxHeight: .infinity, alignment: .top)
        } else {
            List {
                if visible.isEmpty {
                    emptyState
                        .messageRow()
                        .onAppear { loadMore() }
                }
                if filter == "all" {
                    // Grouped by status like the platform's lists, unless a status filter already picks one.
                    ForEach(config.groups) { group in
                        let rows = visible.filter { config.groupOf($0) == group.key }
                        if !rows.isEmpty {
                            Section {
                                rowsView(rows, all: visible)
                            } header: {
                                GroupHeader(label: group.label, count: rows.count, more: list.hasMore)
                                    .groupHeaderInsets()
                            }
                        }
                    }
                } else {
                    rowsView(visible, all: visible)
                }
                if list.loadingMore {
                    ProgressView()
                        .frame(maxWidth: .infinity)
                        .padding(Tokens.Spacing.l)
                        .messageRow()
                }
            }
            .platformList()
            .refreshable { await pullToRefresh() }
            .tagged(config.tag)
        }
    }

    /// The rows; one of the last few rows of the whole list appearing loads the next page.
    private func rowsView(_ rows: [T], all: [T]) -> some View {
        let tail = Set(all.suffix(4).map(\.id))
        return ForEach(rows) { item in
            NavigationLink(value: config.route(item)) {
                row(item)
            }
            .navigationLinkIndicatorVisibility(.hidden)
            .platformRow(last: item.id == rows.last?.id)
            .tagged(config.rowTag)
            .onAppear {
                if tail.contains(item.id) { loadMore() }
            }
        }
    }

    /// Nothing yet (with a way to add the first), or nothing with the filter's status.
    private var emptyState: some View {
        let filtering = filter != "all"
        return BooksEmptyState(
            icon: filtering ? "lucide-search-x" : config.emptyIcon,
            title: filtering ? config.noMatchTitle : config.emptyTitle,
            description: filtering ? config.noMatchDescription : config.emptyDescription,
            action: filtering ? nil : config.newLabel,
            actionTag: "\(config.tag)-empty-new",
            onAction: { navigator.open(config.newRoute) }
        )
    }

    private func pullToRefresh() async {
        await list.load(search: nil, status: status, refresh: true, wanted: shows)
    }

    private func loadMore() {
        let currentStatus = status, wanted = shows
        Task { await list.loadMore(search: nil, status: currentStatus, wanted: wanted) }
    }
}

// MARK: - More

/// The rest of the platform's WeldBooks menu this app has: contacts, the bank
/// and the reports. The company and the settings are in the avatar's menu.
struct MoreView: View {
    private struct Entry: Identifiable {
        let title: String
        let subtitle: String
        let icon: String
        let color: Color
        let route: Route
        let tag: String
        var id: String { tag }
    }

    @Environment(Books.self) private var books

    init() {}

    private var entries: [Entry] {
        var entries = [
            Entry(
                title: BooksStrings.moreContacts, subtitle: BooksStrings.moreContactsSub(suppliers: books.labels.suppliersLower),
                icon: "lucide-users", color: TileColors.pink, route: .contacts, tag: "more-contacts"
            ),
            Entry(
                title: BooksStrings.moreBankAccounts, subtitle: BooksStrings.moreBankAccountsSub,
                icon: "lucide-landmark", color: TileColors.blue, route: .bank, tag: "more-bank"
            ),
            Entry(
                title: BooksStrings.moreReconciliation, subtitle: BooksStrings.moreReconciliationSub,
                icon: "lucide-arrow-left-right", color: TileColors.cyan, route: .reconciliation, tag: "more-reconciliation"
            ),
            Entry(
                title: BooksStrings.moreProfitLoss, subtitle: BooksStrings.moreProfitLossSub,
                icon: "lucide-chart-column", color: TileColors.green, route: .profitLoss, tag: "more-profit-loss"
            ),
            Entry(
                title: BooksStrings.moreBalanceSheet, subtitle: BooksStrings.moreBalanceSheetSub,
                icon: "lucide-scale", color: TileColors.violet, route: .balanceSheet, tag: "more-balance-sheet"
            ),
        ]
        // The VAT return: only companies whose country files one.
        if books.features.vatReturn {
            entries.append(Entry(
                title: BooksStrings.moreVatReturns, subtitle: BooksStrings.moreVatReturnsSub,
                icon: "lucide-percent", color: TileColors.amber, route: .vat, tag: "more-vat"
            ))
        }
        return entries
    }

    var body: some View {
        let entries = entries
        List {
            ForEach(entries) { entry in
                NavigationLink(value: entry.route) {
                    RecordRow(title: entry.title, subtitle: entry.subtitle) { IconTile(icon: entry.icon, color: entry.color) }
                }
                .platformRow(last: entry.id == entries.last?.id)
                .tagged(entry.tag)
            }
        }
        .platformList()
        .tabHeader(search: .all)
    }
}
