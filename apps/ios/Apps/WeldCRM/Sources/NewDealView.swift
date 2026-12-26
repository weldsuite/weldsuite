import SwiftUI
import WeldCore
import WeldUI

// A new deal: `ui/NewDealScreen.kt` in the Android app.

/// The chances the new-deal form offers as chips.
private let newDealChances = [10, 25, 50, 75, 90, 100]

private enum NewDealPicker: Identifiable {
    case company
    case person
    case pipeline
    case stage
    case currency

    var id: Self { self }
}

private struct NewDealSetup: Equatable {
    let pipelines: [Pipeline]
    let currency: String
}

/// A new deal (the Expo app's `app/deal/new.tsx`), opened from the board
/// (pipeline, stage), a company or a person, which it starts with. Once made
/// it replaces itself with the deal. `NewDealScreen(repository, route, nav)`.
struct NewDealView: View {
    let store: CRMStore
    let route: NewDealRoute
    let nav: CRMNav

    @State private var setup = Loader<NewDealSetup>()
    @State private var pipelineId: String?
    @State private var stageId: String?
    @State private var company: RecordRef?
    @State private var person: RecordRef?
    @State private var name = ""
    @State private var value = ""
    /// Nil until someone picks one: the workspace's currency.
    @State private var chosenCurrency: String?
    @State private var chance: Int?
    @State private var closeDate: Day?
    @State private var notes = ""
    @State private var errors: [String: FieldError] = [:]
    @State private var submitting = false
    @State private var picker: NewDealPicker?
    @State private var settled = false

    init(store: CRMStore, route: NewDealRoute, nav: CRMNav) {
        self.store = store
        self.route = route
        self.nav = nav
        _pipelineId = State(initialValue: route.pipelineId)
        _stageId = State(initialValue: route.stageId)
        _company = State(initialValue: route.companyId.map { RecordRef(kind: .company, id: $0, name: route.companyName ?? "") })
        _person = State(initialValue: route.personId.map { RecordRef(kind: .person, id: $0, name: route.personName ?? "") })
    }

    private var pipelines: [Pipeline] { setup.data?.pipelines ?? [] }
    private var currency: String { chosenCurrency ?? setup.data?.currency ?? CRMLogic.defaultCurrency }
    private var pipeline: Pipeline? { pipelines.first { $0.id == pipelineId } }
    private var stage: PipelineStage? { pipeline?.stages.first { $0.id == stageId } }

    var body: some View {
        let nameLabel = CRMStrings.dealsDealName
        let companyLabel = CRMStrings.dealsCompany
        let stageLabel = CRMStrings.dealsStage
        let valueLabel = CRMStrings.dealsValue
        FormScreen(
            CRMStrings.dealsNewDeal,
            submitLabel: CRMStrings.dealsCreateDeal,
            submitting: submitting,
            submitTag: "deal-create",
            onSubmit: create
        ) {
            FormField(
                nameLabel,
                text: $name,
                placeholder: CRMStrings.dealsDealNamePlaceholder,
                required: true,
                error: errorText(errors["name"], field: nameLabel),
                tag: "deal-name"
            )
            SelectField(
                companyLabel,
                value: company?.name,
                placeholder: CRMStrings.dealsSelectCompany,
                required: true,
                error: errorText(errors["company"], field: companyLabel),
                tag: "deal-company-field"
            ) {
                picker = .company
            }
            SelectField(
                CRMStrings.dealsContact,
                value: person?.name,
                placeholder: CRMStrings.commonOptional,
                onClear: { person = nil },
                tag: "deal-contact-field"
            ) {
                picker = .person
            }
            if pipelines.count > 1 {
                SelectField(
                    CRMStrings.dealsPipeline,
                    value: pipeline?.name,
                    color: pipeline?.color.map { hexColor($0) },
                    tag: "deal-pipeline-field"
                ) {
                    picker = .pipeline
                }
            }
            SelectField(
                stageLabel,
                value: stage?.name,
                color: stage.map { hexColor($0.color, fallback: defaultStageColor) },
                required: true,
                error: errorText(errors["stage"], field: stageLabel),
                tag: "deal-stage-field"
            ) {
                picker = .stage
            }
            SplitLayout(fraction: 2.0 / 3.0, spacing: Tokens.Spacing.m) {
                FormField(
                    "\(valueLabel) (\(currencySymbol(currency)))",
                    text: $value,
                    placeholder: CRMStrings.dealsValuePlaceholder,
                    error: errorText(errors["value"], field: valueLabel),
                    keyboard: .decimalPad,
                    tag: "deal-amount"
                )
                SelectField(CRMStrings.dealsCurrency, value: currency, tag: "deal-currency") { picker = .currency }
            }
            VStack(alignment: .leading, spacing: 6) {
                FieldLabel(CRMStrings.dealsChance)
                ChipChoices(
                    newDealChances.map { Choice(String($0), percentLabel($0)) },
                    selected: chance.map { String($0) },
                    tagPrefix: "deal-chance"
                ) { key in
                    let picked = Int(key)
                    chance = chance == picked ? nil : picked
                }
            }
            .padding(.vertical, 6)
            DateField(CRMStrings.dealsClosingDate, value: closeDate, tag: "deal-close-date-field") { closeDate = $0 }
            FormField(
                CRMStrings.dealsNotes,
                text: $notes,
                placeholder: CRMStrings.dealsNotesPlaceholder,
                multiline: true,
                tag: "deal-notes"
            )
            BottomSpace()
        }
        .loads(setup, store: store, id: AnyHashable(route.pipelineId)) {
            async let currencyCall = store.workspaceCurrency()
            async let pipelinesCall = store.pipelines()
            return NewDealSetup(pipelines: try await pipelinesCall, currency: await currencyCall)
        }
        // The pipeline it was opened for (else the first) and a stage of it, once the pipelines are in.
        .onChange(of: setup.data, initial: true) { _, loaded in
            settle(loaded)
        }
        // As the Expo app: a failed read is a message; the form stays.
        .onChange(of: setup.state.error) { _, error in
            if error != nil, setup.data == nil { nav.notify(CRMStrings.dealsLoadFailed) }
        }
        .sheet(item: $picker) { which in
            pickerSheet(which)
        }
    }

