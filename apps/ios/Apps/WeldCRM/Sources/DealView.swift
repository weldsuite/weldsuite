import SwiftUI
import WeldCore
import WeldUI

// A deal: `ui/DealScreen.kt` in the Android app.

private enum DealConfirm {
    case won
    case lost
    case delete
}

private let tabDetails = "details"
private let tabActivity = "activity"

/// A deal (the Expo app's `app/deal/[id].tsx`): its value, status and stage
/// (tap the stage to move it), the details and activity tabs, the edit form,
/// won / lost / reopen, delete and "Log activity". `DealScreen(repository, id, name, nav)`.
struct DealView: View {
    let store: CRMStore
    let id: String
    let name: String?
    let nav: CRMNav

    @State private var loader = Loader<DealData>()
    @State private var members: [Member]?
    @State private var busy = false
    @State private var editing = false
    @State private var base: DealData?
    @State private var form: DealForm?
    @State private var customEdits: CustomFieldEdits?
    @State private var errors: [String: FieldError] = [:]
    @State private var tab = tabDetails
    @State private var picker: DealPicker?
    @State private var confirm: DealConfirm?

    var body: some View {
        Group {
            if let data = loader.data {
                content(data)
            } else {
                Group {
                    if loader.state.error != nil {
                        LoadErrorView(error: loader.state.error) { loader.retry() }
                    } else {
                        ProgressView()
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(Tokens.Palette.background)
                .navigationTitle(name ?? CRMStrings.dealsDeal)
                .navigationBarTitleDisplayMode(.inline)
            }
        }
        .loads(loader, store: store, id: AnyHashable(id)) {
            try await loadDealData(store, id: id)
        }
        .task {
            if members == nil { members = await workspaceMembers(store) }
        }
    }

    @ViewBuilder
    private func content(_ data: DealData) -> some View {
        let deal = data.deal
        let stage = data.pipeline?.stages.first { $0.id == (editing ? form?.stageId : deal.stageId) }
        Group {
            if editing, let formBinding = Binding($form), let customEdits {
                let editBase = base ?? data
                ScrollView {
                    VStack(alignment: .leading, spacing: 0) {
                        DealSummary(deal: deal, stage: stage, busy: busy, stageLocked: true) {}
                        DealEditForm(
                            store: store,
                            form: formBinding,
                            errors: errors,
                            stage: stage,
                            defs: editBase.defs,
                            storedCustom: editBase.deal.customFields,
                            customEdits: customEdits,
                            members: members,
                            onOpenPicker: { picker = $0 }
                        )
                        .padding(.horizontal, Tokens.Spacing.l)
                        BottomSpace()
                    }
                }
                .scrollDismissesKeyboard(.interactively)
                .background(Tokens.Palette.background)
            } else {
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 0, pinnedViews: [.sectionHeaders]) {
                        DealSummary(deal: deal, stage: stage, busy: busy, stageLocked: false) { picker = .stage }
                        Section {
                            panel(data)
                                .padding(.horizontal, Tokens.Spacing.l)
                                .padding(.vertical, Tokens.Spacing.m)
                        } header: {
                            ScrollTabs(tabs(data), active: tab) { tab = $0 }
                                .background(Tokens.Palette.background)
                        }
                    }
                    .padding(.bottom, 40)
                }
                .refreshable { await loader.refresh() }
                .background(Tokens.Palette.background)
            }
        }
        .navigationTitle(editing ? CRMStrings.dealsEditTitle : deal.name)
        .navigationBarTitleDisplayMode(.inline)
        .navigationBarBackButtonHidden(editing)
        .toolbar {
            if editing {
                ToolbarItemGroup(placement: .topBarTrailing) {
                    RecordHeaderActions(
                        editing: true,
                        saving: busy,
                        onCancel: { editing = false },
                        onSave: { handleSave(data) },
                        onEdit: { startEdit(data) },
                        onDelete: { confirm = .delete }
                    )
                }
            } else {
                ToolbarItem(placement: .primaryAction) {
                    Button {
                        picker = .actions
                    } label: {
                        Image(systemName: "ellipsis.circle")
                    }
                    .accessibilityLabel(CRMStrings.recordsActions)
                    .tagged("deal-actions")
                }
            }
        }
        .actionsDialog(deal.name, isPresented: actionsShown, actions: dealActions(data))
        .sheet(item: sheetPicker) { which in
            pickerSheet(which, data)
        }
        .confirmDialog(
            item: $confirm,
            title: { confirmTitle($0) },
            message: { $0 == .delete ? CRMStrings.dealsDeleteMessage(name: deal.name) : nil },
            confirm: confirmLabel(confirm),
            destructive: confirm == .delete
        ) { which in
            switch which {
            case .won: save(DealUpdate(status: "won"), done: CRMStrings.dealsWonToast)
            case .lost: save(DealUpdate(status: "lost"), done: CRMStrings.dealsLostToast)
            case .delete: remove()
            }
        }
    }

