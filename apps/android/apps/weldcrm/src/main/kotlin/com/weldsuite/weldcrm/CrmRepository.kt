package com.weldsuite.weldcrm

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.KSerializer
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.weldsuite.api.weldcrm.apis.DefaultApi
import org.weldsuite.api.weldcrm.models.AddListMembersInput
import org.weldsuite.api.weldcrm.models.AuditEntryList
import org.weldsuite.api.weldcrm.models.CompanyResponse
import org.weldsuite.api.weldcrm.models.CreateActivityInput
import org.weldsuite.api.weldcrm.models.CreateFileInput
import org.weldsuite.api.weldcrm.models.CreateListInput
import org.weldsuite.api.weldcrm.models.CreateOpportunityInput
import org.weldsuite.api.weldcrm.models.CreatePersonCompanyInput
import org.weldsuite.api.weldcrm.models.CreateTaskInput
import org.weldsuite.api.weldcrm.models.EnrollInput
import org.weldsuite.api.weldcrm.models.OpportunityResponse
import org.weldsuite.api.weldcrm.models.PersonResponse
import org.weldsuite.api.weldcrm.models.RecordChatMessageInput
import org.weldsuite.api.weldcrm.models.TaskRepeatInput
import org.weldsuite.api.weldcrm.models.UpdateActivityInput
import org.weldsuite.api.weldcrm.models.UpdateListInput
import org.weldsuite.api.weldcrm.models.UpdatePersonCompanyInput
import org.weldsuite.core.AppEnvironment
import org.weldsuite.core.WeldJson
import org.weldsuite.core.api.ApiException
import org.weldsuite.core.api.apiCall
import org.weldsuite.core.api.apiCallNoContent
import retrofit2.Response
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Query
import java.io.IOException
import org.weldsuite.api.weldcrm.models.Activity as ApiActivity
import org.weldsuite.api.weldcrm.models.Address as ApiAddress
import org.weldsuite.api.weldcrm.models.Company as ApiCompany
import org.weldsuite.api.weldcrm.models.CrmList as ApiList
import org.weldsuite.api.weldcrm.models.ListMember as ApiListMember
import org.weldsuite.api.weldcrm.models.Opportunity as ApiOpportunity
import org.weldsuite.api.weldcrm.models.Person as ApiPerson
import org.weldsuite.api.weldcrm.models.PipelineStage as ApiStage
import org.weldsuite.api.weldcrm.models.Sequence as ApiSequence
import org.weldsuite.api.weldcrm.models.SequenceEnrollment as ApiEnrollment
import org.weldsuite.api.weldcrm.models.Task as ApiTask
import org.weldsuite.api.weldcrm.models.TaskPerson as ApiTaskPerson

/**
 * The calls the generated client can't make as WeldCRM needs them, on the
 * same client (token, `X-Weld-App`, `X-Weld-Workspace`):
 *
 * - a record's `customFields` and an audit entry's `changes` are free-form
 *   JSON the spec leaves out (see `weldcrm.yaml`), so those reads answer
 *   JSON and the generated types read the rest;
 * - updates send `null` to clear a field, which the generated models never
 *   send (`explicitNulls = false`), so they're built by hand;
 * - `createPerson`'s 409 names the person who has the email in
 *   `error.details.existingPersonId`, which the shared error reader drops;
 * - the storage broker's upload ticket is undescribed.
 */
internal interface CrmRawApi {
    @GET("api/people/{id}")
    suspend fun person(@Path("id") id: String): Response<JsonElement>

    @GET("api/companies/{id}")
    suspend fun company(@Path("id") id: String): Response<JsonElement>

    @GET("api/opportunities/{id}")
    suspend fun opportunity(@Path("id") id: String): Response<JsonElement>

    @POST("api/people")
    suspend fun createPerson(@Body body: JsonObject): Response<JsonElement>

    @POST("api/companies")
    suspend fun createCompany(@Body body: JsonObject): Response<JsonElement>

    @PATCH("api/people/{id}")
    suspend fun updatePerson(@Path("id") id: String, @Body body: JsonObject): Response<JsonElement>

    @PATCH("api/companies/{id}")
    suspend fun updateCompany(@Path("id") id: String, @Body body: JsonObject): Response<JsonElement>

    @PATCH("api/opportunities/{id}")
    suspend fun updateOpportunity(@Path("id") id: String, @Body body: JsonObject): Response<JsonElement>

    @PATCH("api/tasks/{id}")
    suspend fun updateTask(@Path("id") id: String, @Body body: JsonObject): Response<JsonElement>

    @GET("api/audit-logs/{entityType}/{entityId}")
    suspend fun audit(@Path("entityType") entityType: String, @Path("entityId") entityId: String, @Query("limit") limit: Int): Response<JsonElement>

    @POST("api/storage/generate-upload-url")
    suspend fun uploadTicket(@Body body: JsonObject): Response<JsonElement>

    @POST("api/storage/confirm-upload")
    suspend fun confirmUpload(@Body body: JsonObject): Response<JsonElement>
}

/** `createPerson` refused a second person with the same email; [existingPersonId] has it. */
class DuplicatePersonException(val existingPersonId: String, message: String?) : Exception(message)

/** What became of a file someone picked to attach. */
sealed interface ReadResult {
    data class File(val file: PickedFile) : ReadResult
    data class Failed(val name: String) : ReadResult
}

/**
 * WeldCRM's reads and writes for the active workspace. The generated API
 * types are mapped to the app's own models (CrmModels.kt) here and nowhere
 * else, so a rename in the generated code stays in this file.
 *
 * [changes] counts the writes (and realtime events): a screen on display
 * reloads quietly when it moves, as the Expo app refetches on focus.
 */
class CrmRepository(private val env: AppEnvironment, context: Context) {
    private val appContext = context.applicationContext
    private val api: DefaultApi get() = env.api.create()
    private val raw: CrmRawApi get() = env.api.create()

    private val changeCount = MutableStateFlow(0L)
    val changes: StateFlow<Long> = changeCount.asStateFlow()

    private val cacheLock = Mutex()
    private var members: List<Member>? = null
    private var currency: String? = null
    private var statuses: List<StatusOption>? = null
    private val fields = mutableMapOf<String, List<CustomFieldDefinition>>()

