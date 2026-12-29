package com.weldsuite.weldflow

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

class FlowLogicTest {
    private val amsterdam = ZoneId.of("Europe/Amsterdam")
    private val newYork = ZoneId.of("America/New_York")

    private fun task(
        assigneeId: String? = null,
        assigneeIds: List<String> = emptyList(),
        assignees: List<TaskPerson> = emptyList(),
        labels: List<String> = emptyList(),
    ) = TaskItem(
        id = "task_1", title = "Ship it", status = "todo", priority = "high", projectId = "proj_1", projectName = "Launch",
        number = 7, description = null, labels = labels, tags = emptyList(), assigneeId = assigneeId, assigneeIds = assigneeIds,
        assignees = assignees, startDate = null, dueDate = null, estimatedHours = null, subtaskCount = 0, completedSubtaskCount = 0,
    )

    // ── agile ──

    private val scrum = Delivery(approach = "scrum")
    private val stages = listOf(
        Stage("stg_todo", "To Do", "#c4b5fd", "todo"),
        Stage("stg_build", "Building", null, "in_progress"),
        Stage("stg_blocked", "Blocked", null, "in_progress"),
        Stage("stg_review", "In Review", null, "in_review"),
        Stage("stg_done", "Done", null, "done"),
        Stage("stg_cancelled", "Cancelled", null, "cancelled"),
    )

    private fun item(id: String, status: String = "todo", points: Int? = null, stageId: String? = null, assigneeId: String? = null) =
        task(assigneeId = assigneeId).copy(id = id, status = status, storyPoints = points, stageId = stageId)

    private fun board(vararg items: TaskItem) = SprintBoard(scrum, Sprint("spr_1", "Sprint 1", null, null, null), stages, items.toList())

    @Test
    fun theDeliverySettingDecidesTypesAndSprints() {
        assertFalse(Delivery().usesItemTypes)
        assertFalse(Delivery("predictive").usesSprints)
        assertTrue(Delivery("kanban").usesItemTypes)
        assertFalse(Delivery("kanban").usesSprints)
        assertTrue(scrum.usesSprints)
        assertTrue(Delivery("hybrid").usesSprints)
    }

    @Test
    fun aStoredTypeReadsAsAnItemType() {
        fun type(text: String?, delivery: Delivery = scrum) = FlowLogic.itemType(task().copy(type = text), delivery)
        assertEquals(ItemType.Epic, type("epic"))
        assertEquals(ItemType.Bug, type(" Bug "))
        assertEquals(ItemType.Spike, type("spike"))
        assertEquals(ItemType.Story, type("requirement"))
        assertEquals(ItemType.Task, type("improvement"))
        assertEquals(ItemType.Task, type(null))
        assertEquals(ItemType.Story, type("feature"))
        assertEquals(ItemType.Feature, type("feature", scrum.copy(featureLevel = true)))
        assertEquals(ItemType.Subtask, FlowLogic.itemType(task().copy(type = "bug", parentTaskId = "task_0"), scrum))
        assertEquals("P", FlowLogic.itemTypeLetter(ItemType.Story, scrum))
        assertEquals("U", FlowLogic.itemTypeLetter(ItemType.Story, scrum.copy(userStories = true)))
        assertEquals("B", FlowLogic.itemTypeLetter(ItemType.Bug, scrum.copy(userStories = true)))
    }

    @Test
    fun itemsSitInTheirColumnElseTheFirstOfTheirStatus() {
        val columns = FlowLogic.boardColumns(
            board(
                item("own", "in_progress", stageId = "stg_blocked"),
                item("status", "in_progress"),
                item("gone", "review", points = 3, stageId = "stg_removed"),
                item("odd", "waiting"),
            ),
        )
        // The empty Cancelled column stays out.
        assertEquals(listOf("stg_todo", "stg_build", "stg_blocked", "stg_review", "stg_done"), columns.map { it.stage.id })
        assertEquals(listOf("odd"), columns[0].items.map { it.id })
        assertEquals(listOf("status"), columns[1].items.map { it.id })
        assertEquals(listOf("own"), columns[2].items.map { it.id })
        assertEquals(3, columns[3].points)
        assertEquals("stg_cancelled", FlowLogic.boardColumns(board(item("no", "cancelled"))).last().stage.id)
        assertEquals(emptyList<BoardColumn>(), FlowLogic.boardColumns(board().copy(stages = emptyList())))
    }

