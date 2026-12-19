import SwiftUI
import WeldCore
import WeldUI

/// A record another app keeps, opened from a row of a contact's tabs, as
/// the platform's object panel shows it: what it is and its title, a deal's
/// value, the Details rows (the contact page's own), then any long text.
/// A task opens WeldCRM's task sheet instead (`TaskViews.swift`).
/// WeldCRM's records open in WeldCRM from the bar; a call can be returned.
struct LinkedRecordView: View {
    let store: MeetStore
    let record: LinkedRecord

    var body: some View {
        switch record {
        case let .activity(id): ActivityPage(store: store, id: id)
        case let .deal(id): DealPage(store: store, id: id)
        case let .call(id): CallPage(store: store, id: id)
        case let .company(id): CompanyPage(store: store, id: id)
        case let .change(entry): ChangePage(store: store, entry: entry)
        }
    }
}

// MARK: - Activity and note

private struct ActivityPage: View {
    let store: MeetStore
    let id: String

    var body: some View {
        RecordLoader(store: store) {
            try await store.activity(id)
        } content: { activity, members in
            let note = activity.type == "note"
            RecordPage(
                title: activity.subject,
                subtitle: joined(RecordLabels.activityType(activity.type), activity.createdAt.map { WeldDate.short($0) }),
                tag: note ? "note-screen" : "activity-screen"
            ) {
                RecordTile(icon: RecordLabels.activityIcon(activity.type))
            } summary: {
                // A note is its text: it comes first, as in WeldCRM.
                if note, let text = activity.description {
                    RecordText(text: text).padding(.bottom, Tokens.Spacing.m)
                }
            } rows: {
                PropertyRow(icon: "lucide-bookmark", label: MeetStrings.recordType, tag: "detail-type") {
                    PropertyText(RecordLabels.activityType(activity.type))
                }
                if let assigned = activity.assignedToID {
                    PropertyRow(icon: "lucide-user", label: MeetStrings.peopleOwner, tag: "detail-owner") {
                        MemberValue(member: members.first { $0.userID == assigned })
                    }
                }
                PropertyRow(icon: "lucide-clock", label: MeetStrings.recordCreated, tag: "detail-created") {
                    PropertyText(activity.createdAt.map(dateAndTime))
                }
            } below: {
                if !note, let text = activity.description {
                    RecordSection(title: MeetStrings.recordDescription) { RecordText(text: text) }
                }
            }
            .toolbar {
                if note {
                    ToolbarItem(placement: .topBarTrailing) { OpenInCRMButton(path: "note/\(activity.id)") }
                }
            }
        }
    }
}

// MARK: - Deal

private struct DealPage: View {
    let store: MeetStore
    let id: String

    var body: some View {
        RecordLoader(store: store) {
            try await store.deal(id)
        } content: { deal, members in
            RecordPage(title: deal.name, subtitle: deal.company, tag: "deal-screen") {
                RecordTile(icon: "lucide-square-kanban")
            } summary: {
                DealSummary(deal: deal)
            } rows: {
                PropertyRow(icon: "lucide-building", label: MeetStrings.recordCompany, tag: "detail-company") {
                    PropertyText(deal.company)
                }
                PropertyRow(icon: "lucide-git-branch", label: MeetStrings.recordPipeline, tag: "detail-pipeline") {
                    PropertyText(deal.pipeline)
                }
                PropertyRow(icon: "lucide-square-kanban", label: MeetStrings.recordStage, tag: "detail-stage") {
                    PropertyText(deal.stage)
                }
                PropertyRow(icon: "lucide-percent", label: MeetStrings.recordChance, tag: "detail-chance") {
                    PropertyText(deal.probability.map { (Double($0) / 100).formatted(.percent) })
                }
                PropertyRow(icon: "lucide-calendar", label: MeetStrings.recordClosingDate, tag: "detail-close-date") {
                    PropertyText(deal.closeDate.map(dateOnly))
                }
                if deal.status != "open", let closed = deal.closedOn {
                    PropertyRow(icon: "lucide-calendar-check", label: MeetStrings.recordClosedOn, tag: "detail-closed-on") {
                        PropertyText(dateOnly(closed))
                    }
                }
                PropertyRow(icon: "lucide-user", label: MeetStrings.peopleOwner, tag: "detail-owner") {
                    MemberValue(member: deal.ownerID.flatMap { id in members.first { $0.userID == id } })
                }
                PropertyRow(icon: "lucide-target", label: MeetStrings.recordLeadSource, tag: "detail-lead-source") {
                    PropertyText(deal.leadSource)
                }
                PropertyRow(icon: "lucide-bookmark", label: MeetStrings.recordDealType, tag: "detail-type") {
                    PropertyText(deal.type)
                }
                PropertyRow(icon: "lucide-arrow-right", label: MeetStrings.recordNextStep, tag: "detail-next-step") {
                    PropertyText(deal.nextStep, wraps: true)
                }
                PropertyRow(icon: "lucide-tag", label: MeetStrings.peopleTags, tag: "detail-tags") {
                    ChipsValue(items: deal.tags)
                }
                PropertyRow(icon: "lucide-clock", label: MeetStrings.recordCreated, tag: "detail-created") {
                    PropertyText(deal.createdAt.map(dateOnly))
                }
            } below: {
                if let text = deal.description {
                    RecordSection(title: MeetStrings.recordDescription) { RecordText(text: text) }
                }
            }
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    OpenInCRMButton(path: "deal/\(deal.id)?name=\(queryValue(deal.name))")
                }
            }
        }
    }
}

