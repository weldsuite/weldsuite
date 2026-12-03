import SwiftUI
import WeldUI

/// The series colours, in order: the web platform's chart colours
/// (`--chart-1` … `--chart-5`); from the sixth on they repeat, mixed with the
/// background, as the platform's charts do.
private let chartColors: [UInt32] = [0x2C7FFF, 0x8EC5FF, 0xFE9A00, 0xAD46FF, 0xFF2056]

/// The card's colour, light and dark (`Tokens.Palette.card`), that later series are mixed with.
private let cardLight: UInt32 = 0xFFFFFF
private let cardDark: UInt32 = 0x232529

func seriesColor(_ index: Int, dark: Bool) -> Color {
    let base = chartColors[index % chartColors.count]
    guard index >= chartColors.count else { return rgb(base) }
    let background = dark ? cardDark : cardLight
    func channel(_ shift: UInt32) -> Double {
        let from = Double((background >> shift) & 0xFF)
        let to = Double((base >> shift) & 0xFF)
        return (from + (to - from) * 0.55) / 255
    }
    return Color(red: channel(16), green: channel(8), blue: channel(0))
}

private func rgb(_ value: UInt32) -> Color {
    Color(red: Double((value >> 16) & 0xFF) / 255, green: Double((value >> 8) & 0xFF) / 255, blue: Double(value & 0xFF) / 255)
}

/// What a tap on a chart picked: a label, and its value when the chart has one series.
struct ChartPick {
    let label: String
    let value: Double?
}

private let axisWidth: CGFloat = 44
private let labelHeight: CGFloat = 20
private let plotTop: CGFloat = 8

/// A chart of an agent's reply: bars, lines, areas, a pie or a donut, drawn on a canvas (as `VisualChart.kt`).
struct VisualChart: View {
    let chart: ChartSpec
    let locale: Locale
    let otherLabel: String
    let height: CGFloat
    let onPick: ((ChartPick) -> Void)?
    @Environment(\.colorScheme) private var colorScheme

    private var dark: Bool { colorScheme == .dark }

