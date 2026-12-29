import SwiftUI
import WeldCore
import WeldUI

/// The table rows a visual shows in the chat; the rest open with "Show all".
private let inlineRows = 8

/// One visual in an agent's reply (ADR AGENT-017): a chart, figures, a table
/// or record cards, with Expand (full screen) and Share (its data as CSV).
/// Tapping a bar, slice, figure or row writes a follow-up into the composer.
struct ChatVisualCard: View {
    let visual: ChatVisual
    let serverOrigin: String
    let onAsk: ((String) -> Void)?
    @State private var expanded = false

    private var kind: String {
        switch visual {
        case .chart: AgentStrings.visualsKindsChart
        case .stats: AgentStrings.visualsKindsStats
        case .table: AgentStrings.visualsKindsTable
        case .records: AgentStrings.visualsKindsRecords
        }
    }

    private var title: String {
        let title = Visuals.title(visual)
        return title.isEmpty ? kind : title
    }

    private var chartText: (description: String?, caption: String?) {
        if case let .chart(chart) = visual { return (chart.description, chart.caption) }
        return (nil, nil)
    }

    private var csv: String {
        Visuals.csv(visual, headers: CSVHeaders(
            label: AgentStrings.visualsCsvLabel,
            value: AgentStrings.visualsCsvValue,
            change: AgentStrings.visualsCsvChange,
            type: AgentStrings.visualsCsvType,
            status: AgentStrings.visualsCsvStatus,
            details: AgentStrings.visualsCsvDetails,
            id: AgentStrings.visualsCsvId
        ))
    }

    /// A follow-up about one label (and its value), written into the composer.
    private var ask: ((String, String?) -> Void)? {
        guard let onAsk else { return nil }
        let title = title
        return { label, value in
            expanded = false
            onAsk(value.map { AgentStrings.visualsAskPromptValue(label: label, value: $0, title: title) }
                ?? AgentStrings.visualsAskPrompt(label: label, title: title))
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Tokens.Spacing.s) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).font(.inter(.subheadline, weight: .semibold))
                    if let description = chartText.description { Hint(description) }
                }
                Spacer(minLength: 0)
                ShareLink(item: csv, subject: Text(title)) {
                    Image("lucide-share")
                        .resizable()
                        .frame(width: 18, height: 18)
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                        .frame(width: 32, height: 32)
                }
                .accessibilityLabel(AgentStrings.visualsShare)
                .accessibilityIdentifier("visual-share")
                Button { expanded = true } label: {
                    Image(systemName: "arrow.up.left.and.arrow.down.right")
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                        .frame(width: 32, height: 32)
                }
                .accessibilityLabel(AgentStrings.visualsExpand)
                .accessibilityIdentifier("visual-expand")
            }
            VisualBody(visual: visual, serverOrigin: serverOrigin, expanded: false, ask: ask)
            if case let .table(table) = visual, table.rows.count > inlineRows {
                Button(AgentStrings.visualsShowAllRows(table.rows.count)) { expanded = true }
                    .font(.inter(.subheadline))
                    .accessibilityIdentifier("visual-show-all")
            }
            if let caption = chartText.caption { Hint(caption) }
        }
        .padding(Tokens.Spacing.m)
        .background(Tokens.Palette.card, in: RoundedRectangle(cornerRadius: Tokens.Radius.xlarge))
        .overlay(RoundedRectangle(cornerRadius: Tokens.Radius.xlarge).stroke(Tokens.Palette.border))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("visual")
        .fullScreenCover(isPresented: $expanded) {
            NavigationStack {
                ScrollView {
                    VStack(alignment: .leading, spacing: Tokens.Spacing.m) {
                        if let description = chartText.description { Hint(description) }
                        VisualBody(visual: visual, serverOrigin: serverOrigin, expanded: true, ask: ask)
                        if let caption = chartText.caption { Hint(caption) }
                    }
                    .padding(Tokens.Spacing.l)
                }
                .navigationTitle(title)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button { expanded = false } label: { Image(systemName: "xmark") }
                            .accessibilityLabel(CoreStrings.commonClose)
                            .accessibilityIdentifier("visual-close")
                    }
                }
            }
        }
    }
}

private struct VisualBody: View {
    let visual: ChatVisual
    let serverOrigin: String
    let expanded: Bool
    let ask: ((String, String?) -> Void)?

