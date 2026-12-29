import SwiftUI
import WeldCore
import WeldUI

/// The rows and columns of a spreadsheet its card shows; the opened sheet has them all.
private let cardRows = 4
private let cardColumns = 3

private let rowNumberWidth: CGFloat = 40
private let columnWidth: CGFloat = 104
/// Stays on screen beside the others: it names the rows.
private let firstColumnWidth: CGFloat = 132

/// The work that is open over the chat, and the cells it opened at (the first step without them).
struct OpenedWork: Identifiable, Equatable {
    let work: WorkSpec
    let place: CellPlace?

    var id: String { "\(work.kind):\(work.id):\(place?.tab ?? ""):\(place?.range.name ?? "")" }
}

extension WorkSpec {
    var kindName: String {
        switch kind {
        case "presentation": AgentStrings.workKindsPresentation
        case "board": AgentStrings.workKindsBoard
        default: AgentStrings.workKindsSheet
        }
    }

    /// The item's own page on the web platform.
    func webPage(serverOrigin: String) -> URL? {
        AgentLogic.recordPagePath(type: kind, id: id).flatMap { URL(string: AgentLogic.trimmedOrigin(serverOrigin) + $0) }
    }
}

private struct WorkIcon: View {
    let kind: String
    let size: CGFloat

    private var look: (symbol: String, colour: Color) {
        switch kind {
        case "presentation": ("play.rectangle", Color(red: 0.918, green: 0.345, blue: 0.047))
        case "board": ("square.grid.2x2", Color(red: 0.145, green: 0.388, blue: 0.922))
        default: ("tablecells", Color(red: 0.086, green: 0.639, blue: 0.290))
        }
    }

    var body: some View {
        Image(systemName: look.symbol)
            .font(.system(size: size * 0.5, weight: .semibold))
            .foregroundStyle(.white)
            .frame(width: size, height: size)
            .background(look.colour, in: RoundedRectangle(cornerRadius: size / 4))
            .accessibilityHidden(true)
    }
}

/// What the agent made, in its reply: the finding, the item with its first
/// cells, and what the agent could do next. A tap opens it.
struct WorkCard: View {
    let work: WorkSpec
    let onOpen: () -> Void
    let onSay: ((String) -> Void)?

    private var name: String { work.title ?? work.kindName }

    private var facts: String {
        var facts = [work.kindName]
        if let size = work.size {
            if work.kind == "sheet" { facts.append(AgentStrings.workRows(size)) }
            if work.kind == "presentation" { facts.append(AgentStrings.workSlides(size)) }
        }
        return facts.joined(separator: " · ")
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let finding = work.finding {
                VStack(alignment: .leading, spacing: 2) {
                    Text(finding).font(.inter(.headline))
                    if let detail = work.detail {
                        Text(detail).font(.inter(.subheadline)).foregroundStyle(Tokens.Palette.mutedForeground)
                    }
                }
                .padding([.horizontal, .top], Tokens.Spacing.m)
            }
            Button(action: onOpen) {
                VStack(alignment: .leading, spacing: 0) {
                    HStack(spacing: 10) {
                        WorkIcon(kind: work.kind, size: 32)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(name).font(.inter(.subheadline, weight: .semibold)).lineLimit(1)
                            Hint(facts)
                        }
                        Spacer(minLength: 0)
                        Image(systemName: "chevron.right").foregroundStyle(Tokens.Palette.mutedForeground)
                    }
                    .padding(Tokens.Spacing.m)
                    if !work.preview.isEmpty { FirstCells(preview: work.preview) }
                }
                .foregroundStyle(Tokens.Palette.foreground)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(AgentStrings.workOpenNamed(name: name))
            .accessibilityIdentifier("work-open")
            if let onSay, !work.next.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: Tokens.Spacing.s) {
                        ForEach(Array(work.next.enumerated()), id: \.offset) { _, next in
                            Button(next.label) { onSay(next.prompt) }
                                .buttonStyle(.soft)
                                .accessibilityIdentifier("work-next")
                        }
                    }
                    .padding(Tokens.Spacing.m)
                }
            }
        }
        .background(Tokens.Palette.card)
        .clipShape(RoundedRectangle(cornerRadius: Tokens.Radius.xlarge))
        .overlay(RoundedRectangle(cornerRadius: Tokens.Radius.xlarge).stroke(Tokens.Palette.border))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("work-card")
    }
}