    var body: some View {
        VStack(spacing: Tokens.Spacing.s) {
            if chart.kind == "pie" || chart.kind == "donut" {
                let slices = Visuals.pieSlices(chart, otherLabel: otherLabel)
                pie(slices, donut: chart.kind == "donut")
                legend(slices.enumerated().map { i, slice in
                    LegendItem(label: slice.label, color: seriesColor(i, dark: dark), value: Visuals.formatNumber(slice.value, format: chart.format, locale: locale))
                })
            } else {
                cartesian
                if chart.series.count > 1 {
                    legend(chart.series.enumerated().map { j, series in LegendItem(label: series.name, color: seriesColor(j, dark: dark), value: nil) })
                }
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel(chart.title)
    }

    private func pick(_ index: Int) {
        guard let onPick, chart.labels.indices.contains(index) else { return }
        let values = chart.series.count == 1 ? chart.series[0].values : []
        onPick(ChartPick(label: chart.labels[index], value: values.indices.contains(index) ? values[index] : nil))
    }

    // MARK: - Pie

    private func pie(_ slices: [PieSlice], donut: Bool) -> some View {
        let background = dark ? rgb(cardDark) : rgb(cardLight)
        return GeometryReader { geometry in
            let side = min(height, geometry.size.width)
            let center = CGPoint(x: geometry.size.width / 2, y: side / 2)
            Canvas { context, _ in
                let r = side / 2 - 4
                let inner = donut ? r * 0.55 : 0
                for (i, slice) in slices.enumerated() {
                    let color = seriesColor(i, dark: dark)
                    let start = Angle(radians: slice.startAngle - .pi / 2)
                    let end = Angle(radians: slice.endAngle - .pi / 2)
                    var path = Path()
                    if donut {
                        let mid = (r + inner) / 2
                        path.addArc(center: center, radius: mid, startAngle: start, endAngle: end, clockwise: false)
                        context.stroke(path, with: .color(color), lineWidth: r - inner)
                    } else {
                        path.move(to: center)
                        path.addArc(center: center, radius: r, startAngle: start, endAngle: end, clockwise: false)
                        path.closeSubpath()
                        context.fill(path, with: .color(color))
                    }
                }
                // The gaps between slices, in the card's colour.
                if slices.count > 1 {
                    for slice in slices {
                        let a = slice.startAngle
                        var gap = Path()
                        gap.move(to: CGPoint(x: center.x + inner * CGFloat(sin(a)), y: center.y - inner * CGFloat(cos(a))))
                        gap.addLine(to: CGPoint(x: center.x + r * CGFloat(sin(a)), y: center.y - r * CGFloat(cos(a))))
                        context.stroke(gap, with: .color(background), lineWidth: 2)
                    }
                }
            }
            .contentShape(Rectangle())
            .onTapGesture { location in
                let dx = location.x - center.x
                let dy = location.y - center.y
                guard hypot(Double(dx), Double(dy)) <= Double(side / 2) else { return }
                // From twelve o'clock, clockwise.
                var angle = atan2(Double(dx), Double(-dy))
                if angle < 0 { angle += 2 * .pi }
                if let slice = Visuals.slice(at: angle, in: slices), slice.index >= 0 { pick(slice.index) }
            }
        }
        .frame(height: height)
    }

    // MARK: - Bars, lines and areas

    private var cartesian: some View {
        let range = Visuals.valueRange(chart)
        let ticks = Visuals.niceTicks(range.low, range.high, count: 4)
        let n = chart.labels.count
        let muted = Tokens.Palette.mutedForeground
        let grid = Tokens.Palette.border
        return GeometryReader { geometry in
            let width = geometry.size.width
            let left = axisWidth
            let right = max(left + 1, width - 4)
            let band = (right - left) / CGFloat(max(1, n))
            Canvas { context, size in
                let bottom = size.height - labelHeight
                let d0 = ticks.first ?? 0
                let d1 = ticks.last ?? range.high
                let span = d1 - d0 == 0 ? 1 : d1 - d0
                func y(_ value: Double) -> CGFloat { bottom + CGFloat((value - d0) / span) * (plotTop - bottom) }
                func center(_ i: Int) -> CGFloat { left + band * CGFloat(i) + band / 2 }

                for tick in ticks {
                    var line = Path()
                    line.move(to: CGPoint(x: left, y: y(tick)))
                    line.addLine(to: CGPoint(x: right, y: y(tick)))
                    context.stroke(line, with: .color(grid), lineWidth: 1)
                    let text = Text(Visuals.formatNumber(tick, format: chart.format, locale: locale, compact: true))
                        .font(.inter(size: 10))
                        .foregroundStyle(muted)
                    context.draw(text, at: CGPoint(x: left - 6, y: y(tick)), anchor: .trailing)
                }
                let every = Visuals.labelEvery(n, plotWidth: Double(right - left))
                for (i, label) in chart.labels.enumerated() where i % every == 0 {
                    let text = Text(Visuals.shortLabel(label)).font(.inter(size: 10)).foregroundStyle(muted)
                    context.draw(text, at: CGPoint(x: center(i), y: size.height - 2), anchor: .bottom)
                }

                if chart.kind == "bar" {
                    drawBars(context, band: band, left: left, y: y)
                } else {
                    drawLines(context, center: center, y: y, n: n)
                }
            }
            .contentShape(Rectangle())
            .onTapGesture { location in
                guard n > 0, location.x >= left, location.x <= right else { return }
                pick(min(n - 1, max(0, Int((location.x - left) / band))))
            }
        }
        .frame(height: height)
    }

    private func drawBars(_ context: GraphicsContext, band: CGFloat, left: CGFloat, y: (Double) -> CGFloat) {
        let groups = chart.stacked ? 1 : chart.series.count
        let barWidth = max(2, band * 0.7 / CGFloat(groups))
        for i in chart.labels.indices {
            var positive = 0.0
            var negative = 0.0
            for (j, series) in chart.series.enumerated() {
                guard series.values.indices.contains(i), let v = series.values[i] else { continue }
                var from = 0.0
                if chart.stacked {
                    from = v >= 0 ? positive : negative
                    if v >= 0 { positive += v } else { negative += v }
                }
                let y0 = y(from)
                let y1 = y(from + v)
                let x = chart.stacked
                    ? left + band * CGFloat(i) + band / 2 - barWidth / 2
                    : left + band * CGFloat(i) + band * 0.15 + barWidth * CGFloat(j)
                let rect = CGRect(x: x, y: min(y0, y1), width: barWidth, height: max(1, abs(y1 - y0)))
                context.fill(Path(roundedRect: rect, cornerRadius: 2), with: .color(seriesColor(j, dark: dark)))
            }
        }
    }

    private func drawLines(_ context: GraphicsContext, center: (Int) -> CGFloat, y: (Double) -> CGFloat, n: Int) {
        let stacked = chart.kind == "area" && chart.stacked
        var running = [Double](repeating: 0, count: n)
        for (j, series) in chart.series.enumerated() {
            let color = seriesColor(j, dark: dark)
            let baseline = running
            let points: [CGPoint?] = series.values.enumerated().map { i, v in
                guard let v, i < n else { return nil }
                return CGPoint(x: center(i), y: y(stacked ? running[i] + v : v))
            }
            if stacked {
                for (i, v) in series.values.enumerated() where i < n { running[i] += v ?? 0 }
            }
            let stretches = runs(points)
            if chart.kind == "area" {
                for stretch in stretches {
                    guard let first = stretch.first else { continue }
                    var path = Path()
                    path.move(to: CGPoint(x: first.point.x, y: stacked ? y(baseline[first.index]) : y(0)))
                    for item in stretch { path.addLine(to: item.point) }
                    for item in stretch.reversed() { path.addLine(to: CGPoint(x: item.point.x, y: stacked ? y(baseline[item.index]) : y(0))) }
                    path.closeSubpath()
                    context.fill(path, with: .color(color.opacity(0.2)))
                }
            }
            for stretch in stretches {
                var path = Path()
                for (k, item) in stretch.enumerated() {
                    if k == 0 { path.move(to: item.point) } else { path.addLine(to: item.point) }
                }
                context.stroke(path, with: .color(color), lineWidth: 2)
            }
            if n <= 12 {
                for point in points.compactMap({ $0 }) {
                    context.fill(Path(ellipseIn: CGRect(x: point.x - 3, y: point.y - 3, width: 6, height: 6)), with: .color(color))
                }
            }
        }
    }

    /// The unbroken stretches of a line (a missing value breaks it), each point with its index.
    private func runs(_ points: [CGPoint?]) -> [[(index: Int, point: CGPoint)]] {
        var out: [[(index: Int, point: CGPoint)]] = []
        var run: [(index: Int, point: CGPoint)] = []
        for (i, point) in points.enumerated() {
            if let point {
                run.append((i, point))
            } else {
                if !run.isEmpty { out.append(run) }
                run = []
            }
        }
        if !run.isEmpty { out.append(run) }
        return out
    }

    // MARK: - Legend

    private struct LegendItem {
        let label: String
        let color: Color
        let value: String?
    }

    private func legend(_ items: [LegendItem]) -> some View {
        FlowLayout(spacing: 10, alignment: .center) {
            ForEach(Array(items.enumerated()), id: \.offset) { _, item in
                HStack(spacing: 5) {
                    RoundedRectangle(cornerRadius: 2).fill(item.color).frame(width: 8, height: 8)
                    Text(item.label)
                        .font(.inter(.caption2))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                        .lineLimit(1)
                    if let value = item.value {
                        Text(value).font(.inter(.caption2))
                    }
                }
            }
        }
        .frame(maxWidth: .infinity)
    }
}