/// WeldCRM's deal summary: the value large, the status and the stage under it.
private struct DealSummary: View {
    let deal: DealDetail

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(deal.amount.map { Money.format($0, currency: deal.currency) } ?? MeetStrings.peopleEmptyValue)
                .font(.inter(.title, weight: .bold))
                .foregroundStyle(Tokens.Palette.foreground)
                .monospacedDigit()
                .accessibilityIdentifier("deal-value")
            HStack(spacing: Tokens.Spacing.s) {
                if let status = deal.status {
                    StatusBadge(RecordLabels.dealStatus(status), color: RecordLabels.dealStatusTint(status))
                        .lineLimit(1)
                }
                if let stage = deal.stage, stage.localizedCaseInsensitiveCompare(deal.status ?? "") != .orderedSame {
                    Text(stage)
                        .font(.inter(.caption, weight: .semibold))
                        .foregroundStyle(Tokens.Palette.foreground)
                        .lineLimit(1)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 4)
                        .overlay(Capsule().strokeBorder(Tokens.Palette.border, lineWidth: 1))
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, Tokens.Spacing.l)
        .padding(.bottom, Tokens.Spacing.l)
    }
}

// MARK: - Call

private struct CallPage: View {
    let store: MeetStore
    let id: String

    @Environment(\.openURL) private var openURL

    var body: some View {
        RecordLoader(store: store) {
            try await store.call(id)
        } content: { call, _ in
            // Who was on the other end: the caller of an incoming call.
            let other = call.inbound ? call.from : call.to
            let direction = call.inbound ? MeetStrings.peopleInbound : MeetStrings.peopleOutbound
            RecordPage(
                title: other ?? MeetStrings.peopleEmptyValue,
                subtitle: joined(direction, call.startedAt.map { WeldDate.short($0) }),
                tag: "call-screen"
            ) {
                RecordTile(icon: call.inbound ? "lucide-phone-incoming" : "lucide-phone-outgoing")
            } summary: {
                EmptyView()
            } rows: {
                PropertyRow(icon: "lucide-circle-dot", label: MeetStrings.peopleStatus, tag: "detail-status") {
                    StatusBadge(RecordLabels.callStatus(call.status), color: RecordLabels.callStatusTint(call.status))
                        .lineLimit(1)
                }
                PropertyRow(icon: "lucide-phone-outgoing", label: MeetStrings.recordFrom, tag: "detail-from") {
                    PropertyText(call.from)
                }
                PropertyRow(icon: "lucide-phone-incoming", label: MeetStrings.recordTo, tag: "detail-to") {
                    PropertyText(call.to)
                }
                PropertyRow(icon: "lucide-calendar", label: MeetStrings.recordDate, tag: "detail-date") {
                    PropertyText(call.startedAt.map(dateAndTime))
                }
                PropertyRow(icon: "lucide-clock", label: MeetStrings.recordDuration, tag: "detail-duration") {
                    PropertyText(call.duration.flatMap(callLength))
                }
            } below: {
                EmptyView()
            }
            .toolbar {
                if let link = other.flatMap(RecordLinks.phone) {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button {
                            openURL(link)
                        } label: {
                            LucideIcon("lucide-phone")
                        }
                        .accessibilityLabel(MeetStrings.recordCallBack)
                        .accessibilityIdentifier("call-back")
                    }
                }
            }
        }
    }
}

