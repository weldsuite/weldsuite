import SwiftUI
import WeldCore
import WeldUI

// Pieces of the deal screen (`ui/DealParts.kt` in the Android app, the Expo
// app's `components/deal-parts.tsx`): the form model and its save payload, the
// data it loads, and the summary, details, edit and activity views. The
// helpers at the end serve the other deal, list, note, sequence and activity
// screens too.

/// A stage without a colour of its own, as the board draws it.
let defaultStageColor = Color(argb: 0xFF6B_7280)

/// The chances a deal's edit form offers (the new-deal form starts at 10).
let dealChances = [0, 10, 25, 50, 75, 90, 100]

/// A deal with what its screen shows around it.
struct DealData: Sendable {
    var deal: Deal
    let pipeline: Pipeline?
    var contactName: String?
    /// The deal custom fields; nil when they couldn't be read (the section is left out).
    let defs: [CustomFieldDefinition]?
    let activities: [Activity]
}

/// The pipeline a deal is in: by its pipeline id, else the one that has its stage.
func pipelineOf(_ deal: Deal, pipelines: [Pipeline]) -> Pipeline? {
    pipelines.first { $0.id == deal.pipelineId } ?? pipelines.first { pipeline in pipeline.stages.contains { $0.id == deal.stageId } }
}

/// The deal with its pipeline, contact, custom fields and activity; only the deal itself must load.
@MainActor
func loadDealData(_ store: CRMStore, id: String) async throws -> DealData {
    async let dealCall = store.deal(id)
    async let pipelinesCall = try? store.pipelines()
    async let defsCall = try? store.customFields("opportunity")
    async let activitiesCall = try? store.activities(opportunityId: id, limit: 50).items
    let loaded = try await dealCall
    var contactName: String?
    if let contactId = loaded.primaryContactId {
        contactName = try? await store.person(contactId).name
    }
    let pipelines = await pipelinesCall ?? []
    return DealData(
        deal: loaded,
        pipeline: pipelineOf(loaded, pipelines: pipelines),
        contactName: contactName,
        defs: await defsCall,
        activities: await activitiesCall ?? []
    )
}

/// The deal edit form's values.
struct DealForm: Hashable {
    var name: String
    var amount: String
    var currency: String
    var stageId: String?
    var probability: Int?
    var closeDate: Day?
    var ownerId: String?
    var contact: RecordRef?
    var leadSource: String
    var type: String
    var nextStep: String
    var tags: [String]
    var description: String
}

/// A number as the amount field shows it: `1250.5`, `1000`.
private func amountInput(_ value: Double) -> String {
    value.formatted(.number.grouping(.never).precision(.fractionLength(0 ... 10)).locale(Locale(identifier: "en_US_POSIX")))
}

func formFromDeal(_ deal: Deal, contactName: String?) -> DealForm {
    let amount = CRMLogic.toNumber(deal.value)
    return DealForm(
        name: deal.name,
        amount: deal.value == nil || amount == 0 ? "" : amountInput(amount),
        currency: CRMLogic.resolveCurrency(deal.currency),
        stageId: deal.stageId,
        probability: deal.probability,
        closeDate: CRMLogic.dueDay(deal.expectedCloseDate),
        ownerId: deal.ownerId,
        contact: deal.primaryContactId.map { RecordRef(kind: .person, id: $0, name: contactName) },
        leadSource: deal.leadSource ?? "",
        type: deal.type ?? "",
        nextStep: deal.nextStep ?? "",
        tags: deal.tags,
        description: deal.description ?? ""
    )
}

/// The update for a saved form: the stage only when it changed, the custom fields as one merged map.
func dealFormUpdate(_ form: DealForm, deal: Deal, customFields: CustomFieldValues?) -> DealUpdate {
    DealUpdate(
        name: form.name,
        amount: CRMLogic.parseAmountInput(form.amount) ?? 0,
        currency: form.currency,
        stageId: form.stageId.flatMap { $0 != deal.stageId ? $0 : nil },
        probability: form.probability,
        closeDate: Change(form.closeDate.map { CRMLogic.dueDateString($0) }),
        description: form.description,
        ownerId: form.ownerId,
        leadSource: form.leadSource,
        type: form.type,
        nextStep: form.nextStep,
        tags: form.tags,
        customFields: customFields,
        primaryContactId: form.contact?.id
    )
}