private struct FirstCells: View {
    let preview: [[VisualCell]]

    var body: some View {
        let rows = Array(preview.prefix(cardRows))
        let columns = min(rows.map(\.count).max() ?? 0, cardColumns)
        VStack(spacing: 0) {
            ForEach(Array(rows.enumerated()), id: \.offset) { r, row in
                Divider()
                HStack(spacing: Tokens.Spacing.s) {
                    ForEach(0..<columns, id: \.self) { c in
                        let cell = c < row.count ? row[c] : .empty
                        Text(Visuals.formatValue(cell, format: nil, locale: .current))
                            .font(.inter(.caption, weight: r == 0 ? .semibold : .regular))
                            .foregroundStyle(r == 0 ? Tokens.Palette.mutedForeground : Tokens.Palette.foreground)
                            .lineLimit(1)
                            .frame(maxWidth: .infinity, alignment: isNumber(cell) ? .trailing : .leading)
                    }
                }
                .padding(.horizontal, Tokens.Spacing.m)
                .padding(.vertical, 7)
            }
        }
    }

    private func isNumber(_ cell: VisualCell) -> Bool {
        if case .number = cell { return true }
        return false
    }
}

/// One line for cells the agent changed; a tap shows them.
struct WorkChangeLine: View {
    let change: WorkChange
    let onOpen: () -> Void

    var body: some View {
        let cells = change.place.range.name
        let text = change.proposal ? AgentStrings.workAdded(cells: cells) : AgentStrings.workChanged(cells: cells)
        Button([text, change.title].compactMap { $0 }.joined(separator: " · "), action: onOpen)
            .font(.inter(.caption))
            .accessibilityIdentifier("work-change")
    }
}

/// A spreadsheet the agent shows, over the chat: its cells, the places the
/// agent points at one by one, and a line to ask about what is on screen.
/// `onSay` is nil while the agent can't be asked anything.
struct WorkSheetView: View {
    let opened: OpenedWork
    let serverOrigin: String
    let load: (_ tab: String?, _ row: Int?) async throws -> SheetCells
    let onSay: ((String) -> Void)?
    let onClose: () -> Void

    @Environment(\.openURL) private var openURL
    /// The step the opened cells belong to, or -1 when a link pointed elsewhere.
    @State private var step: Int
    @State private var cells: SheetCells?
    @State private var error: APIError?
    @State private var question = ""

    private let steps: [WorkPoint]

    init(
        opened: OpenedWork,
        serverOrigin: String,
        load: @escaping (String?, Int?) async throws -> SheetCells,
        onSay: ((String) -> Void)?,
        onClose: @escaping () -> Void
    ) {
        self.opened = opened
        self.serverOrigin = serverOrigin
        self.load = load
        self.onSay = onSay
        self.onClose = onClose
        let steps = opened.work.points.filter { $0.place != nil }
        self.steps = steps
        _step = State(initialValue: opened.place.map { place in steps.firstIndex { $0.place == place } ?? -1 } ?? 0)
    }