    @Test
    fun myItemsLeavesTheOthersOut() {
        val both = item("both").copy(assigneeIds = listOf("u2", "u1"))
        val columns = FlowLogic.boardColumns(board(item("mine", assigneeId = "u1"), item("theirs", assigneeId = "u2"), both), "u1")
        assertEquals(listOf("mine", "both"), columns[0].items.map { it.id })
    }

    @Test
    fun progressCountsPointsElseItems() {
        assertEquals(
            SprintProgress(3, 8, inPoints = true),
            FlowLogic.sprintProgress(listOf(item("a", "done", 3), item("b", "todo", 5), item("c", "cancelled", 8), item("d", "done"))),
        )
        assertEquals(SprintProgress(1, 2, inPoints = false), FlowLogic.sprintProgress(listOf(item("a", "done"), item("b"), item("c", "cancelled"))))
        assertEquals(SprintProgress(0, 0, inPoints = false), FlowLogic.sprintProgress(emptyList()))
    }

    @Test
    fun theSprintDayStaysWithinTheSprint() {
        val sprint = Sprint("spr_1", "Sprint 1", null, "2026-11-30", "2026-12-13")
        assertEquals(4 to 14, FlowLogic.sprintDay(sprint, LocalDate.of(2026, 12, 3)))
        assertEquals(1 to 14, FlowLogic.sprintDay(sprint, LocalDate.of(2026, 11, 1)))
        assertEquals(14 to 14, FlowLogic.sprintDay(sprint, LocalDate.of(2026, 12, 20)))
        assertNull(FlowLogic.sprintDay(sprint.copy(endDate = null), LocalDate.of(2026, 12, 3)))
        assertNull(FlowLogic.sprintDay(sprint.copy(endDate = "2026-11-01"), LocalDate.of(2026, 12, 3)))
    }

    @Test
    fun aRenamedColumnKeepsItsName() {
        assertTrue(FlowLogic.isDefaultStage(stages[0]))
        assertTrue(FlowLogic.isDefaultStage(stages[3]))
        assertFalse(FlowLogic.isDefaultStage(stages[1]))
    }

    // ── dates ──

    @Test
    fun aBareDayIsThatDay() {
        assertEquals(LocalDate.of(2026, 12, 5), FlowLogic.day("2026-12-05", newYork))
    }

    @Test
    fun midnightUtcIsTheCalendarDayEverywhere() {
        assertEquals(LocalDate.of(2026, 12, 5), FlowLogic.day("2026-12-05T00:00:00.000Z", newYork))
        assertEquals(LocalDate.of(2026, 12, 5), FlowLogic.day("2026-12-05T00:00:00+00:00", amsterdam))
    }

    @Test
    fun anyOtherTimestampIsTheLocalDay() {
        assertEquals(LocalDate.of(2026, 12, 4), FlowLogic.day("2026-12-05T02:00:00Z", newYork))
        assertEquals(LocalDate.of(2026, 12, 6), FlowLogic.day("2026-12-05T23:30:00Z", amsterdam))
    }

    @Test
    fun nothingReadableIsNoDay() {
        assertNull(FlowLogic.day(null))
        assertNull(FlowLogic.day(""))
        assertNull(FlowLogic.day("soon"))
    }

    @Test
    fun overdueIsAPastDueDayOnAnOpenTask() {
        val today = LocalDate.of(2026, 12, 3)
        assertTrue(FlowLogic.isOverdue("2026-12-02", "todo", today))
        assertFalse(FlowLogic.isOverdue("2026-12-03", "todo", today))
        assertFalse(FlowLogic.isOverdue("2026-12-02", "done", today))
        assertFalse(FlowLogic.isOverdue("2026-12-02", "cancelled", today))
        assertFalse(FlowLogic.isOverdue(null, "todo", today))
    }

    // ── lists and rows ──

    @Test
    fun pagesMergeWithoutRepeats() {
        assertEquals(listOf("a", "b", "c"), FlowLogic.merge(listOf("a", "b"), listOf("b", "c"), { it }))
    }

    @Test
    fun theOpenFilterExcludesDoneAndCancelled() {
        assertEquals(null to "done,cancelled", FlowLogic.myTaskStatus("open"))
        assertEquals("review" to null, FlowLogic.myTaskStatus("review"))
    }

    @Test
    fun subtitlesSkipEmptyParts() {
        assertEquals("7 · Launch", FlowLogic.joinSubtitle("7", null, " ", "Launch"))
        assertNull(FlowLogic.joinSubtitle(null, ""))
    }

