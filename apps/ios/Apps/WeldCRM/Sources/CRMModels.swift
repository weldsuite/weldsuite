import Foundation

// WeldCRM's models, as the screens see them. The same as `CrmModels.kt` in
// the Android app; Swift names that clash with the standard library or SwiftUI
// carry a CRM prefix (`CRMTask`, `CRMList`, `CRMSequence`, `CRMRoute`).

/// A company or a person: the two records the CRM keeps.
enum RecordKind: String, CaseIterable, Hashable, Sendable {
    case company
    case person

    static func of(_ value: String?) -> RecordKind? {
        guard let value else { return nil }
        return RecordKind(rawValue: value)
    }
}

/// A link to a company or person, with its name when known.
struct RecordRef: Hashable, Sendable {
    let kind: RecordKind
    let id: String
    var name: String? = nil

    /// The record as a history or a chat names it.
    var entity: EntityRef { EntityRef(type: kind.rawValue, id: id) }
}

/// What a history or a chat is about: a company, a person or a task
/// (`entityType` and `entityId` on the server).
struct EntityRef: Hashable, Sendable {
    let type: String
    let id: String
}

/// A page of a cursor-paginated list.
struct Page<T> {
    let items: [T]
    let totalCount: Int
    let hasMore: Bool
    let cursor: String?
}

/// Any JSON value, as a custom field or an audit entry keeps it.
enum JSONValue: Hashable, Sendable {
    case null
    case bool(Bool)
    case number(Double)
    case string(String)
    case array([JSONValue])
    case object([String: JSONValue])
}

/// Custom field values by slug, as the server keeps them (any JSON).
typealias CustomFieldValues = [String: JSONValue]

struct Address: Hashable, Sendable {
    var line1: String? = nil
    var line2: String? = nil
    var postalCode: String? = nil
    var city: String? = nil
    var state: String? = nil
    var country: String? = nil

