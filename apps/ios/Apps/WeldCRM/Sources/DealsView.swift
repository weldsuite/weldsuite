import SwiftUI
import WeldCore
import WeldUI

// The deals board: `ui/DealsScreen.kt` in the Android app.

/// Deals are read 100 at a time; this caps a board at 1,000 of them.
private let maxDealPages = 10

/// The board's muted icon colour, as the Expo app's cards.
private let cardIconColor = Color(argb: 0xFF9C_A3AF)

/// What the board shows: the pipelines, the one on display, its deals and the workspace currency.
private struct DealBoard {
    let pipelines: [Pipeline]
    let pipeline: Pipeline?
    var deals: [Deal]
    let currency: String
}

@MainActor
private func loadBoard(_ store: CRMStore, selected: String?) async throws -> DealBoard {
    async let pipelinesCall = store.pipelines()
    async let currencyCall = store.workspaceCurrency()
    let all = try await pipelinesCall
    let current = all.first { $0.id == selected } ?? all.first
    var deals: [Deal] = []
    if let current {
        var cursor: String?
        for _ in 0 ..< maxDealPages {
            let page = try await store.deals(cursor: cursor, limit: 100, pipelineId: current.id)
            deals += page.items
            cursor = page.cursor
            if !page.hasMore || cursor == nil { break }
        }
    }
    return DealBoard(pipelines: all, pipeline: current, deals: deals, currency: await currencyCall)
}

/// The deal moved to another stage, for the board to show before the server answers.
private func moving(_ deal: Deal, to stageId: String) -> Deal {
    Deal(
        id: deal.id,
        name: deal.name,
        value: deal.value,
        currency: deal.currency,
        stageId: stageId,
        pipelineId: deal.pipelineId,
        status: deal.status,
        companyId: deal.companyId,
        companyName: deal.companyName,
        primaryContactId: deal.primaryContactId,
        expectedCloseDate: deal.expectedCloseDate,
        actualCloseDate: deal.actualCloseDate,
        probability: deal.probability,
        description: deal.description,
        ownerId: deal.ownerId,
        leadSource: deal.leadSource,
        type: deal.type,
        nextStep: deal.nextStep,
        tags: deal.tags,
        customFields: deal.customFields,
        createdAt: deal.createdAt,
        updatedAt: deal.updatedAt
    )
}

/// The deals board (the Expo app's `app/deals/index.tsx`): a pipeline picker,
/// a column per stage with its total in the workspace currency, a search over
/// the deals, a card dragged onto another stage's column moves the deal there
/// (as on the platform's board; a long press also offers the stages), "Add
/// deal" per stage and a new deal from the bar's +. `create` (Home's "New deal") starts
/// a deal in the first stage once. `DealsScreen(repository, create, nav)`.
struct DealsView: View {
    let store: CRMStore
    let create: Bool
    let nav: CRMNav
    /// The tab's search screen: the search field in the header.
    var searching = false

    @State private var selected: String?
    @State private var search = ""
    @State private var createHandled = false
    @State private var loader = Loader<DealBoard>()

