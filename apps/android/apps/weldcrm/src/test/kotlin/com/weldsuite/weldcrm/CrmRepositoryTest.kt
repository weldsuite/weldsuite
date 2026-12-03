package com.weldsuite.weldcrm

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.weldsuite.api.weldcrm.models.OpportunityResponse
import org.weldsuite.api.weldcrm.models.PersonResponse
import org.weldsuite.api.weldcrm.models.TaskList
import org.weldsuite.core.WeldJson

/** The server's answers mapped to the app's models, and the bodies the app sends. */
class CrmRepositoryTest {
    private val tasks = """
        {"data":[
          {"id":"tsk_1","number":7,"title":"Call Acme","description":"  ","status":"in-progress","priority":"high",
           "dueDate":"2026-11-27T12:00:00.000Z","labels":["vip"],"repeat":{"frequency":"custom","interval":2,"unit":"week"},
           "linkedCompany":{"id":"cus_1","name":"Acme"},"assignees":[{"id":"usr_1","name":"Ann","avatar":null}],
           "createdAt":"2026-11-01T00:00:00.000Z"},
          {"id":"tsk_2","title":"Send quote","status":"completed","priority":"none","personId":"per_1",
           "assignee":{"id":"usr_2","name":null},"createdAt":"2026-11-02T00:00:00.000Z"}],
         "pagination":{"totalCount":2,"hasMore":false,"cursor":null}}
    """.trimIndent()

    @Test
    fun `tasks map with their record, status, repeat and assignees`() {
        val rows = WeldJson.decodeFromString(TaskList.serializer(), tasks).`data`.map(CrmRepository::task)
        val first = rows[0]
        assertEquals("in_progress", first.status)
        assertFalse(first.completed)
        assertEquals("high", first.priority)
        assertNull(first.description)
        assertEquals(TaskRepeat("custom", 2.0, "week"), first.repeat)
        assertEquals(RecordRef(RecordKind.COMPANY, "cus_1", "Acme"), first.record)
        assertEquals(listOf(TaskPerson("usr_1", "Ann", null)), first.assignees)
        val second = rows[1]
        assertEquals("done", second.status)
        assertTrue(second.completed)
        assertNull(second.priority)
        assertEquals(RecordRef(RecordKind.PERSON, "per_1"), second.record)
        assertEquals(listOf(TaskPerson("usr_2", "", null)), second.assignees)
    }

    @Test
    fun `a person maps with a resolved name and an address`() {
        val json = """
            {"data":{"id":"per_1","displayName":"","firstName":"Ann","lastName":"Smith","email":null,"status":"active",
              "isLead":true,"isSupplier":false,"primaryAddress":{"line1":"Main St 1","city":"Amsterdam"},
              "customFields":{"tier":"gold"},"createdAt":"2026-11-01T00:00:00.000Z","updatedAt":"2026-11-02T00:00:00.000Z"}}
        """.trimIndent()
        val element = Json.parseToJsonElement(json)
        val row = WeldJson.decodeFromString(PersonResponse.serializer(), json).`data`
        val person = CrmRepository.person(row, CrmRepository.customFieldsOf(element))
        assertEquals("Ann Smith", person.name)
        assertEquals("", person.email)
        assertTrue(person.isLead)
        assertEquals(Address(line1 = "Main St 1", city = "Amsterdam"), person.address)
        assertEquals(mapOf("tier" to JsonPrimitive("gold")), person.customFields)
        assertEquals("per_1", CrmRepository.idOf(element))
    }

    @Test
    fun `a deal maps its amount, stage and company`() {
        val json = """
            {"data":{"id":"opp_1","name":"Big deal","customerId":"cus_1","customerName":"Acme","amount":"1250.50","currency":"EUR",
              "stage":"stg_1","stageId":"stg_1","pipeline":"pip_1","status":"open","ownerId":"usr_1",
              "createdAt":"2026-11-01T00:00:00.000Z","updatedAt":"2026-11-02T00:00:00.000Z"}}
        """.trimIndent()
        val deal = CrmRepository.deal(WeldJson.decodeFromString(OpportunityResponse.serializer(), json).`data`, emptyMap())
        assertEquals("1250.50", deal.value)
        assertEquals("stg_1", deal.stageId)
        assertEquals("pip_1", deal.pipelineId)
        assertEquals("cus_1", deal.companyId)
        assertEquals("Acme", deal.companyName)
        assertEquals("open", deal.status)
    }

