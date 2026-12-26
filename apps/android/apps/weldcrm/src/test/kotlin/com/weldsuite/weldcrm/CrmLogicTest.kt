package com.weldsuite.weldcrm

import com.weldsuite.weldcrm.ui.CustomFieldEdits
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZoneOffset

/** The app's rules, ported from the Expo app's `lib/` and its tests. */
class CrmLogicTest {
    private val utc: ZoneId = ZoneOffset.UTC
    private val today: LocalDate = LocalDate.of(2026, 11, 27)

    // --- Links and notifications -----------------------------------------

    @Test
    fun `links open the Expo routes`() {
        assertEquals(CrmRoute.Home, CrmLogic.routeForLink("weldcrm://"))
        assertEquals(CrmRoute.Home, CrmLogic.routeForLink("/(tabs)/index"))
        assertEquals(CrmRoute.Company("cus_1", "Acme", "deals", false), CrmLogic.routeForLink("weldcrm://company/cus_1?name=Acme&tab=deals"))
        assertEquals(CrmRoute.Person("per_1", null, null, true), CrmLogic.routeForLink("/person/per_1?edit=true"))
        assertEquals(CrmRoute.NewCompany, CrmLogic.routeForLink("weldcrm://company/new"))
        assertEquals(CrmRoute.NewPerson("cus_1", "Acme BV"), CrmLogic.routeForLink("weldcrm://person/new?companyId=cus_1&companyName=Acme%20BV"))
        assertEquals(CrmRoute.Deal("opp_1"), CrmLogic.routeForLink("weldcrm://deal/opp_1"))
        assertEquals(CrmRoute.NewDeal(pipelineId = "pip_1", stageId = "stg_1"), CrmLogic.routeForLink("weldcrm://deal/new?pipelineId=pip_1&stageId=stg_1"))
        assertEquals(CrmRoute.Deals(create = true), CrmLogic.routeForLink("weldcrm://deals?new=1"))
        assertEquals(CrmRoute.Tasks(create = true), CrmLogic.routeForLink("weldcrm://tasks?new=1"))
        assertEquals(CrmRoute.Companies("leads"), CrmLogic.routeForLink("weldcrm://companies?filter=leads"))
        assertEquals(CrmRoute.People(null), CrmLogic.routeForLink("weldcrm://people"))
        assertEquals(CrmRoute.Lists, CrmLogic.routeForLink("weldcrm://lists"))
        assertEquals(CrmRoute.ListDetail("lst_1", "VIP", RecordKind.PERSON), CrmLogic.routeForLink("weldcrm://lists/lst_1?name=VIP&kind=person"))
        assertEquals(CrmRoute.Notes, CrmLogic.routeForLink("weldcrm://notes"))
        assertEquals(CrmRoute.Note("act_1"), CrmLogic.routeForLink("weldcrm://note/act_1"))
        assertEquals(
            CrmRoute.Note(null, RecordRef(RecordKind.COMPANY, "cus_1", "Acme")),
            CrmLogic.routeForLink("weldcrm://note/new?recordKind=company&recordId=cus_1&recordName=Acme"),
        )
        assertEquals(CrmRoute.SequenceDetail("seq_1", "Onboarding"), CrmLogic.routeForLink("weldcrm://sequences/seq_1?name=Onboarding"))
        assertEquals(
            CrmRoute.NewActivity(RecordRef(RecordKind.PERSON, "per_1", null), "opp_1"),
            CrmLogic.routeForLink("weldcrm://activity/new?recordKind=person&recordId=per_1&opportunityId=opp_1"),
        )
    }