    var body: some View {
        let board = loader.data
        let pipeline = board?.pipeline
        VStack(spacing: 0) {
            content(board)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(Tokens.Palette.background)
        .navigationTitle(CRMStrings.dealsTitle)
        .navigationBarTitleDisplayMode(.inline)
        .crmSubtitle(pipeline?.name)
        .crmHeader(
            tab: .deals,
            searching: searching,
            query: $search,
            placeholder: CRMStrings.dealsSearchPlaceholder,
            nav: nav,
            add: pipeline.map { pipeline in
                CRMHeaderAdd(label: CRMStrings.dealsNewDeal, tag: "deal-new") { startCreate(pipeline.stages.first?.id) }
            }
        ) {
            // The pipeline on display.
            if let board, !board.pipelines.isEmpty {
                ForEach(board.pipelines) { option in
                    FilterOption(title: option.name, selected: option.id == pipeline?.id) {
                        if option.id != pipeline?.id { selected = option.id }
                    }
                    .tagged("deals-pipeline")
                }
            }
        }
        .loads(loader, store: store, id: AnyHashable(selected)) {
            try await loadBoard(store, selected: selected)
        }
        // Home's "New deal" lands here with create: start in the first stage, once.
        .onChange(of: loader.data != nil || loader.state.error != nil, initial: true) { _, _ in
            handleCreate()
        }
    }

    @ViewBuilder
    private func content(_ board: DealBoard?) -> some View {
        if let board {
            if let pipeline = board.pipeline {
                let shown = filtered(board.deals)
                ScrollView(.horizontal) {
                    LazyHStack(alignment: .top, spacing: 0) {
                        ForEach(pipeline.stages) { stage in
                            StageColumn(
                                stage: stage,
                                deals: shown.filter { $0.stageId == stage.id },
                                currency: board.currency,
                                stages: pipeline.stages,
                                onOpen: { nav.open(.deal(id: $0.id, name: $0.name)) },
                                onMove: { deal, stageId in moveDeal(deal, to: stageId) },
                                onDrop: { id in
                                    guard let deal = board.deals.first(where: { $0.id == id }) else { return false }
                                    moveDeal(deal, to: stage.id)
                                    return true
                                },
                                onAdd: { startCreate(stage.id) },
                                onRefresh: { await loader.refresh() }
                            )
                        }
                    }
                    .padding(.vertical, Tokens.Spacing.m)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                ScrollView {
                    Text(CRMStrings.dealsNoPipeline)
                        .font(.inter(.callout))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                        .multilineTextAlignment(.center)
                        .frame(maxWidth: .infinity)
                        .padding(32)
                        .tagged("deals-no-pipeline")
                }
                .refreshable { await loader.refresh() }
            }
        } else if loader.state.error != nil {
            LoadErrorView(error: loader.state.error) { loader.retry() }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else {
            ProgressView()
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    /// The deals whose name or company has the search in it.
    private func filtered(_ deals: [Deal]) -> [Deal] {
        let term = search.trimmed.lowercased()
        guard !term.isEmpty else { return deals }
        return deals.filter { $0.name.lowercased().contains(term) || ($0.companyName ?? "").lowercased().contains(term) }
    }

    private func startCreate(_ stageId: String?) {
        guard let current = loader.data?.pipeline else { return }
        nav.open(.newDeal(NewDealRoute(pipelineId: current.id, stageId: stageId)))
    }

    private func handleCreate() {
        guard create, !createHandled else { return }
        let board = loader.data
        guard board != nil || loader.state.error != nil else { return }
        createHandled = true
        if let pipeline = board?.pipeline {
            startCreate(pipeline.stages.first?.id)
        } else {
            nav.notify(CRMStrings.dealsNoPipeline)
        }
    }

    private func moveDeal(_ deal: Deal, to stageId: String) {
        guard let before = loader.data, stageId != deal.stageId else { return }
        // Optimistic: the card goes to the end of its new column, and back if the server refuses.
        var shown = before
        shown.deals = before.deals.filter { $0.id != deal.id } + [moving(deal, to: stageId)]
        loader.set(shown)
        let stageName = before.pipeline?.stages.first { $0.id == stageId }?.name ?? ""
        Task {
            do {
                let saved = try await store.updateDeal(deal.id, DealUpdate(stageId: stageId))
                if var current = loader.data {
                    current.deals = current.deals.map { $0.id == saved.id ? saved : $0 }
                    loader.set(current)
                }
                nav.notify(CRMStrings.dealsMovedToast(stage: stageName))
            } catch {
                // Only this deal goes back: other moves and reloads since stay.
                if var current = loader.data {
                    current.deals = current.deals.map { $0.id == deal.id ? deal : $0 }
                    loader.set(current)
                }
                nav.notify(failureText(error, fallback: CRMStrings.dealsMoveFailed))
            }
        }
    }
}

/// One stage: its name, total and count, its deals as cards and "Add deal".
/// A card dropped on it moves there (`onDrop` gets the deal's id); while one
/// is held over it, the column lights up as the platform's board does.
private struct StageColumn: View {
    let stage: PipelineStage
    let deals: [Deal]
    let currency: String
    let stages: [PipelineStage]
    let onOpen: (Deal) -> Void
    let onMove: (Deal, String) -> Void
    let onDrop: (String) -> Bool
    let onAdd: () -> Void
    let onRefresh: @MainActor () async -> Void

    @State private var targeted = false

    var body: some View {
        let sum = CRMLogic.sumInCurrency(deals, currency: currency).total
        let total = sum > 0 ? formatMoney(sum, currency: currency, compact: true) : nil
        let addLabel = CRMStrings.dealsAddDeal
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: Tokens.Spacing.s) {
                Dot(color: hexColor(stage.color, fallback: defaultStageColor), size: 10)
                Text(stage.name)
                    .font(.inter(.subheadline, weight: .medium))
                    .foregroundStyle(Tokens.Palette.foreground)
                    .lineLimit(1)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Text([total, "\(deals.count)"].compactMap { $0 }.joined(separator: " · "))
                    .font(.inter(.caption, weight: .medium))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                    .tagged("deal-column-total")
            }
            .padding(.horizontal, Tokens.Spacing.xs)
            .padding(.bottom, Tokens.Spacing.m)
            ScrollView {
                LazyVStack(spacing: Tokens.Spacing.s) {
                    ForEach(deals) { deal in
                        DealCard(deal: deal, currency: currency, stages: stages, onClick: { onOpen(deal) }, onMove: { onMove(deal, $0) })
                    }
                    Button(action: onAdd) {
                        HStack(spacing: 6) {
                            LucideIcon("lucide-plus")
                                .font(.system(size: 15, weight: .medium))
                            Text(addLabel)
                                .font(.inter(.subheadline, weight: .medium))
                        }
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 10)
                        .overlay(RoundedRectangle(cornerRadius: Tokens.Radius.medium).strokeBorder(Tokens.Palette.border, lineWidth: 1))
                        .contentShape(RoundedRectangle(cornerRadius: Tokens.Radius.medium))
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("\(addLabel): \(stage.name)")
                    .tagged("deal-add")
                }
                .padding(.bottom, Tokens.Spacing.xl)
            }
            .refreshable { await onRefresh() }
        }
        .padding(.top, Tokens.Spacing.s)
        .padding(.horizontal, Tokens.Spacing.s)
        .frame(maxHeight: .infinity, alignment: .top)
        .background(
            RoundedRectangle(cornerRadius: Tokens.Radius.xlarge, style: .continuous)
                .fill(targeted ? Tokens.Status.info.opacity(0.08) : Color.clear)
        )
        .overlay(
            RoundedRectangle(cornerRadius: Tokens.Radius.xlarge, style: .continuous)
                .strokeBorder(targeted ? Tokens.Status.info.opacity(0.45) : Color.clear, lineWidth: 1.5)
        )
        .animation(.snappy(duration: 0.15), value: targeted)
        .dropDestination(for: String.self) { ids, _ in
            guard let id = ids.first else { return false }
            return onDrop(id)
        } isTargeted: { over in
            targeted = over
        }
        .padding(.horizontal, Tokens.Spacing.xs)
        .frame(width: 280)
        .accessibilityElement(children: .contain)
        .tagged("deal-column")
    }
}

/// A deal on the board: its name, company, value and closing date. Held
/// down, it lifts and can be dragged onto another stage's column; let go
/// without moving, it offers the stages to move it to (rows tagged
/// `option-<stage id>`, as the Android sheet's).
private struct DealCard: View {
    let deal: Deal
    let currency: String
    let stages: [PipelineStage]
    let onClick: () -> Void
    let onMove: (String) -> Void

    var body: some View {
        Button(action: onClick) {
            DealCardFace(deal: deal, currency: currency)
        }
        .buttonStyle(.plain)
        // The deal's id is what travels: the column it lands on moves it.
        .draggable(deal.id) {
            DealCardFace(deal: deal, currency: currency)
                .frame(width: 256)
        }
        .contextMenu {
            Section(CRMStrings.dealsMoveTo(name: deal.name)) {
                ForEach(stages) { stage in
                    Button {
                        onMove(stage.id)
                    } label: {
                        if stage.id == deal.stageId {
                            Label(stage.name, image: "lucide-check")
                        } else {
                            Text(stage.name)
                        }
                    }
                    .tagged("option-\(stage.id)")
                }
            }
        }
        .accessibilityLabel(deal.name)
        .accessibilityHint(CRMStrings.dealsLongPressHint)
        .tagged("deal-card")
    }
}

/// What a card shows: the deal's name, company, value and closing date.
private struct DealCardFace: View {
    let deal: Deal
    let currency: String

    var body: some View {
        let amount = CRMLogic.toNumber(deal.value)
        VStack(alignment: .leading, spacing: 10) {
            CardLine(icon: "lucide-file-text", text: deal.name, color: Tokens.Palette.foreground, weight: .medium)
            if let company = deal.companyName, !company.isEmpty {
                CardLine(icon: "lucide-building", text: company, color: Tokens.Palette.mutedForeground)
            }
            if amount != 0 {
                CardLine(icon: "lucide-dollar-sign", text: formatMoney(amount, currency: deal.currency ?? currency), color: Tokens.Palette.foreground)
            } else {
                CardLine(icon: "lucide-dollar-sign", text: CRMStrings.dealsSetValue, color: cardIconColor)
            }
            CardLine(icon: "lucide-calendar", text: dealDay(deal.expectedCloseDate) ?? CRMStrings.dealsNoDate, color: Tokens.Palette.foreground)
        }
        .padding(Tokens.Spacing.m)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Tokens.Palette.background, in: RoundedRectangle(cornerRadius: Tokens.Radius.medium))
        .overlay(RoundedRectangle(cornerRadius: Tokens.Radius.medium).strokeBorder(Tokens.Palette.border, lineWidth: 1))
        .contentShape(RoundedRectangle(cornerRadius: Tokens.Radius.medium))
    }
}

private struct CardLine: View {
    let icon: String
    let text: String
    let color: Color
    var weight: Font.Weight?

    var body: some View {
        HStack(spacing: Tokens.Spacing.s) {
            LucideIcon(icon)
                .font(.system(size: 14))
                .foregroundStyle(cardIconColor)
                .frame(width: 16, height: 16)
                .accessibilityHidden(true)
            Text(text)
                .font(.inter(.subheadline, weight: weight))
                .foregroundStyle(color)
                .lineLimit(1)
        }
    }
}
