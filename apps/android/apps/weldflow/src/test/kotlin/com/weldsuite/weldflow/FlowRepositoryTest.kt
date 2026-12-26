package com.weldsuite.weldflow

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.weldsuite.api.weldflow.models.BoardList
import org.weldsuite.api.weldflow.models.CreateTaskRequest
import org.weldsuite.api.weldflow.models.ProjectList
import org.weldsuite.api.weldflow.models.ProjectMemberListResponse
import org.weldsuite.api.weldflow.models.RunningTimerResponse
import org.weldsuite.api.weldflow.models.TaskList
import org.weldsuite.api.weldflow.models.TimeEntryList
import org.weldsuite.api.weldflow.models.UpdateTaskRequest
import org.weldsuite.core.WeldJson
import java.time.Instant
import java.time.LocalDate

/** The server's answers, as the generated client reads them, mapped to the app's models; and what the app sends. */
class FlowRepositoryTest {
    @Test
    fun projectsMapEveryField() {
        val page = WeldJson.decodeFromString(
            ProjectList.serializer(),
            """
            {"data":[{"id":"proj_1","name":"Launch","code":"LCH","description":"","status":"Active","isActive":true,
              "totalTasks":10,"completedTasks":4,"openTasks":6,"progress":"40.00","endDate":"2026-12-31T00:00:00.000Z",
              "color":"bg-blue-500","startDate":null}],
             "pagination":{"totalCount":1,"hasMore":false,"cursor":null}}
            """.trimIndent(),
        )
        val project = FlowRepository.project(page.data[0])
        assertEquals("LCH", project.code)
        assertNull(project.description)
        assertEquals(LocalDate.of(2026, 12, 31), FlowLogic.day(project.endDate))
        assertEquals(40.0, project.progress, 0.0)
        assertEquals(6, project.openTasks)
        assertFalse(page.pagination.hasMore)
    }

    @Test
    fun tasksMapAssigneesLabelsAndCounts() {
        val page = WeldJson.decodeFromString(
            TaskList.serializer(),
            """
            {"data":[
              {"id":"task_1","title":"Ship it","status":"in_progress","priority":"high","number":12,
               "project":{"id":"proj_1","name":"Launch","color":null},"labels":["lbl_1"],"tags":["web",""],
               "assigneeId":"u1","assigneeIds":["u1","u2"],
               "assignees":[{"id":"u1","name":"Ann","email":"ann@example.test"},{"id":"u2","name":null,"email":null}],
               "dueDate":"2026-12-05","estimatedHours":"2.50","subtaskCount":3,"completedSubtaskCount":1},
              {"id":"task_2","title":"Plan","status":"todo","priority":"none","projectId":"proj_2",
               "assignee":{"id":"u3","name":"Cleo"},"estimatedHours":""}],
             "pagination":{"totalCount":2,"hasMore":true,"cursor":"c2"}}
            """.trimIndent(),
        )
        val first = FlowRepository.task(page.data[0])
        assertEquals("proj_1", first.projectId)
        assertEquals("Launch", first.projectName)
        assertEquals(listOf("web"), first.tags)
        assertEquals(listOf("u1", "u2"), first.assigneeIds)
        assertEquals(2, first.assignees.size)
        assertEquals(3, first.subtaskCount)
        assertEquals("2.50", first.estimatedHours)
        val second = FlowRepository.task(page.data[1])
        assertEquals("proj_2", second.projectId)
        assertEquals(listOf("Cleo"), second.assignees.map { it.name })
        assertNull(second.estimatedHours)
        assertEquals(0, second.subtaskCount)
        assertEquals("c2", page.pagination.cursor)
    }

