package com.weldsuite.welddrive

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.weldsuite.api.welddrive.models.DriveFileList
import org.weldsuite.api.welddrive.models.SharingResponse
import org.weldsuite.api.welddrive.models.TrashResponse
import org.weldsuite.core.WeldJson
import java.time.Instant

/** The server's answers, as the generated client reads them, mapped to the app's models; and the bodies the app writes itself. */
class DriveRepositoryTest {
    @Test
    fun aPageOfFilesMapsEveryField() {
        val page = WeldJson.decodeFromString(
            DriveFileList.serializer(),
            """
            {"success":true,"data":[{"id":"f1","name":"Plan.pdf","mimeType":"application/pdf","fileSize":2048,"fileType":"pdf","source":"drive",
              "sourceLabel":"My Drive","navigateTo":null,"isWeldDoc":false,"entityType":null,"entityId":null,"folderId":"d1","isStarred":true,
              "description":"For 2027","uploadedById":"u1","accessRole":"viewer","effectiveAccess":"workspace_view","url":null,
              "createdAt":"2026-12-01T08:00:00.000Z","updatedAt":"2026-12-02T08:00:00.000Z"}],
             "pagination":{"page":1,"pageSize":200,"totalCount":1,"totalPages":1,"hasMore":false}}
            """.trimIndent(),
        )
        val file = DriveRepository.file(page.data.single())
        assertEquals("Plan.pdf", file.name)
        assertEquals(FileKind.PDF, file.kind)
        assertEquals(2_048L, file.size)
        assertEquals("d1", file.parentId)
        assertTrue(file.isStarred)
        assertEquals(AccessRole.VIEWER, file.role)
        assertEquals(false, file.canChange)
        assertEquals(GeneralAccess.WORKSPACE_VIEW, file.access)
        assertEquals(Instant.parse("2026-12-02T08:00:00Z"), file.changedAt)
    }

    @Test
    fun theTrashKeepsWhenAnItemWasDeleted() {
        val trash = WeldJson.decodeFromString(
            TrashResponse.serializer(),
            """
            {"data":{"files":[{"id":"f1","fileName":"Budget","isStarred":false,"createdAt":"2026-12-01T08:00:00.000Z",
              "deletedAt":"2026-12-20T08:00:00.000Z","metadata":{"weldsheetId":"s1"}}],
             "folders":[{"id":"d1","name":"Old","createdAt":"2026-12-01T08:00:00.000Z","deletedAt":"2026-12-21T08:00:00.000Z","color":"green"}]}}
            """.trimIndent(),
        )
        val file = DriveRepository.record(trash.data.files.single())
        assertEquals(Instant.parse("2026-12-20T08:00:00Z"), file.deletedAt)
        assertEquals("/weldsheets/s1", DriveLogic.webPath(file))
        val folder = DriveRepository.folder(trash.data.folders.single())
        assertEquals("green", folder.color)
        assertNull(folder.parentId)
    }

    @Test
    fun sharingKnowsWhenAFolderAboveLimitsIt() {
        val answer = WeldJson.decodeFromString(
            SharingResponse.serializer(),
            """
            {"data":{"owner":{"userId":"u1","name":"Ann","email":"ann@a.test","picture":null},"generalAccess":"workspace_edit",
              "effectiveGeneralAccess":"restricted","accessRole":"editor",
              "shares":[{"userId":"u2","name":null,"email":"bob@a.test","picture":null,"role":"viewer"}],
              "inherited":[{"userId":"u3","name":"Cor","email":null,"picture":null,"role":"editor","folderId":"d1","folderName":"Team"}]}}
            """.trimIndent(),
        )
        val sharing = DriveRepository.sharing(answer.data)!!
        assertTrue(sharing.limitedByFolder)
        assertEquals("bob@a.test", sharing.shares.single().person.label)
        assertEquals(AccessRole.VIEWER, sharing.shares.single().role)
        assertEquals("Team", sharing.inherited.single().folderName)
        assertNull(DriveRepository.sharing(null))
    }

    @Test
    fun movingToMyDriveSendsANull() {
        assertEquals("""{"folderId":null}""", WeldJson.encodeToString(kotlinx.serialization.json.JsonObject.serializer(), DriveRepository.nullable("folderId", null)))
        assertEquals("""{"parentId":"d1"}""", DriveRepository.nullable("parentId", "d1").toString())
    }

    @Test
    fun aPublicLinkOnlySendsWhatChanges() {
        assertEquals("{}", DriveRepository.publicLinkBody(PublicLinkChange()).toString())
        assertEquals("""{"password":""}""", DriveRepository.publicLinkBody(PublicLinkChange(password = "")).toString())
        assertEquals("""{"expiresAt":null}""", DriveRepository.publicLinkBody(PublicLinkChange(neverExpires = true)).toString())
        assertEquals(
            """{"expiresAt":"2026-12-31T22:59:59.999Z","allowDownload":false}""",
            DriveRepository.publicLinkBody(PublicLinkChange(expiresAt = Instant.parse("2026-12-31T22:59:59.999Z"), allowDownload = false)).toString(),
        )
    }
}