    @ViewBuilder
    private func pickerSheet(_ which: NewDealPicker) -> some View {
        switch which {
        case .company:
            RecordPickerSheet(store: store, kind: .company) { picked in
                company = picked.ref
                picker = nil
            }
        case .person:
            RecordPickerSheet(store: store, kind: .person) { picked in
                person = picked.ref
                picker = nil
            }
        case .pipeline:
            OptionSheet(
                CRMStrings.dealsPipeline,
                options: pipelines.map { SheetOption(value: $0.id, label: $0.name, color: $0.color.map { hexColor($0) }) },
                selected: Set([pipelineId].compactMap { $0 })
            ) { id in
                picker = nil
                if let next = pipelines.first(where: { $0.id == id }) {
                    pipelineId = next.id
                    stageId = next.stages.first?.id
                }
            }
        case .stage:
            OptionSheet(
                CRMStrings.dealsStage,
                options: (pipeline?.stages ?? []).map { SheetOption(value: $0.id, label: $0.name, color: hexColor($0.color, fallback: defaultStageColor)) },
                selected: Set([stageId].compactMap { $0 })
            ) { id in
                picker = nil
                if let id { stageId = id }
            }
        case .currency:
            OptionSheet(
                CRMStrings.dealsCurrency,
                options: CRMLogic.dealCurrencies.map { SheetOption(value: $0, label: $0) },
                selected: [currency]
            ) { code in
                picker = nil
                if let code { chosenCurrency = code }
            }
        }
    }

    private func settle(_ loaded: NewDealSetup?) {
        guard let loaded, !settled else { return }
        settled = true
        guard let current = loaded.pipelines.first(where: { $0.id == route.pipelineId }) ?? loaded.pipelines.first else { return }
        pipelineId = current.id
        if let id = stageId, current.stages.contains(where: { $0.id == id }) { return }
        stageId = current.stages.first?.id
    }

    private func create() {
        var found = CRMLogic.validateDeal(name: name, value: value)
        if company == nil { found["company"] = .required }
        if stageId == nil { found["stage"] = .required }
        errors = found
        guard found.isEmpty, let target = company else { return }
        submitting = true
        let input = DealInput(
            name: name,
            companyId: target.id,
            amount: CRMLogic.parseAmountInput(value),
            currency: currency,
            stageId: stageId,
            probability: chance,
            // No date chosen means no close date, as on the web.
            closeDate: closeDate.map { CRMLogic.closeDateString($0) },
            notes: CRMLogic.optionalText(notes),
            pipelineId: pipelineId,
            primaryContactId: person?.id
        )
        let title = name.trimmed
        Task {
            do {
                let id = try await store.createDeal(input)
                nav.notify(CRMStrings.dealsCreatedToast)
                nav.replace(.deal(id: id, name: title))
            } catch {
                nav.notify(failureText(error, fallback: CRMStrings.dealsCreateFailed))
            }
            submitting = false
        }
    }
}