// MARK: - Company

private struct CompanyPage: View {
    let store: MeetStore
    let id: String

    @State private var statuses: [ContactStatus] = []

    var body: some View {
        RecordLoader(store: store) {
            try await store.company(id)
        } content: { company, members in
            CompanyContent(company: company, members: members, statuses: statuses)
        }
        .task { statuses = await store.contactStatuses() }
    }
}

private struct CompanyContent: View {
    let company: CompanyDetail
    let members: [WorkspaceMember]
    let statuses: [ContactStatus]

    @Environment(\.openURL) private var openURL

    var body: some View {
        RecordPage(title: company.name, subtitle: company.industry, tag: "company-screen") {
            AvatarView(name: company.name, url: company.avatar.flatMap(URL.init(string:)), size: 40)
        } summary: {
            EmptyView()
        } rows: {
            textRow("lucide-briefcase", MeetStrings.recordIndustry, company.industry, tag: "detail-industry")
            linkRow("lucide-globe", MeetStrings.recordWebsite, company.website, tag: "detail-website", url: RecordLinks.web)
            linkRow("lucide-mail", MeetStrings.peopleEmail, company.email, tag: "detail-email", url: RecordLinks.mail)
            linkRow("lucide-phone", MeetStrings.peoplePhone, company.phone, tag: "detail-phone", url: RecordLinks.phone)
            textRow("lucide-hash", MeetStrings.recordVatNumber, company.vatNumber, tag: "detail-vat-number")
            textRow("lucide-hash", MeetStrings.recordRegistrationNumber, company.registrationNumber, tag: "detail-registration-number")
            textRow("lucide-users", MeetStrings.recordEmployees, company.employees, tag: "detail-employees")
            PropertyRow(icon: "lucide-user", label: MeetStrings.peopleOwner, tag: "detail-owner") {
                MemberValue(member: company.ownerID.flatMap { id in members.first { $0.userID == id } })
            }
            PropertyRow(icon: "lucide-briefcase", label: MeetStrings.peopleManager, tag: "detail-account-manager") {
                MemberValue(member: company.accountManagerID.flatMap { id in members.first { $0.userID == id } })
            }
            PropertyRow(icon: "lucide-tag", label: MeetStrings.peopleTags, tag: "detail-tags") {
                ChipsValue(items: company.tags)
            }
            PropertyRow(icon: "lucide-flag", label: MeetStrings.peopleStatus, tag: "detail-status") {
                if let status = company.status {
                    let own = statuses.first { $0.slug == status }
                    StatusBadge(own?.name ?? RecordLabels.status(status), color: RecordLabels.statusTint(status, own: own))
                        .lineLimit(1)
                } else {
                    PropertyText(nil)
                }
            }
            textRow("lucide-smile", MeetStrings.peopleLifecycle, RecordLabels.lifecycle(company.lifecycleStage), tag: "detail-lifecycle-stage")
            textRow("lucide-languages", MeetStrings.peopleLanguage, MeetLogic.languageName(company.language), tag: "detail-language")
            linkRow("lucide-external-link", MeetStrings.peopleLinkedin, company.linkedinURL, tag: "detail-linkedin-url", url: RecordLinks.web)
            textRow("lucide-map-pin", MeetStrings.peopleAddress, MeetLogic.formatAddress(company.address), tag: "detail-address", wraps: true)
        } below: {
            if let text = company.description {
                RecordSection(title: MeetStrings.recordDescription) { RecordText(text: text) }
            }
        }
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                OpenInCRMButton(path: "company/\(company.id)?name=\(queryValue(company.name))")
            }
        }
    }

    private func textRow(_ icon: String, _ label: String, _ text: String?, tag: String, wraps: Bool = false) -> some View {
        PropertyRow(icon: icon, label: label, tag: tag) {
            PropertyText(text, wraps: wraps)
        }
    }

    private func linkRow(_ icon: String, _ label: String, _ text: String?, tag: String, url: (String) -> URL?) -> some View {
        let link = text.flatMap(url)
        return PropertyRow(icon: icon, label: label, tag: tag, onTap: link.map { target in { openURL(target) } }) {
            PropertyText(text, link: link != nil)
        }
    }
}

// MARK: - Auditlog entry

private struct ChangePage: View {
    let store: MeetStore
    let entry: HistoryEntry