    @Test
    fun `a person's body leaves out what didn't change and clears with Change(null)`() {
        val body = CrmRepository.personPayload(
            PersonInput(
                firstName = " Ann ",
                email = "ann@acme.test",
                phone = "+31 6",
                lifecycleStage = Change(null),
                ownerId = Change("usr_1"),
                address = Change(Address(line1 = "  ")),
                isLead = false,
                companyId = "cus_1",
            ),
        )
        assertEquals("Ann", body["firstName"]?.jsonPrimitive?.content)
        assertEquals("+31 6", body["directPhone"]?.jsonPrimitive?.content)
        assertEquals(JsonNull, body["lifecycleStage"])
        assertEquals("usr_1", body["ownerId"]?.jsonPrimitive?.content)
        assertEquals(JsonNull, body["primaryAddress"])
        assertEquals(JsonPrimitive(false), body["isLead"])
        assertEquals(listOf(JsonPrimitive("cus_1")), body["companyIds"]?.jsonArray)
        assertEquals("cus_1", body["primaryCompanyId"]?.jsonPrimitive?.content)
        assertFalse("lastName" in body)
        assertFalse("accountManagerId" in body)
        assertFalse("customFields" in body)
    }

    @Test
    fun `a company's body sends the address lines that are filled in`() {
        val body = CrmRepository.companyPayload(
            CompanyInput(name = "Acme", website = "acme.test", address = Change(Address(line1 = "Main St 1", city = " Amsterdam ")), customFields = mapOf("tier" to JsonPrimitive("gold"))),
        )
        assertEquals("Acme", body["name"]?.jsonPrimitive?.content)
        assertEquals(JsonObject(mapOf("line1" to JsonPrimitive("Main St 1"), "city" to JsonPrimitive("Amsterdam"))), body["primaryAddress"])
        assertEquals(JsonObject(mapOf("tier" to JsonPrimitive("gold"))), body["customFields"])
        assertFalse("primaryAddress" in CrmRepository.companyPayload(CompanyInput(name = "Acme")))
    }

    @Test
    fun `a deal's body sends the amount as a decimal string and the stage twice`() {
        assertEquals("1250.50", CrmRepository.amountString(1250.5))
        assertEquals("0.13", CrmRepository.amountString(0.125))
        val body = CrmRepository.dealPayload(DealUpdate(amount = 10.0, stageId = "stg_2", closeDate = Change(null), companyId = "cus_1"))
        assertEquals("10.00", body["amount"]?.jsonPrimitive?.content)
        assertEquals("stg_2", body["stageId"]?.jsonPrimitive?.content)
        assertEquals("stg_2", body["stage"]?.jsonPrimitive?.content)
        assertEquals(JsonNull, body["closeDate"])
        assertEquals("cus_1", body["customerId"]?.jsonPrimitive?.content)
        assertFalse("name" in body)
    }

    @Test
    fun `a task update clears with nulls and moves the record`() {
        val body = CrmRepository.taskPayload(
            TaskInput(
                title = " Call ",
                description = Change(" "),
                dueDate = Change(null),
                repeat = Change(null),
                assigneeIds = Change(emptyList()),
                record = Change(RecordRef(RecordKind.PERSON, "per_1")),
            ),
        )
        assertEquals("Call", body["title"]?.jsonPrimitive?.content)
        assertEquals(JsonNull, body["description"])
        assertEquals(JsonNull, body["dueDate"])
        assertEquals(JsonNull, body["repeat"])
        assertEquals(JsonNull, body["assigneeIds"])
        assertEquals(JsonNull, body["customerId"])
        assertEquals("per_1", body["personId"]?.jsonPrimitive?.content)
        assertFalse("status" in body)
        val repeat = CrmRepository.taskPayload(TaskInput(repeat = Change(TaskRepeat("custom", 2.0, "week"))))["repeat"] as JsonObject
        assertEquals("custom", repeat["frequency"]?.jsonPrimitive?.content)
        assertEquals("week", repeat["unit"]?.jsonPrimitive?.content)
    }

    @Test
    fun `an activity links its company or person`() {
        val company = CrmRepository.recordLink(RecordRef(RecordKind.COMPANY, "cus_1", " Acme "))
        assertEquals("company", company?.relatedTo)
        assertEquals("Acme", company?.relatedToName)
        assertEquals("cus_1", company?.customerId)
        assertNull(company?.contactId)
        val person = CrmRepository.recordLink(RecordRef(RecordKind.PERSON, "per_1"))
        assertEquals("per_1", person?.contactId)
        assertNull(person?.customerId)
        assertNull(CrmRepository.recordLink(null))
    }
}