    /** Something changed: screens on display reload. */
    fun changed() = changeCount.update { it + 1 }

    /** Another workspace or person: nothing cached carries over. */
    fun clear() {
        members = null
        currency = null
        statuses = null
        fields.clear()
        changed()
    }

    // --- Workspace -------------------------------------------------------

    /** The workspace's currency (EUR when unset or unreadable), kept per workspace. */
    suspend fun workspaceCurrency(): String {
        currency?.let { return it }
        val value = try {
            CrmLogic.resolveCurrency(apiCall { api.getWorkspaceSettings() }.`data`?.currency)
        } catch (_: ApiException) {
            return CrmLogic.DEFAULT_CURRENCY
        }
        currency = value
        return value
    }

    /** Every member with a user, up to ten pages of 100; kept per workspace. */
    suspend fun members(): List<Member> = cacheLock.withLock {
        members?.let { return it }
        val list = mutableListOf<Member>()
        var cursor: String? = null
        for (page in 0 until 10) {
            val result = apiCall { api.listTeamMembers(memberType = "all", cursor = cursor, limit = 100) }
            for (row in result.`data`) {
                if (row.userId.isEmpty()) continue
                list += Member(row.userId, row.name.text() ?: row.email.text() ?: row.userId, row.email.text(), row.picture.text())
            }
            cursor = result.pagination.cursor
            if (!result.pagination.hasMore || cursor == null) break
        }
        members = list
        list
    }

    fun cachedMembers(): List<Member>? = members

    suspend fun customFields(entityType: String): List<CustomFieldDefinition> {
        fields[entityType]?.let { return it }
        val list = apiCall { api.listCustomFields(entityType) }.`data`
            .filter { it.fieldType in CrmLogic.KNOWN_FIELD_TYPES }
            .map { row ->
                CustomFieldDefinition(
                    id = row.id,
                    slug = row.slug,
                    name = row.name,
                    fieldType = row.fieldType,
                    options = row.options.orEmpty().mapNotNull { option ->
                        val value = option.`value`.text() ?: option.label.text() ?: return@mapNotNull null
                        CustomFieldOption(option.label.text() ?: value, value, option.color.text())
                    },
                    required = row.required == true,
                )
            }
        fields[entityType] = list
        return list
    }

    /** The workspace's company statuses, in their order. */
    suspend fun customerStatuses(): List<StatusOption> {
        statuses?.let { return it }
        val list = apiCall { api.listCustomerStatuses() }.`data`
            .sortedBy { it.sortOrder }
            .map { StatusOption(it.slug, it.name, it.color.text()) }
        statuses = list
        return list
    }

    // --- People ----------------------------------------------------------

    suspend fun people(
        search: String?,
        cursor: String?,
        limit: Int = CrmLogic.PAGE_SIZE,
        companyId: String? = null,
        isLead: Boolean = false,
        isSupplier: Boolean = false,
    ): Page<PersonRecord> {
        val result = apiCall {
            api.listPeople(
                search = search.text(),
                cursor = cursor,
                limit = limit,
                companyId = companyId,
                isLead = if (isLead) true else null,
                isSupplier = if (isSupplier) true else null,
                inCrm = true,
            )
        }
        return Page(result.`data`.map { person(it, emptyMap()) }, result.pagination.totalCount, result.pagination.hasMore, result.pagination.cursor)
    }

    suspend fun person(id: String): PersonRecord {
        val json = apiCall { raw.person(id) }
        val row = decode(PersonResponse.serializer(), json).`data`
        return person(row, customFieldsOf(json))
    }

    suspend fun personCompanies(id: String): List<PersonCompany> =
        apiCall { api.listPersonCompanies(id) }.`data`.map { row ->
            PersonCompany(
                linkId = row.id,
                companyId = row.companyId,
                name = row.company.displayName.text() ?: row.company.name.text().orEmpty(),
                industry = row.company.industry.text(),
                role = row.role.text(),
                isPrimary = row.isPrimary,
            )
        }

    /** The new person's id; [DuplicatePersonException] when the email is taken. */
    suspend fun createPerson(input: PersonInput): String {
        val response = try {
            raw.createPerson(personPayload(input))
        } catch (error: IOException) {
            throw ApiException(null, null, error.message, error)
        }
        if (!response.isSuccessful) {
            val body = response.errorBody()?.string()
            val error = body?.let { runCatching { WeldJson.parseToJsonElement(it).jsonObject["error"] as? JsonObject }.getOrNull() }
            val message = (error?.get("message") as? JsonPrimitive)?.contentOrNull
            val existing = ((error?.get("details") as? JsonObject)?.get("existingPersonId") as? JsonPrimitive)?.contentOrNull
            if (response.code() == 409 && existing != null) throw DuplicatePersonException(existing, message)
            throw ApiException(response.code(), (error?.get("code") as? JsonPrimitive)?.contentOrNull, message)
        }
        val json = response.body() ?: throw ApiException(response.code(), null, "Empty response")
        return idOf(json).also { changed() }
    }

    suspend fun updatePerson(id: String, input: PersonInput): PersonRecord {
        apiCall { raw.updatePerson(id, personPayload(input)) }
        changed()
        return person(id)
    }

    suspend fun setPersonArchived(id: String, archived: Boolean) {
        apiCall { if (archived) api.archivePerson(id) else api.unarchivePerson(id) }
        changed()
    }

    suspend fun deletePerson(id: String) {
        apiCallNoContent { api.deletePerson(id) }
        changed()
    }

    // --- Companies -------------------------------------------------------

    suspend fun companies(search: String?, cursor: String?, limit: Int = CrmLogic.PAGE_SIZE, isLead: Boolean = false, isSupplier: Boolean = false): Page<CompanyRecord> {
        val result = apiCall {
            api.listCompanies(
                search = search.text(),
                cursor = cursor,
                limit = limit,
                isLead = if (isLead) true else null,
                isSupplier = if (isSupplier) true else null,
            )
        }
        return Page(result.`data`.map { company(it, emptyMap()) }, result.pagination.totalCount, result.pagination.hasMore, result.pagination.cursor)
    }

    suspend fun company(id: String): CompanyRecord {
        val json = apiCall { raw.company(id) }
        val row = decode(CompanyResponse.serializer(), json).`data`
        return company(row, customFieldsOf(json))
    }