/// The pickers the deal screen opens: the actions as a confirmation dialog, the rest as sheets.
enum DealPicker: Identifiable {
    case actions
    case stage
    case currency
    case chance
    case owner
    case contact

    var id: Self { self }
}

/// A day of the deal (its closing date, when it was made) as the phone writes it; nil without one.
func dealDay(_ value: String?) -> String? {
    CRMLogic.dueDay(value).map(dayText)
}

/// The value, status and stage at the top of the deal screen.
struct DealSummary: View {
    let deal: Deal
    let stage: PipelineStage?
    let busy: Bool
    let stageLocked: Bool
    let onStageClick: () -> Void

    var body: some View {
        let amount = CRMLogic.toNumber(deal.value)
        let value = deal.value != nil && amount > 0
            ? formatMoney(amount, currency: deal.currency ?? CRMLogic.defaultCurrency)
            : CRMStrings.commonDash
        VStack(alignment: .leading, spacing: 10) {
            Text(value)
                .font(.inter(.title, weight: .bold))
                .foregroundStyle(Tokens.Palette.foreground)
                .tagged("deal-value")
            HStack(spacing: Tokens.Spacing.s) {
                Pill(dealStatusLabel(deal.status), color: dealStatusColor(deal.status))
                    .tagged("deal-status")
                if let stage {
                    Button(action: onStageClick) {
                        HStack(spacing: 6) {
                            Dot(color: hexColor(stage.color, fallback: defaultStageColor))
                            Text(stage.name)
                                .font(.inter(.caption, weight: .semibold))
                                .foregroundStyle(Tokens.Palette.foreground)
                                .lineLimit(1)
                        }
                        .padding(.horizontal, 10)
                        .padding(.vertical, 4)
                        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Tokens.Palette.border, lineWidth: 1))
                        .contentShape(RoundedRectangle(cornerRadius: 12))
                    }
                    .buttonStyle(.plain)
                    .disabled(busy || stageLocked)
                    .accessibilityLabel("\(CRMStrings.dealsStage): \(stage.name)")
                    .tagged("deal-stage")
                }
                if busy {
                    ProgressView()
                        .controlSize(.small)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, Tokens.Spacing.l)
        .padding(.vertical, 20)
    }
}

/// A group's title inside a record's panel.
struct PanelTitle: View {
    let text: String

    init(_ text: String) {
        self.text = text
    }

    var body: some View {
        Text(text)
            .font(.inter(.subheadline, weight: .semibold))
            .foregroundStyle(Tokens.Palette.foreground)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.top, 20)
            .padding(.bottom, Tokens.Spacing.xs)
            .accessibilityAddTraits(.isHeader)
    }
}

/// The deal's fields, read-only; the company and contact open their records.
struct DealDetailsView: View {
    let deal: Deal
    let pipeline: Pipeline?
    let contactName: String?
    let defs: [CustomFieldDefinition]?
    let members: [Member]?
    let onOpenCompany: () -> Void
    let onOpenContact: () -> Void