    @Test
    fun `other links and unsafe ids are ignored`() {
        assertNull(CrmLogic.routeForLink(null))
        assertNull(CrmLogic.routeForLink(""))
        assertNull(CrmLogic.routeForLink("https://weldsuite.eu/weldcrm"))
        assertNull(CrmLogic.routeForLink("weldcrm://sso-callback?code=x"))
        assertNull(CrmLogic.routeForLink("weldcrm://company/a%2Fb"))
        assertNull(CrmLogic.routeForLink("weldcrm://company/" + "x".repeat(65)))
        assertNull(CrmLogic.routeForLink("weldcrm://company/cus_1/extra"))
    }

    @Test
    fun `a push opens its route, its record or its platform link`() {
        assertEquals(CrmRoute.Deal("opp_9"), CrmLogic.routeForPush(mapOf("route" to "/deal/opp_9", "entityType" to "company", "entityId" to "cus_1")))
        assertEquals(CrmRoute.Company("cus_1"), CrmLogic.routeForPush(mapOf("entityType" to "customer", "entityId" to "cus_1")))
        assertEquals(CrmRoute.Person("per_1"), CrmLogic.routeForPush(mapOf("entityType" to "contact", "entityId" to "per_1")))
        assertEquals(CrmRoute.Deal("opp_1"), CrmLogic.routeForPush(mapOf("entityType" to "opportunity", "entityId" to "opp_1")))
        assertEquals(CrmRoute.SequenceDetail("seq_1"), CrmLogic.routeForPush(mapOf("entityType" to "sequence", "entityId" to "seq_1")))
        assertEquals(CrmRoute.Company("cus_2"), CrmLogic.routeForPush(mapOf("actionUrl" to "/weldcrm/companies?stack=company:cus_2")))
        assertEquals(CrmRoute.Person("per_2"), CrmLogic.routeForPush(mapOf("actionUrl" to "/weldcrm/people?stack=person:per_2")))
        assertEquals(CrmRoute.Deal("opp_2"), CrmLogic.routeForPush(mapOf("actionUrl" to "/weldcrm?entity=opportunity:opp_2")))
        assertEquals(CrmRoute.SequenceDetail("seq_2"), CrmLogic.routeForPush(mapOf("actionUrl" to "/weldcrm/sequences/seq_2/people")))
        assertEquals(CrmRoute.Tasks(), CrmLogic.routeForPush(mapOf("actionUrl" to "/weldcrm/tasks")))
        assertEquals(CrmRoute.Tasks(), CrmLogic.routeForPush(mapOf("entityType" to "task", "entityId" to "tsk_1")))
        assertEquals(CrmRoute.Home, CrmLogic.routeForPush(mapOf("entityType" to "company", "entityId" to "bad id")))
        assertEquals(CrmRoute.Home, CrmLogic.routeForPush(emptyMap()))
    }

    // --- Names and tasks -------------------------------------------------

    @Test
    fun `a name falls back from display name to email`() {
        assertEquals("Ann", CrmLogic.resolveName(displayName = " Ann ", fullName = "Ann B"))
        assertEquals("Ann Smith", CrmLogic.resolveName(firstName = "Ann", lastName = "Smith"))
        assertEquals("Smith", CrmLogic.resolveName(firstName = "", lastName = "Smith"))
        assertEquals("a@b.test", CrmLogic.resolveName(email = "a@b.test"))
        assertEquals("?", CrmLogic.resolveName(fallback = "?"))
    }

    @Test
    fun `old task statuses are normalised`() {
        assertEquals("in_progress", CrmLogic.normalizeTaskStatus("in-progress"))
        assertEquals("review", CrmLogic.normalizeTaskStatus("in_review"))
        assertEquals("backlog", CrmLogic.normalizeTaskStatus("blocked"))
        assertEquals("done", CrmLogic.normalizeTaskStatus("completed"))
        assertEquals("testing", CrmLogic.normalizeTaskStatus("testing"))
        assertEquals("todo", CrmLogic.normalizeTaskStatus("whatever"))
        assertEquals("todo", CrmLogic.normalizeTaskStatus(null))
        assertTrue(CrmLogic.isCompleted("cancelled"))
        assertFalse(CrmLogic.isCompleted("review"))
    }