    @State private var members: [WorkspaceMember] = []

    var body: some View {
        RecordPage(
            title: entry.text,
            subtitle: joined(entry.by, entry.date.map { WeldDate.short($0) }),
            tag: "change-screen"
        ) {
            if let by = entry.by {
                AvatarView(name: by, size: 40)
            } else {
                RecordTile(icon: "lucide-history")
            }
        } summary: {
            EmptyView()
        } rows: {
            PropertyRow(icon: "lucide-calendar", label: MeetStrings.recordDate, tag: "detail-date") {
                PropertyText(entry.date.map(dateAndTime))
            }
            if !entry.changes.isEmpty {
                Text(MeetStrings.recordChanges)
                    .font(.inter(.subheadline, weight: .semibold))
                    .foregroundStyle(Tokens.Palette.foreground)
                    .padding(.top, Tokens.Spacing.m)
                    .padding(.bottom, Tokens.Spacing.xs)
                    .accessibilityAddTraits(.isHeader)
                ForEach(entry.changes, id: \.field) { change in
                    PropertyRow(icon: "lucide-circle-dot", label: RecordLabels.field(change.field), tag: "detail-change") {
                        ChangeValue(from: shown(change.from), to: shown(change.to))
                    }
                }
            }
        } below: {
            EmptyView()
        }
        .background(Tokens.Palette.background)
        .navigationTitle("")
        .navigationBarTitleDisplayMode(.inline)
        .task { members = await store.workspaceMembers() }
    }

    /// A member's id as their name.
    private func shown(_ value: String?) -> String? {
        guard let value else { return nil }
        return members.first { $0.userID == value }.map(\.name) ?? value
    }
}

/// A field before and after: the old value struck through above the new one.
private struct ChangeValue: View {
    let from: String?
    let to: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(from ?? MeetStrings.peopleEmptyValue)
                .font(.inter(size: 13))
                .foregroundStyle(Tokens.Palette.mutedForeground)
                .strikethrough(from != nil)
                .fixedSize(horizontal: false, vertical: true)
            Text(to ?? MeetStrings.peopleEmptyValue)
                .font(.inter(size: 14))
                .foregroundStyle(to == nil ? Tokens.Palette.mutedForeground : Tokens.Palette.foreground)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.vertical, 6)
    }
}

// MARK: - The page's parts

/// Reads a record and the members (for owners' names), then shows it; a
/// failed read offers to try again.
private struct RecordLoader<Value: Equatable, Content: View>: View {
    let store: MeetStore
    let read: () async throws -> Value
    @ViewBuilder let content: (Value, [WorkspaceMember]) -> Content

    @State private var value: Value?
    @State private var members: [WorkspaceMember] = []
    @State private var error: APIError?

    var body: some View {
        Group {
            if let value {
                content(value, members)
            } else if let error {
                LoadErrorView(error: error) { await load() }
            } else {
                ProgressView()
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Tokens.Palette.background)
        .navigationTitle("")
        .navigationBarTitleDisplayMode(.inline)
        .task { await load() }
    }

    private func load() async {
        error = nil
        async let people = store.workspaceMembers()
        do {
            value = try await read()
        } catch {
            if !Task.isCancelled { self.error = APIError.from(error) }
        }
        members = await people
    }
}

/// The page: the record's tile and title with a line under it, its summary,
/// a hairline, the Details rows as the contact page draws them, then the rest.
private struct RecordPage<Leading: View, Summary: View, Rows: View, Below: View>: View {
    let title: String
    let subtitle: String?
    let tag: String
    @ViewBuilder let leading: () -> Leading
    @ViewBuilder let summary: () -> Summary
    @ViewBuilder let rows: () -> Rows
    @ViewBuilder let below: () -> Below

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: Tokens.Spacing.m) {
                    leading()
                    VStack(alignment: .leading, spacing: 2) {
                        Text(title)
                            .font(.inter(.headline))
                            .foregroundStyle(Tokens.Palette.foreground)
                            .fixedSize(horizontal: false, vertical: true)
                        if let subtitle, !subtitle.isEmpty {
                            Text(subtitle)
                                .font(.inter(.footnote))
                                .foregroundStyle(Tokens.Palette.mutedForeground)
                                .lineLimit(1)
                        }
                    }
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, Tokens.Spacing.l)
                .padding(.top, Tokens.Spacing.xs)
                .padding(.bottom, Tokens.Spacing.l)
                .accessibilityElement(children: .combine)
                .accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier("record-title")
                summary()
                RecordHairline()
                VStack(alignment: .leading, spacing: 4) {
                    rows()
                }
                .padding(Tokens.Spacing.l)
                below()
            }
            .padding(.bottom, 40)
        }
        .background(Tokens.Palette.background)
        .accessibilityIdentifier(tag)
    }
}