    private func memberName(_ userId: String?) -> String? {
        guard let userId else { return nil }
        return members?.first { $0.userId == userId }?.name
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            DetailRow(CRMStrings.dealsCompany, value: deal.companyName, tag: "deal-company", onClick: deal.companyId != nil ? onOpenCompany : nil)
            DetailRow(CRMStrings.dealsContact, value: contactName, tag: "deal-contact", onClick: deal.primaryContactId != nil ? onOpenContact : nil)
            DetailRow(CRMStrings.dealsPipeline, value: pipeline?.name, tag: "deal-pipeline")
            DetailRow(CRMStrings.dealsChance, value: deal.probability.map(percentLabel), tag: "deal-chance")
            DetailRow(CRMStrings.dealsClosingDate, value: dealDay(deal.expectedCloseDate), tag: "deal-close-date")
            if deal.status != "open" {
                DetailRow(CRMStrings.dealsActualCloseDate, value: dealDay(deal.actualCloseDate), tag: "deal-closed-on")
            }
            DetailRow(CRMStrings.recordsOwner, value: memberName(deal.ownerId), tag: "deal-owner")
            DetailRow(CRMStrings.dealsLeadSource, value: deal.leadSource, tag: "deal-lead-source")
            DetailRow(CRMStrings.dealsType, value: deal.type, tag: "deal-type")
            DetailRow(CRMStrings.dealsNextStep, value: deal.nextStep, tag: "deal-next-step")
            DetailRow(CRMStrings.recordsTags, value: deal.tags.joined(separator: ", "), tag: "deal-tags")
            if let description = deal.description, !description.isEmpty {
                PanelTitle(CRMStrings.dealsDescription)
                Text(description)
                    .font(.inter(.callout))
                    .foregroundStyle(Tokens.Palette.foreground)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .tagged("deal-description")
            }
            if let defs, !defs.isEmpty {
                PanelTitle(CRMStrings.recordsCustomFields)
                CustomFieldsView(defs: defs, values: deal.customFields, members: members)
            }
            Color.clear.frame(height: 20)
            DetailRow(CRMStrings.companyCreated, value: dealDay(deal.createdAt), tag: "deal-created")
            DetailRow(CRMStrings.companyLastUpdated, value: dealDay(deal.updatedAt), tag: "deal-updated")
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// The deal's edit form; the pickers it opens live on the screen.
struct DealEditForm: View {
    let store: CRMStore
    @Binding var form: DealForm
    let errors: [String: FieldError]
    let stage: PipelineStage?
    let defs: [CustomFieldDefinition]?
    let storedCustom: CustomFieldValues
    let customEdits: CustomFieldEdits
    let members: [Member]?
    let onOpenPicker: (DealPicker) -> Void

    private var ownerName: String? {
        guard let ownerId = form.ownerId else { return nil }
        return members?.first { $0.userId == ownerId }?.name
    }

    var body: some View {
        let nameLabel = CRMStrings.dealsDealName
        let valueLabel = CRMStrings.dealsValue
        VStack(alignment: .leading, spacing: 0) {
            FormField(nameLabel, text: $form.name, required: true, error: errorText(errors["name"], field: nameLabel), tag: "deal-name")
            SplitLayout(fraction: 2.0 / 3.0, spacing: Tokens.Spacing.m) {
                FormField(valueLabel, text: $form.amount, error: errorText(errors["value"], field: valueLabel), keyboard: .decimalPad, tag: "deal-amount")
                SelectField(CRMStrings.dealsCurrency, value: form.currency, tag: "deal-currency") { onOpenPicker(.currency) }
            }
            SelectField(
                CRMStrings.dealsStage,
                value: stage?.name,
                color: stage.map { hexColor($0.color, fallback: defaultStageColor) },
                tag: "deal-stage-field"
            ) {
                onOpenPicker(.stage)
            }
            SelectField(
                CRMStrings.dealsChance,
                value: form.probability.map(percentLabel),
                onClear: { form.probability = nil },
                tag: "deal-chance-field"
            ) {
                onOpenPicker(.chance)
            }
            DateField(CRMStrings.dealsClosingDate, value: form.closeDate, tag: "deal-close-date-field") { form.closeDate = $0 }
            SelectField(CRMStrings.recordsOwner, value: ownerName, tag: "deal-owner-field") { onOpenPicker(.owner) }
            SelectField(CRMStrings.dealsContact, value: form.contact?.name, placeholder: CRMStrings.commonOptional, tag: "deal-contact-field") {
                onOpenPicker(.contact)
            }
            FormField(CRMStrings.dealsLeadSource, text: $form.leadSource, tag: "deal-lead-source-field")
            FormField(CRMStrings.dealsType, text: $form.type, tag: "deal-type-field")
            FormField(CRMStrings.dealsNextStep, text: $form.nextStep, tag: "deal-next-step-field")
            TagInput(CRMStrings.recordsTags, tags: $form.tags, placeholder: CRMStrings.recordsTagsPlaceholder)
            FormField(CRMStrings.dealsDescription, text: $form.description, multiline: true, tag: "deal-description-field")
            if let defs, !defs.isEmpty {
                PanelTitle(CRMStrings.recordsCustomFields)
                CustomFieldsEdit(store: store, defs: defs, stored: storedCustom, edits: customEdits, members: members)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// The deal's activity: "Log activity" first, then what was logged, the newest first.
struct DealActivityList: View {
    let activities: [Activity]
    let onLog: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button(action: onLog) {
                Text(CRMStrings.activityTitle)
                    .font(.inter(.subheadline, weight: .medium))
                    .frame(maxWidth: .infinity, minHeight: 30)
            }
            .buttonStyle(.bordered)
            .tagged("deal-log-activity")
            .padding(.bottom, Tokens.Spacing.s)
            if activities.isEmpty {
                Text(CRMStrings.recordsNoActivity)
                    .font(.inter(.subheadline))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                    .padding(.vertical, Tokens.Spacing.l)
            }
            ForEach(activities) { item in
                VStack(alignment: .leading, spacing: 2) {
                    Text("\(activityTypeLabel(item.type)) · \(item.subject)")
                        .font(.inter(.callout, weight: .medium))
                        .foregroundStyle(Tokens.Palette.foreground)
                    Text(timestampText(item.createdAt))
                        .font(.inter(.caption))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                    let text = CRMLogic.htmlToText(item.description)
                    if !text.isEmpty {
                        Text(text)
                            .font(.inter(.caption))
                            .foregroundStyle(Tokens.Palette.foreground)
                            .lineLimit(3)
                            .padding(.top, Tokens.Spacing.xs)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.vertical, Tokens.Spacing.m)
                .accessibilityElement(children: .combine)
                .tagged("deal-activity-row")
                Rectangle()
                    .fill(Tokens.Palette.border)
                    .frame(height: 1)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

// MARK: - Helpers shared by the deal, list, note, sequence and activity screens

/// The server's own message for a refused call (it names the reason, as the Expo app shows it), else `fallback`.
func failureText(_ error: Error, fallback: String) -> String {
    CRMFailure.from(error).text(fallback: fallback)
}

/// A whole percentage in the phone's locale (`50%`, `50 %`).
func percentLabel(_ value: Int) -> String {
    (Double(value) / 100).formatted(.percent.precision(.fractionLength(0)))
}

/// The workspace's members (for owner and author names): the ones read before,
/// else one read; nil when they can't be read. A screen keeps them in `@State`
/// and fills it from `.task` (`rememberWorkspaceMembers` on Android).
@MainActor
func workspaceMembers(_ store: CRMStore) async -> [Member]? {
    if let cached = store.cachedMembers() { return cached }
    return try? await store.members()
}

/// One choice of a few, as chips that wrap (inside a form's padding); tags
/// `<tagPrefix>-<key>`.
struct ChipChoices: View {
    let options: [Choice]
    let selected: String?
    let tagPrefix: String
    let onSelect: (String) -> Void

    init(_ options: [Choice], selected: String?, tagPrefix: String, onSelect: @escaping (String) -> Void) {
        self.options = options
        self.selected = selected
        self.tagPrefix = tagPrefix
        self.onSelect = onSelect
    }

    var body: some View {
        WrapLayout(spacing: Tokens.Spacing.s) {
            ForEach(options) { option in
                let on = option.key == selected
                Button {
                    onSelect(option.key)
                } label: {
                    Text(option.label)
                        .font(.inter(.subheadline, weight: .medium))
                        .foregroundStyle(on ? Tokens.Palette.foreground : Tokens.Palette.mutedForeground)
                        .padding(.horizontal, Tokens.Spacing.m)
                        .padding(.vertical, 6)
                        .background(on ? Tokens.Palette.accent : Tokens.Palette.background, in: RoundedRectangle(cornerRadius: Tokens.Radius.medium))
                        .overlay(
                            RoundedRectangle(cornerRadius: Tokens.Radius.medium)
                                .strokeBorder(on ? Tokens.Palette.input : Tokens.Palette.border, lineWidth: 1)
                        )
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(on ? .isSelected : [])
                .tagged("\(tagPrefix)-\(option.key)")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// A list row with a third line: a title, a muted line under it, a small meta
/// line (red for an error) and something on the right (kept outside the row's
/// tap, so a button there stays its own). `actions` (Android's long-press
/// menu) become swipe actions and a context menu. A row of a `List`.
struct MetaRow<Leading: View, Trailing: View>: View {
    let title: String
    var subtitle: String?
    var meta: String?
    var metaColor: Color?
    var tag: String?
    var actions: [SheetAction] = []
    var onClick: (() -> Void)?
    @ViewBuilder var leading: () -> Leading
    @ViewBuilder var trailing: () -> Trailing

    init(
        _ title: String,
        subtitle: String? = nil,
        meta: String? = nil,
        metaColor: Color? = nil,
        tag: String? = nil,
        actions: [SheetAction] = [],
        onClick: (() -> Void)? = nil,
        @ViewBuilder leading: @escaping () -> Leading,
        @ViewBuilder trailing: @escaping () -> Trailing
    ) {
        self.title = title
        self.subtitle = subtitle
        self.meta = meta
        self.metaColor = metaColor
        self.tag = tag
        self.actions = actions
        self.onClick = onClick
        self.leading = leading
        self.trailing = trailing
    }

    var body: some View {
        HStack(spacing: Tokens.Spacing.m) {
            Group {
                if let onClick {
                    Button(action: onClick) { main }
                        .buttonStyle(.plain)
                } else {
                    main
                }
            }
            .accessibilityElement(children: .combine)
            .accessibilityLabel([title, subtitle, meta].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", "))
            .tagged(tag)
            trailing()
        }
        .crmRow()
        .modifier(MetaRowActions(actions: actions))
    }

    private var main: some View {
        HStack(spacing: Tokens.Spacing.m) {
            leading()
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.inter(.subheadline, weight: .semibold))
                    .foregroundStyle(Tokens.Palette.foreground)
                    .lineLimit(1)
                if let subtitle, !subtitle.isEmpty {
                    Text(subtitle)
                        .font(.inter(.caption))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                        .lineLimit(2)
                }
                if let meta, !meta.isEmpty {
                    Text(meta)
                        .font(.inter(.caption2, weight: .medium))
                        .foregroundStyle(metaColor ?? Tokens.Palette.mutedForeground)
                        .lineLimit(2)
                }
            }
            Spacer(minLength: 0)
        }
        .contentShape(Rectangle())
    }
}

extension MetaRow where Leading == EmptyView {
    init(
        _ title: String,
        subtitle: String? = nil,
        meta: String? = nil,
        metaColor: Color? = nil,
        tag: String? = nil,
        actions: [SheetAction] = [],
        onClick: (() -> Void)? = nil,
        @ViewBuilder trailing: @escaping () -> Trailing
    ) {
        self.init(
            title,
            subtitle: subtitle,
            meta: meta,
            metaColor: metaColor,
            tag: tag,
            actions: actions,
            onClick: onClick,
            leading: { EmptyView() },
            trailing: trailing
        )
    }
}

/// A `MetaRow`'s menu: trailing swipe actions (a destructive one tinted red,
/// without the destructive role, which would slide the row away before its
/// confirmation) and the same as a context menu, as `RecordRow` has.
private struct MetaRowActions: ViewModifier {
    let actions: [SheetAction]

    func body(content: Content) -> some View {
        if actions.isEmpty {
            content
        } else {
            content
                .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                    ForEach(actions.reversed()) { action in
                        Button(action: action.onClick) {
                            if let image = action.systemImage {
                                Label(action.label, systemImage: image)
                            } else {
                                Text(action.label)
                            }
                        }
                        .tint(action.destructive ? Tokens.Status.danger : Tokens.Palette.mutedForeground)
                        .tagged(action.tag)
                    }
                }
                .contextMenu {
                    ForEach(actions) { action in
                        Button(role: action.destructive ? .destructive : nil, action: action.onClick) {
                            if let image = action.systemImage {
                                Label(action.label, systemImage: image)
                            } else {
                                Text(action.label)
                            }
                        }
                        .tagged(action.tag)
                    }
                }
        }
    }
}