    @Test
    fun `a repeat keeps its custom interval while the frequency stays`() {
        val custom = TaskRepeat("custom", 3.0, "week")
        assertEquals(custom, CrmLogic.repeatInput("custom", custom))
        assertEquals(TaskRepeat("weekly"), CrmLogic.repeatInput("weekly", custom))
        assertNull(CrmLogic.repeatInput(null, custom))
    }

    private fun task(id: String, due: String?, status: String = "todo", title: String = id, record: RecordRef? = null) = CrmTask(
        id = id, number = null, title = title, description = null, status = status, completed = CrmLogic.isCompleted(status),
        priority = null, dueDate = due, labels = emptyList(), repeat = null, assignees = emptyList(), record = record,
        createdAt = "2026-11-01T00:00:00.000Z",
    )

    @Test
    fun `tasks fall into sections in order`() {
        val tasks = listOf(
            task("later", "2026-12-20T12:00:00.000Z"),
            task("overdue", "2026-11-20T12:00:00.000Z"),
            task("today", "2026-11-27T12:00:00.000Z"),
            task("tomorrow", "2026-11-28"),
            task("week", "2026-12-03T12:00:00.000Z"),
            task("none", null),
            task("done", "2026-11-27T12:00:00.000Z", status = "done"),
        )
        val groups = CrmLogic.groupTasks(tasks, today, utc)
        assertEquals(
            listOf(TaskSection.OVERDUE, TaskSection.TODAY, TaskSection.TOMORROW, TaskSection.THIS_WEEK, TaskSection.LATER, TaskSection.NO_DATE, TaskSection.COMPLETED),
            groups.map { it.first },
        )
        assertEquals(listOf("overdue", "today"), CrmLogic.dueToday(tasks, today, utc).map { it.id })
    }

    @Test
    fun `task search matches the title or the record`() {
        val acme = task("t1", null, title = "Call back", record = RecordRef(RecordKind.COMPANY, "cus_1", "Acme"))
        assertTrue(CrmLogic.matchesTaskFilters(acme, "call", null))
        assertTrue(CrmLogic.matchesTaskFilters(acme, " ACME ", "todo"))
        assertFalse(CrmLogic.matchesTaskFilters(acme, "acme", "done"))
        assertFalse(CrmLogic.matchesTaskFilters(acme, "globex", null))
    }

    // --- Dates -----------------------------------------------------------

    @Test
    fun `due dates are noon local time and typed days are checked`() {
        assertEquals("2026-11-27T12:00:00Z", CrmLogic.dueDateString(today, utc))
        assertEquals(today, CrmLogic.dueDay("2026-11-27", utc))
        assertEquals(today, CrmLogic.dueDay("2026-11-27T23:30:00.000Z", utc))
        assertNull(CrmLogic.dueDay(" ", utc))
        // A day sent without a time stays that day west of UTC.
        assertEquals(today, CrmLogic.dueDay("2026-11-27T00:00:00.000Z", ZoneId.of("America/New_York")))
        assertEquals(today, CrmLogic.parseDayInput(" 2026-11-27 ").getOrNull())
        assertNull(CrmLogic.parseDayInput("").getOrThrow())
        assertTrue(CrmLogic.parseDayInput("2026-02-30").isFailure)
        assertTrue(CrmLogic.parseDayInput("27-11-2026").isFailure)
    }

