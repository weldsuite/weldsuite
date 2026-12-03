package com.weldsuite.weldcrm

import kotlinx.serialization.json.JsonElement

/** A company or a person: the two records the CRM keeps. */
enum class RecordKind(val value: String) {
    COMPANY("company"),
    PERSON("person"),
    ;

    companion object {
        fun of(value: String?): RecordKind? = entries.firstOrNull { it.value == value }
    }
}

/** A link to a company or person, with its name when known. */
data class RecordRef(val kind: RecordKind, val id: String, val name: String? = null)

/** A page of a cursor-paginated list. */
data class Page<T>(val items: List<T>, val totalCount: Int, val hasMore: Boolean, val cursor: String?)

/** Custom field values by slug, as the server keeps them (any JSON). */
typealias CustomFieldValues = Map<String, JsonElement>

data class Address(
    val line1: String? = null,
    val line2: String? = null,
    val postalCode: String? = null,
    val city: String? = null,
    val state: String? = null,
    val country: String? = null,
) {
    val isEmpty: Boolean get() = listOf(line1, line2, postalCode, city, state, country).all { it.isNullOrBlank() }
}

data class Activity(
    val id: String,
    val type: String,
    val subject: String,
    val description: String?,
    val status: String?,
    val record: RecordRef?,
    val assignedToId: String?,
    val createdAt: String,
)

data class PersonRecord(
    val id: String,
    val name: String,
    val firstName: String?,
    val lastName: String?,
    val jobTitle: String?,
    val department: String?,
    val email: String,
    val phone: String?,
    val mobile: String?,
    val status: String?,
    val lifecycleStage: String?,
    val ownerId: String?,
    val accountManagerId: String?,
    val tags: List<String>,
    val language: String?,
    val linkedinUrl: String?,
    val address: Address?,
    val isLead: Boolean,
    val isSupplier: Boolean,
    val notes: String?,
    val customFields: CustomFieldValues,
    val archivedAt: String?,
    val createdAt: String,
    val updatedAt: String,
)

data class CompanyRecord(
    val id: String,
    val name: String,
    val industry: String?,
    val website: String?,
    val email: String,
    val phone: String?,
    val mobile: String?,
    val description: String?,
    val status: String?,
    val lifecycleStage: String?,
    val ownerId: String?,
    val accountManagerId: String?,
    val tags: List<String>,
    val vatNumber: String?,
    val registrationNumber: String?,
    val employeeCount: String?,
    val language: String?,
    val address: Address?,
    val isLead: Boolean,
    val isSupplier: Boolean,
    val customFields: CustomFieldValues,
    val archivedAt: String?,
    val createdAt: String,
    val updatedAt: String,
)

/** A person's link to a company, seen from the person. */
data class PersonCompany(
    val linkId: String,
    val companyId: String,
    val name: String,
    val industry: String?,
    val role: String?,
    val isPrimary: Boolean,
)

/** A person's link to a company, seen from the company. */
data class CompanyPerson(
    val linkId: String,
    val personId: String,
    val name: String,
    val email: String?,
    val role: String?,
    val isPrimary: Boolean,
)

/** A value to send that may also clear the field: `Change(null)` sends `null`. */
data class Change<out T>(val value: T?)

/**
 * A person's fields to send. A null property is left out (unchanged); a
 * [Change] with a null value clears the field.
 */
data class PersonInput(
    val firstName: String? = null,
    val lastName: String? = null,
    val jobTitle: String? = null,
    val department: String? = null,
    val email: String? = null,
    val phone: String? = null,
    val mobile: String? = null,
    val notes: String? = null,
    val status: String? = null,
    val lifecycleStage: Change<String>? = null,
    val ownerId: Change<String>? = null,
    val accountManagerId: Change<String>? = null,
    val tags: List<String>? = null,
    val language: String? = null,
    val linkedinUrl: String? = null,
    val address: Change<Address>? = null,
    val isLead: Boolean? = null,
    val isSupplier: Boolean? = null,
    val customFields: CustomFieldValues? = null,
    /** On create: the company the person works for (also their primary one). */
    val companyId: String? = null,
)

/** A company's fields to send, as [PersonInput]. */
data class CompanyInput(
    val name: String? = null,
    val industry: String? = null,
    val website: String? = null,
    val email: String? = null,
    val phone: String? = null,
    val mobile: String? = null,
    val description: String? = null,
    val status: String? = null,
    val lifecycleStage: Change<String>? = null,
    val ownerId: Change<String>? = null,
    val accountManagerId: Change<String>? = null,
    val tags: List<String>? = null,
    val vatNumber: String? = null,
    val registrationNumber: String? = null,
    val employeeCount: String? = null,
    val language: String? = null,
    val address: Change<Address>? = null,
    val isLead: Boolean? = null,
    val isSupplier: Boolean? = null,
    val customFields: CustomFieldValues? = null,
)