    var isEmpty: Bool {
        [line1, line2, postalCode, city, state, country].allSatisfy { ($0 ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    }
}

struct Activity: Identifiable, Hashable, Sendable {
    let id: String
    let type: String
    let subject: String
    let description: String?
    let status: String?
    let record: RecordRef?
    let assignedToId: String?
    let createdAt: String
}

struct PersonRecord: Identifiable, Hashable, Sendable {
    let id: String
    let name: String
    let firstName: String?
    let lastName: String?
    let jobTitle: String?
    let department: String?
    let email: String
    let phone: String?
    let mobile: String?
    let status: String?
    let lifecycleStage: String?
    let ownerId: String?
    let accountManagerId: String?
    let tags: [String]
    let language: String?
    let linkedinUrl: String?
    let address: Address?
    let isLead: Bool
    let isSupplier: Bool
    let notes: String?
    let customFields: CustomFieldValues
    let archivedAt: String?
    let createdAt: String
    let updatedAt: String
}

struct CompanyRecord: Identifiable, Hashable, Sendable {
    let id: String
    let name: String
    let industry: String?
    let website: String?
    let email: String
    let phone: String?
    let mobile: String?
    let description: String?
    let status: String?
    let lifecycleStage: String?
    let ownerId: String?
    let accountManagerId: String?
    let tags: [String]
    let vatNumber: String?
    let registrationNumber: String?
    let employeeCount: String?
    let language: String?
    let address: Address?
    let isLead: Bool
    let isSupplier: Bool
    let customFields: CustomFieldValues
    let archivedAt: String?
    let createdAt: String
    let updatedAt: String
}

/// A person's link to a company, seen from the person.
struct PersonCompany: Identifiable, Hashable, Sendable {
    let linkId: String
    let companyId: String
    let name: String
    let industry: String?
    let role: String?
    let isPrimary: Bool

    var id: String { linkId }
}

/// A person's link to a company, seen from the company.
struct CompanyPerson: Identifiable, Hashable, Sendable {
    let linkId: String
    let personId: String
    let name: String
    let email: String?
    let role: String?
    let isPrimary: Bool

    var id: String { linkId }
}

/// A value to send that may also clear the field: `Change(nil)` sends `null`.
struct Change<T> {
    let value: T?

    init(_ value: T?) {
        self.value = value
    }
}

extension Change: Equatable where T: Equatable {}
extension Change: Hashable where T: Hashable {}
extension Change: Sendable where T: Sendable {}

/// A person's fields to send. A nil property is left out (unchanged); a
/// `Change` with a nil value clears the field.
struct PersonInput: Hashable, Sendable {
    var firstName: String? = nil
    var lastName: String? = nil
    var jobTitle: String? = nil
    var department: String? = nil
    var email: String? = nil
    var phone: String? = nil
    var mobile: String? = nil
    var notes: String? = nil
    var status: String? = nil
    var lifecycleStage: Change<String>? = nil
    var ownerId: Change<String>? = nil
    var accountManagerId: Change<String>? = nil
    var tags: [String]? = nil
    var language: String? = nil
    var linkedinUrl: String? = nil
    var address: Change<Address>? = nil
    var isLead: Bool? = nil
    var isSupplier: Bool? = nil
    var customFields: CustomFieldValues? = nil
    /// On create: the company the person works for (also their primary one).
    var companyId: String? = nil
}

/// A company's fields to send, as `PersonInput`.
struct CompanyInput: Hashable, Sendable {
    var name: String? = nil
    var industry: String? = nil
    var website: String? = nil
    var email: String? = nil
    var phone: String? = nil
    var mobile: String? = nil
    var description: String? = nil
    var status: String? = nil
    var lifecycleStage: Change<String>? = nil
    var ownerId: Change<String>? = nil
    var accountManagerId: Change<String>? = nil
    var tags: [String]? = nil
    var vatNumber: String? = nil
    var registrationNumber: String? = nil
    var employeeCount: String? = nil
    var language: String? = nil
    var address: Change<Address>? = nil
    var isLead: Bool? = nil
    var isSupplier: Bool? = nil
    var customFields: CustomFieldValues? = nil
}

/// The activity types a person can log by hand.
enum LoggableActivityType: String, CaseIterable, Hashable, Sendable {
    case call
    case email
    case meeting
    case note
}

struct ActivityInput: Hashable, Sendable {
    let type: LoggableActivityType
    let subject: String
    var description: String? = nil
    var record: RecordRef? = nil
    var opportunityId: String? = nil
}

struct PipelineStage: Identifiable, Hashable, Sendable {
    let id: String
    let name: String
    let color: String?
    let position: Int
    let pipelineId: String
    let probability: Int?
    let isWon: Bool
    let isLost: Bool
}

struct Pipeline: Identifiable, Hashable, Sendable {
    let id: String
    let name: String
    let color: String?
    let stages: [PipelineStage]
}

struct Deal: Identifiable, Hashable, Sendable {
    let id: String
    let name: String
    /// The amount as the server sends it (a decimal string).
    let value: String?
    let currency: String?
    let stageId: String?
    let pipelineId: String?
    /// open, won, lost or abandoned.
    let status: String
    let companyId: String?
    let companyName: String?
    let primaryContactId: String?
    let expectedCloseDate: String?
    let actualCloseDate: String?
    let probability: Int?
    let description: String?
    let ownerId: String?
    let leadSource: String?
    let type: String?
    let nextStep: String?
    let tags: [String]
    let customFields: CustomFieldValues
    let createdAt: String
    let updatedAt: String
}

struct DealInput: Hashable, Sendable {
    let name: String
    let companyId: String
    var amount: Double? = nil
    var currency: String? = nil
    var stageId: String? = nil
    var probability: Int? = nil
    var closeDate: String? = nil
    var notes: String? = nil
    var pipelineId: String? = nil
    var primaryContactId: String? = nil
}

/// A deal's fields to change; a nil property is left out, `Change` may clear.
struct DealUpdate: Hashable, Sendable {
    var name: String? = nil
    var amount: Double? = nil
    var currency: String? = nil
    var stageId: String? = nil
    var status: String? = nil
    var probability: Int? = nil
    var closeDate: Change<String>? = nil
    var description: String? = nil
    var ownerId: String? = nil
    var leadSource: String? = nil
    var type: String? = nil
    var nextStep: String? = nil
    var tags: [String]? = nil
    var customFields: CustomFieldValues? = nil
    var companyId: String? = nil
    var primaryContactId: String? = nil
}

/// A workspace member, for owners, account managers and assignees.
struct Member: Identifiable, Hashable, Sendable {
    let userId: String
    let name: String
    let email: String?
    let avatarUrl: String?

    var id: String { userId }
}

struct CustomFieldOption: Hashable, Sendable {
    let label: String
    let value: String
    let color: String?
}

struct CustomFieldDefinition: Identifiable, Hashable, Sendable {
    let id: String
    let slug: String
    let name: String
    /// text, textarea, number, date, single_select, multi_select, boolean, url, email, phone, currency, rating, file, user_ref or entity_ref.
    let fieldType: String
    let options: [CustomFieldOption]
    let required: Bool
}

/// A company status (`/api/customer-statuses`): its slug is what a record stores.
struct StatusOption: Hashable, Sendable {
    let value: String
    let label: String
    let color: String?
}

struct Note: Identifiable, Hashable, Sendable {
    let id: String
    let subject: String
    let html: String
    let isFavorite: Bool
    let record: RecordRef?
    let authorId: String?
    let createdAt: String
    let updatedAt: String
}

/// A note as the editor shows it: a title and plain text.
struct NoteParts: Hashable, Sendable {
    let title: String
    let text: String
}

struct TaskPerson: Identifiable, Hashable, Sendable {
    let id: String
    let name: String
    let avatarUrl: String?
}

/// How a task repeats: `daily`, `weekly`, `biweekly`, `monthly`, `yearly` or `custom` (every `interval` `unit`).
struct TaskRepeat: Hashable, Sendable {
    let frequency: String
    var interval: Double? = nil
    var unit: String? = nil
}

struct CRMTask: Identifiable, Hashable, Sendable {
    let id: String
    let number: Int?
    let title: String
    let description: String?
    /// One of `CRMLogic.taskStatuses`.
    let status: String
    let completed: Bool
    /// low, medium, high or urgent.
    let priority: String?
    let dueDate: String?
    let labels: [String]
    let `repeat`: TaskRepeat?
    let assignees: [TaskPerson]
    let record: RecordRef?
    let createdAt: String
}

/// A task's fields to send; a nil property is left out, `Change` may clear (on update).
struct TaskInput: Hashable, Sendable {
    var title: String? = nil
    var description: Change<String>? = nil
    var status: String? = nil
    var priority: String? = nil
    var dueDate: Change<String>? = nil
    var labels: [String]? = nil
    var `repeat`: Change<TaskRepeat>? = nil
    var assigneeIds: Change<[String]>? = nil
    var record: Change<RecordRef>? = nil
}

struct CRMList: Identifiable, Hashable, Sendable {
    let id: String
    let name: String
    let kind: RecordKind
    let description: String?
    let memberCount: Int
    let createdAt: String
    let updatedAt: String
}

struct ListMember: Identifiable, Hashable, Sendable {
    /// The company's or person's id.
    let id: String
    let memberId: String
    let kind: RecordKind
    let name: String
    let subtitle: String?
    let email: String?
    let addedAt: String
}

struct CRMSequence: Identifiable, Hashable, Sendable {
    let id: String
    let name: String
    let description: String?
    /// draft, active, paused or archived.
    let status: String
    let stepCount: Int
    let enrolledCount: Int
    let activeCount: Int
    let pendingCount: Int
    let completedCount: Int?
    let failedCount: Int?
    let lastRunAt: String?
    let createdAt: String
    /// Read with the sequence itself only; a list leaves them out.
    var steps: [SequenceStepInfo] = []
}

/// A step of a sequence as the enrollment timeline reads it (the platform's
/// `enrollment-progress.ts`).
struct SequenceStepInfo: Hashable, Sendable {
    enum Kind: Hashable, Sendable { case email, delay, condition, other }

    let kind: Kind
    let name: String?
    /// A delay's length (0 for any other step, or a length still a `{{variable}}`).
    let delaySeconds: Int
}

struct SequenceEnrollment: Identifiable, Hashable, Sendable {
    let id: String
    let sequenceId: String
    let personId: String
    let name: String
    let email: String?
    let companyName: String?
    let status: String
    let currentStepIndex: Int
    let totalSteps: Int
    let enrolledAt: String?
    let errorMessage: String?
    var completedAt: String?
    var pausedAt: String?
    var unenrolledAt: String?
    var failedAt: String?
}

struct EmailItem: Identifiable, Hashable, Sendable {
    let id: String
    let subject: String
    let fromName: String?
    let fromEmail: String?
    let preview: String?
    let date: String
    let isRead: Bool
    let hasAttachments: Bool
}

struct CallItem: Identifiable, Hashable, Sendable {
    let id: String
    /// inbound or outbound.
    let direction: String
    let status: String
    let number: String
    let startedAt: String
    let duration: Int?
}

struct MeetingItem: Identifiable, Hashable, Sendable {
    let id: String
    let title: String
    let status: String
    let start: String?
    let end: String?
    let attendeeCount: Int
}

struct FileItem: Identifiable, Hashable, Sendable {
    let id: String
    let name: String
    let mimeType: String?
    let size: Int64?
    let url: String?
    let createdAt: String?
}

struct AuditChange: Hashable, Sendable {
    let field: String
    let from: String
    let to: String
}

struct AuditItem: Identifiable, Hashable, Sendable {
    let id: String
    let action: String
    let description: String
    let by: String?
    let changes: [AuditChange]
    let createdAt: String
}

struct ChatMessage: Identifiable, Hashable, Sendable {
    let id: String
    let content: String
    let authorId: String?
    let authorName: String?
    let createdAt: String
}

/// A record's chat: nil channel before its first message.
struct RecordChat: Hashable, Sendable {
    let channelId: String?
    let messages: [ChatMessage]
}

/// A file someone picked to attach to a record, read into memory.
struct PickedFile: Hashable, Sendable {
    let name: String
    let contentType: String
    let bytes: Data
}

/// Where the app can go: the Expo app's routes. `CrmRoute` in the Android app.
enum CRMRoute: Hashable, Sendable {
    case home
    /// The companies tab; `filter` all, leads or suppliers (the `filter` query).
    case companies(filter: String? = nil)
    case people(filter: String? = nil)
    /// The tasks tab; `create` opens a new task (Home's "New task", `new=1`).
    case tasks(create: Bool = false)
    case more

    /// A company; `tab` opens one of its tabs, `edit` its edit form.
    case company(id: String, name: String? = nil, tab: String? = nil, edit: Bool = false)
    case person(id: String, name: String? = nil, tab: String? = nil, edit: Bool = false)
    /// A task's page; `title` shows while it loads.
    case task(id: String, title: String? = nil)
    /// A person's run through a sequence, opened from the sequence's people.
    case enrollment(SequenceEnrollment, sequenceName: String?)

    case newCompany
    case newPerson(companyId: String? = nil, companyName: String? = nil)
    case deal(id: String, name: String? = nil)
    case newDeal(NewDealRoute = NewDealRoute())
    /// The deals board; `create` starts a deal in the first stage (`new=1`).
    case deals(create: Bool = false)
    case lists
    case listDetail(id: String, name: String? = nil, kind: RecordKind? = nil)
    case notes
    /// A note; `id == nil` writes a new one, linked to `record` when given.
    case note(id: String?, record: RecordRef? = nil)
    case sequences
    case sequenceDetail(id: String, name: String? = nil)
    case newActivity(record: RecordRef? = nil, opportunityId: String? = nil)
    /// The settings every app has (and switching workspace), from the avatar menu.
    case settings
    /// A tab's search screen: its list, with the search field in the header.
    case search(CRMTab)
}

/// What a new deal starts with (`CrmRoute.NewDeal`).
struct NewDealRoute: Hashable, Sendable {
    var pipelineId: String? = nil
    var stageId: String? = nil
    var companyId: String? = nil
    var companyName: String? = nil
    var personId: String? = nil
    var personName: String? = nil
}

/// The five tabs.
enum CRMTab: String, CaseIterable, Hashable, Sendable {
    case tasks
    case companies
    case people
    case deals
    case sequences
}
