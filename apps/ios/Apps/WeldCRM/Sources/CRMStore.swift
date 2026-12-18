import Foundation
import Observation
import UniformTypeIdentifiers
import WeldCore
import WeldCRMAPI

/// What became of a file someone picked to attach.
enum ReadResult: Equatable {
    case file(PickedFile)
    case failed(name: String)
}

/// WeldCRM's reads and writes for the active workspace. The generated API
/// types are mapped to the app's own models (CRMModels.swift) here and
/// nowhere else, so a rename in the generated code stays in this file. The
/// same as `CrmRepository.kt` in the Android app.
///
/// `changes` counts the writes (and realtime events): a screen on display
/// reloads quietly when it moves, as the Expo app refetches on focus.
@MainActor
@Observable
final class CRMStore {
    /// Bumped after every write and realtime event.
    private(set) var changes = 0

    @ObservationIgnored let env: AppEnvironment
    @ObservationIgnored private var members: [Member]? = nil
    @ObservationIgnored private var membersTask: Task<[Member], Error>? = nil
    @ObservationIgnored private var currency: String? = nil
    @ObservationIgnored private var statuses: [StatusOption]? = nil
    @ObservationIgnored private var fields: [String: [CustomFieldDefinition]] = [:]
    /// Bumped by `clear`, so an answer for the last workspace isn't cached for the next.
    @ObservationIgnored private var generation = 0
    @ObservationIgnored private var sessionKey: String? = nil

    /// The largest file the app attaches (50 MB).
    nonisolated static let maxUploadBytes = 50 * 1024 * 1024

    init(env: AppEnvironment) {
        self.env = env
    }

    /// Something changed: screens on display reload.
    func changed() {
        changes += 1
    }

    /// The person and workspace on screen; another one starts over.
    func use(person: String, workspace: String) {
        let key = person + ":" + workspace
        guard key != sessionKey else { return }
        let first = sessionKey == nil
        sessionKey = key
        if !first { clear() }
    }

    /// Another workspace or person: nothing cached carries over.
    func clear() {
        generation += 1
        members = nil
        membersTask = nil
        currency = nil
        statuses = nil
        fields = [:]
        changed()
    }

    private var raw: CRMRaw { CRMRaw(env: env) }

    private func client() throws -> Client {
        guard let api = env.api else { throw CRMFailure.unreachable }
        return Client(serverURL: api.serverURL, transport: api.transport, middlewares: api.middlewares)
    }

    /// A call, with any error as a `CRMFailure`.
    private func run<T>(_ work: (Client) async throws -> T) async throws -> T {
        do {
            return try await work(try client())
        } catch {
            throw CRMFailure.from(error)
        }
    }

    nonisolated private static func failure(_ status: Int, _ body: Components.Schemas.ErrorResponse?) -> CRMFailure {
        CRMFailure(api: APIError(status: status, code: body?.error.code), message: body?.error.message)
    }

    nonisolated private static func page<Row, Item>(_ rows: [Row], _ pagination: Components.Schemas.Pagination, _ map: (Row) -> Item) -> Page<Item> {
        Page(items: rows.map(map), totalCount: pagination.totalCount, hasMore: pagination.hasMore, cursor: pagination.cursor)
    }

    // MARK: Workspace

    /// The workspace's currency (EUR when unset or unreadable), kept per workspace.
    func workspaceCurrency() async -> String {
        if let currency { return currency }
        let forGeneration = generation
        do {
            let value = try await run { client -> String in
                switch try await client.getWorkspaceSettings() {
                case let .ok(ok): return CRMLogic.resolveCurrency(try ok.body.json.data?.value1.currency)
                case let .default(status, response): throw Self.failure(status, try? response.body.json)
                }
            }
            if forGeneration == generation { currency = value }
            return value
        } catch {
            return CRMLogic.defaultCurrency
        }
    }

    /// Every member with a user, up to ten pages of 100; kept per workspace.
    func members() async throws -> [Member] {
        if let members { return members }
        if let membersTask { return try await membersTask.value }
        let forGeneration = generation
        let task = Task { @MainActor in try await self.loadMembers() }
        membersTask = task
        do {
            let list = try await task.value
            if forGeneration == generation {
                members = list
                membersTask = nil
            }
            return list
        } catch {
            if forGeneration == generation { membersTask = nil }
            throw CRMFailure.from(error)
        }
    }

    private func loadMembers() async throws -> [Member] {
        var list: [Member] = []
        var cursor: String? = nil
        for _ in 0 ..< 10 {
            let after = cursor
            let page = try await run { client -> Components.Schemas.TeamMemberList in
                switch try await client.listTeamMembers(query: .init(memberType: "all", cursor: after, limit: 100)) {
                case let .ok(ok): return try ok.body.json
                case let .default(status, response): throw Self.failure(status, try? response.body.json)
                }
            }
            for row in page.data where !row.userId.isEmpty {
                list.append(Member(
                    userId: row.userId,
                    name: CRMLogic.text(row.name) ?? CRMLogic.text(row.email) ?? row.userId,
                    email: CRMLogic.text(row.email),
                    avatarUrl: CRMLogic.text(row.picture)
                ))
            }
            cursor = page.pagination.cursor
            if !page.pagination.hasMore || cursor == nil { break }
        }
        return list
    }

    /// The members read so far, without a call.
    func cachedMembers() -> [Member]? {
        members
    }

    /// The workspace's custom fields for `entityType` (`company`, `person`, `opportunity`), the ones the app knows.
    func customFields(_ entityType: String) async throws -> [CustomFieldDefinition] {
        if let cached = fields[entityType] { return cached }
        let forGeneration = generation
        let data = try await raw.send("GET", "api/custom-fields?entityType=\(CRMRaw.queryValue(entityType))")
        let rows = try CRMRaw.decode(RawCustomFieldList.self, data).data
        let list = rows
            .filter { CRMLogic.knownFieldTypes.contains($0.fieldType) }
            .map { row in
                CustomFieldDefinition(
                    id: row.id,
                    slug: row.slug,
                    name: row.name,
                    fieldType: row.fieldType,
                    options: (row.options ?? []).compactMap { option in
                        guard let value = CRMLogic.text(option.value) ?? CRMLogic.text(option.label) else { return nil }
                        return CustomFieldOption(label: CRMLogic.text(option.label) ?? value, value: value, color: CRMLogic.text(option.color))
                    },
                    required: row.isRequired == true
                )
            }
        if forGeneration == generation { fields[entityType] = list }
        return list
    }