/** The activity types a person can log by hand. */
enum class LoggableActivityType(val value: String) {
    CALL("call"),
    EMAIL("email"),
    MEETING("meeting"),
    NOTE("note"),
}

data class ActivityInput(
    val type: LoggableActivityType,
    val subject: String,
    val description: String? = null,
    val record: RecordRef? = null,
    val opportunityId: String? = null,
)

data class PipelineStage(
    val id: String,
    val name: String,
    val color: String?,
    val position: Int,
    val pipelineId: String,
    val probability: Int?,
    val isWon: Boolean,
    val isLost: Boolean,
)

data class Pipeline(val id: String, val name: String, val color: String?, val stages: List<PipelineStage>)

data class Deal(
    val id: String,
    val name: String,
    /** The amount as the server sends it (a decimal string). */
    val value: String?,
    val currency: String?,
    val stageId: String?,
    val pipelineId: String?,
    /** open, won, lost or abandoned. */
    val status: String,
    val companyId: String?,
    val companyName: String?,
    val primaryContactId: String?,
    val expectedCloseDate: String?,
    val actualCloseDate: String?,
    val probability: Int?,
    val description: String?,
    val ownerId: String?,
    val leadSource: String?,
    val type: String?,
    val nextStep: String?,
    val tags: List<String>,
    val customFields: CustomFieldValues,
    val createdAt: String,
    val updatedAt: String,
)

data class DealInput(
    val name: String,
    val companyId: String,
    val amount: Double? = null,
    val currency: String? = null,
    val stageId: String? = null,
    val probability: Int? = null,
    val closeDate: String? = null,
    val notes: String? = null,
    val pipelineId: String? = null,
    val primaryContactId: String? = null,
)

/** A deal's fields to change; a null property is left out, [Change] may clear. */
data class DealUpdate(
    val name: String? = null,
    val amount: Double? = null,
    val currency: String? = null,
    val stageId: String? = null,
    val status: String? = null,
    val probability: Int? = null,
    val closeDate: Change<String>? = null,
    val description: String? = null,
    val ownerId: String? = null,
    val leadSource: String? = null,
    val type: String? = null,
    val nextStep: String? = null,
    val tags: List<String>? = null,
    val customFields: CustomFieldValues? = null,
    val companyId: String? = null,
    val primaryContactId: String? = null,
)

/** A workspace member, for owners, account managers and assignees. */
data class Member(val userId: String, val name: String, val email: String?, val avatarUrl: String?)

data class CustomFieldOption(val label: String, val value: String, val color: String?)

data class CustomFieldDefinition(
    val id: String,
    val slug: String,
    val name: String,
    /** text, textarea, number, date, single_select, multi_select, boolean, url, email, phone, currency, rating, file, user_ref or entity_ref. */
    val fieldType: String,
    val options: List<CustomFieldOption>,
    val required: Boolean,
)

/** A company status (`/api/customer-statuses`): its slug is what a record stores. */
data class StatusOption(val value: String, val label: String, val color: String?)

data class Note(
    val id: String,
    val subject: String,
    val html: String,
    val isFavorite: Boolean,
    val record: RecordRef?,
    val authorId: String?,
    val createdAt: String,
    val updatedAt: String,
)

/** A note as the editor shows it: a title and plain text. */
data class NoteParts(val title: String, val text: String)

data class TaskPerson(val id: String, val name: String, val avatarUrl: String?)

/** How a task repeats: `daily`, `weekly`, `biweekly`, `monthly`, `yearly` or `custom` (every [interval] [unit]). */
data class TaskRepeat(val frequency: String, val interval: Double? = null, val unit: String? = null)

data class CrmTask(
    val id: String,
    val number: Int?,
    val title: String,
    val description: String?,
    /** One of [CrmLogic.TASK_STATUSES]. */
    val status: String,
    val completed: Boolean,
    /** low, medium, high or urgent. */
    val priority: String?,
    val dueDate: String?,
    val labels: List<String>,
    val repeat: TaskRepeat?,
    val assignees: List<TaskPerson>,
    val record: RecordRef?,
    val createdAt: String,
)

/** A task's fields to send; a null property is left out, [Change] may clear (on update). */
data class TaskInput(
    val title: String? = null,
    val description: Change<String>? = null,
    val status: String? = null,
    val priority: String? = null,
    val dueDate: Change<String>? = null,
    val labels: List<String>? = null,
    val repeat: Change<TaskRepeat>? = null,
    val assigneeIds: Change<List<String>>? = null,
    val record: Change<RecordRef>? = null,
)