    suspend fun companyPeople(id: String): List<CompanyPerson> =
        apiCall { api.listCompanyPeople(id) }.`data`.map { row ->
            CompanyPerson(
                linkId = row.id,
                personId = row.personId,
                name = CrmLogic.resolveName(row.person.displayName, null, row.person.firstName, row.person.lastName, null, row.person.email),
                email = row.person.email.text(),
                role = row.role.text(),
                isPrimary = row.isPrimary,
            )
        }

    suspend fun createCompany(input: CompanyInput): String {
        val json = apiCall { raw.createCompany(companyPayload(input)) }
        return idOf(json).also { changed() }
    }

    suspend fun updateCompany(id: String, input: CompanyInput): CompanyRecord {
        apiCall { raw.updateCompany(id, companyPayload(input)) }
        changed()
        return company(id)
    }

    suspend fun setCompanyArchived(id: String, archived: Boolean) {
        apiCall { if (archived) api.archiveCompany(id) else api.unarchiveCompany(id) }
        changed()
    }

    suspend fun deleteCompany(id: String) {
        apiCallNoContent { api.deleteCompany(id) }
        changed()
    }

    suspend fun linkPersonToCompany(personId: String, companyId: String, role: String? = null, isPrimary: Boolean = false) {
        apiCall { api.createPersonCompany(CreatePersonCompanyInput(personId = personId, companyId = companyId, role = role.text(), isPrimary = isPrimary)) }
        changed()
    }

    suspend fun unlinkPersonFromCompany(linkId: String) {
        apiCallNoContent { api.deletePersonCompany(linkId) }
        changed()
    }

    suspend fun setPrimaryCompanyLink(linkId: String) {
        apiCall { api.updatePersonCompany(linkId, UpdatePersonCompanyInput(isPrimary = true)) }
        changed()
    }

    // --- Activities and notes --------------------------------------------

    suspend fun activities(record: RecordRef? = null, opportunityId: String? = null, cursor: String? = null, limit: Int = 25): Page<Activity> {
        val result = apiCall {
            api.listActivities(
                cursor = cursor,
                limit = limit,
                customerId = record?.takeIf { it.kind == RecordKind.COMPANY }?.id,
                personId = record?.takeIf { it.kind == RecordKind.PERSON }?.id,
                opportunityId = opportunityId,
            )
        }
        return Page(result.`data`.map(::activity), result.pagination.totalCount, result.pagination.hasMore, result.pagination.cursor)
    }

    suspend fun logActivity(input: ActivityInput): String {
        val link = recordLink(input.record)
        val body = CreateActivityInput(
            type = when (input.type) {
                LoggableActivityType.CALL -> CreateActivityInput.Type.CALL
                LoggableActivityType.EMAIL -> CreateActivityInput.Type.EMAIL
                LoggableActivityType.MEETING -> CreateActivityInput.Type.MEETING
                LoggableActivityType.NOTE -> CreateActivityInput.Type.NOTE
            },
            subject = input.subject.trim(),
            description = input.description.text(),
            status = "completed",
            relatedTo = link?.relatedTo,
            relatedToId = link?.relatedToId,
            relatedToName = link?.relatedToName,
            customerId = link?.customerId,
            contactId = link?.contactId,
            opportunityId = input.opportunityId,
        )
        return apiCall { api.createActivity(body) }.`data`.id.also { changed() }
    }

    suspend fun notes(search: String?, record: RecordRef? = null, cursor: String? = null, limit: Int = 50): Page<Note> {
        val result = apiCall {
            api.listActivities(
                search = search.text(),
                cursor = cursor,
                limit = limit,
                type = "note",
                customerId = record?.takeIf { it.kind == RecordKind.COMPANY }?.id,
                contactId = record?.takeIf { it.kind == RecordKind.PERSON }?.id,
            )
        }
        return Page(result.`data`.map(::note), result.pagination.totalCount, result.pagination.hasMore, result.pagination.cursor)
    }

    suspend fun note(id: String): Note = note(apiCall { api.getActivity(id) }.`data`)

    suspend fun createNote(parts: NoteParts, record: RecordRef?): String {
        val link = recordLink(record)
        val body = CreateActivityInput(
            type = CreateActivityInput.Type.NOTE,
            subject = CrmLogic.noteSubject(parts),
            description = CrmLogic.buildNoteHtml(parts),
            relatedTo = link?.relatedTo,
            relatedToId = link?.relatedToId,
            relatedToName = link?.relatedToName,
            customerId = link?.customerId,
            contactId = link?.contactId,
        )
        return apiCall { api.createActivity(body) }.`data`.id.also { changed() }
    }

    suspend fun updateNote(id: String, parts: NoteParts) {
        apiCall { api.updateActivity(id, UpdateActivityInput(subject = CrmLogic.noteSubject(parts), description = CrmLogic.buildNoteHtml(parts))) }
        changed()
    }

    suspend fun setNoteFavorite(id: String, favorite: Boolean) {
        apiCall { api.updateActivity(id, UpdateActivityInput(isFavorite = favorite)) }
        changed()
    }

    suspend fun deleteActivity(id: String) {
        apiCallNoContent { api.deleteActivity(id) }
        changed()
    }

    // --- Pipelines and deals ---------------------------------------------

    /** Every pipeline with its stages in order. */
    suspend fun pipelines(): List<Pipeline> = coroutineScope {
        val rows = apiCall { api.listPipelines(limit = 100) }.`data`
        val stagePages = rows.map { pipeline -> async { apiCall { api.listPipelineStages(pipeline = pipeline.id, limit = 200) }.`data` } }.awaitAll()
        rows.mapIndexed { index, pipeline ->
            Pipeline(
                id = pipeline.id,
                name = pipeline.name,
                color = pipeline.color.text(),
                stages = stagePages[index]
                    .filter { (it.pipeline ?: pipeline.id) == pipeline.id }
                    .sortedBy { it.position }
                    .map { stage(it, pipeline.id) },
            )
        }
    }