    @Test
    fun membersTimersEntriesAndBoardsMap() {
        val members = WeldJson.decodeFromString(
            ProjectMemberListResponse.serializer(),
            """{"data":[{"id":"pm_1","projectId":"proj_1","userId":"u1","role":"member","user":{"id":"u1","name":"Ann","email":"ann@example.test"}}]}""",
        )
        assertEquals(ProjectMember("pm_1", "u1", "Ann", "ann@example.test"), FlowRepository.member(members.data[0]))

        val timer = WeldJson.decodeFromString(
            RunningTimerResponse.serializer(),
            """{"data":{"id":"tmr_1","userId":"u1","startedAt":"2026-12-03T09:00:00.000Z","billable":true,"projectId":"proj_1","taskId":"task_1","description":" "}}""",
        )
        val running = timer.data?.let(FlowRepository::timer)
        assertEquals(Instant.parse("2026-12-03T09:00:00Z"), running?.startedAt)
        assertEquals("task_1", running?.taskId)
        assertNull(running?.description)
        assertNull(WeldJson.decodeFromString(RunningTimerResponse.serializer(), """{"data":null}""").data)

        val entries = WeldJson.decodeFromString(
            TimeEntryList.serializer(),
            """
            {"data":[{"id":"te_1","userId":"u1","date":"2026-12-01T00:00:00.000Z","duration":"90.00","projectId":"proj_1",
                      "taskId":"task_1","task":{"id":"task_1","title":"Ship it"},"description":"Review"},
                     {"id":"te_2","userId":"u1","date":"bad","duration":"5"}],
             "pagination":{"totalCount":2,"hasMore":false,"cursor":null}}
            """.trimIndent(),
        )
        val entry = FlowRepository.timeEntry(entries.data[0])
        assertEquals(LocalDate.of(2026, 12, 1), entry?.date)
        assertEquals(90.0, entry?.minutes ?: 0.0, 0.0)
        assertEquals("Ship it", entry?.taskTitle)
        assertNull(FlowRepository.timeEntry(entries.data[1]))

        val boards = WeldJson.decodeFromString(
            BoardList.serializer(),
            """
            {"data":[{"id":"wb_1","name":"Road map","revision":3,"role":"editor","canEdit":true,"legacy":true,
                      "updatedAt":"2026-12-02T10:00:00.000Z"}],
             "pagination":{"totalCount":1,"hasMore":false,"cursor":null}}
            """.trimIndent(),
        )
        val board = FlowRepository.board(boards.data[0])
        assertTrue(board.legacy)
        assertEquals(Instant.parse("2026-12-02T10:00:00Z"), board.updatedAt)
    }

    private val labels = listOf(TaskLabel("lbl_1", "Bug", "#ef4444"), TaskLabel("lbl_2", "UX", "#3b82f6"))

    @Test
    fun aNewTaskLeavesEmptyFieldsOut() {
        val request = FlowRepository.createRequest(TaskDraft(title = "  Ship it  ", description = " "), labels)
        val json = WeldJson.encodeToJsonElement(CreateTaskRequest.serializer(), request) as JsonObject
        assertEquals(setOf("title", "status", "priority", "type", "isBillable"), json.keys)
        assertEquals("Ship it", json.getValue("title").jsonPrimitive.content)
        assertEquals("task", json.getValue("type").jsonPrimitive.content)
    }

    @Test
    fun aNewTaskSendsWhatWasFilledIn() {
        val draft = TaskDraft(
            title = "Ship it",
            description = "Notes",
            status = "in_progress",
            priority = "high",
            startDate = LocalDate.of(2026, 12, 1),
            dueDate = LocalDate.of(2026, 12, 5),
            estimatedHours = "1.5",
            labels = listOf("UX"),
            assigneeIds = listOf("u2", "u1"),
        )
        val request = FlowRepository.createRequest(draft, labels)
        assertEquals("2026-12-01", request.startDate)
        assertEquals("2026-12-05", request.dueDate)
        assertEquals("1.5", request.estimatedHours)
        assertEquals(listOf("lbl_2"), request.labels)
        assertEquals("u2", request.assigneeId)
        assertEquals(listOf("u2", "u1"), request.assigneeIds)
        assertEquals(true, request.isBillable)
    }

    @Test
    fun anEditAlwaysSendsLabelsAndAssignees() {
        val request = FlowRepository.updateRequest(TaskDraft(title = "Ship it"), labels)
        val json = WeldJson.encodeToJsonElement(UpdateTaskRequest.serializer(), request) as JsonObject
        assertEquals(setOf("title", "status", "priority", "labels", "assigneeIds"), json.keys)
        assertEquals(0, json.getValue("labels").jsonArray.size)
        assertEquals(0, json.getValue("assigneeIds").jsonArray.size)
    }
}