    /// The workspace's company statuses, in their order.
    func customerStatuses() async throws -> [StatusOption] {
        if let statuses { return statuses }
        let forGeneration = generation
        let rows = try await run { client -> [Components.Schemas.CustomerStatus] in
            switch try await client.listCustomerStatuses() {
            case let .ok(ok): return try ok.body.json.data
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
        let list = rows.enumerated()
            .sorted { $0.element.sortOrder == $1.element.sortOrder ? $0.offset < $1.offset : $0.element.sortOrder < $1.element.sortOrder }
            .map { StatusOption(value: $0.element.slug, label: $0.element.name, color: CRMLogic.text($0.element.color)) }
        if forGeneration == generation { statuses = list }
        return list
    }

    // MARK: People

    func people(
        search: String?,
        cursor: String?,
        limit: Int = CRMLogic.pageSize,
        companyId: String? = nil,
        isLead: Bool = false,
        isSupplier: Bool = false
    ) async throws -> Page<PersonRecord> {
        try await run { client in
            switch try await client.listPeople(query: .init(
                search: CRMLogic.text(search),
                cursor: cursor,
                limit: limit,
                companyId: companyId,
                isLead: isLead ? true : nil,
                isSupplier: isSupplier ? true : nil,
                inCrm: true
            )) {
            case let .ok(ok):
                let answer = try ok.body.json
                return Self.page(answer.data, answer.pagination) { Self.person($0, customFields: [:]) }
            case let .default(status, response):
                throw Self.failure(status, try? response.body.json)
            }
        }
    }

    func person(_ id: String) async throws -> PersonRecord {
        let data = try await raw.send("GET", "api/people/\(CRMRaw.segment(id))")
        let row = try CRMRaw.decode(Components.Schemas.PersonResponse.self, data).data
        return Self.person(row, customFields: CRMRaw.customFields(data))
    }

    func personCompanies(_ id: String) async throws -> [PersonCompany] {
        try await run { client in
            switch try await client.listPersonCompanies(path: .init(id: id)) {
            case let .ok(ok):
                return try ok.body.json.data.map { row in
                    PersonCompany(
                        linkId: row.id,
                        companyId: row.companyId,
                        name: CRMLogic.text(row.company.displayName) ?? CRMLogic.text(row.company.name) ?? "",
                        industry: CRMLogic.text(row.company.industry),
                        role: CRMLogic.text(row.role),
                        isPrimary: row.isPrimary
                    )
                }
            case let .default(status, response):
                throw Self.failure(status, try? response.body.json)
            }
        }
    }

    /// The new person's id; `DuplicatePersonError` when the email is taken.
    func createPerson(_ input: PersonInput) async throws -> String {
        let answer = try await raw.exchange("POST", "api/people", body: Self.personPayload(input))
        guard (200 ..< 300).contains(answer.status) else {
            let error = CRMRaw.errorObject(answer.data)
            let message = error?["message"] as? String
            let existing = (error?["details"] as? [String: Any])?["existingPersonId"] as? String
            if answer.status == 409, let existing { throw DuplicatePersonError(existingPersonID: existing, message: message) }
            throw CRMFailure(api: APIError(status: answer.status, code: error?["code"] as? String), message: message)
        }
        let id = try CRMRaw.id(answer.data)
        changed()
        return id
    }

    func updatePerson(_ id: String, _ input: PersonInput) async throws -> PersonRecord {
        _ = try await raw.send("PATCH", "api/people/\(CRMRaw.segment(id))", body: Self.personPayload(input))
        changed()
        return try await person(id)
    }

    func setPersonArchived(_ id: String, archived: Bool) async throws {
        try await run { client in
            if archived {
                switch try await client.archivePerson(path: .init(id: id)) {
                case .ok: return
                case let .default(status, response): throw Self.failure(status, try? response.body.json)
                }
            } else {
                switch try await client.unarchivePerson(path: .init(id: id)) {
                case .ok: return
                case let .default(status, response): throw Self.failure(status, try? response.body.json)
                }
            }
        }
        changed()
    }

    func deletePerson(_ id: String) async throws {
        try await run { client in
            switch try await client.deletePerson(path: .init(id: id)) {
            case .noContent: return
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
        changed()
    }

    // MARK: Companies

    func companies(
        search: String?,
        cursor: String?,
        limit: Int = CRMLogic.pageSize,
        isLead: Bool = false,
        isSupplier: Bool = false
    ) async throws -> Page<CompanyRecord> {
        try await run { client in
            switch try await client.listCompanies(query: .init(
                search: CRMLogic.text(search),
                cursor: cursor,
                limit: limit,
                isLead: isLead ? true : nil,
                isSupplier: isSupplier ? true : nil
            )) {
            case let .ok(ok):
                let answer = try ok.body.json
                return Self.page(answer.data, answer.pagination) { Self.company($0, customFields: [:]) }
            case let .default(status, response):
                throw Self.failure(status, try? response.body.json)
            }
        }
    }

    func company(_ id: String) async throws -> CompanyRecord {
        let data = try await raw.send("GET", "api/companies/\(CRMRaw.segment(id))")
        let row = try CRMRaw.decode(Components.Schemas.CompanyResponse.self, data).data
        return Self.company(row, customFields: CRMRaw.customFields(data))
    }

    func companyPeople(_ id: String) async throws -> [CompanyPerson] {
        try await run { client in
            switch try await client.listCompanyPeople(path: .init(id: id)) {
            case let .ok(ok):
                return try ok.body.json.data.map { row in
                    CompanyPerson(
                        linkId: row.id,
                        personId: row.personId,
                        name: CRMLogic.resolveName(
                            displayName: row.person.displayName,
                            firstName: row.person.firstName,
                            lastName: row.person.lastName,
                            email: row.person.email
                        ),
                        email: CRMLogic.text(row.person.email),
                        role: CRMLogic.text(row.role),
                        isPrimary: row.isPrimary
                    )
                }
            case let .default(status, response):
                throw Self.failure(status, try? response.body.json)
            }
        }
    }

    func createCompany(_ input: CompanyInput) async throws -> String {
        let data = try await raw.send("POST", "api/companies", body: Self.companyPayload(input))
        let id = try CRMRaw.id(data)
        changed()
        return id
    }

    func updateCompany(_ id: String, _ input: CompanyInput) async throws -> CompanyRecord {
        _ = try await raw.send("PATCH", "api/companies/\(CRMRaw.segment(id))", body: Self.companyPayload(input))
        changed()
        return try await company(id)
    }

    func setCompanyArchived(_ id: String, archived: Bool) async throws {
        try await run { client in
            if archived {
                switch try await client.archiveCompany(path: .init(id: id)) {
                case .ok: return
                case let .default(status, response): throw Self.failure(status, try? response.body.json)
                }
            } else {
                switch try await client.unarchiveCompany(path: .init(id: id)) {
                case .ok: return
                case let .default(status, response): throw Self.failure(status, try? response.body.json)
                }
            }
        }
        changed()
    }

    func deleteCompany(_ id: String) async throws {
        try await run { client in
            switch try await client.deleteCompany(path: .init(id: id)) {
            case .noContent: return
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
        changed()
    }

    func linkPersonToCompany(personId: String, companyId: String, role: String? = nil, isPrimary: Bool = false) async throws {
        try await run { client in
            switch try await client.createPersonCompany(body: .json(.init(
                personId: personId,
                companyId: companyId,
                role: CRMLogic.text(role),
                isPrimary: isPrimary
            ))) {
            case .created: return
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
        changed()
    }

    func unlinkPersonFromCompany(_ linkId: String) async throws {
        try await run { client in
            switch try await client.deletePersonCompany(path: .init(id: linkId)) {
            case .noContent: return
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
        changed()
    }

    func setPrimaryCompanyLink(_ linkId: String) async throws {
        try await run { client in
            switch try await client.updatePersonCompany(path: .init(id: linkId), body: .json(.init(isPrimary: true))) {
            case .ok: return
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
        changed()
    }

    // MARK: Activities and notes

    func activities(record: RecordRef? = nil, opportunityId: String? = nil, cursor: String? = nil, limit: Int = 25) async throws -> Page<Activity> {
        try await run { client in
            switch try await client.listActivities(query: .init(
                cursor: cursor,
                limit: limit,
                customerId: record?.kind == .company ? record?.id : nil,
                personId: record?.kind == .person ? record?.id : nil,
                opportunityId: opportunityId
            )) {
            case let .ok(ok):
                let answer = try ok.body.json
                return Self.page(answer.data, answer.pagination) { Self.activity($0) }
            case let .default(status, response):
                throw Self.failure(status, try? response.body.json)
            }
        }
    }

    /// Logs a finished call, email, meeting or note; the new activity's id.
    func logActivity(_ input: ActivityInput) async throws -> String {
        let link = Self.recordLink(input.record)
        var body = Components.Schemas.CreateActivityInput(
            _type: .note,
            subject: input.subject.trimmed,
            description: CRMLogic.text(input.description),
            status: "completed",
            relatedTo: link?.relatedTo,
            relatedToId: link?.relatedToId,
            relatedToName: link?.relatedToName,
            customerId: link?.customerId,
            contactId: link?.contactId,
            opportunityId: input.opportunityId
        )
        switch input.type {
        case .call: body._type = .call
        case .email: body._type = .email
        case .meeting: body._type = .meeting
        case .note: body._type = .note
        }
        let id = try await createActivity(body)
        changed()
        return id
    }

    private func createActivity(_ body: Components.Schemas.CreateActivityInput) async throws -> String {
        try await run { client in
            switch try await client.createActivity(body: .json(body)) {
            case let .created(created): return try created.body.json.data.id
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
    }

    func notes(search: String?, record: RecordRef? = nil, cursor: String? = nil, limit: Int = 50) async throws -> Page<Note> {
        try await run { client in
            switch try await client.listActivities(query: .init(
                search: CRMLogic.text(search),
                cursor: cursor,
                limit: limit,
                _type: "note",
                customerId: record?.kind == .company ? record?.id : nil,
                contactId: record?.kind == .person ? record?.id : nil
            )) {
            case let .ok(ok):
                let answer = try ok.body.json
                return Self.page(answer.data, answer.pagination) { Self.note($0) }
            case let .default(status, response):
                throw Self.failure(status, try? response.body.json)
            }
        }
    }

    func note(_ id: String) async throws -> Note {
        try await run { client in
            switch try await client.getActivity(path: .init(id: id)) {
            case let .ok(ok): return Self.note(try ok.body.json.data)
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
    }

    /// A new note, on `record` when given; its id.
    func createNote(_ parts: NoteParts, record: RecordRef?) async throws -> String {
        let link = Self.recordLink(record)
        let id = try await createActivity(Components.Schemas.CreateActivityInput(
            _type: .note,
            subject: CRMLogic.noteSubject(parts),
            description: CRMLogic.buildNoteHtml(parts),
            relatedTo: link?.relatedTo,
            relatedToId: link?.relatedToId,
            relatedToName: link?.relatedToName,
            customerId: link?.customerId,
            contactId: link?.contactId
        ))
        changed()
        return id
    }

    func updateNote(_ id: String, _ parts: NoteParts) async throws {
        try await updateActivity(id, .init(subject: CRMLogic.noteSubject(parts), description: CRMLogic.buildNoteHtml(parts)))
        changed()
    }

    func setNoteFavorite(_ id: String, favorite: Bool) async throws {
        try await updateActivity(id, .init(isFavorite: favorite))
        changed()
    }

    private func updateActivity(_ id: String, _ body: Components.Schemas.UpdateActivityInput) async throws {
        try await run { client in
            switch try await client.updateActivity(path: .init(id: id), body: .json(body)) {
            case .ok: return
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
    }

    func deleteActivity(_ id: String) async throws {
        try await run { client in
            switch try await client.deleteActivity(path: .init(id: id)) {
            case .noContent: return
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
        changed()
    }

    // MARK: Pipelines and deals

    /// Every pipeline with its stages in order.
    func pipelines() async throws -> [Pipeline] {
        try await run { client in
            let rows: [Components.Schemas.Pipeline]
            switch try await client.listPipelines(query: .init(limit: 100)) {
            case let .ok(ok): rows = try ok.body.json.data
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
            let stagePages = try await withThrowingTaskGroup(of: (Int, [Components.Schemas.PipelineStage]).self) { group in
                for (index, pipeline) in rows.enumerated() {
                    let pipelineId = pipeline.id
                    group.addTask { (index, try await Self.stages(client, pipelineId: pipelineId)) }
                }
                var pages = Array(repeating: [Components.Schemas.PipelineStage](), count: rows.count)
                for try await (index, page) in group { pages[index] = page }
                return pages
            }
            return rows.enumerated().map { index, pipeline in
                Pipeline(
                    id: pipeline.id,
                    name: pipeline.name,
                    color: CRMLogic.text(pipeline.color),
                    stages: stagePages[index]
                        .filter { ($0.pipeline ?? pipeline.id) == pipeline.id }
                        .enumerated()
                        .sorted { $0.element.position == $1.element.position ? $0.offset < $1.offset : $0.element.position < $1.element.position }
                        .map { Self.stage($0.element, pipelineId: pipeline.id) }
                )
            }
        }
    }

    nonisolated private static func stages(_ client: Client, pipelineId: String) async throws -> [Components.Schemas.PipelineStage] {
        switch try await client.listPipelineStages(query: .init(pipeline: pipelineId, limit: 200)) {
        case let .ok(ok): return try ok.body.json.data
        case let .default(status, response): throw failure(status, try? response.body.json)
        }
    }

    func deals(search: String? = nil, cursor: String? = nil, limit: Int = 100, pipelineId: String? = nil) async throws -> Page<Deal> {
        try await run { client in
            switch try await client.listOpportunities(query: .init(
                search: CRMLogic.text(search),
                cursor: cursor,
                limit: limit,
                pipeline: pipelineId
            )) {
            case let .ok(ok):
                let answer = try ok.body.json
                return Self.page(answer.data, answer.pagination) { Self.deal($0, customFields: [:]) }
            case let .default(status, response):
                throw Self.failure(status, try? response.body.json)
            }
        }
    }

    /// A company's or person's deals (up to 100).
    func recordDeals(_ record: RecordRef) async throws -> [Deal] {
        try await run { client in
            switch try await client.listOpportunities(query: .init(
                limit: 100,
                customerId: record.kind == .company ? record.id : nil,
                personId: record.kind == .person ? record.id : nil
            )) {
            case let .ok(ok): return try ok.body.json.data.map { Self.deal($0, customFields: [:]) }
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
    }

    func deal(_ id: String) async throws -> Deal {
        let data = try await raw.send("GET", "api/opportunities/\(CRMRaw.segment(id))")
        let row = try CRMRaw.decode(Components.Schemas.OpportunityResponse.self, data).data
        return Self.deal(row, customFields: CRMRaw.customFields(data))
    }

    /// A new deal; its id.
    func createDeal(_ input: DealInput) async throws -> String {
        let body = Components.Schemas.CreateOpportunityInput(
            name: input.name.trimmed,
            customerId: input.companyId,
            primaryContactId: input.primaryContactId,
            description: CRMLogic.text(input.notes),
            amount: input.amount.map(CRMLogic.amountString),
            currency: input.currency,
            stageId: input.stageId,
            stage: input.stageId,
            probability: input.probability,
            pipeline: input.pipelineId,
            closeDate: input.closeDate
        )
        let id = try await run { client -> String in
            switch try await client.createOpportunity(body: .json(body)) {
            case let .created(created): return try created.body.json.data.id
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
        changed()
        return id
    }

    func updateDeal(_ id: String, _ update: DealUpdate) async throws -> Deal {
        _ = try await raw.send("PATCH", "api/opportunities/\(CRMRaw.segment(id))", body: Self.dealPayload(update))
        changed()
        return try await deal(id)
    }

    func deleteDeal(_ id: String) async throws {
        try await run { client in
            switch try await client.deleteOpportunity(path: .init(id: id)) {
            case .noContent: return
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
        changed()
    }

    // MARK: Tasks

    /// CRM-linked tasks, the soonest due first.
    func tasks(search: String? = nil, cursor: String? = nil, limit: Int = 100, assigneeId: String? = nil, record: RecordRef? = nil) async throws -> Page<CRMTask> {
        try await run { client in
            switch try await client.listTasks(query: .init(
                search: CRMLogic.text(search),
                cursor: cursor,
                limit: limit,
                crmLinked: true,
                assigneeId: assigneeId,
                customerId: record?.kind == .company ? record?.id : nil,
                personId: record?.kind == .person ? record?.id : nil,
                sortField: "dueDate",
                sortDirection: "asc"
            )) {
            case let .ok(ok):
                let answer = try ok.body.json
                return Self.page(answer.data, answer.pagination) { Self.task($0) }
            case let .default(status, response):
                throw Self.failure(status, try? response.body.json)
            }
        }
    }

    func task(_ id: String) async throws -> CRMTask {
        try await run { client in
            switch try await client.getTask(path: .init(id: id)) {
            case let .ok(ok): return Self.task(try ok.body.json.data)
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
    }

    func createTask(_ input: TaskInput) async throws -> CRMTask {
        let record = input.record?.value
        let body = Components.Schemas.CreateTaskInput(
            title: (input.title ?? "").trimmed,
            description: CRMLogic.text(input.description?.value),
            status: input.status,
            priority: input.priority,
            dueDate: input.dueDate?.value,
            duration: 30,
            labels: input.labels,
            _repeat: input.repeat?.value.map { Self.repeatInput($0) },
            assigneeIds: input.assigneeIds?.value.flatMap { $0.isEmpty ? nil : $0 },
            customerId: record?.kind == .company ? record?.id : nil,
            personId: record?.kind == .person ? record?.id : nil
        )
        let task = try await run { client -> CRMTask in
            switch try await client.createTask(body: .json(body)) {
            case let .created(created): return Self.task(try created.body.json.data)
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
        changed()
        return task
    }

    func updateTask(_ id: String, _ input: TaskInput) async throws -> CRMTask {
        _ = try await raw.send("PATCH", "api/tasks/\(CRMRaw.segment(id))", body: Self.taskPayload(input))
        changed()
        return try await task(id)
    }

    func deleteTask(_ id: String) async throws {
        try await run { client in
            switch try await client.deleteTask(path: .init(id: id)) {
            case .noContent: return
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
        changed()
    }

    // MARK: Lists

    func lists(search: String?, cursor: String?, kind: RecordKind? = nil, limit: Int = 50) async throws -> Page<CRMList> {
        try await run { client in
            switch try await client.listLists(query: .init(search: CRMLogic.text(search), cursor: cursor, limit: limit, kind: kind?.rawValue)) {
            case let .ok(ok):
                let answer = try ok.body.json
                return Self.page(answer.data, answer.pagination) { Self.list($0) }
            case let .default(status, response):
                throw Self.failure(status, try? response.body.json)
            }
        }
    }

    func list(_ id: String) async throws -> CRMList {
        try await run { client in
            switch try await client.getList(path: .init(id: id)) {
            case let .ok(ok): return Self.list(try ok.body.json.data)
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
    }

    /// A new static list of companies or people.
    func createList(name: String, kind: RecordKind) async throws -> CRMList {
        let body = Components.Schemas.CreateListInput(
            name: name.trimmed,
            kind: kind == .person ? .person : .company,
            _type: .init(rawValue: "static")
        )
        let list = try await run { client -> CRMList in
            switch try await client.createList(body: .json(body)) {
            case let .created(created): return Self.list(try created.body.json.data)
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
        changed()
        return list
    }

    func renameList(_ id: String, name: String) async throws -> CRMList {
        let list = try await run { client -> CRMList in
            switch try await client.updateList(path: .init(id: id), body: .json(.init(name: name.trimmed))) {
            case let .ok(ok): return Self.list(try ok.body.json.data)
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
        changed()
        return list
    }

    func deleteList(_ id: String) async throws {
        try await run { client in
            switch try await client.deleteList(path: .init(id: id)) {
            case .noContent: return
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
        changed()
    }

    func listMembers(_ id: String, kind: RecordKind) async throws -> [ListMember] {
        try await run { client in
            switch try await client.listListMembers(path: .init(id: id)) {
            case let .ok(ok): return try ok.body.json.data.map { Self.listMember(kind, $0) }
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
    }

    /// How many were added (0 when they were already in the list).
    func addListMembers(_ id: String, entityIds: [String]) async throws -> Int {
        var seen = Set<String>()
        let unique = entityIds.filter { seen.insert($0).inserted }
        let added = try await run { client -> Int in
            switch try await client.addListMembers(path: .init(id: id), body: .json(.init(entityIds: unique))) {
            case let .ok(ok): return try ok.body.json.data.added
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
        changed()
        return added
    }

    func removeListMember(_ id: String, entityId: String) async throws {
        try await run { client in
            switch try await client.removeListMember(path: .init(id: id, entityId: entityId)) {
            case .noContent: return
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
        changed()
    }

    // MARK: Sequences

    func sequences(search: String?, cursor: String?, limit: Int = CRMLogic.pageSize) async throws -> Page<CRMSequence> {
        try await run { client in
            switch try await client.listSequences(query: .init(search: CRMLogic.text(search), cursor: cursor, limit: limit)) {
            case let .ok(ok):
                let answer = try ok.body.json
                return Self.page(answer.data, answer.pagination) { Self.sequence($0) }
            case let .default(status, response):
                throw Self.failure(status, try? response.body.json)
            }
        }
    }

    /// Read by hand: a step's `config` (a delay's length) is free-form JSON the spec leaves out.
    func sequence(_ id: String) async throws -> CRMSequence {
        let data = try await raw.send("GET", "api/sequences/\(CRMRaw.segment(id))")
        var sequence = Self.sequence(try CRMRaw.decode(Components.Schemas.SequenceResponse.self, data).data)
        let rows = (CRMRaw.object(data)?["data"] as? [String: Any])?["steps"] as? [Any] ?? []
        sequence.steps = rows.map { Self.sequenceStep($0 as? [String: Any] ?? [:]) }
        return sequence
    }

    /// One person's enrollment as it is now. There's no read of one, so the
    /// sequence's people are searched for it (by `search`, the email or name).
    func enrollment(sequenceId: String, id: String, search: String?) async throws -> SequenceEnrollment? {
        var cursor: String?
        for _ in 0 ..< 5 {
            let page = try await enrollments(sequenceId, search: search, cursor: cursor, status: nil, limit: 100)
            if let hit = page.items.first(where: { $0.id == id }) { return hit }
            guard page.hasMore, let next = page.cursor else { return nil }
            cursor = next
        }
        return nil
    }

    func enrollments(_ id: String, search: String?, cursor: String?, status: String?, limit: Int = CRMLogic.pageSize) async throws -> Page<SequenceEnrollment> {
        try await run { client in
            switch try await client.listSequenceEnrollments(
                path: .init(id: id),
                query: .init(search: CRMLogic.text(search), cursor: cursor, limit: limit, status: status)
            ) {
            case let .ok(ok):
                let answer = try ok.body.json
                return Self.page(answer.data, answer.pagination) { Self.enrollment($0) }
            case let .default(status, response):
                throw Self.failure(status, try? response.body.json)
            }
        }
    }

    func launchSequence(_ id: String) async throws {
        try await run { client in
            switch try await client.launchSequence(path: .init(id: id)) {
            case .ok: return
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
        changed()
    }

    func pauseSequence(_ id: String) async throws {
        try await run { client in
            switch try await client.pauseSequence(path: .init(id: id)) {
            case .ok: return
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
        changed()
    }

    func resumeSequence(_ id: String) async throws {
        try await run { client in
            switch try await client.resumeSequence(path: .init(id: id)) {
            case .ok: return
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
        changed()
    }

    /// How many were enrolled (0 when the person already was).
    func enrollPerson(_ id: String, personId: String) async throws -> Int {
        let enrolled = try await run { client -> Int in
            switch try await client.enrollInSequence(path: .init(id: id), body: .json(.init(personIds: [personId]))) {
            case let .ok(ok): return try ok.body.json.data.enrolled
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
        changed()
        return enrolled
    }

    func pauseEnrollment(sequenceId: String, enrollmentId: String) async throws {
        try await run { client in
            switch try await client.pauseSequenceEnrollment(path: .init(id: sequenceId, enrollmentId: enrollmentId)) {
            case .ok: return
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
        changed()
    }

    func resumeEnrollment(sequenceId: String, enrollmentId: String) async throws {
        try await run { client in
            switch try await client.resumeSequenceEnrollment(path: .init(id: sequenceId, enrollmentId: enrollmentId)) {
            case .ok: return
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
        changed()
    }

    func unenroll(_ enrollmentId: String) async throws {
        try await run { client in
            switch try await client.unenrollFromSequence(path: .init(enrollmentId: enrollmentId)) {
            case .noContent: return
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
        changed()
    }

    // MARK: A record's other tabs

    /// Mail with the record's email address in it; none without an address.
    func emails(_ email: String?) async throws -> [EmailItem] {
        guard let address = CRMLogic.text(email) else { return [] }
        return try await run { client in
            switch try await client.listMailMessages(query: .init(search: address, limit: 50)) {
            case let .ok(ok):
                return try ok.body.json.data.map { row in
                    EmailItem(
                        id: row.id,
                        subject: row.subject ?? "",
                        fromName: CRMLogic.text(row.from?.name),
                        fromEmail: CRMLogic.text(row.from?.email),
                        preview: CRMLogic.text(row.preview),
                        date: CRMLogic.text(row.receivedDate) ?? CRMLogic.text(row.sentDate) ?? row.createdAt,
                        isRead: row.isRead,
                        hasAttachments: row.hasAttachments
                    )
                }
            case let .default(status, response):
                throw Self.failure(status, try? response.body.json)
            }
        }
    }

    func calls(_ record: RecordRef) async throws -> [CallItem] {
        try await run { client in
            switch try await client.listCalls(query: .init(
                customerId: record.kind == .company ? record.id : nil,
                contactId: record.kind == .person ? record.id : nil,
                limit: 50
            )) {
            case let .ok(ok):
                return try ok.body.json.data.map { row in
                    let number = row.direction == "inbound"
                        ? CRMLogic.text(row.fromNumberFormatted) ?? row.fromNumber
                        : CRMLogic.text(row.toNumberFormatted) ?? row.toNumber
                    return CallItem(id: row.id, direction: row.direction, status: row.status, number: number, startedAt: row.initiatedAt, duration: row.duration)
                }
            case let .default(status, response):
                throw Self.failure(status, try? response.body.json)
            }
        }
    }

    func meetings(_ record: RecordRef) async throws -> [MeetingItem] {
        try await run { client in
            switch try await client.listMeetings(query: .init(
                counterpartyId: record.kind == .company ? record.id : nil,
                personId: record.kind == .person ? record.id : nil,
                limit: 50
            )) {
            case let .ok(ok):
                return try ok.body.json.data.map { row in
                    MeetingItem(
                        id: row.id,
                        title: row.title,
                        status: row.status,
                        start: CRMLogic.text(row.scheduledStart),
                        end: CRMLogic.text(row.scheduledEnd),
                        attendeeCount: row.attendees?.count ?? 0
                    )
                }
            case let .default(status, response):
                throw Self.failure(status, try? response.body.json)
            }
        }
    }

    func files(_ record: RecordRef) async throws -> [FileItem] {
        try await run { client in
            switch try await client.listFiles(query: .init(entityType: record.kind.rawValue, entityId: record.id, pageSize: 100)) {
            case let .ok(ok):
                return try ok.body.json.data.map { row in
                    FileItem(
                        id: row.id,
                        name: CRMLogic.text(row.name) ?? CRMLogic.text(row.fileName) ?? "",
                        mimeType: CRMLogic.text(row.mimeType),
                        size: row.fileSize,
                        url: CRMLogic.text(row.url),
                        createdAt: row.createdAt
                    )
                }
            case let .default(status, response):
                throw Self.failure(status, try? response.body.json)
            }
        }
    }

    /// The storage broker's steps (a ticket, the bytes, the confirmation), then the file on the record.
    func uploadFile(_ record: RecordRef, _ file: PickedFile) async throws {
        let ticketData = try await raw.send("POST", "api/storage/generate-upload-url", body: [
            "fileName": file.name,
            "contentType": file.contentType,
            "fileSize": file.bytes.count,
            "folder": "documents",
            "entityType": record.kind.rawValue,
            "entityId": record.id,
            "isPublic": false,
        ])
        let ticket = CRMRaw.object(ticketData) ?? [:]
        func string(_ key: String) -> String? {
            guard let value = ticket[key] as? String, !value.isEmpty else { return nil }
            return value
        }
        guard let uploadText = string("uploadUrl"), let uploadURL = URL(string: uploadText), let fileKey = string("fileKey") else {
            throw CRMFailure.unreadable
        }
        try await raw.upload(file.bytes, contentType: file.contentType, to: uploadURL)
        if let token = string("uploadToken") {
            _ = try await raw.send("POST", "api/storage/confirm-upload", body: ["uploadToken": token, "fileKey": fileKey])
        }
        let body = Components.Schemas.CreateFileInput(
            fileName: file.name,
            mimeType: file.contentType,
            fileSize: Int64(file.bytes.count),
            fileType: "file",
            fileKey: fileKey,
            storagePath: fileKey,
            entityType: record.kind.rawValue,
            entityId: record.id
        )
        try await run { client in
            switch try await client.createFile(body: .json(body)) {
            case .created: return
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
        changed()
    }

    func deleteFile(_ id: String) async throws {
        try await run { client in
            switch try await client.deleteFile(path: .init(id: id)) {
            case .ok: return
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
        changed()
    }

    /// A record's or a task's history (up to 100 entries), each change as one short line.
    func auditLog(_ entity: EntityRef) async throws -> [AuditItem] {
        let data = try await raw.send("GET", "api/audit-logs/\(CRMRaw.segment(entity.type))/\(CRMRaw.segment(entity.id))?limit=100")
        let rows = try CRMRaw.decode(Components.Schemas.AuditEntryList.self, data).data
        let raws = CRMRaw.object(data)?["data"] as? [Any] ?? []
        return rows.enumerated().map { index, row in
            let entry = index < raws.count ? raws[index] as? [String: Any] : nil
            let changes = entry?["changes"] as? [String: Any] ?? [:]
            return AuditItem(
                id: row.id,
                action: row.action,
                description: row.description,
                by: CRMLogic.text(row.performedByName),
                changes: changes.keys.sorted().map { field in
                    let pair = changes[field] as? [String: Any]
                    return AuditChange(
                        field: field,
                        from: CRMLogic.auditValue(pair.map { JSONValue(any: $0["from"]) }),
                        to: CRMLogic.auditValue(pair.map { JSONValue(any: $0["to"]) })
                    )
                },
                createdAt: row.createdAt
            )
        }
    }

    /// A record's or a task's chat: no channel before its first message.
    func chat(_ entity: EntityRef) async throws -> RecordChat {
        try await run { client in
            let found: Components.Schemas.RecordChannel?
            switch try await client.getRecordChannel(path: .init(entityType: entity.type, entityId: entity.id)) {
            case let .ok(ok): found = try ok.body.json.data?.value1
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
            guard let channel = found else { return RecordChat(channelId: nil, messages: []) }
            switch try await client.listChatMessages(query: .init(channelId: channel.id, limit: 50)) {
            case let .ok(ok):
                let messages = try ok.body.json.data
                    .map { ChatMessage(id: $0.id, content: $0.content, authorId: CRMLogic.text($0.authorId), authorName: CRMLogic.text($0.authorName), createdAt: $0.createdAt) }
                    .enumerated()
                    .sorted { $0.element.createdAt == $1.element.createdAt ? $0.offset < $1.offset : $0.element.createdAt < $1.element.createdAt }
                    .map(\.element)
                return RecordChat(channelId: channel.id, messages: messages)
            case let .default(status, response):
                throw Self.failure(status, try? response.body.json)
            }
        }
    }

    /// Writes in a record's or a task's chat (the first message makes it); the chat's id.
    func sendChat(_ entity: EntityRef, content: String) async throws -> String {
        let channelId = try await run { client -> String in
            switch try await client.postRecordChatMessage(
                path: .init(entityType: entity.type, entityId: entity.id),
                body: .json(.init(content: content))
            ) {
            case let .created(created): return try created.body.json.data.channel.id
            case let .default(status, response): throw Self.failure(status, try? response.body.json)
            }
        }
        changed()
        return channelId
    }

    /// Reads a document picked with `.fileImporter` (at most 50 MB). `read(uri)` in the Android app.
    nonisolated static func readFile(at url: URL) -> ReadResult {
        let name = url.lastPathComponent.isEmpty ? "file" : url.lastPathComponent
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        let values = try? url.resourceValues(forKeys: [.fileSizeKey, .contentTypeKey])
        if let size = values?.fileSize, size > maxUploadBytes { return .failed(name: name) }
        guard let bytes = try? Data(contentsOf: url), bytes.count <= maxUploadBytes else { return .failed(name: name) }
        let type = values?.contentType ?? UTType(filenameExtension: url.pathExtension)
        let mime = type?.preferredMIMEType?.lowercased() ?? "application/octet-stream"
        return .file(PickedFile(name: name, contentType: mime, bytes: bytes))
    }

    // MARK: Mapping (generated types → the app's)

    nonisolated static func address(_ row: Components.Schemas.Address?) -> Address? {
        guard let row else { return nil }
        let street = CRMLogic.text([CRMLogic.text(row.street), CRMLogic.text(row.houseNumber)].compactMap { $0 }.joined(separator: " "))
        let address = Address(
            line1: CRMLogic.text(row.line1) ?? street,
            line2: CRMLogic.text(row.line2),
            postalCode: CRMLogic.text(row.postalCode),
            city: CRMLogic.text(row.city),
            state: CRMLogic.text(row.state) ?? CRMLogic.text(row.province),
            country: CRMLogic.text(row.country)
        )
        return address.isEmpty ? nil : address
    }

    nonisolated static func person(_ row: Components.Schemas.Person, customFields: CustomFieldValues) -> PersonRecord {
        PersonRecord(
            id: row.id,
            name: CRMLogic.resolveName(displayName: row.displayName, fullName: row.fullName, firstName: row.firstName, lastName: row.lastName, email: row.email),
            firstName: CRMLogic.text(row.firstName),
            lastName: CRMLogic.text(row.lastName),
            jobTitle: CRMLogic.text(row.title),
            department: CRMLogic.text(row.department),
            email: row.email ?? "",
            phone: CRMLogic.text(row.directPhone),
            mobile: CRMLogic.text(row.mobilePhone),
            status: CRMLogic.text(row.status),
            lifecycleStage: CRMLogic.text(row.lifecycleStage),
            ownerId: CRMLogic.text(row.ownerId),
            accountManagerId: CRMLogic.text(row.accountManagerId),
            tags: row.tags ?? [],
            language: CRMLogic.text(row.preferredLanguage),
            linkedinUrl: CRMLogic.text(row.linkedinUrl),
            address: address(row.primaryAddress?.value1),
            isLead: row.isLead,
            isSupplier: row.isSupplier,
            notes: CRMLogic.text(row.notes),
            customFields: customFields,
            archivedAt: CRMLogic.text(row.archivedAt),
            createdAt: row.createdAt,
            updatedAt: row.updatedAt
        )
    }

    nonisolated static func company(_ row: Components.Schemas.Company, customFields: CustomFieldValues) -> CompanyRecord {
        CompanyRecord(
            id: row.id,
            name: CRMLogic.resolveName(displayName: row.displayName, name: row.name, email: row.email),
            industry: CRMLogic.text(row.industry),
            website: CRMLogic.text(row.website),
            email: row.email ?? "",
            phone: CRMLogic.text(row.phone),
            mobile: CRMLogic.text(row.mobile),
            description: CRMLogic.text(row.description),
            status: CRMLogic.text(row.status),
            lifecycleStage: CRMLogic.text(row.lifecycleStage),
            ownerId: CRMLogic.text(row.ownerId),
            accountManagerId: CRMLogic.text(row.accountManagerId),
            tags: row.tags ?? [],
            vatNumber: CRMLogic.text(row.vatNumber),
            registrationNumber: CRMLogic.text(row.registrationNumber),
            employeeCount: CRMLogic.text(row.employeeCount),
            language: CRMLogic.text(row.preferredLanguage),
            address: address(row.primaryAddress?.value1),
            isLead: row.isLead,
            isSupplier: row.isSupplier,
            customFields: customFields,
            archivedAt: CRMLogic.text(row.archivedAt),
            createdAt: row.createdAt,
            updatedAt: row.updatedAt
        )
    }

    nonisolated static func deal(_ row: Components.Schemas.Opportunity, customFields: CustomFieldValues) -> Deal {
        Deal(
            id: row.id,
            name: row.name,
            value: CRMLogic.text(row.amount),
            currency: CRMLogic.text(row.currency),
            stageId: CRMLogic.text(row.stageId),
            pipelineId: CRMLogic.text(row.pipeline),
            status: CRMLogic.text(row.status) ?? "open",
            companyId: CRMLogic.text(row.customerId),
            companyName: CRMLogic.text(row.customerName),
            primaryContactId: CRMLogic.text(row.primaryContactId),
            expectedCloseDate: CRMLogic.text(row.closeDate),
            actualCloseDate: CRMLogic.text(row.actualCloseDate),
            probability: row.probability,
            description: CRMLogic.text(row.description),
            ownerId: CRMLogic.text(row.ownerId),
            leadSource: CRMLogic.text(row.leadSource),
            type: CRMLogic.text(row._type),
            nextStep: CRMLogic.text(row.nextStep),
            tags: row.tags ?? [],
            customFields: customFields,
            createdAt: row.createdAt,
            updatedAt: row.updatedAt
        )
    }

    nonisolated static func stage(_ row: Components.Schemas.PipelineStage, pipelineId: String) -> PipelineStage {
        PipelineStage(
            id: row.id,
            name: row.name,
            color: CRMLogic.text(row.color),
            position: row.position,
            pipelineId: row.pipeline ?? pipelineId,
            probability: row.probability,
            isWon: row.isWon == true,
            isLost: row.isLost == true
        )
    }

    nonisolated static func activity(_ row: Components.Schemas.Activity) -> Activity {
        Activity(
            id: row.id,
            type: row._type,
            subject: row.subject,
            description: CRMLogic.text(row.description),
            status: CRMLogic.text(row.status),
            record: CRMLogic.recordOfActivity(
                customerId: row.customerId,
                contactId: row.contactId,
                personId: row.personId,
                relatedTo: row.relatedTo,
                relatedToId: row.relatedToId,
                relatedToName: row.relatedToName
            ),
            assignedToId: CRMLogic.text(row.assignedToId),
            createdAt: row.createdAt
        )
    }

    nonisolated static func note(_ row: Components.Schemas.Activity) -> Note {
        Note(
            id: row.id,
            subject: row.subject,
            html: row.description ?? "",
            isFavorite: row.isFavorite == true,
            record: CRMLogic.recordOfActivity(
                customerId: row.customerId,
                contactId: row.contactId,
                personId: row.personId,
                relatedTo: row.relatedTo,
                relatedToId: row.relatedToId,
                relatedToName: row.relatedToName
            ),
            authorId: CRMLogic.text(row.assignedToId),
            createdAt: row.createdAt,
            updatedAt: row.updatedAt
        )
    }

    nonisolated private static let priorities: Set<String> = ["low", "medium", "high", "urgent"]

    nonisolated private static func taskPerson(_ row: Components.Schemas.TaskPerson) -> TaskPerson {
        TaskPerson(id: row.id, name: row.name ?? "", avatarUrl: CRMLogic.text(row.avatar))
    }

    nonisolated static func task(_ row: Components.Schemas.Task) -> CRMTask {
        let status = CRMLogic.normalizeTaskStatus(row.status)
        let record: RecordRef?
        if let company = row.linkedCompany?.value1 {
            record = RecordRef(kind: .company, id: company.id, name: CRMLogic.text(company.name))
        } else if CRMLogic.text(row.customerId) != nil {
            record = RecordRef(kind: .company, id: row.customerId ?? "")
        } else if let person = row.linkedPerson?.value1 {
            record = RecordRef(kind: .person, id: person.id, name: CRMLogic.text(person.name))
        } else if let personId = CRMLogic.text(row.personId) ?? CRMLogic.text(row.contactId) {
            record = RecordRef(kind: .person, id: personId)
        } else {
            record = nil
        }
        let assignees: [TaskPerson]
        if let list = row.assignees, !list.isEmpty {
            assignees = list.map { taskPerson($0) }
        } else {
            assignees = row.assignee.map { [taskPerson($0.value1)] } ?? []
        }
        let repeatRule = row._repeat?.value1
        return CRMTask(
            id: row.id,
            number: row.number,
            title: row.title,
            description: CRMLogic.text(row.description),
            status: status,
            completed: CRMLogic.isCompleted(status),
            priority: priorities.contains(row.priority) ? row.priority : nil,
            dueDate: CRMLogic.text(row.dueDate),
            labels: row.labels ?? [],
            repeat: CRMLogic.text(repeatRule?.frequency).map { TaskRepeat(frequency: $0, interval: repeatRule?.interval, unit: CRMLogic.text(repeatRule?.unit)) },
            assignees: assignees,
            record: record,
            createdAt: row.createdAt
        )
    }

    nonisolated static func list(_ row: Components.Schemas.CrmList) -> CRMList {
        CRMList(
            id: row.id,
            name: row.name,
            kind: row.kind == "person" ? .person : .company,
            description: CRMLogic.text(row.description),
            memberCount: row.memberCount ?? 0,
            createdAt: row.createdAt,
            updatedAt: row.updatedAt
        )
    }

    nonisolated static func listMember(_ kind: RecordKind, _ row: Components.Schemas.ListMember) -> ListMember {
        let entity = row.entity?.value1
        let detail = kind == .person ? CRMLogic.text(entity?.title) : CRMLogic.text(entity?.industry)
        return ListMember(
            id: row.entityId,
            memberId: row.memberId,
            kind: kind,
            name: CRMLogic.resolveName(
                displayName: entity?.displayName,
                fullName: entity?.fullName,
                firstName: entity?.firstName,
                lastName: entity?.lastName,
                name: entity?.name,
                email: entity?.email
            ),
            subtitle: detail ?? CRMLogic.text(entity?.email),
            email: CRMLogic.text(entity?.email),
            addedAt: row.addedAt
        )
    }

    nonisolated static func sequence(_ row: Components.Schemas.Sequence) -> CRMSequence {
        CRMSequence(
            id: row.id,
            name: row.name,
            description: CRMLogic.text(row.description),
            status: row.status,
            stepCount: row.steps?.count ?? 0,
            enrolledCount: row.enrolledCount ?? 0,
            activeCount: row.activeEnrolledCount ?? 0,
            pendingCount: row.pendingEnrolledCount ?? 0,
            completedCount: row.completedEnrolledCount,
            failedCount: row.failedEnrolledCount,
            lastRunAt: CRMLogic.text(row.lastExecutedAt),
            createdAt: row.createdAt
        )
    }

    nonisolated static func enrollment(_ row: Components.Schemas.SequenceEnrollment) -> SequenceEnrollment {
        SequenceEnrollment(
            id: row.id,
            sequenceId: row.sequenceId,
            personId: row.customerId,
            name: CRMLogic.resolveName(
                fullName: row.customerFullName,
                firstName: row.customerFirstName,
                lastName: row.customerLastName,
                email: row.customerEmail
            ),
            email: CRMLogic.text(row.customerEmail),
            companyName: CRMLogic.text(row.customerCompanyName),
            status: row.status,
            currentStepIndex: row.currentStepIndex ?? 0,
            totalSteps: row.totalSteps ?? 0,
            enrolledAt: CRMLogic.text(row.enrolledAt),
            errorMessage: CRMLogic.text(row.errorMessage),
            completedAt: CRMLogic.text(row.completedAt),
            pausedAt: CRMLogic.text(row.pausedAt),
            unenrolledAt: CRMLogic.text(row.unenrolledAt),
            failedAt: CRMLogic.text(row.failedAt)
        )
    }

    /// A step as the engine reads it (`getStepKind`, `getDelaySeconds` in the
    /// platform): a delay's length is its first positive `days`, `hours`,
    /// `minutes` or `seconds`, a number or a string of one.
    nonisolated static func sequenceStep(_ row: [String: Any]) -> SequenceStepInfo {
        let kind: SequenceStepInfo.Kind
        switch row["type"] as? String {
        case "send_email": kind = .email
        case "delay": kind = .delay
        case "condition": kind = .condition
        default: kind = .other
        }
        var seconds = 0
        if kind == .delay, let config = row["config"] as? [String: Any] {
            for (field, size) in [("days", 86_400), ("hours", 3_600), ("minutes", 60), ("seconds", 1)] {
                let value = config[field]
                let amount = (value as? NSNumber)?.doubleValue ?? Double((value as? String)?.trimmingCharacters(in: .whitespaces) ?? "") ?? 0
                if amount > 0 {
                    seconds = Int(amount * Double(size))
                    break
                }
            }
        }
        let name = (row["name"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
        return SequenceStepInfo(kind: kind, name: name?.isEmpty == false ? name : nil, delaySeconds: seconds)
    }

    // MARK: Payloads (the app's → what the server takes)

    /// The link fields of an activity or note: `relatedTo*` plus `customerId` or `contactId`.
    struct RecordLink: Equatable {
        let relatedTo: String
        let relatedToId: String
        let relatedToName: String?
        let customerId: String?
        let contactId: String?
    }

    nonisolated static func recordLink(_ record: RecordRef?) -> RecordLink? {
        guard let record else { return nil }
        return RecordLink(
            relatedTo: record.kind.rawValue,
            relatedToId: record.id,
            relatedToName: CRMLogic.text(record.name),
            customerId: record.kind == .company ? record.id : nil,
            contactId: record.kind == .person ? record.id : nil
        )
    }

    /// An address to send: `null` when every line is empty, so it clears.
    nonisolated static func addressJSON(_ address: Address?) -> Any {
        guard let address else { return NSNull() }
        var lines: [String: Any] = [:]
        let pairs: [(String, String?)] = [
            ("line1", address.line1), ("line2", address.line2), ("postalCode", address.postalCode),
            ("city", address.city), ("state", address.state), ("country", address.country),
        ]
        for (key, value) in pairs {
            if let text = CRMLogic.text(value) { lines[key] = text }
        }
        if lines.isEmpty { return NSNull() }
        return lines
    }

    nonisolated static func personPayload(_ input: PersonInput) -> [String: Any] {
        var body = Payload()
        body.text("firstName", input.firstName)
        body.text("lastName", input.lastName)
        body.text("title", input.jobTitle)
        body.text("department", input.department)
        body.text("email", input.email)
        body.text("directPhone", input.phone)
        body.text("mobilePhone", input.mobile)
        body.put("notes", input.notes)
        body.put("status", input.status)
        body.clearable("lifecycleStage", input.lifecycleStage)
        body.clearable("ownerId", input.ownerId)
        body.clearable("accountManagerId", input.accountManagerId)
        body.put("tags", input.tags)
        body.put("preferredLanguage", input.language)
        body.text("linkedinUrl", input.linkedinUrl)
        if let address = input.address { body.values["primaryAddress"] = addressJSON(address.value) }
        body.put("isLead", input.isLead)
        body.put("isSupplier", input.isSupplier)
        body.custom(input.customFields)
        if let company = input.companyId, !company.isEmpty {
            body.values["companyIds"] = [company]
            body.values["primaryCompanyId"] = company
        }
        return body.values
    }

    nonisolated static func companyPayload(_ input: CompanyInput) -> [String: Any] {
        var body = Payload()
        body.text("name", input.name)
        body.text("industry", input.industry)
        body.text("website", input.website)
        body.text("email", input.email)
        body.text("phone", input.phone)
        body.text("mobile", input.mobile)
        body.put("description", input.description)
        body.put("status", input.status)
        body.clearable("lifecycleStage", input.lifecycleStage)
        body.clearable("ownerId", input.ownerId)
        body.clearable("accountManagerId", input.accountManagerId)
        body.put("tags", input.tags)
        body.text("vatNumber", input.vatNumber)
        body.text("registrationNumber", input.registrationNumber)
        body.text("employeeCount", input.employeeCount)
        body.put("preferredLanguage", input.language)
        if let address = input.address { body.values["primaryAddress"] = addressJSON(address.value) }
        body.put("isLead", input.isLead)
        body.put("isSupplier", input.isSupplier)
        body.custom(input.customFields)
        return body.values
    }

    nonisolated static func dealPayload(_ input: DealUpdate) -> [String: Any] {
        var body = Payload()
        body.text("name", input.name)
        body.put("amount", input.amount.map(CRMLogic.amountString))
        body.put("currency", input.currency)
        if let stageId = input.stageId {
            body.values["stageId"] = stageId
            body.values["stage"] = stageId
        }
        body.put("status", input.status)
        body.put("probability", input.probability)
        body.clearable("closeDate", input.closeDate)
        body.put("description", input.description)
        body.put("ownerId", input.ownerId)
        body.text("leadSource", input.leadSource)
        body.text("type", input.type)
        body.text("nextStep", input.nextStep)
        body.put("tags", input.tags)
        body.custom(input.customFields)
        body.put("customerId", input.companyId)
        body.put("primaryContactId", input.primaryContactId)
        return body.values
    }

    nonisolated private static func repeatInput(_ rule: TaskRepeat) -> Components.Schemas.TaskRepeatInput {
        Components.Schemas.TaskRepeatInput(
            frequency: Components.Schemas.TaskRepeatInput.FrequencyPayload(rawValue: rule.frequency) ?? .custom,
            interval: rule.interval,
            unit: rule.unit.flatMap { Components.Schemas.TaskRepeatInput.UnitPayload(rawValue: $0) }
        )
    }

    nonisolated static func repeatJSON(_ rule: TaskRepeat?) -> Any {
        guard let rule else { return NSNull() }
        var json: [String: Any] = ["frequency": rule.frequency]
        if let interval = rule.interval { json["interval"] = JSONValue.number(interval).foundationValue }
        if let unit = rule.unit { json["unit"] = unit }
        return json
    }

    /// A task update: a `Change` with nil clears the field (as the Expo app's `taskPayload` in update mode).
    nonisolated static func taskPayload(_ input: TaskInput) -> [String: Any] {
        var body = Payload()
        body.put("title", input.title?.trimmed)
        if let description = input.description { body.orNull("description", CRMLogic.text(description.value)) }
        body.put("status", input.status)
        if let priority = input.priority, !priority.isEmpty { body.values["priority"] = priority }
        body.clearable("dueDate", input.dueDate)
        body.put("labels", input.labels)
        if let rule = input.repeat { body.values["repeat"] = repeatJSON(rule.value) }
        if let change = input.assigneeIds {
            body.orNull("assigneeIds", change.value.flatMap { $0.isEmpty ? nil : $0 })
        }
        if let change = input.record {
            let record = change.value
            body.orNull("customerId", record?.kind == .company ? record?.id : nil)
            body.orNull("personId", record?.kind == .person ? record?.id : nil)
        }
        return body.values
    }
}

/// A JSON body under construction (Kotlin's `buildJsonObject` helpers).
private struct Payload {
    var values: [String: Any] = [:]

    /// Trimmed text, when given.
    mutating func text(_ key: String, _ value: String?) {
        if let value { values[key] = value.trimmed }
    }

    /// The value as is, when given.
    mutating func put<T>(_ key: String, _ value: T?) {
        if let value { values[key] = value }
    }

    /// A value that may clear the field: `null` for `Change(nil)`.
    mutating func clearable(_ key: String, _ change: Change<String>?) {
        if let change { orNull(key, change.value) }
    }

    /// The value, or `null`.
    mutating func orNull<T>(_ key: String, _ value: T?) {
        if let value {
            values[key] = value
        } else {
            values[key] = NSNull()
        }
    }

    mutating func custom(_ fields: CustomFieldValues?) {
        if let fields { values["customFields"] = fields.mapValues(\.foundationValue) }
    }
}