    @Test
    fun `relative times`() {
        val now = Instant.parse("2026-11-27T12:00:00Z")
        assertEquals(Ago.Unknown, CrmLogic.ago(null, now, utc))
        assertEquals(Ago.Today, CrmLogic.ago("2026-11-27T08:00:00Z", now, utc))
        assertEquals(Ago.Yesterday, CrmLogic.ago("2026-11-26T08:00:00Z", now, utc))
        assertEquals(Ago.Days(3), CrmLogic.ago("2026-11-24T08:00:00Z", now, utc))
        assertEquals(Ago.Week, CrmLogic.ago("2026-11-18T08:00:00Z", now, utc))
        assertEquals(Ago.Weeks(3), CrmLogic.ago("2026-11-04T08:00:00Z", now, utc))
        assertEquals(Ago.Month, CrmLogic.ago("2026-10-20T08:00:00Z", now, utc))
        assertEquals(Ago.Months(5), CrmLogic.ago("2026-06-20T08:00:00Z", now, utc))
        assertEquals(Ago.On(LocalDate.of(2025, 1, 2)), CrmLogic.ago("2025-01-02T08:00:00Z", now, utc))
    }

    // --- Money -----------------------------------------------------------

    private fun deal(value: String?, currency: String?) = Deal(
        id = "opp", name = "Deal", value = value, currency = currency, stageId = null, pipelineId = null, status = "open",
        companyId = null, companyName = null, primaryContactId = null, expectedCloseDate = null, actualCloseDate = null,
        probability = null, description = null, ownerId = null, leadSource = null, type = null, nextStep = null,
        tags = emptyList(), customFields = emptyMap(), createdAt = "", updatedAt = "",
    )

    @Test
    fun `deal totals only add the chosen currency`() {
        val total = CrmLogic.sumInCurrency(listOf(deal("100.50", "EUR"), deal("50", null), deal("70", "USD"), deal("junk", "eur")), "EUR")
        assertEquals(150.5, total.total, 0.0001)
        assertEquals(3, total.included)
        assertEquals(1, total.excluded)
        assertEquals("EUR", CrmLogic.resolveCurrency("??"))
        assertEquals("USD", CrmLogic.resolveCurrency("usd"))
        assertEquals(12.5, CrmLogic.parseAmountInput(" 12,50 ") ?: 0.0, 0.0001)
        assertNull(CrmLogic.parseAmountInput("abc"))
    }

    // --- Validation ------------------------------------------------------

    @Test
    fun `forms are validated as the Expo app does`() {
        assertEquals(mapOf("firstName" to FieldError.REQUIRED), CrmLogic.validatePerson(" ", "", ""))
        assertEquals(emptyMap<String, FieldError>(), CrmLogic.validatePerson("", "Smith", ""))
        assertEquals(mapOf("email" to FieldError.INVALID_EMAIL), CrmLogic.validatePerson("Ann", "", "ann@"))
        assertEquals(mapOf("name" to FieldError.REQUIRED), CrmLogic.validateCompany("", "info@acme.test"))
        assertEquals(
            mapOf("website" to FieldError.INVALID_URL, "employeeCount" to FieldError.INVALID_EMPLOYEES),
            CrmLogic.validateCompanyDetails("Acme", "", "acme", "lots"),
        )
        assertEquals(emptyMap<String, FieldError>(), CrmLogic.validateCompanyDetails("Acme", "", "https://acme.test/x", "11-50"))
        assertEquals(mapOf("value" to FieldError.INVALID_NUMBER), CrmLogic.validateDeal("Big deal", "-5"))
        assertEquals(mapOf("subject" to FieldError.REQUIRED), CrmLogic.validateActivity(" "))
        assertTrue(CrmLogic.isValidEmail("a.b@c.de"))
        assertFalse(CrmLogic.isValidEmail("a b@c.de"))
        assertFalse(CrmLogic.isValidEmail("a@c.d"))
    }

    // --- Notes -----------------------------------------------------------