    private var place: CellPlace? { steps.indices.contains(step) ? steps[step].place : opened.place }
    private var name: String { cells?.name ?? opened.work.title ?? opened.work.kindName }
    private var missing: Bool { error?.status == 403 || error?.status == 404 }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                content.frame(maxWidth: .infinity, maxHeight: .infinity)
                if steps.indices.contains(step) { stepStrip }
                if let onSay { askLine(onSay) }
            }
            .navigationTitle(name)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button(action: onClose) { Image(systemName: "chevron.left") }
                        .accessibilityLabel(CoreStrings.commonClose)
                        .accessibilityIdentifier("work-close")
                }
                if let page = opened.work.webPage(serverOrigin: serverOrigin) {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button { openURL(page) } label: { Image(systemName: "arrow.up.right.square") }
                            .accessibilityLabel(AgentStrings.workOnWeb)
                            .accessibilityIdentifier("work-on-web")
                    }
                }
            }
        }
        .task(id: place) { await loadCells() }
        .accessibilityIdentifier("work-sheet")
    }

    @ViewBuilder
    private var content: some View {
        if missing {
            VStack(spacing: Tokens.Spacing.xs) {
                Text(AgentStrings.workMissingTitle).font(.inter(.headline))
                Hint(AgentStrings.workMissing(name: name)).multilineTextAlignment(.center)
            }
            .padding(Tokens.Spacing.xl)
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("work-missing")
        } else if error != nil {
            LoadErrorView(error: error) { await loadCells() }
                .accessibilityIdentifier("load-error")
        } else if let cells {
            if cells.rows.isEmpty { Hint(AgentStrings.workEmpty) } else { SheetGrid(cells: cells, place: place) }
        } else {
            ProgressView()
        }
    }

    private func loadCells() async {
        if let cells, cells.holds(place) { return }
        do {
            cells = try await load(place?.tab, place?.range.firstRow)
            error = nil
        } catch {
            if Task.isCancelled { return }
            self.error = APIError.from(error)
        }
    }

    /// What the agent says about the cells it points at, with the way to the next ones.
    private var stepStrip: some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                if steps.count > 1 {
                    Text(AgentStrings.workStep(step: String(step + 1), total: String(steps.count)))
                        .font(.inter(.caption, weight: .medium))
                        .foregroundStyle(Tokens.Palette.agentInk)
                }
                Text(steps[step].label).font(.inter(.subheadline))
            }
            Spacer(minLength: Tokens.Spacing.s)
            if steps.count > 1 {
                stepButton("chevron.left", AgentStrings.workPrevious, "work-previous", to: step - 1)
                stepButton("chevron.right", AgentStrings.workNext, "work-next-step", to: step + 1)
            }
        }
        .padding(.horizontal, Tokens.Spacing.l)
        .padding(.vertical, Tokens.Spacing.s)
        .background(Tokens.Palette.agentSoft)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("work-step")
    }

    private func stepButton(_ symbol: String, _ label: String, _ identifier: String, to next: Int) -> some View {
        Button { step = next } label: {
            Image(systemName: symbol).frame(width: 44, height: 44)
        }
        .disabled(!steps.indices.contains(next))
        .accessibilityLabel(label)
        .accessibilityIdentifier(identifier)
    }

    private func askLine(_ say: @escaping (String) -> Void) -> some View {
        let text = question.trimmingCharacters(in: .whitespacesAndNewlines)
        return HStack(alignment: .bottom, spacing: Tokens.Spacing.s) {
            TextField(AgentStrings.workAskPlaceholder(name: name), text: $question, axis: .vertical)
                .lineLimit(1...4)
                .font(.inter(.body))
                .padding(.horizontal, Tokens.Spacing.m)
                .padding(.vertical, 10)
                .background(Tokens.Palette.muted, in: RoundedRectangle(cornerRadius: 16))
                .accessibilityIdentifier("work-ask")
            Button {
                say(place.map { AgentStrings.workAskAbout(cells: $0.range.name, name: name, question: text) } ?? text)
            } label: {
                Image(systemName: "arrow.up")
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(Tokens.Palette.primaryForeground)
                    .frame(width: 40, height: 40)
                    .background(Tokens.Palette.primary, in: Circle())
            }
            .disabled(text.isEmpty)
            .opacity(text.isEmpty ? 0.5 : 1)
            .accessibilityLabel(AgentStrings.commonSend)
            .accessibilityIdentifier("work-ask-send")
        }
        .padding(.horizontal, Tokens.Spacing.m)
        .padding(.vertical, Tokens.Spacing.s)
    }
}

private struct SheetGrid: View {
    let cells: SheetCells
    let place: CellPlace?