    @Test
    fun progressReadsTheDecimalString() {
        assertEquals(42.5, FlowLogic.progress("42.5"), 0.0)
        assertEquals(0.0, FlowLogic.progress(null), 0.0)
        assertEquals(0.0, FlowLogic.progress("NaN"), 0.0)
        assertEquals("43", FlowLogic.percent(42.5))
    }

    @Test
    fun projectStatusesShareOneSpelling() {
        assertEquals("onhold", FlowLogic.projectStatusKey("On Hold"))
        assertEquals("onhold", FlowLogic.projectStatusKey("OnHold"))
        assertEquals("onhold", FlowLogic.projectStatusKey("on_hold"))
    }

    // ── colours ──

    @Test
    fun coloursReadHexAndTailwind() {
        assertEquals(0x3B82F6, FlowLogic.colorRgb("#3b82f6"))
        assertEquals(0xAABBCC, FlowLogic.colorRgb("#abc"))
        assertEquals(0x112233, FlowLogic.colorRgb("#112233ff"))
        assertEquals(0x22C55E, FlowLogic.colorRgb("bg-green-500"))
        assertEquals(FlowLogic.BRAND_RGB, FlowLogic.colorRgb("chartreuse"))
        assertEquals(FlowLogic.BRAND_RGB, FlowLogic.colorRgb(null))
    }

    // ── assignees and labels ──

    @Test
    fun assigneeIdsPreferTheList() {
        assertEquals(listOf("u1", "u2"), FlowLogic.assigneeIds(task(assigneeId = "u9", assigneeIds = listOf("u1", "u2"))))
        assertEquals(listOf("u9"), FlowLogic.assigneeIds(task(assigneeId = "u9")))
        assertEquals(emptyList<String>(), FlowLogic.assigneeIds(task()))
    }

    @Test
    fun assigneesShowByName() {
        val members = listOf(ProjectMember("pm1", "u1", "Ann", null), ProjectMember("pm2", "u2", null, "bob@example.test"))
        assertEquals("Ann, bob@example.test, u3", FlowLogic.assigneeDisplay(task(assigneeIds = listOf("u1", "u2", "u3")), members))
        assertEquals("Cleo", FlowLogic.assigneeDisplay(task(assigneeIds = listOf("u1"), assignees = listOf(TaskPerson("u1", "Cleo", null, null))), members))
        assertNull(FlowLogic.assigneeDisplay(task(), members))
    }

    @Test
    fun labelNamesFromAnOlderBuildBecomeIds() {
        val labels = listOf(TaskLabel("lbl_1", "Bug", "#ef4444"), TaskLabel("lbl_2", "UX", "#3b82f6"))
        assertEquals(listOf("lbl_1", "lbl_2", "Gone"), FlowLogic.resolveLabelIds(listOf("lbl_1", "UX", "Gone", "Bug"), labels))
        assertEquals(listOf(labels[1]), FlowLogic.labelsFor(listOf("lbl_2"), labels))
    }

    @Test
    fun aNewLabelNeedsAFreshName() {
        val labels = listOf(TaskLabel("lbl_1", "Bug", "#ef4444"))
        assertEquals(FlowLogic.LabelProblem.EMPTY, FlowLogic.newLabelProblem("  ", labels))
        assertEquals(FlowLogic.LabelProblem.DUPLICATE, FlowLogic.newLabelProblem(" bug ", labels))
        assertNull(FlowLogic.newLabelProblem("Feature", labels))
    }

    @Test
    fun toggleAddsAndRemoves() {
        assertEquals(listOf("a", "b"), FlowLogic.toggle(listOf("a"), "b"))
        assertEquals(listOf("a"), FlowLogic.toggle(listOf("a", "b"), "b"))
    }

    // ── the task form ──

    @Test
    fun customHoursAcceptNumbersOnly() {
        assertEquals("2.5", FlowLogic.parseHours(" 2.5 "))
        assertEquals("2.5", FlowLogic.parseHours("2,5"))
        assertEquals("", FlowLogic.parseHours(""))
        assertNull(FlowLogic.parseHours("two"))
        assertNull(FlowLogic.parseHours("-1"))
    }