data class CrmList(
    val id: String,
    val name: String,
    val kind: RecordKind,
    val description: String?,
    val memberCount: Int,
    val createdAt: String,
    val updatedAt: String,
)

data class ListMember(
    /** The company's or person's id. */
    val id: String,
    val memberId: String,
    val kind: RecordKind,
    val name: String,
    val subtitle: String?,
    val email: String?,
    val addedAt: String,
)

data class Sequence(
    val id: String,
    val name: String,
    val description: String?,
    /** draft, active, paused or archived. */
    val status: String,
    val stepCount: Int,
    val enrolledCount: Int,
    val activeCount: Int,
    val pendingCount: Int,
    val completedCount: Int?,
    val failedCount: Int?,
    val lastRunAt: String?,
    val createdAt: String,
)

data class SequenceEnrollment(
    val id: String,
    val sequenceId: String,
    val personId: String,
    val name: String,
    val email: String?,
    val companyName: String?,
    val status: String,
    val currentStepIndex: Int,
    val totalSteps: Int,
    val enrolledAt: String?,
    val errorMessage: String?,
)

data class EmailItem(
    val id: String,
    val subject: String,
    val fromName: String?,
    val fromEmail: String?,
    val preview: String?,
    val date: String,
    val isRead: Boolean,
    val hasAttachments: Boolean,
)

data class CallItem(
    val id: String,
    /** inbound or outbound. */
    val direction: String,
    val status: String,
    val number: String,
    val startedAt: String,
    val duration: Int?,
)

data class MeetingItem(
    val id: String,
    val title: String,
    val status: String,
    val start: String?,
    val end: String?,
    val attendeeCount: Int,
)

data class FileItem(
    val id: String,
    val name: String,
    val mimeType: String?,
    val size: Long?,
    val url: String?,
    val createdAt: String?,
)

data class AuditChange(val field: String, val from: String, val to: String)

data class AuditItem(
    val id: String,
    val action: String,
    val description: String,
    val by: String?,
    val changes: List<AuditChange>,
    val createdAt: String,
)

data class ChatMessage(
    val id: String,
    val content: String,
    val authorId: String?,
    val authorName: String?,
    val createdAt: String,
)

/** A record's chat: null channel before its first message. */
data class RecordChat(val channelId: String?, val messages: List<ChatMessage>)

/** A file someone picked to attach to a record, read into memory. */
class PickedFile(val name: String, val contentType: String, val bytes: ByteArray)

/** Where the app can go: the Expo app's routes. */
sealed interface CrmRoute {
    data object Home : CrmRoute
    /** The companies tab; [filter] all, leads or suppliers (the `filter` query). */
    data class Companies(val filter: String? = null) : CrmRoute
    data class People(val filter: String? = null) : CrmRoute

    /** The tasks tab; [create] opens a new task (Home's "New task", `new=1`). */
    data class Tasks(val create: Boolean = false) : CrmRoute
    data object More : CrmRoute

    /** A company; [tab] opens one of its tabs, [edit] its edit form. */
    data class Company(val id: String, val name: String? = null, val tab: String? = null, val edit: Boolean = false) : CrmRoute
    data class Person(val id: String, val name: String? = null, val tab: String? = null, val edit: Boolean = false) : CrmRoute

    data object NewCompany : CrmRoute
    data class NewPerson(val companyId: String? = null, val companyName: String? = null) : CrmRoute
    data class Deal(val id: String, val name: String? = null) : CrmRoute
    data class NewDeal(
        val pipelineId: String? = null,
        val stageId: String? = null,
        val companyId: String? = null,
        val companyName: String? = null,
        val personId: String? = null,
        val personName: String? = null,
    ) : CrmRoute
    /** The deals board; [create] starts a deal in the first stage (`new=1`). */
    data class Deals(val create: Boolean = false) : CrmRoute
    data object Lists : CrmRoute
    data class ListDetail(val id: String, val name: String? = null, val kind: RecordKind? = null) : CrmRoute
    data object Notes : CrmRoute

    /** A note; `id == null` writes a new one, linked to [record] when given. */
    data class Note(val id: String?, val record: RecordRef? = null) : CrmRoute
    data object Sequences : CrmRoute
    data class SequenceDetail(val id: String, val name: String? = null) : CrmRoute
    data class NewActivity(val record: RecordRef? = null, val opportunityId: String? = null) : CrmRoute
}