    suspend fun deals(search: String? = null, cursor: String? = null, limit: Int = 100, pipelineId: String? = null): Page<Deal> {
        val result = apiCall { api.listOpportunities(search = search.text(), cursor = cursor, limit = limit, pipeline = pipelineId) }
        return Page(result.`data`.map { deal(it, emptyMap()) }, result.pagination.totalCount, result.pagination.hasMore, result.pagination.cursor)
    }

    suspend fun recordDeals(record: RecordRef): List<Deal> = apiCall {
        api.listOpportunities(
            limit = 100,
            customerId = record.id.takeIf { record.kind == RecordKind.COMPANY },
            personId = record.id.takeIf { record.kind == RecordKind.PERSON },
        )
    }.`data`.map { deal(it, emptyMap()) }

    suspend fun deal(id: String): Deal {
        val json = apiCall { raw.opportunity(id) }
        return deal(decode(OpportunityResponse.serializer(), json).`data`, customFieldsOf(json))
    }

    suspend fun createDeal(input: DealInput): String {
        val body = CreateOpportunityInput(
            name = input.name.trim(),
            customerId = input.companyId,
            amount = input.amount?.let(::amountString),
            currency = input.currency,
            stageId = input.stageId,
            stage = input.stageId,
            probability = input.probability,
            closeDate = input.closeDate,
            description = input.notes.text(),
            pipeline = input.pipelineId,
            primaryContactId = input.primaryContactId,
        )
        return apiCall { api.createOpportunity(body) }.`data`.id.also { changed() }
    }

    suspend fun updateDeal(id: String, update: DealUpdate): Deal {
        apiCall { raw.updateOpportunity(id, dealPayload(update)) }
        changed()
        return deal(id)
    }

    suspend fun deleteDeal(id: String) {
        apiCallNoContent { api.deleteOpportunity(id) }
        changed()
    }

    // --- Tasks -----------------------------------------------------------

    suspend fun tasks(search: String? = null, cursor: String? = null, limit: Int = 100, assigneeId: String? = null, record: RecordRef? = null): Page<CrmTask> {
        val result = apiCall {
            api.listTasks(
                search = search.text(),
                cursor = cursor,
                limit = limit,
                crmLinked = true,
                assigneeId = assigneeId,
                customerId = record?.takeIf { it.kind == RecordKind.COMPANY }?.id,
                personId = record?.takeIf { it.kind == RecordKind.PERSON }?.id,
                sortField = "dueDate",
                sortDirection = "asc",
            )
        }
        val items = result.`data`.map(::task)
        return Page(items, result.pagination.totalCount, result.pagination.hasMore, result.pagination.cursor)
    }

    suspend fun task(id: String): CrmTask = task(apiCall { api.getTask(id) }.`data`)

    suspend fun createTask(input: TaskInput): CrmTask {
        val record = input.record?.value
        val body = CreateTaskInput(
            title = input.title?.trim().orEmpty(),
            description = input.description?.value.text(),
            status = input.status,
            priority = input.priority,
            dueDate = input.dueDate?.value,
            duration = 30,
            labels = input.labels,
            repeat = input.repeat?.value?.let(::repeatInput),
            assigneeIds = input.assigneeIds?.value?.takeIf { it.isNotEmpty() },
            customerId = record?.id?.takeIf { record.kind == RecordKind.COMPANY },
            personId = record?.id?.takeIf { record.kind == RecordKind.PERSON },
        )
        return task(apiCall { api.createTask(body) }.`data`).also { changed() }
    }

    suspend fun updateTask(id: String, input: TaskInput): CrmTask {
        apiCall { raw.updateTask(id, taskPayload(input)) }
        changed()
        return task(id)
    }

    suspend fun deleteTask(id: String) {
        apiCallNoContent { api.deleteTask(id) }
        changed()
    }

    // --- Lists -----------------------------------------------------------

    suspend fun lists(search: String?, cursor: String?, kind: RecordKind? = null, limit: Int = 50): Page<CrmList> {
        val result = apiCall { api.listLists(search = search.text(), cursor = cursor, limit = limit, kind = kind?.value) }
        return Page(result.`data`.map(::list), result.pagination.totalCount, result.pagination.hasMore, result.pagination.cursor)
    }

    suspend fun list(id: String): CrmList = list(apiCall { api.getList(id) }.`data`)

    suspend fun createList(name: String, kind: RecordKind): CrmList {
        val body = CreateListInput(
            name = name.trim(),
            kind = if (kind == RecordKind.PERSON) CreateListInput.Kind.PERSON else CreateListInput.Kind.COMPANY,
            type = CreateListInput.Type.STATIC,
        )
        return list(apiCall { api.createList(body) }.`data`).also { changed() }
    }

    suspend fun renameList(id: String, name: String): CrmList =
        list(apiCall { api.updateList(id, UpdateListInput(name = name.trim())) }.`data`).also { changed() }

    suspend fun deleteList(id: String) {
        apiCallNoContent { api.deleteList(id) }
        changed()
    }

    suspend fun listMembers(id: String, kind: RecordKind): List<ListMember> =
        apiCall { api.listListMembers(id) }.`data`.map { listMember(kind, it) }

    /** How many were added (0 when they were already in the list). */
    suspend fun addListMembers(id: String, entityIds: List<String>): Int =
        apiCall { api.addListMembers(id, AddListMembersInput(entityIds.distinct())) }.`data`.added.also { changed() }

    suspend fun removeListMember(id: String, entityId: String) {
        apiCallNoContent { api.removeListMember(id, entityId) }
        changed()
    }

    // --- Sequences -------------------------------------------------------

    suspend fun sequences(search: String?, cursor: String?, limit: Int = CrmLogic.PAGE_SIZE): Page<Sequence> {
        val result = apiCall { api.listSequences(search = search.text(), cursor = cursor, limit = limit) }
        return Page(result.`data`.map(::sequence), result.pagination.totalCount, result.pagination.hasMore, result.pagination.cursor)
    }

    suspend fun sequence(id: String): Sequence = sequence(apiCall { api.getSequence(id) }.`data`)

    suspend fun enrollments(id: String, search: String?, cursor: String?, status: String?, limit: Int = CrmLogic.PAGE_SIZE): Page<SequenceEnrollment> {
        val result = apiCall { api.listSequenceEnrollments(id, search = search.text(), cursor = cursor, limit = limit, status = status) }
        return Page(result.`data`.map(::enrollment), result.pagination.totalCount, result.pagination.hasMore, result.pagination.cursor)
    }