    @Test
    fun estimatesShowAsThePresetsDo() {
        assertEquals(FlowLogic.HoursText.NotSet, FlowLogic.hoursText(""))
        assertEquals(FlowLogic.HoursText.Minutes(15), FlowLogic.hoursText("0.25"))
        assertEquals(FlowLogic.HoursText.OneHour, FlowLogic.hoursText("1"))
        assertEquals(FlowLogic.HoursText.Hours("1.5"), FlowLogic.hoursText("1.5"))
        assertEquals(FlowLogic.HoursText.Hours("3"), FlowLogic.hoursText("3.00"))
        assertEquals(FlowLogic.HoursText.Raw("lots"), FlowLogic.hoursText("lots"))
        assertTrue(FlowLogic.isPresetHours("4"))
        assertFalse(FlowLogic.isPresetHours("3"))
    }

    @Test
    fun anEditStartsFromTheTask() {
        val draft = FlowLogic.draftOf(
            task(assigneeId = "u1", labels = listOf("lbl_1")).copy(
                description = "Notes",
                startDate = "2026-12-01",
                dueDate = "2026-12-05T00:00:00.000Z",
                estimatedHours = "2.50",
            ),
        )
        assertEquals("Ship it", draft.title)
        assertEquals("Notes", draft.description)
        assertEquals(LocalDate.of(2026, 12, 1), draft.startDate)
        assertEquals(LocalDate.of(2026, 12, 5), draft.dueDate)
        assertEquals("2.5", draft.estimatedHours)
        assertEquals(listOf("u1"), draft.assigneeIds)
        assertEquals(listOf("lbl_1"), draft.labels)
    }

    // ── time ──

    @Test
    fun aWeekRunsMondayToSunday() {
        val week = FlowLogic.weekOf(LocalDate.of(2026, 12, 3))
        assertEquals(LocalDate.of(2026, 11, 30), week.start)
        assertEquals(LocalDate.of(2026, 12, 6), week.endInclusive)
        assertEquals(LocalDate.of(2026, 11, 30), FlowLogic.weekOf(LocalDate.of(2026, 12, 6)).start)
    }

    @Test
    fun elapsedReadsAsAClock() {
        val start = Instant.parse("2026-12-03T09:00:00Z")
        assertEquals("4:07", FlowLogic.elapsed(start, start.plusSeconds(247)))
        assertEquals("1:04:07", FlowLogic.elapsed(start, start.plusSeconds(3847)))
        assertEquals("0:00", FlowLogic.elapsed(start, start.minusSeconds(5)))
    }

    @Test
    fun minutesSplitIntoHours() {
        assertEquals(1 to 5, FlowLogic.splitMinutes(65.0))
        assertEquals(0 to 45, FlowLogic.splitMinutes(44.6))
        assertEquals(30.5, FlowLogic.minutes("30.5"), 0.0)
        assertEquals(0.0, FlowLogic.minutes(null), 0.0)
    }

    @Test
    fun loggedTimeIsOneMinuteToADay() {
        assertEquals(90, FlowLogic.parseLoggedMinutes("1", "30"))
        assertEquals(45, FlowLogic.parseLoggedMinutes("", "45"))
        assertEquals(1440, FlowLogic.parseLoggedMinutes("24", ""))
        assertNull(FlowLogic.parseLoggedMinutes("", ""))
        assertNull(FlowLogic.parseLoggedMinutes("24", "1"))
        assertNull(FlowLogic.parseLoggedMinutes("x", "1"))
    }

    @Test
    fun entriesGroupByDayNewestFirst() {
        val monday = LocalDate.of(2026, 11, 30)
        val entries = listOf(
            TimeEntry("te_1", monday, 30.0, "p", "t", "Ship it", null),
            TimeEntry("te_2", monday.plusDays(2), 60.0, null, null, null, "Calls"),
            TimeEntry("te_3", monday, 15.0, "p", null, null, null),
        )
        val days = FlowLogic.groupByDay(entries)
        assertEquals(listOf(monday.plusDays(2), monday), days.map { it.date })
        assertEquals(45.0, days[1].minutes, 0.0)
        assertEquals(listOf("te_1", "te_3"), days[1].entries.map { it.id })
    }

    @Test
    fun logTimeOffersTheLastSevenDays() {
        val days = FlowLogic.loggableDays(LocalDate.of(2026, 12, 3))
        assertEquals(7, days.size)
        assertEquals(LocalDate.of(2026, 12, 3), days.first())
        assertEquals(LocalDate.of(2026, 11, 27), days.last())
    }

    // ── the board viewer ──

    @Test
    fun zoomStepsStayInRange() {
        assertEquals(1.5, FlowLogic.nextZoom(1.0, up = true), 0.0)
        assertEquals(4.0, FlowLogic.nextZoom(4.0, up = true), 0.0)
        assertEquals(1.0, FlowLogic.nextZoom(1.0, up = false), 0.0)
        assertEquals(2.0, FlowLogic.nextZoom(3.0, up = false), 0.0)
    }

