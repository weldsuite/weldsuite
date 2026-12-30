import SwiftUI
import WeldCore
import WeldUI

/// The top of Home (Android `ui/ReadySection.kt`): how the money looks for the
/// coming weeks, then what the assistant has ready for the person's yes, the
/// questions first.
struct ReadySection: View {
    let ready: Ready

    @Environment(Books.self) private var books
    @Environment(BooksNavigator.self) private var navigator

    var body: some View {
        if ready.ahead != nil || !ready.items.isEmpty || ready.known {
            VStack(alignment: .leading, spacing: 0) {
                if let ahead = ready.ahead { look(ahead) }
                if !ready.items.isEmpty {
                    HStack(spacing: Tokens.Spacing.s) {
                        LucideIcon(name: "lucide-sparkles", size: 18)
                            .foregroundStyle(Tokens.Palette.agentInk)
                        Text(BooksStrings.readyTitle)
                            .font(.inter(.subheadline, weight: .medium))
                            .accessibilityAddTraits(.isHeader)
                    }
                    ForEach(ready.items) { item in
                        if item.id != ready.items.first?.id { Hairline() }
                        row(item)
                    }
                } else if ready.known {
                    Text(BooksStrings.readyAllDone)
                        .font(.inter(.subheadline))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, Tokens.Spacing.l)
            .padding(.top, Tokens.Spacing.m)
            .padding(.bottom, Tokens.Spacing.s)
            .accessibilityElement(children: .contain)
            .tagged("ready")
        }
    }

    @ViewBuilder
    private func look(_ ahead: Ahead) -> some View {
        Text(headline(ahead))
            .font(.inter(.title2, weight: .medium))
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityAddTraits(.isHeader)
            .tagged("ready-ahead")
        Text(BooksStrings.readyInBank(amount: books.money(ahead.balance, currency: ahead.currency)))
            .font(.inter(.subheadline))
            .foregroundStyle(Tokens.Palette.mutedForeground)
            .padding(.top, 4)
        AheadLine(ahead: ahead)
    }

    private func headline(_ ahead: Ahead) -> String {
        let day = formatDay(ahead.date, locale: books.locale)
        switch ahead.verdict {
        case "short": return BooksStrings.readyShort(date: day, amount: books.money(abs(ahead.least), currency: ahead.currency))
        case "tight": return BooksStrings.readyTight(date: day)
        default: return BooksStrings.readyEnough
        }
    }

    private func row(_ item: ReadyItem) -> some View {
        Button { navigator.open(route(item.kind)) } label: {
            HStack(spacing: Tokens.Spacing.m) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(title(item)).font(.inter(.body, weight: .medium))
                    if let detail = detail(item) {
                        Text(detail)
                            .font(.inter(.subheadline))
                            .foregroundStyle(Tokens.Palette.mutedForeground)
                    }
                }
                .multilineTextAlignment(.leading)
                .frame(maxWidth: .infinity, alignment: .leading)
                LucideIcon(name: "lucide-chevron-right", size: 18)
                    .foregroundStyle(Tokens.Palette.mutedForeground)
            }
            .foregroundStyle(Tokens.Palette.foreground)
            .padding(.vertical, Tokens.Spacing.m)
            .frame(minHeight: 64)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .tagged("ready-\(item.kind)")
    }

    private func title(_ item: ReadyItem) -> String {
        switch item.kind {
        case "questions": return BooksStrings.readyQuestions(item.count)
        case "vat": return BooksStrings.readyVat(item.count)
        case "billsDue": return BooksStrings.readyBillsDue(item.count)
        case "billsToApprove": return BooksStrings.readyBillsToApprove(item.count)
        default: return BooksStrings.readyInvoicesOverdue(item.count)
        }
    }

    private func detail(_ item: ReadyItem) -> String? {
        if item.kind == "questions" { return BooksStrings.readyQuestionsHint }
        guard let amount = item.amount.map({ books.money($0, currency: item.currency) }) else { return nil }
        return item.count > 1 ? BooksStrings.readyTogether(amount: amount) : amount
    }

    private func route(_ kind: String) -> Route {
        switch kind {
        case "questions": return .questions
        case "vat": return .vat
        case "invoicesOverdue": return .invoices
        default: return .expenses
        }
    }
}

/// The balance of the coming weeks as a line, with a dashed line at nothing
/// when it goes there. The headline says it in words.
private struct AheadLine: View {
    let ahead: Ahead

    @Environment(Books.self) private var books

    var body: some View {
        VStack(spacing: 4) {
            Canvas { context, size in draw(context, size) }
                .frame(height: 96)
            HStack {
                Text(books.shortDate(ahead.today.iso))
                Spacer()
                Text(books.shortDate(ahead.today.adding(days: LookAhead.days).iso))
            }
            .font(.inter(.caption))
            .foregroundStyle(Tokens.Palette.mutedForeground)
        }
        .padding(.top, Tokens.Spacing.m)
        .padding(.bottom, Tokens.Spacing.l)
        .accessibilityHidden(true)
    }

    private func draw(_ context: GraphicsContext, _ size: CGSize) {
        let values = ahead.line.map { CGFloat(NSDecimalNumber(decimal: $0).doubleValue) }
        guard values.count > 1 else { return }
        let low = min(0, values.min() ?? 0)
        let high = max(0, values.max() ?? 0)
        let span = high > low ? high - low : 1
        let stroke: CGFloat = 2
        let step = size.width / CGFloat(values.count - 1)
        func height(_ value: CGFloat) -> CGFloat { stroke + (size.height - 2 * stroke) * (1 - (value - low) / span) }
        var line = Path()
        line.addLines(values.enumerated().map { CGPoint(x: CGFloat($0.offset) * step, y: height($0.element)) })
        var area = line
        area.addLine(to: CGPoint(x: size.width, y: height(0)))
        area.addLine(to: CGPoint(x: 0, y: height(0)))
        area.closeSubpath()
        context.fill(area, with: .color(Tokens.Palette.agentInk.opacity(0.12)))
        if low < 0 {
            var zero = Path()
            zero.move(to: CGPoint(x: 0, y: height(0)))
            zero.addLine(to: CGPoint(x: size.width, y: height(0)))
            context.stroke(zero, with: .color(Tokens.Palette.mutedForeground), style: StrokeStyle(lineWidth: 1, dash: [4, 4]))
        }
        context.stroke(line, with: .color(Tokens.Palette.agentInk), style: StrokeStyle(lineWidth: stroke, lineCap: .round, lineJoin: .round))
    }
}