    suspend fun launchSequence(id: String) {
        apiCall { api.launchSequence(id) }
        changed()
    }

    suspend fun pauseSequence(id: String) {
        apiCall { api.pauseSequence(id) }
        changed()
    }

    suspend fun resumeSequence(id: String) {
        apiCall { api.resumeSequence(id) }
        changed()
    }

    /** How many were enrolled (0 when the person already was). */
    suspend fun enrollPerson(id: String, personId: String): Int =
        apiCall { api.enrollInSequence(id, EnrollInput(listOf(personId))) }.`data`.enrolled.also { changed() }

    suspend fun pauseEnrollment(sequenceId: String, enrollmentId: String) {
        apiCall { api.pauseSequenceEnrollment(sequenceId, enrollmentId) }
        changed()
    }

    suspend fun resumeEnrollment(sequenceId: String, enrollmentId: String) {
        apiCall { api.resumeSequenceEnrollment(sequenceId, enrollmentId) }
        changed()
    }

    suspend fun unenroll(enrollmentId: String) {
        apiCallNoContent { api.unenrollFromSequence(enrollmentId) }
        changed()
    }

    // --- A record's other tabs -------------------------------------------

    /** Mail with the record's email address in it; none without an address. */
    suspend fun emails(email: String?): List<EmailItem> {
        val address = email.text() ?: return emptyList()
        return apiCall { api.listMailMessages(search = address, limit = 50) }.`data`.map { row ->
            EmailItem(
                id = row.id,
                subject = row.subject.orEmpty(),
                fromName = row.from?.name.text(),
                fromEmail = row.from?.email.text(),
                preview = row.preview.text(),
                date = row.receivedDate.text() ?: row.sentDate.text() ?: row.createdAt,
                isRead = row.isRead,
                hasAttachments = row.hasAttachments,
            )
        }
    }

    suspend fun calls(record: RecordRef): List<CallItem> = apiCall {
        api.listCalls(
            customerId = record.id.takeIf { record.kind == RecordKind.COMPANY },
            contactId = record.id.takeIf { record.kind == RecordKind.PERSON },
            limit = 50,
        )
    }.`data`.map { row ->
        val number = if (row.direction == "inbound") row.fromNumberFormatted.text() ?: row.fromNumber else row.toNumberFormatted.text() ?: row.toNumber
        CallItem(row.id, row.direction, row.status, number, row.initiatedAt, row.duration)
    }

    suspend fun meetings(record: RecordRef): List<MeetingItem> = apiCall {
        api.listMeetings(
            counterpartyId = record.id.takeIf { record.kind == RecordKind.COMPANY },
            personId = record.id.takeIf { record.kind == RecordKind.PERSON },
            limit = 50,
        )
    }.`data`.map { row ->
        MeetingItem(row.id, row.title, row.status, row.scheduledStart.text(), row.scheduledEnd.text(), row.attendees?.size ?: 0)
    }

    suspend fun files(record: RecordRef): List<FileItem> =
        apiCall { api.listFiles(entityType = record.kind.value, entityId = record.id, pageSize = 100) }.`data`.map { row ->
            FileItem(row.id, row.name.text() ?: row.fileName.text().orEmpty(), row.mimeType.text(), row.fileSize, row.url.text(), row.createdAt)
        }

    /** The storage broker's steps (a ticket, the bytes, the confirmation), then the file on the record. */
    suspend fun uploadFile(record: RecordRef, file: PickedFile) {
        val ticket = apiCall {
            raw.uploadTicket(
                buildJsonObject {
                    put("fileName", file.name)
                    put("contentType", file.contentType)
                    put("fileSize", file.bytes.size)
                    put("folder", "documents")
                    put("entityType", record.kind.value)
                    put("entityId", record.id)
                    put("isPublic", false)
                },
            )
        } as? JsonObject
        val uploadUrl = ticket?.string("uploadUrl") ?: throw ApiException(0, null, "Upload URL unavailable")
        val fileKey = ticket.string("fileKey") ?: throw ApiException(0, null, "Upload URL unavailable")
        // The token in the URL is the credential; the upload takes no session header.
        val put = Request.Builder().url(uploadUrl).put(file.bytes.toRequestBody(file.contentType.toMediaTypeOrNull())).build()
        try {
            withContext(Dispatchers.IO) {
                env.http.newCall(put).execute().use { response ->
                    if (!response.isSuccessful) throw ApiException(response.code, null, "Upload failed")
                }
            }
        } catch (error: IOException) {
            throw ApiException(null, null, error.message, error)
        }
        ticket.string("uploadToken")?.let { token ->
            apiCall { raw.confirmUpload(buildJsonObject { put("uploadToken", token); put("fileKey", fileKey) }) }
        }
        apiCall {
            api.createFile(
                CreateFileInput(
                    fileName = file.name,
                    mimeType = file.contentType,
                    fileSize = file.bytes.size.toLong(),
                    fileType = "file",
                    fileKey = fileKey,
                    storagePath = fileKey,
                    entityType = record.kind.value,
                    entityId = record.id,
                ),
            )
        }
        changed()
    }

    suspend fun deleteFile(id: String) {
        apiCall { api.deleteFile(id) }
        changed()
    }

    suspend fun auditLog(record: RecordRef): List<AuditItem> {
        val json = apiCall { raw.audit(record.kind.value, record.id, 100) }
        val rows = decode(AuditEntryList.serializer(), json).`data`
        val raws = ((json as? JsonObject)?.get("data") as? JsonArray).orEmpty()
        return rows.mapIndexed { index, row ->
            val changes = ((raws.getOrNull(index) as? JsonObject)?.get("changes") as? JsonObject).orEmpty()
            AuditItem(
                id = row.id,
                action = row.action,
                description = row.description,
                by = row.performedByName.text(),
                changes = changes.map { (field, change) ->
                    val pair = change as? JsonObject
                    AuditChange(field, CrmLogic.auditValue(pair?.get("from")), CrmLogic.auditValue(pair?.get("to")))
                },
                createdAt = row.createdAt,
            )
        }
    }