    @Test
    fun `a note splits into its title and text and back`() {
        val html = "<h1>Call notes</h1><p>Line one &amp; more</p><p>Line two</p>"
        val parts = CrmLogic.splitNote(html)
        assertEquals(NoteParts("Call notes", "Line one & more\nLine two"), parts)
        assertEquals("<h1>Call notes</h1><p>Line one &amp; more</p><p>Line two</p>", CrmLogic.buildNoteHtml(parts))
        assertEquals("Call notes", CrmLogic.noteSubject(parts))
        assertEquals("First", CrmLogic.noteSubject(NoteParts("", "\nFirst\nSecond")))
        assertEquals(CrmLogic.DEFAULT_NOTE_SUBJECT, CrmLogic.noteSubject(NoteParts(" ", " ")))
        assertEquals(NoteParts("", "Just text"), CrmLogic.splitNote("<p>Just text</p>"))
        assertTrue(CrmLogic.isPlainNoteHtml(html))
        assertFalse(CrmLogic.isPlainNoteHtml("<ul><li>Item</li></ul>"))
    }

    @Test
    fun `notes group into pinned, today, yesterday and earlier`() {
        fun note(id: String, updated: String, pinned: Boolean = false) =
            Note(id, id, "", pinned, null, null, updated, updated)
        val groups = CrmLogic.groupNotes(
            listOf(note("old", "2026-11-01T10:00:00Z"), note("pin", "2026-11-01T10:00:00Z", pinned = true), note("now", "2026-11-27T10:00:00Z"), note("yday", "2026-11-26T10:00:00Z")),
            today,
            utc,
        )
        assertEquals(listOf(NoteSection.PINNED, NoteSection.TODAY, NoteSection.YESTERDAY, NoteSection.EARLIER), groups.map { it.first })
    }

    // --- Custom fields ---------------------------------------------------

    private fun field(type: String, options: List<CustomFieldOption> = emptyList()) =
        CustomFieldDefinition("cf_1", "field", "Field", type, options, required = false)

    @Test
    fun `custom values are shown the way the platform shows them`() {
        val select = field("single_select", listOf(CustomFieldOption("Gold", "gold", "#FFD700"), CustomFieldOption("Silver", "silver", null)))
        val day = { d: LocalDate -> d.toString() }
        assertEquals("Gold", CrmLogic.formatCustomValue(select, JsonPrimitive("gold"), "Yes", "No", day))
        assertEquals("Gold, Silver", CrmLogic.formatCustomValue(field("multi_select", select.options), JsonArray(listOf(JsonPrimitive("gold"), JsonPrimitive("silver"))), "Yes", "No", day))
        assertEquals("Yes", CrmLogic.formatCustomValue(field("boolean"), JsonPrimitive(true), "Yes", "No", day))
        assertEquals("No", CrmLogic.formatCustomValue(field("boolean"), JsonPrimitive(false), "Yes", "No", day))
        assertEquals("★★★", CrmLogic.formatCustomValue(field("rating"), JsonPrimitive(3), "Yes", "No", day))
        assertEquals("2026-11-27", CrmLogic.formatCustomValue(field("date"), JsonPrimitive("2026-11-27"), "Yes", "No", day))
        assertEquals("Ann", CrmLogic.formatCustomValue(field("user_ref"), JsonPrimitive("usr_1"), "Yes", "No", day) { if (it == "usr_1") "Ann" else null })
        assertEquals(
            "12.5 EUR",
            CrmLogic.formatCustomValue(field("currency"), buildJsonObject { put("amount", 12.5); put("currency", "EUR") }, "Yes", "No", day),
        )
        assertEquals("", CrmLogic.formatCustomValue(field("text"), JsonNull, "Yes", "No", day))
    }