    private func tabs(_ data: DealData) -> [Choice] {
        let activityLabel = CRMStrings.recordsTabsActivity
        return [
            Choice(tabDetails, CRMStrings.recordsTabsDetails),
            Choice(tabActivity, data.activities.isEmpty ? activityLabel : "\(activityLabel) \(data.activities.count)"),
        ]
    }

    @ViewBuilder
    private func panel(_ data: DealData) -> some View {
        let deal = data.deal
        if tab == tabDetails {
            DealDetailsView(
                deal: deal,
                pipeline: data.pipeline,
                contactName: data.contactName,
                defs: data.defs,
                members: members,
                onOpenCompany: {
                    if let companyId = deal.companyId { nav.open(.company(id: companyId, name: deal.companyName)) }
                },
                onOpenContact: {
                    if let contactId = deal.primaryContactId { nav.open(.person(id: contactId, name: data.contactName)) }
                }
            )
        } else {
            DealActivityList(activities: data.activities) {
                let company = deal.companyId.map { RecordRef(kind: .company, id: $0, name: deal.companyName) }
                nav.open(.newActivity(record: company, opportunityId: deal.id))
            }
        }
    }

    // MARK: Pickers and dialogs

    /// The actions dialog shows while the picker is `.actions`.
    private var actionsShown: Binding<Bool> {
        Binding(
            get: { picker == .actions },
            set: { if !$0, picker == .actions { picker = nil } }
        )
    }

    /// The other pickers are sheets.
    private var sheetPicker: Binding<DealPicker?> {
        Binding(
            get: { picker == .actions ? nil : picker },
            set: { picker = $0 }
        )
    }

    private func dealActions(_ data: DealData) -> [SheetAction] {
        var actions = [SheetAction(CRMStrings.commonEdit, tag: "action-edit") { startEdit(data) }]
        if data.deal.status == "open" {
            actions.append(SheetAction(CRMStrings.dealsMarkWon, tag: "action-won") { confirm = .won })
            actions.append(SheetAction(CRMStrings.dealsMarkLost, tag: "action-lost") { confirm = .lost })
        } else {
            actions.append(SheetAction(CRMStrings.dealsReopen, tag: "action-reopen") {
                save(DealUpdate(status: "open"), done: CRMStrings.dealsReopenedToast)
            })
        }
        actions.append(SheetAction(CRMStrings.commonDelete, tag: "action-delete", destructive: true) { confirm = .delete })
        return actions
    }