    @Test
    fun theSvgSizeComesFromItsRoot() {
        assertEquals(800.0 to 600.5, FlowLogic.svgSize("""<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600.5"><rect width="1" height="1"/></svg>"""))
        assertNull(FlowLogic.svgSize("""<svg viewBox="0 0 10 10"></svg>"""))
        assertNull(FlowLogic.svgSize("not an svg"))
    }

    @Test
    fun theBoardPageCarriesOnlyTheImage() {
        val page = FlowLogic.boardPage("<svg width=\"1\" height=\"1\"></svg>", 2.0, "#ffffff")
        assertTrue(page.contains("width:200vw"))
        assertTrue(page.contains("data:image/svg+xml;base64,"))
        assertFalse(page.contains("<script"))
    }

    // ── links and notifications ──

    @Test
    fun aPushOpensItsTaskOrProject() {
        assertEquals(FlowRoute.Task("proj_1", "task_1"), FlowLogic.routeForPush(mapOf("projectId" to "proj_1", "taskId" to "task_1")))
        assertEquals(
            FlowRoute.Task("proj_1", "task_2"),
            FlowLogic.routeForPush(mapOf("actionUrl" to "/weldflow/project/proj_1?tab=tasks", "entityType" to "task", "entityId" to "task_2")),
        )
        assertEquals(FlowRoute.Project("proj_1"), FlowLogic.routeForPush(mapOf("projectId" to "proj_1", "entityType" to "comment", "entityId" to "c_1")))
        assertNull(FlowLogic.routeForPush(mapOf("taskId" to "task_1")))
        assertNull(FlowLogic.routeForPush(mapOf("projectId" to "../etc")))
        assertEquals("task_1", FlowLogic.taskIdFromPush(mapOf("projectId" to "proj_1", "taskId" to "task_1")))
    }

    @Test
    fun linksFollowTheExpoRoutes() {
        assertEquals(FlowRoute.Home, FlowLogic.routeForLink("weldflow://"))
        assertEquals(FlowRoute.Projects, FlowLogic.routeForLink("weldflow://(tabs)/projects"))
        assertEquals(FlowRoute.MyTasks, FlowLogic.routeForLink("weldflow://my-tasks"))
        assertEquals(FlowRoute.PickProjectForTask, FlowLogic.routeForLink("weldflow://my-tasks?new=1"))
        assertEquals(FlowRoute.More, FlowLogic.routeForLink("weldflow://more"))
        assertEquals(FlowRoute.Time, FlowLogic.routeForLink("weldflow://time"))
        assertEquals(FlowRoute.Settings, FlowLogic.routeForLink("weldflow://settings"))
        assertEquals(FlowRoute.Privacy, FlowLogic.routeForLink("weldflow://settings/privacy"))
        assertEquals(FlowRoute.Project("proj_1"), FlowLogic.routeForLink("weldflow://project/proj_1"))
        assertEquals(FlowRoute.SprintBoard("proj_1"), FlowLogic.routeForLink("weldflow://sprint/proj_1"))
        assertEquals(FlowRoute.Boards("proj_1"), FlowLogic.routeForLink("weldflow://boards/proj_1"))
        assertEquals(FlowRoute.Board("wb_1", "Road map", true), FlowLogic.routeForLink("weldflow://board/wb_1?name=Road%20map&legacy=1"))
        assertEquals(FlowRoute.Task("proj_1", "task_1"), FlowLogic.routeForLink("weldflow://task/proj_1/task_1"))
        assertEquals(FlowRoute.NewTask("proj_1"), FlowLogic.routeForLink("weldflow://task/new/proj_1"))
        assertEquals(FlowRoute.EditTask("proj_1", "task_1"), FlowLogic.routeForLink("weldflow://task/edit/proj_1/task_1"))
    }

    @Test
    fun otherLinksAreIgnored() {
        assertNull(FlowLogic.routeForLink("weldflow://sso-callback?code=x"))
        assertNull(FlowLogic.routeForLink("https://weldsuite.eu/weldflow"))
        assertNull(FlowLogic.routeForLink("weldflow://project/a%2Fb"))
        assertNull(FlowLogic.routeForLink("weldflow://task/proj_1"))
        assertEquals(FlowRoute.Board("wb_1", null, false), FlowLogic.routeForLink("weldflow://board/wb_1?name=%zz"))
        assertNull(FlowLogic.routeForLink(null))
    }
}