/// Long text under a hairline, with its title.
private struct RecordSection<Content: View>: View {
    let title: String
    @ViewBuilder let content: () -> Content

    var body: some View {
        RecordHairline()
        VStack(alignment: .leading, spacing: Tokens.Spacing.s) {
            Text(title)
                .font(.inter(.subheadline, weight: .semibold))
                .foregroundStyle(Tokens.Palette.foreground)
                .accessibilityAddTraits(.isHeader)
            content()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(Tokens.Spacing.l)
    }
}

/// A description or a note: HTML (a note's) through WeldMail's sanitized
/// web view, plain text as it is.
private struct RecordText: View {
    let text: String

    var body: some View {
        Group {
            if text.contains("<"), text.contains(">") {
                EmailWebView(html: text, fontSize: 14, lineHeight: 1.625, initialHeight: 60)
            } else {
                Text(text)
                    .font(.inter(.subheadline))
                    .lineSpacing(4)
                    .foregroundStyle(Tokens.Palette.foreground)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .textSelection(.enabled)
            }
        }
        .padding(.horizontal, Tokens.Spacing.l)
        .accessibilityIdentifier("record-text")
    }
}

/// The tabs' icon tile, at the page's size.
private struct RecordTile: View {
    let icon: String
    var tint: Color = Tokens.Palette.mutedForeground

    var body: some View {
        LucideIcon(icon)
            .font(.system(size: 18))
            .foregroundStyle(tint)
            .frame(width: 40, height: 40)
            .background(Tokens.Palette.muted, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .accessibilityHidden(true)
    }
}

private struct RecordHairline: View {
    @Environment(\.displayScale) private var scale

    var body: some View {
        Rectangle().fill(Tokens.Palette.border).frame(height: 1 / max(scale, 1))
    }
}

/// Opens the record in WeldCRM, or says WeldCRM isn't on this device.
private struct OpenInCRMButton: View {
    let path: String

    @Environment(\.openURL) private var openURL
    @Environment(Toaster.self) private var toaster

    var body: some View {
        Button {
            guard let link = URL(string: "weldcrm://\(path)") else { return }
            openURL(link) { accepted in
                if !accepted { toaster.show(MeetStrings.recordAppMissing(app: "WeldCRM")) }
            }
        } label: {
            LucideIcon("lucide-external-link")
        }
        .accessibilityLabel(MeetStrings.recordOpenInCrm)
        .accessibilityIdentifier("record-open-in-crm")
    }
}

// MARK: - Values (the contact page's Details tab draws them too)

/// A Details row's value: the text, or a dash when there's none.
struct PropertyText: View {
    let text: String?
    var link = false
    var wraps = false
    var tint: Color?

    init(_ text: String?, link: Bool = false, wraps: Bool = false, tint: Color? = nil) {
        self.text = text
        self.link = link
        self.wraps = wraps
        self.tint = tint
    }

    var body: some View {
        if let text, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            Text(text)
                .font(.inter(size: 14))
                .foregroundStyle(tint ?? (link ? Tokens.Palette.link : Tokens.Palette.foreground))
                .lineLimit(wraps ? nil : 1)
                .truncationMode(.middle)
                .fixedSize(horizontal: false, vertical: wraps)
                .padding(.vertical, wraps ? 6 : 0)
        } else {
            Text(MeetStrings.peopleEmptyValue)
                .font(.inter(size: 14))
                .foregroundStyle(Tokens.Palette.mutedForeground.opacity(0.7))
        }
    }
}

/// An owner or manager: their picture and name.
struct MemberValue: View {
    let member: WorkspaceMember?

    var body: some View {
        if let member, !member.name.isEmpty {
            HStack(spacing: 6) {
                AvatarView(name: member.name, url: member.picture.flatMap(URL.init(string:)), size: 18)
                PropertyText(member.name)
            }
        } else {
            PropertyText(nil)
        }
    }
}

/// Tags or labels as the platform's chips.
struct ChipsValue: View {
    let items: [String]