    @Test
    fun `typed custom values become the values to store`() {
        assertEquals(JsonNull, CrmLogic.customInputToValue(field("text"), "  "))
        assertEquals(JsonPrimitive(12L), CrmLogic.customInputToValue(field("number"), "12"))
        assertEquals(JsonPrimitive(12.5), CrmLogic.customInputToValue(field("currency"), "12,5"))
        assertNull(CrmLogic.customInputToValue(field("number"), "twelve"))
        assertEquals(JsonPrimitive("2026-11-27"), CrmLogic.customInputToValue(field("date"), "2026-11-27"))
        assertNull(CrmLogic.customInputToValue(field("date"), "tomorrow"))
        assertEquals("2026-11-27", CrmLogic.customValueToInput(field("date"), JsonPrimitive("2026-11-27T00:00:00.000Z")))
        val merged = CrmLogic.mergeCustomValues(
            mapOf("a" to JsonPrimitive("keep"), "b" to JsonPrimitive("old")),
            mapOf("b" to JsonNull, "c" to JsonPrimitive(""), "d" to JsonArray(emptyList()), "e" to JsonPrimitive(1)),
        )
        assertEquals(mapOf("a" to JsonPrimitive("keep"), "e" to JsonPrimitive(1)), merged)
    }

    @Test
    fun `saving keeps an untouched currency field and an edited one's currency`() {
        val currency = CustomFieldDefinition("cf_c", "budget", "Budget", "currency", emptyList(), required = false)
        val phone = CustomFieldDefinition("cf_p", "phone", "Phone", "phone", emptyList(), required = false)
        val stored = mapOf(
            "budget" to buildJsonObject { put("amount", 100); put("currency", "USD") },
            "phone" to JsonPrimitive("0612345678"),
        )
        val defs = listOf(currency, phone)

        // Editing only the phone sends the currency field as it was stored.
        val untouched = CustomFieldEdits(defs, stored)
        untouched.drafts = untouched.drafts + ("phone" to "0687654321")
        assertEquals(stored + ("phone" to JsonPrimitive("0687654321")), untouched.result(defs, stored))

        // A new amount keeps the stored currency.
        val edited = CustomFieldEdits(defs, stored)
        edited.drafts = edited.drafts + ("budget" to "250")
        assertEquals(buildJsonObject { put("amount", 250L); put("currency", "USD") }, edited.result(defs, stored)?.get("budget"))

        // A currency field stored as a bare number stays a number.
        assertEquals(JsonPrimitive(5L), CrmLogic.customEditedValue(currency, JsonPrimitive(3), JsonPrimitive(5L)))
    }

    // --- Records ---------------------------------------------------------

    @Test
    fun `an activity's record and an address line`() {
        assertEquals(RecordRef(RecordKind.PERSON, "per_1", "Ann"), CrmLogic.recordOfActivity("cus_1", "per_1", null, null, null, "Ann"))
        assertEquals(RecordRef(RecordKind.COMPANY, "cus_1", null), CrmLogic.recordOfActivity("cus_1", null, null, null, null, null))
        assertEquals(RecordRef(RecordKind.COMPANY, "cus_2", "Acme"), CrmLogic.recordOfActivity(null, null, null, "customer", "cus_2", "Acme"))
        assertNull(CrmLogic.recordOfActivity(null, null, null, "deal", "opp_1", null))
        assertEquals(
            "Main St 1, 1011 AB Amsterdam, NL",
            CrmLogic.formatAddress(Address(line1 = "Main St 1", postalCode = "1011 AB", city = "Amsterdam", country = "NL")),
        )
        assertEquals("—", CrmLogic.auditValue(JsonNull))
        assertEquals("a, b", CrmLogic.auditValue(JsonArray(listOf(JsonPrimitive("a"), JsonPrimitive("b")))))
    }

    // --- Statuses ----------------------------------------------------------

    @Test
    fun `a built-in status is translated until the workspace renames it`() {
        assertTrue(CrmLogic.isUnrenamedBuiltIn("prospect", "Prospect"))
        assertFalse(CrmLogic.isUnrenamedBuiltIn("prospect", "Lead in"))
        assertFalse(CrmLogic.isUnrenamedBuiltIn("on_hold", "Active"))
        assertEquals(CrmLogic.BUILT_IN_STATUSES.map { it.first }, CrmLogic.BUILT_IN_STATUS_NAMES.keys.toList())
    }
}