    suspend fun chat(record: RecordRef): RecordChat {
        val channel = apiCall { api.getRecordChannel(record.kind.value, record.id) }.`data` ?: return RecordChat(null, emptyList())
        val messages = apiCall { api.listChatMessages(channel.id, limit = 50) }.`data`
            .map { ChatMessage(it.id, it.content, it.authorId.text(), it.authorName.text(), it.createdAt) }
            .sortedBy { it.createdAt }
        return RecordChat(channel.id, messages)
    }

    /** Writes in the record's chat (the first message makes it); the chat's id. */
    suspend fun sendChat(record: RecordRef, content: String): String {
        val post = apiCall { api.postRecordChatMessage(record.kind.value, record.id, RecordChatMessageInput(content)) }.`data`
        changed()
        return post.channel.id
    }

    /** Reads a picked document from its content URI (at most 50 MB). */
    suspend fun read(uri: Uri, fallbackName: String): ReadResult = withContext(Dispatchers.IO) {
        val resolver = appContext.contentResolver
        var name: String? = null
        runCatching {
            resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val index = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    if (index >= 0 && !cursor.isNull(index)) name = cursor.getString(index)
                }
            }
        }
        val display = name.text() ?: fallbackName
        val type = resolver.getType(uri)?.lowercase() ?: "application/octet-stream"
        try {
            val bytes = resolver.openInputStream(uri)?.use { input -> input.readBytesUpTo(MAX_UPLOAD_BYTES + 1) }
                ?: return@withContext ReadResult.Failed(display)
            if (bytes.size > MAX_UPLOAD_BYTES) return@withContext ReadResult.Failed(display)
            ReadResult.File(PickedFile(display, type, bytes))
        } catch (_: IOException) {
            ReadResult.Failed(display)
        } catch (_: SecurityException) {
            ReadResult.Failed(display)
        }
    }

    companion object {
        const val MAX_UPLOAD_BYTES = 50L * 1024 * 1024

        // --- Mapping (generated types → the app's) ------------------------

        internal fun <T> decode(serializer: KSerializer<T>, json: JsonElement): T = WeldJson.decodeFromJsonElement(serializer, json)

        /** `data.customFields` of a record read as JSON. */
        internal fun customFieldsOf(json: JsonElement): CustomFieldValues =
            (((json as? JsonObject)?.get("data") as? JsonObject)?.get("customFields") as? JsonObject).orEmpty()

        internal fun idOf(json: JsonElement): String =
            (((json as? JsonObject)?.get("data") as? JsonObject)?.get("id") as? JsonPrimitive)?.contentOrNull
                ?: throw ApiException(null, null, "No id in the answer")

        fun address(row: ApiAddress?): Address? {
            if (row == null) return null
            val street = listOfNotNull(row.street.text(), row.houseNumber.text()).joinToString(" ").text()
            val address = Address(
                line1 = row.line1.text() ?: street,
                line2 = row.line2.text(),
                postalCode = row.postalCode.text(),
                city = row.city.text(),
                state = row.state.text() ?: row.province.text(),
                country = row.country.text(),
            )
            return address.takeUnless { it.isEmpty }
        }

        fun person(row: ApiPerson, customFields: CustomFieldValues): PersonRecord = PersonRecord(
            id = row.id,
            name = CrmLogic.resolveName(row.displayName, row.fullName, row.firstName, row.lastName, null, row.email),
            firstName = row.firstName.text(),
            lastName = row.lastName.text(),
            jobTitle = row.title.text(),
            department = row.department.text(),
            email = row.email.orEmpty(),
            phone = row.directPhone.text(),
            mobile = row.mobilePhone.text(),
            status = row.status.text(),
            lifecycleStage = row.lifecycleStage.text(),
            ownerId = row.ownerId.text(),
            accountManagerId = row.accountManagerId.text(),
            tags = row.tags.orEmpty(),
            language = row.preferredLanguage.text(),
            linkedinUrl = row.linkedinUrl.text(),
            address = address(row.primaryAddress),
            isLead = row.isLead,
            isSupplier = row.isSupplier,
            notes = row.notes.text(),
            customFields = customFields,
            archivedAt = row.archivedAt.text(),
            createdAt = row.createdAt,
            updatedAt = row.updatedAt,
        )

        fun company(row: ApiCompany, customFields: CustomFieldValues): CompanyRecord = CompanyRecord(
            id = row.id,
            name = CrmLogic.resolveName(row.displayName, null, null, null, row.name, row.email),
            industry = row.industry.text(),
            website = row.website.text(),
            email = row.email.orEmpty(),
            phone = row.phone.text(),
            mobile = row.mobile.text(),
            description = row.description.text(),
            status = row.status.text(),
            lifecycleStage = row.lifecycleStage.text(),
            ownerId = row.ownerId.text(),
            accountManagerId = row.accountManagerId.text(),
            tags = row.tags.orEmpty(),
            vatNumber = row.vatNumber.text(),
            registrationNumber = row.registrationNumber.text(),
            employeeCount = row.employeeCount.text(),
            language = row.preferredLanguage.text(),
            address = address(row.primaryAddress),
            isLead = row.isLead,
            isSupplier = row.isSupplier,
            customFields = customFields,
            archivedAt = row.archivedAt.text(),
            createdAt = row.createdAt,
            updatedAt = row.updatedAt,
        )

        fun deal(row: ApiOpportunity, customFields: CustomFieldValues): Deal = Deal(
            id = row.id,
            name = row.name,
            value = row.amount.text(),
            currency = row.currency.text(),
            stageId = row.stageId.text(),
            pipelineId = row.pipeline.text(),
            status = row.status.text() ?: "open",
            companyId = row.customerId.text(),
            companyName = row.customerName.text(),
            primaryContactId = row.primaryContactId.text(),
            expectedCloseDate = row.closeDate.text(),
            actualCloseDate = row.actualCloseDate.text(),
            probability = row.probability,
            description = row.description.text(),
            ownerId = row.ownerId.text(),
            leadSource = row.leadSource.text(),
            type = row.type.text(),
            nextStep = row.nextStep.text(),
            tags = row.tags.orEmpty(),
            customFields = customFields,
            createdAt = row.createdAt,
            updatedAt = row.updatedAt,
        )

        fun stage(row: ApiStage, pipelineId: String): PipelineStage = PipelineStage(
            id = row.id,
            name = row.name,
            color = row.color.text(),
            position = row.position,
            pipelineId = row.pipeline ?: pipelineId,
            probability = row.probability,
            isWon = row.isWon == true,
            isLost = row.isLost == true,
        )

        fun activity(row: ApiActivity): Activity = Activity(
            id = row.id,
            type = row.type,
            subject = row.subject,
            description = row.description.text(),
            status = row.status.text(),
            record = CrmLogic.recordOfActivity(row.customerId, row.contactId, row.personId, row.relatedTo, row.relatedToId, row.relatedToName),
            assignedToId = row.assignedToId.text(),
            createdAt = row.createdAt,
        )

        fun note(row: ApiActivity): Note = Note(
            id = row.id,
            subject = row.subject,
            html = row.description.orEmpty(),
            isFavorite = row.isFavorite == true,
            record = CrmLogic.recordOfActivity(row.customerId, row.contactId, row.personId, row.relatedTo, row.relatedToId, row.relatedToName),
            authorId = row.assignedToId.text(),
            createdAt = row.createdAt,
            updatedAt = row.updatedAt,
        )

        private val PRIORITIES = setOf("low", "medium", "high", "urgent")

        private fun taskPerson(row: ApiTaskPerson) = TaskPerson(row.id, row.name.orEmpty(), row.avatar.text())

        fun task(row: ApiTask): CrmTask {
            val status = CrmLogic.normalizeTaskStatus(row.status)
            val company = row.linkedCompany
            val person = row.linkedPerson
            val record = when {
                company != null -> RecordRef(RecordKind.COMPANY, company.id, company.name.text())
                row.customerId.text() != null -> RecordRef(RecordKind.COMPANY, row.customerId.orEmpty())
                person != null -> RecordRef(RecordKind.PERSON, person.id, person.name.text())
                else -> (row.personId.text() ?: row.contactId.text())?.let { RecordRef(RecordKind.PERSON, it) }
            }
            val assignees = row.assignees?.takeIf { it.isNotEmpty() }?.map(::taskPerson) ?: listOfNotNull(row.assignee?.let(::taskPerson))
            return CrmTask(
                id = row.id,
                number = row.number,
                title = row.title,
                description = row.description.text(),
                status = status,
                completed = CrmLogic.isCompleted(status),
                priority = row.priority.takeIf { it in PRIORITIES },
                dueDate = row.dueDate.text(),
                labels = row.labels.orEmpty(),
                repeat = row.repeat?.frequency.text()?.let { TaskRepeat(it, row.repeat?.interval, row.repeat?.unit.text()) },
                assignees = assignees,
                record = record,
                createdAt = row.createdAt,
            )
        }

        fun list(row: ApiList): CrmList = CrmList(
            id = row.id,
            name = row.name,
            kind = if (row.kind == "person") RecordKind.PERSON else RecordKind.COMPANY,
            description = row.description.text(),
            memberCount = row.memberCount ?: 0,
            createdAt = row.createdAt,
            updatedAt = row.updatedAt,
        )

        fun listMember(kind: RecordKind, row: ApiListMember): ListMember {
            val entity = row.entity
            val detail = if (kind == RecordKind.PERSON) entity?.title.text() else entity?.industry.text()
            return ListMember(
                id = row.entityId,
                memberId = row.memberId,
                kind = kind,
                name = CrmLogic.resolveName(entity?.displayName, entity?.fullName, entity?.firstName, entity?.lastName, entity?.name, entity?.email),
                subtitle = detail ?: entity?.email.text(),
                email = entity?.email.text(),
                addedAt = row.addedAt,
            )
        }

        fun sequence(row: ApiSequence): Sequence = Sequence(
            id = row.id,
            name = row.name,
            description = row.description.text(),
            status = row.status,
            stepCount = row.steps?.size ?: 0,
            enrolledCount = row.enrolledCount ?: 0,
            activeCount = row.activeEnrolledCount ?: 0,
            pendingCount = row.pendingEnrolledCount ?: 0,
            completedCount = row.completedEnrolledCount,
            failedCount = row.failedEnrolledCount,
            lastRunAt = row.lastExecutedAt.text(),
            createdAt = row.createdAt,
        )

        fun enrollment(row: ApiEnrollment): SequenceEnrollment = SequenceEnrollment(
            id = row.id,
            sequenceId = row.sequenceId,
            personId = row.customerId,
            name = CrmLogic.resolveName(null, row.customerFullName, row.customerFirstName, row.customerLastName, null, row.customerEmail),
            email = row.customerEmail.text(),
            companyName = row.customerCompanyName.text(),
            status = row.status,
            currentStepIndex = row.currentStepIndex ?: 0,
            totalSteps = row.totalSteps ?: 0,
            enrolledAt = row.enrolledAt.text(),
            errorMessage = row.errorMessage.text(),
        )

        // --- Payloads (the app's → what the server takes) -----------------

        /** The link fields of an activity or note: `relatedTo*` plus `customerId` or `contactId`. */
        internal data class RecordLink(val relatedTo: String, val relatedToId: String, val relatedToName: String?, val customerId: String?, val contactId: String?)

        internal fun recordLink(record: RecordRef?): RecordLink? = record?.let {
            RecordLink(
                relatedTo = it.kind.value,
                relatedToId = it.id,
                relatedToName = it.name.text(),
                customerId = it.id.takeIf { _ -> it.kind == RecordKind.COMPANY },
                contactId = it.id.takeIf { _ -> it.kind == RecordKind.PERSON },
            )
        }

        private fun JsonObjectBuilder.text(key: String, value: String?) {
            if (value != null) put(key, value.trim())
        }

        private fun JsonObjectBuilder.clearable(key: String, change: Change<String>?) {
            if (change != null) put(key, change.value?.let(::JsonPrimitive) ?: JsonNull)
        }

        private fun JsonObjectBuilder.tags(value: List<String>?) {
            if (value != null) put("tags", buildJsonArray { value.forEach { add(JsonPrimitive(it)) } })
        }

        private fun JsonObjectBuilder.custom(value: CustomFieldValues?) {
            if (value != null) put("customFields", JsonObject(value))
        }

        /** An address to send: null when every line is empty, so it clears. */
        internal fun addressJson(address: Address?): JsonElement {
            if (address == null) return JsonNull
            val lines = listOf(
                "line1" to address.line1, "line2" to address.line2, "postalCode" to address.postalCode,
                "city" to address.city, "state" to address.state, "country" to address.country,
            ).mapNotNull { (key, value) -> value?.trim()?.takeIf { it.isNotEmpty() }?.let { key to JsonPrimitive(it) } }
            return if (lines.isEmpty()) JsonNull else JsonObject(lines.toMap())
        }

        internal fun personPayload(input: PersonInput): JsonObject = buildJsonObject {
            text("firstName", input.firstName)
            text("lastName", input.lastName)
            text("title", input.jobTitle)
            text("department", input.department)
            text("email", input.email)
            text("directPhone", input.phone)
            text("mobilePhone", input.mobile)
            input.notes?.let { put("notes", it) }
            input.status?.let { put("status", it) }
            clearable("lifecycleStage", input.lifecycleStage)
            clearable("ownerId", input.ownerId)
            clearable("accountManagerId", input.accountManagerId)
            tags(input.tags)
            input.language?.let { put("preferredLanguage", it) }
            text("linkedinUrl", input.linkedinUrl)
            input.address?.let { put("primaryAddress", addressJson(it.value)) }
            input.isLead?.let { put("isLead", it) }
            input.isSupplier?.let { put("isSupplier", it) }
            custom(input.customFields)
            input.companyId?.takeIf { it.isNotEmpty() }?.let { company ->
                put("companyIds", buildJsonArray { add(JsonPrimitive(company)) })
                put("primaryCompanyId", company)
            }
        }

        internal fun companyPayload(input: CompanyInput): JsonObject = buildJsonObject {
            text("name", input.name)
            text("industry", input.industry)
            text("website", input.website)
            text("email", input.email)
            text("phone", input.phone)
            text("mobile", input.mobile)
            input.description?.let { put("description", it) }
            input.status?.let { put("status", it) }
            clearable("lifecycleStage", input.lifecycleStage)
            clearable("ownerId", input.ownerId)
            clearable("accountManagerId", input.accountManagerId)
            tags(input.tags)
            text("vatNumber", input.vatNumber)
            text("registrationNumber", input.registrationNumber)
            text("employeeCount", input.employeeCount)
            input.language?.let { put("preferredLanguage", it) }
            input.address?.let { put("primaryAddress", addressJson(it.value)) }
            input.isLead?.let { put("isLead", it) }
            input.isSupplier?.let { put("isSupplier", it) }
            custom(input.customFields)
        }

        /** An amount as the server's decimal string: `1250.5` → `1250.50`. */
        internal fun amountString(amount: Double): String = java.math.BigDecimal.valueOf(amount).setScale(2, java.math.RoundingMode.HALF_UP).toPlainString()

        internal fun dealPayload(input: DealUpdate): JsonObject = buildJsonObject {
            text("name", input.name)
            input.amount?.let { put("amount", amountString(it)) }
            input.currency?.let { put("currency", it) }
            input.stageId?.let {
                put("stageId", it)
                put("stage", it)
            }
            input.status?.let { put("status", it) }
            input.probability?.let { put("probability", it) }
            clearable("closeDate", input.closeDate)
            input.description?.let { put("description", it) }
            input.ownerId?.let { put("ownerId", it) }
            text("leadSource", input.leadSource)
            text("type", input.type)
            text("nextStep", input.nextStep)
            tags(input.tags)
            custom(input.customFields)
            input.companyId?.let { put("customerId", it) }
            input.primaryContactId?.let { put("primaryContactId", it) }
        }

        private fun repeatInput(repeat: TaskRepeat): TaskRepeatInput = TaskRepeatInput(
            frequency = TaskRepeatInput.Frequency.entries.firstOrNull { it.value == repeat.frequency } ?: TaskRepeatInput.Frequency.CUSTOM,
            interval = repeat.interval,
            unit = TaskRepeatInput.Unit.entries.firstOrNull { it.value == repeat.unit },
        )

        private fun repeatJson(repeat: TaskRepeat?): JsonElement = repeat?.let {
            buildJsonObject {
                put("frequency", it.frequency)
                it.interval?.let { interval -> put("interval", interval) }
                it.unit?.let { unit -> put("unit", unit) }
            }
        } ?: JsonNull

        /** A task update: [Change] with null clears the field (as the Expo app's `taskPayload` in update mode). */
        internal fun taskPayload(input: TaskInput): JsonObject = buildJsonObject {
            input.title?.let { put("title", it.trim()) }
            input.description?.let { put("description", it.value.text()?.let(::JsonPrimitive) ?: JsonNull) }
            input.status?.let { put("status", it) }
            input.priority?.takeIf { it.isNotEmpty() }?.let { put("priority", it) }
            clearable("dueDate", input.dueDate)
            input.labels?.let { labels -> put("labels", buildJsonArray { labels.forEach { add(JsonPrimitive(it)) } }) }
            input.repeat?.let { put("repeat", repeatJson(it.value)) }
            input.assigneeIds?.let { change ->
                val ids = change.value?.takeIf { it.isNotEmpty() }
                put("assigneeIds", ids?.let { list -> buildJsonArray { list.forEach { add(JsonPrimitive(it)) } } } ?: JsonNull)
            }
            input.record?.let { change ->
                val record = change.value
                put("customerId", record?.takeIf { it.kind == RecordKind.COMPANY }?.id?.let(::JsonPrimitive) ?: JsonNull)
                put("personId", record?.takeIf { it.kind == RecordKind.PERSON }?.id?.let(::JsonPrimitive) ?: JsonNull)
            }
        }

        private fun JsonObject.string(key: String): String? = (this[key] as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotEmpty() }

        private fun String?.text(): String? = this?.trim()?.takeIf { it.isNotEmpty() }

        private fun java.io.InputStream.readBytesUpTo(limit: Long): ByteArray {
            val out = java.io.ByteArrayOutputStream()
            val chunk = ByteArray(64 * 1024)
            var total = 0L
            while (total < limit) {
                val read = read(chunk, 0, minOf(chunk.size.toLong(), limit - total).toInt())
                if (read < 0) break
                out.write(chunk, 0, read)
                total += read
            }
            return out.toByteArray()
        }
    }
}