    @ViewBuilder
    private func pickerSheet(_ which: DealPicker, _ data: DealData) -> some View {
        switch which {
        case .actions:
            EmptyView()
        case .stage:
            OptionSheet(
                CRMStrings.dealsStage,
                options: (data.pipeline?.stages ?? []).map { SheetOption(value: $0.id, label: $0.name, color: hexColor($0.color, fallback: defaultStageColor)) },
                selected: Set([editing ? form?.stageId : data.deal.stageId].compactMap { $0 })
            ) { stageId in
                moveStage(stageId, data)
            }
        case .currency:
            if let values = form {
                OptionSheet(
                    CRMStrings.dealsCurrency,
                    options: currencyChoices(values.currency).map { SheetOption(value: $0, label: $0) },
                    selected: [values.currency]
                ) { code in
                    picker = nil
                    if let code { form?.currency = code }
                }
            }
        case .chance:
            if let values = form {
                OptionSheet(
                    CRMStrings.dealsChance,
                    options: dealChances.map { SheetOption(value: String($0), label: percentLabel($0)) },
                    selected: Set([values.probability.map { String($0) }].compactMap { $0 })
                ) { value in
                    picker = nil
                    form?.probability = value.flatMap { Int($0) }
                }
            }
        case .owner:
            if let values = form {
                MemberPickerSheet(
                    store: store,
                    title: CRMStrings.recordsOwner,
                    selected: Set([values.ownerId].compactMap { $0 }),
                    multiple: false
                ) { ids in
                    form?.ownerId = ids.first
                }
            }
        case .contact:
            RecordPickerSheet(store: store, kind: .person) { picked in
                form?.contact = picked.ref
                picker = nil
            }
        }
    }

    /// The deal's own currency first, then the usual ones.
    private func currencyChoices(_ current: String) -> [String] {
        var seen = Set<String>()
        return ([current] + CRMLogic.dealCurrencies).filter { seen.insert($0).inserted }
    }

    private func confirmTitle(_ which: DealConfirm) -> String {
        switch which {
        case .won: return CRMStrings.dealsConfirmWon
        case .lost: return CRMStrings.dealsConfirmLost
        case .delete: return CRMStrings.dealsDeleteTitle
        }
    }

    private func confirmLabel(_ which: DealConfirm?) -> String {
        switch which {
        case .won: return CRMStrings.dealsMarkWon
        case .lost: return CRMStrings.dealsMarkLost
        case .delete, nil: return CRMStrings.commonDelete
        }
    }

    // MARK: Writes

    private func save(_ update: DealUpdate, done: String, after: @escaping () -> Void = {}) {
        busy = true
        Task {
            do {
                let saved = try await store.updateDeal(id, update)
                if var current = loader.data {
                    current.deal = saved
                    loader.set(current)
                }
                nav.notify(done)
                after()
            } catch {
                nav.notify(failureText(error, fallback: CRMStrings.dealsSaveFailed))
            }
            busy = false
        }
    }

    private func startEdit(_ data: DealData) {
        base = data
        form = formFromDeal(data.deal, contactName: data.contactName)
        errors = [:]
        customEdits = CustomFieldEdits(defs: data.defs ?? [], stored: data.deal.customFields)
        tab = tabDetails
        editing = true
    }

    private func handleSave(_ data: DealData) {
        guard let values = form else { return }
        let editBase = base ?? data
        let found = CRMLogic.validateDeal(name: values.name, value: values.amount)
        errors = found
        let defs = editBase.defs
        let custom = defs.flatMap { customEdits?.result(defs: $0, stored: editBase.deal.customFields) }
        if !found.isEmpty || (defs != nil && custom == nil) { return }
        save(dealFormUpdate(values, deal: data.deal, customFields: custom), done: CRMStrings.dealsSavedToast) {
            if var current = loader.data {
                current.contactName = values.contact?.name
                loader.set(current)
            }
            editing = false
        }
    }

    private func moveStage(_ stageId: String?, _ data: DealData) {
        picker = nil
        guard let stageId else { return }
        if editing {
            form?.stageId = stageId
            return
        }
        if stageId == data.deal.stageId { return }
        let stageName = data.pipeline?.stages.first { $0.id == stageId }?.name ?? ""
        save(DealUpdate(stageId: stageId), done: CRMStrings.dealsMovedToast(stage: stageName))
    }

    private func remove() {
        Task {
            do {
                try await store.deleteDeal(id)
                nav.notify(CRMStrings.dealsDeletedToast)
                nav.back()
            } catch {
                nav.notify(CRMStrings.dealsDeleteFailed)
            }
        }
    }
}