    var body: some View {
        if items.isEmpty {
            PropertyText(nil)
        } else {
            TagFlow(spacing: 4) {
                ForEach(items, id: \.self) { item in
                    Text(item)
                        .font(.inter(size: 12, weight: .medium))
                        .foregroundStyle(Tokens.Palette.foreground)
                        .lineLimit(1)
                        .padding(.horizontal, 8)
                        .frame(height: 22)
                        .background(Tokens.Palette.muted, in: RoundedRectangle(cornerRadius: 4, style: .continuous))
                }
            }
            .padding(.vertical, 5)
        }
    }
}

// MARK: - Labels

/// What the contact page and the records it opens call their values.
enum RecordLabels {
    /// A built-in contact or company status.
    static func status(_ status: String) -> String {
        switch status {
        case "prospect": MeetStrings.peopleStatusesProspect
        case "active": MeetStrings.peopleStatusesActive
        case "inactive": MeetStrings.peopleStatusesInactive
        case "churned": MeetStrings.peopleStatusesChurned
        case "blacklisted": MeetStrings.peopleStatusesBlacklisted
        default: status
        }
    }

    /// The built-ins' colours as the platform's chips, a workspace status its own.
    static func statusTint(_ status: String, own: ContactStatus?) -> Color {
        if let value = own?.color, let tint = Self.color(value) { return tint }
        switch status {
        case "active": return Tokens.Status.success
        case "prospect": return Tokens.Status.info
        case "churned", "blacklisted": return Tokens.Status.danger
        default: return Tokens.Palette.mutedForeground
        }
    }

    /// A status colour: `#rrggbb`, or one of the palette's names.
    static func color(_ value: String) -> Color? {
        let text = value.trimmingCharacters(in: .whitespaces).lowercased()
        if text.hasPrefix("#"), text.count == 7, let rgb = UInt32(text.dropFirst(), radix: 16) {
            return Color(light: rgb, dark: rgb)
        }
        switch text {
        case "green", "emerald", "teal": return Tokens.Status.success
        case "blue", "sky", "indigo", "cyan": return Tokens.Status.info
        case "red", "rose", "pink": return Tokens.Status.danger
        case "amber", "yellow", "orange": return Tokens.Status.warning
        default: return nil
        }
    }

    static func lifecycle(_ stage: String?) -> String? {
        guard let stage else { return nil }
        switch stage {
        case "subscriber": return MeetStrings.peopleLifecycleStagesSubscriber
        case "lead": return MeetStrings.peopleLifecycleStagesLead
        case "marketing_qualified": return MeetStrings.peopleLifecycleStagesMarketingQualified
        case "sales_qualified": return MeetStrings.peopleLifecycleStagesSalesQualified
        case "opportunity": return MeetStrings.peopleLifecycleStagesOpportunity
        case "customer": return MeetStrings.peopleLifecycleStagesCustomer
        case "evangelist": return MeetStrings.peopleLifecycleStagesEvangelist
        default: return stage
        }
    }

    static func dealStatus(_ status: String) -> String {
        switch status {
        case "open": MeetStrings.peopleDealStatusesOpen
        case "won": MeetStrings.peopleDealStatusesWon
        case "lost": MeetStrings.peopleDealStatusesLost
        case "abandoned": MeetStrings.peopleDealStatusesAbandoned
        default: status
        }
    }

    static func dealStatusTint(_ status: String) -> Color {
        switch status {
        case "open": Tokens.Status.info
        case "won": Tokens.Status.success
        case "lost": Tokens.Status.danger
        default: Tokens.Palette.mutedForeground
        }
    }

    static func activityIcon(_ type: String) -> String {
        switch type {
        case "call": "lucide-phone"
        case "email": "lucide-mail"
        case "meeting": "lucide-video"
        case "note": "lucide-sticky-note"
        case "task": "lucide-square-check"
        default: "lucide-square-activity"
        }
    }

    static func activityType(_ type: String) -> String {
        switch type {
        case "call": MeetStrings.recordActivityTypesCall
        case "email": MeetStrings.recordActivityTypesEmail
        case "meeting": MeetStrings.recordActivityTypesMeeting
        case "note": MeetStrings.recordActivityTypesNote
        case "task": MeetStrings.recordActivityTypesTask
        case "sms": MeetStrings.recordActivityTypesSms
        default: type.prefix(1).uppercased() + type.dropFirst()
        }
    }