    var body: some View {
        let locale = Locale.current
        switch visual {
        case let .chart(chart):
            VisualChart(
                chart: chart,
                locale: locale,
                otherLabel: AgentStrings.visualsOther,
                height: expanded ? 320 : 200,
                onPick: ask.map { send -> (ChartPick) -> Void in
                    { pick in send(pick.label, pick.value.map { Visuals.formatNumber($0, format: chart.format, locale: locale) }) }
                }
            )
        case let .stats(stats):
            KpiGrid(count: stats.items.count) { index in
                let item = stats.items[index]
                let value = Visuals.formatValue(item.value, format: item.format, locale: locale)
                let change = item.change.map { Visuals.formatChange($0, locale: locale) }
                let sub = [change, item.changeLabel].compactMap { $0 }.joined(separator: " ")
                KpiCard(
                    label: item.label,
                    value: value,
                    sub: sub.isEmpty ? nil : sub,
                    warn: Visuals.isWorse(item),
                    action: ask.map { send -> () -> Void in { send(item.label, value) } }
                )
            }
        case let .table(table):
            VisualTable(table: table, locale: locale, expanded: expanded, ask: ask)
        case let .records(records):
            VisualRecords(records: records, serverOrigin: serverOrigin)
        }
    }
}

private struct VisualTable: View {
    let table: TableSpec
    let locale: Locale
    let expanded: Bool
    let ask: ((String, String?) -> Void)?

    private let width: CGFloat = 120

    var body: some View {
        let rows = expanded ? table.rows : Array(table.rows.prefix(inlineRows))
        let numeric = table.columns.indices.map { Visuals.isNumericColumn(table, column: $0) }
        ScrollView(.horizontal, showsIndicators: false) {
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 0) {
                    ForEach(Array(table.columns.enumerated()), id: \.offset) { c, column in
                        Text(column.label)
                            .font(.inter(.caption2, weight: .semibold))
                            .foregroundStyle(Tokens.Palette.mutedForeground)
                            .lineLimit(1)
                            .frame(width: width - 16, alignment: numeric[c] ? .trailing : .leading)
                            .padding(8)
                    }
                }
                .background(Tokens.Palette.muted)
                ForEach(Array(rows.enumerated()), id: \.offset) { r, row in
                    let cells = HStack(spacing: 0) {
                        ForEach(Array(table.columns.enumerated()), id: \.offset) { c, column in
                            Text(Visuals.formatValue(c < row.count ? row[c] : .empty, format: column.format, locale: locale))
                                .font(.inter(.caption))
                                .foregroundStyle(Tokens.Palette.foreground)
                                .lineLimit(2)
                                .frame(width: width - 16, alignment: numeric[c] ? .trailing : .leading)
                                .padding(8)
                        }
                    }
                    Group {
                        if let ask {
                            Button { ask(Visuals.rowLabel(row), nil) } label: { cells }
                                .buttonStyle(.plain)
                        } else {
                            cells
                        }
                    }
                    .accessibilityIdentifier("visual-row-\(r)")
                    Divider().frame(width: width * CGFloat(table.columns.count))
                }
            }
        }
    }
}

private struct VisualRecords: View {
    let records: RecordsSpec
    let serverOrigin: String
    @Environment(\.openURL) private var openURL

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(records.items.enumerated()), id: \.offset) { _, item in
                let link = AgentLogic.recordPagePath(type: item.entityType, id: item.id)
                    .flatMap { URL(string: AgentLogic.trimmedOrigin(serverOrigin) + $0) }
                let row = RowContent(
                    title: item.label,
                    subtitle: item.subtitle,
                    meta: item.fields.isEmpty ? nil : item.fields.map { "\($0.label) \($0.value)" }.joined(separator: " · ")
                ) {
                    if let status = item.status { StatusBadge(status, color: Tokens.Palette.mutedForeground) }
                }
                .padding(.vertical, Tokens.Spacing.s)
                Group {
                    if let link {
                        Button { openURL(link) } label: { row }.buttonStyle(.plain)
                    } else {
                        row
                    }
                }
                .accessibilityIdentifier("record-\(item.entityType)-\(item.id)")
                Divider()
            }
        }
    }
}