    private func width(_ column: Int) -> CGFloat { column == 0 ? firstColumnWidth : columnWidth }

    private func offset(_ column: Int) -> CGFloat { (0..<column).reduce(rowNumberWidth) { $0 + width($1) } }

    var body: some View {
        GeometryReader { screen in
            grid(across: screen.size.width)
        }
    }

    private func grid(across: CGFloat) -> some View {
        ScrollViewReader { proxy in
            ScrollView([.horizontal, .vertical]) {
                LazyVStack(alignment: .leading, spacing: 0, pinnedViews: .sectionHeaders) {
                    Section {
                        ForEach(Array(cells.rows.enumerated()), id: \.offset) { index, row in
                            line(cells.firstRow + index, row).id(cells.firstRow + index)
                        }
                        if cells.more {
                            Hint(AgentStrings.workMore).padding(Tokens.Spacing.l)
                        }
                    } header: {
                        columnNames
                    }
                }
                .frame(width: offset(cells.columns), alignment: .leading)
            }
            .onAppear { show(proxy, across: across) }
            .onChange(of: place) { _, _ in withAnimation { show(proxy, across: across) } }
            .onChange(of: cells) { _, _ in show(proxy, across: across) }
        }
        .accessibilityIdentifier("work-grid")
    }

    /// Brings the first cell the agent points at on screen, a little below the
    /// top and with the column before it beside the first one.
    private func show(_ proxy: ScrollViewProxy, across: CGFloat) {
        guard let range = place?.range, cells.holds(place) else { return }
        let hidden = offset(cells.columns) - across
        let start = CGFloat(max(range.firstColumn - 2, 0)) * columnWidth
        proxy.scrollTo(range.firstRow, anchor: UnitPoint(x: hidden > 0 ? min(start / hidden, 1) : 0, y: 0.25))
    }

    private var columnNames: some View {
        HStack(spacing: 0) {
            HStack(spacing: 0) {
                Color.clear.frame(width: rowNumberWidth, height: 1)
                Text(Work.columnName(0)).frame(width: firstColumnWidth)
            }
            .background(Tokens.Palette.muted)
            .stayingInView()
            ForEach(1..<max(cells.columns, 1), id: \.self) { column in
                Text(Work.columnName(column)).frame(width: width(column))
            }
        }
        .font(.inter(.caption2))
        .foregroundStyle(Tokens.Palette.mutedForeground)
        .padding(.vertical, 5)
        .background(Tokens.Palette.muted)
        .accessibilityHidden(true)
    }

    private func line(_ number: Int, _ row: [SheetCell]) -> some View {
        HStack(spacing: 0) {
            HStack(spacing: 0) {
                Text(String(number + 1))
                    .font(.inter(.caption2))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                    .frame(width: rowNumberWidth)
                if let first = row.first { text(first, number, 0) }
            }
            .background(Tokens.Palette.background)
            .stayingInView()
            ForEach(Array(row.enumerated().dropFirst()), id: \.offset) { column, cell in
                text(cell, number, column)
            }
        }
    }

    private func text(_ cell: SheetCell, _ number: Int, _ column: Int) -> some View {
        let pointed = place?.range.contains(row: number, column: column) == true
        return Text(cell.text)
            .font(.inter(.caption))
            .lineLimit(1)
            .padding(.horizontal, 8)
            .frame(width: width(column), alignment: cell.number ? .trailing : .leading)
            .frame(minHeight: 38)
            .background(pointed ? Tokens.Palette.agentSoft : .clear)
            .border(pointed ? Tokens.Palette.agent : Tokens.Palette.border, width: pointed ? 1.5 : 0.5)
            .accessibilityIdentifier(pointed ? "work-pointed" : "")
    }
}

private extension View {
    /// The first column names the rows, so it stays at the left while the others scroll under it.
    func stayingInView() -> some View {
        visualEffect { content, geometry in
            content.offset(x: max(0, -geometry.frame(in: .scrollView).minX))
        }
        .zIndex(1)
    }
}