    /// A call's status in WeldChat's words: done, missed, not answered, …
    static func callStatus(_ status: String) -> String {
        switch callStatusKey(status) {
        case "completed": MeetStrings.recordCallStatusesCompleted
        case "missed": MeetStrings.recordCallStatusesMissed
        case "noanswer": MeetStrings.recordCallStatusesNoAnswer
        case "declined": MeetStrings.recordCallStatusesDeclined
        case "failed": MeetStrings.recordCallStatusesFailed
        case "cancelled": MeetStrings.recordCallStatusesCancelled
        case "ongoing": MeetStrings.recordCallStatusesOngoing
        default: status
        }
    }

    static func callStatusTint(_ status: String) -> Color {
        switch callStatusKey(status) {
        case "completed": Tokens.Status.success
        case "missed", "noanswer", "declined", "failed": Tokens.Status.danger
        case "ongoing": Tokens.Status.info
        default: Tokens.Palette.mutedForeground
        }
    }

    private static func callStatusKey(_ status: String) -> String {
        switch status.lowercased().filter(\.isLetter) {
        case "completed", "answered", "ended": "completed"
        case "missed": "missed"
        case "noanswer", "unanswered": "noanswer"
        case "busy", "declined", "rejected": "declined"
        case "failed": "failed"
        case "canceled", "cancelled": "cancelled"
        case "initiated", "ringing", "inprogress", "active", "queued": "ongoing"
        case let key: key
        }
    }

    /// A changed field's name as the record's panel labels it; any other
    /// field in plain words (`jobTitle` is "Job title").
    static func field(_ name: String) -> String {
        switch name {
        case "firstName": return MeetStrings.peopleFirstName
        case "lastName": return MeetStrings.peopleLastName
        case "jobTitle", "title": return MeetStrings.peopleJobTitle
        case "department": return MeetStrings.peopleDepartment
        case "email": return MeetStrings.peopleEmail
        case "phone", "directPhone": return MeetStrings.peoplePhone
        case "mobile", "mobilePhone": return MeetStrings.peopleMobile
        case "ownerId", "owner": return MeetStrings.peopleOwner
        case "accountManagerId": return MeetStrings.peopleManager
        case "tags": return MeetStrings.peopleTags
        case "status": return MeetStrings.peopleStatus
        case "lifecycleStage": return MeetStrings.peopleLifecycle
        case "preferredLanguage", "language": return MeetStrings.peopleLanguage
        case "linkedinUrl": return MeetStrings.peopleLinkedin
        case "notes": return MeetStrings.peopleNotes
        case "primaryAddress", "address": return MeetStrings.peopleAddress
        case "name": return MeetStrings.meetingNameLabel
        case "description": return MeetStrings.recordDescription
        case "industry": return MeetStrings.recordIndustry
        case "website": return MeetStrings.recordWebsite
        case "vatNumber": return MeetStrings.recordVatNumber
        case "registrationNumber": return MeetStrings.recordRegistrationNumber
        case "employeeCount": return MeetStrings.recordEmployees
        default:
            var words = ""
            for character in name where character != "_" {
                if character.isUppercase, !words.isEmpty { words.append(" ") }
                words.append(character)
            }
            return words.prefix(1).uppercased() + words.dropFirst().lowercased()
        }
    }
}

/// Links a Details row opens.
enum RecordLinks {
    static func mail(_ email: String) -> URL? {
        URL(string: "mailto:\(email)")
    }

    static func phone(_ phone: String) -> URL? {
        URL(string: "tel:\(phone.filter { !$0.isWhitespace })")
    }

    static func web(_ address: String) -> URL? {
        let text = address.trimmingCharacters(in: .whitespaces)
        return URL(string: text.contains("://") ? text : "https://\(text)")
    }
}

// MARK: - Formatting

private func joined(_ parts: String?...) -> String {
    parts.compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
}

private func dateOnly(_ date: Date) -> String {
    date.formatted(.dateTime.day().month(.abbreviated).year())
}

private func dateAndTime(_ date: Date) -> String {
    date.formatted(.dateTime.day().month(.abbreviated).year().hour().minute())
}

private func callLength(_ seconds: Int) -> String? {
    seconds > 0 ? Duration.seconds(seconds).formatted(.units(allowed: [.hours, .minutes, .seconds], width: .abbreviated, maximumUnitCount: 2)) : nil
}

/// A value for a link's query.
private func queryValue(_ text: String) -> String {
    text.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? ""
}
