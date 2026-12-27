package com.weldsuite.welddrive

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.Locale

class DriveLogicTest {
    private val now = Instant.parse("2026-12-24T12:00:00Z")

    private fun folder(id: String, parent: String? = null, name: String = id, role: AccessRole = AccessRole.OWNER) =
        DriveFolder(id = id, name = name, parentId = parent, role = role)

    @Test
    fun aNameSplitsAtItsLastDot() {
        assertEquals("report.final" to ".pdf", DriveLogic.splitExtension("report.final.pdf"))
        assertEquals("notes" to "", DriveLogic.splitExtension("notes"))
        assertEquals(".env" to "", DriveLogic.splitExtension(".env"))
        assertEquals("odd." to "", DriveLogic.splitExtension("odd."))
    }

    @Test
    fun namesTheServerRefusesAreRefusedHere() {
        assertTrue(DriveLogic.isValidName("Q4 (final).pdf"))
        listOf("", "  ", ".", "..", "a/b", "a\\b", "a:b", "what?", "a\u0007b", "x".repeat(501)).forEach { assertFalse(it, DriveLogic.isValidName(it)) }
        assertTrue(DriveLogic.hasInvalidCharacters("a|b"))
    }

    @Test
    fun aDiskNameStaysInItsFolder() {
        assertEquals("_etc_passwd", DriveLogic.diskName("../etc/passwd").trimStart('.'))
        assertEquals("file", DriveLogic.diskName(".."))
        assertFalse(DriveLogic.diskName("../../x").contains('/'))
        assertTrue(DriveLogic.diskName("a".repeat(400) + ".pdf").endsWith(".pdf"))
    }

    @Test
    fun namesSortTheWayPeopleCount() {
        val names = listOf("file 10", "File 2", "file 1", "Alpha", "file 02b")
        assertEquals(listOf("Alpha", "file 1", "File 2", "file 02b", "file 10"), names.sortedWith(DriveLogic.nameOrder))
    }

    @Test
    fun aListSortsByNameDateOrSize() {
        val old = DriveFile("a", "a", size = 10, updatedAt = now.minusSeconds(60))
        val new = DriveFile("b", "b", size = 5, updatedAt = now)
        val listing = Listing(listOf(folder("z"), folder("y")), listOf(new, old))
        assertEquals(listOf("a", "b"), DriveLogic.sorted(listing, SortBy.NAME).files.map { it.id })
        assertEquals(listOf("b", "a"), DriveLogic.sorted(listing, SortBy.MODIFIED).files.map { it.id })
        assertEquals(listOf("a", "b"), DriveLogic.sorted(listing, SortBy.SIZE).files.map { it.id })
        assertEquals(listOf("y", "z"), DriveLogic.sorted(listing, SortBy.SIZE).folders.map { it.id })
    }

    @Test
    fun aFolderWhoseParentIsHiddenShowsInMyDrive() {
        val folders = listOf(folder("a"), folder("b", "a"), folder("c", "hidden"))
        assertEquals(listOf("a", "c"), DriveLogic.foldersIn(folders, null).map { it.id })
        assertEquals(listOf("b"), DriveLogic.foldersIn(folders, "a").map { it.id })
    }

    @Test
    fun aPathRunsFromTheTopAndSurvivesALoop() {
        val folders = listOf(folder("a"), folder("b", "a"), folder("c", "b"))
        assertEquals(listOf("a", "b", "c"), DriveLogic.path(folders, "c").map { it.id })
        assertEquals(emptyList<String>(), DriveLogic.path(folders, null).map { it.id })
        assertEquals(2, DriveLogic.path(listOf(folder("x", "y"), folder("y", "x")), "x").size)
    }

    @Test
    fun aFolderDoesNotMoveIntoItself() {
        val a = folder("a")
        val b = folder("b", "a")
        val c = folder("c")
        val viewOnly = folder("v", role = AccessRole.VIEWER)
        val all = listOf(a, b, c, viewOnly)
        assertFalse(DriveLogic.canMove(a, a, all))
        assertFalse(DriveLogic.canMove(a, b, all))
        assertFalse("where it is", DriveLogic.canMove(b, a, all))
        assertFalse(DriveLogic.canMove(a, viewOnly, all))
        assertFalse(DriveLogic.canMove(a, null, all))
        assertTrue(DriveLogic.canMove(a, c, all))
        assertTrue(DriveLogic.canMove(b, null, all))
        assertTrue(DriveLogic.canMove(DriveFile("f", "f"), a, all))
    }

    @Test
    fun recentGoesBackThirtyDays() {
        assertTrue(DriveLogic.isRecent(DriveFile("a", "a", updatedAt = now.minusSeconds(29 * 86_400L)), now))
        assertFalse(DriveLogic.isRecent(DriveFile("a", "a", updatedAt = now.minusSeconds(31 * 86_400L)), now))
        assertFalse(DriveLogic.isRecent(DriveFile("a", "a"), now))
    }

    @Test
    fun theTrashCountsDown() {
        assertEquals(30, DriveLogic.daysLeft(now, now))
        assertEquals(1, DriveLogic.daysLeft(now.minusSeconds(29 * 86_400L), now))
        assertEquals(0, DriveLogic.daysLeft(now.minusSeconds(40 * 86_400L), now))
    }

    @Test
    fun anUploadGetsTheServersKind() {
        assertEquals(FileKind.IMAGE, DriveLogic.kindOf("image/png", "a.png"))
        assertEquals(FileKind.PDF, DriveLogic.kindOf("application/pdf", "a.pdf"))
        assertEquals(FileKind.SPREADSHEET, DriveLogic.kindOf("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "a.xlsx"))
        assertEquals(FileKind.PRESENTATION, DriveLogic.kindOf("application/vnd.ms-powerpoint", "a.ppt"))
        assertEquals(FileKind.ARCHIVE, DriveLogic.kindOf("application/zip", "a.zip"))
        assertEquals(FileKind.CODE, DriveLogic.kindOf("application/octet-stream", "main.rs"))
        assertEquals(FileKind.OTHER, DriveLogic.kindOf(null, "thing"))
    }

    @Test
    fun onlySmallImagesOutsideTheTrashGetAThumbnail() {
        val image = DriveFile("a", "a.png", mimeType = "image/png", size = 1_000)
        assertTrue(DriveLogic.hasThumbnail(image))
        assertFalse(DriveLogic.hasThumbnail(image.copy(deletedAt = now)))
        assertFalse(DriveLogic.hasThumbnail(image.copy(size = 11L * 1024 * 1024)))
        assertFalse(DriveLogic.hasThumbnail(image.copy(mimeType = "application/pdf")))
    }

    @Test
    fun aSizeReadsInThePhonesLanguage() {
        assertEquals("512 B", DriveLogic.formatSize(512, Locale.ENGLISH))
        assertEquals("1.5 KB", DriveLogic.formatSize(1_536, Locale.ENGLISH))
        assertEquals("2,4 MB", DriveLogic.formatSize(2_516_582, Locale("nl", "NL")))
    }

    @Test
    fun aWeldDocumentOpensInItsEditor() {
        assertEquals("/documents/f1", DriveLogic.webPath(DriveFile("f1", "Doc", isWeldDoc = true)))
        assertEquals("/weldsheets/s1", DriveLogic.webPath(DriveFile("f1", "Sheet", navigateTo = "/weldsheets/s1")))
        assertEquals("/weldflow/project/p/table/f1", DriveLogic.webPath(DriveFile("f1", "Table", navigateTo = "/weldflow/project/p/table/f1")))
        assertNull(DriveLogic.webPath(DriveFile("f1", "mail.pdf", source = "mail", navigateTo = "/weldmail/inbox/m1")))
        assertNull(DriveLogic.webPath(DriveFile("f1", "a.pdf")))
    }

    @Test
    fun aListIsFilteredByTheKindsInIt() {
        val files = listOf(FileKind.RICH_DOCUMENT, FileKind.DOCUMENT, FileKind.IMAGE, FileKind.OTHER).mapIndexed { index, kind ->
            DriveFile("f$index", "f$index", kind = kind)
        }
        val listing = Listing(listOf(folder("d")), files)
        assertEquals(listOf(FileKind.IMAGE, FileKind.DOCUMENT), DriveLogic.filters(listing, null))
        assertEquals(listOf(FileKind.PDF), DriveLogic.filters(Listing(), FileKind.PDF))
        assertEquals(listing, DriveLogic.filtered(listing, null))
        assertEquals(Listing(files = files.take(2)), DriveLogic.filtered(listing, FileKind.DOCUMENT))
    }

    @Test
    fun aWeldDocumentCarriesItsAppsLogo() {
        fun app(to: String?, kind: FileKind = FileKind.OTHER, doc: Boolean = false) =
            DriveLogic.app(DriveFile("f1", "f1", kind = kind, navigateTo = to, isWeldDoc = doc))
        assertEquals(EditorApp.WELDSHEETS, app("/weldsheets/s1"))
        assertEquals(EditorApp.WELDSHEETS, app("/weldflow/project/p/table/f1"))
        assertEquals(EditorApp.WELDBOARD, app("/weldboard/b1"))
        assertEquals(EditorApp.WELDBOARD, app("/weldflow/project/p/whiteboard/b1"))
        assertEquals(EditorApp.WELDSLIDES, app("/weldslides/p1"))
        assertEquals(EditorApp.WELDDOCS, app("/welddocs/d1"))
        assertEquals(EditorApp.WELDDOCS, app("/weldflow/project/p/documents"))
        assertEquals(EditorApp.WELDDOCS, app(null, doc = true))
        assertNull(app(null, kind = FileKind.SPREADSHEET))
    }

    @Test
    fun aLinkOpensTheItemInItsWorkspace() {
        val origin = "https://app.weldsuite.eu/"
        assertEquals("https://app.weldsuite.eu/w/acme/welddrive?file=f1", DriveLogic.itemLink(origin, "acme", DriveFile("f1", "a.pdf")))
        assertEquals("https://app.weldsuite.eu/w/acme/welddrive?folderId=d1", DriveLogic.itemLink(origin, "acme", folder("d1")))
        assertEquals("https://app.weldsuite.eu/s/drive/tok", DriveLogic.publicLink(origin, "tok"))
    }

    @Test
    fun appLinksLeadToFilesAndFoldersOnly() {
        assertEquals(DriveRoute.File("f_1"), DriveLogic.routeForLink("welddrive://file/f_1"))
        assertEquals(DriveRoute.Folder("d-1"), DriveLogic.routeForLink("welddrive://folder/d-1"))
        listOf(null, "", "https://file/f1", "welddrive://sso-callback", "welddrive://file/", "welddrive://file/a%2Fb", "welddrive://other/x")
            .forEach { assertNull(it, DriveLogic.routeForLink(it)) }
    }

    @Test
    fun aNotificationLeadsToWhatWasShared() {
        assertEquals(DriveRoute.File("f1"), DriveLogic.routeForPush(mapOf("actionUrl" to "/welddrive?file=f1")))
        assertEquals(DriveRoute.Folder("d1"), DriveLogic.routeForPush(mapOf("actionUrl" to "/welddrive?folderId=d1")))
        assertEquals(DriveRoute.Web("/weldsheets/s1"), DriveLogic.routeForPush(mapOf("actionUrl" to "/weldsheets/s1")))
        assertEquals(DriveRoute.File("f1"), DriveLogic.routeForPush(mapOf("entityType" to "file", "entityId" to "f1")))
        assertEquals(DriveRoute.Shared, DriveLogic.routeForPush(mapOf("actionUrl" to "https://evil.test/")))
        assertEquals(DriveRoute.Shared, DriveLogic.routeForPush(emptyMap()))
    }

    @Test
    fun onlyPeopleWithoutAccessCanBeAdded() {
        val ann = DrivePerson("ann", "Ann", "ann@a.test", null)
        val bob = DrivePerson("bob", "Bob", "bob@a.test", null)
        val cor = DrivePerson("cor", null, "cor@a.test", null)
        val sharing = SharingInfo(ann, GeneralAccess.RESTRICTED, GeneralAccess.RESTRICTED, AccessRole.OWNER, listOf(ShareEntry(bob, AccessRole.VIEWER)), emptyList())
        assertEquals(listOf("cor"), DriveLogic.addable(listOf(ann, bob, cor), sharing, "me", "").map { it.userId })
        assertEquals(emptyList<String>(), DriveLogic.addable(listOf(ann, bob, cor), sharing, "cor", "").map { it.userId })
        assertEquals(listOf("cor"), DriveLogic.addable(listOf(cor), sharing, "me", "COR@").map { it.userId })
    }

    @Test
    fun everyoneWithAccessIsShownOnceWithTheOwnerFirst() {
        val ann = DrivePerson("ann", "Ann", "ann@a.test", null)
        val bob = DrivePerson("bob", "Bob", "bob@a.test", null)
        val cor = DrivePerson("cor", null, "cor@a.test", null)
        val sharing = SharingInfo(
            owner = ann,
            general = GeneralAccess.RESTRICTED,
            effectiveGeneral = GeneralAccess.RESTRICTED,
            role = AccessRole.OWNER,
            shares = listOf(ShareEntry(bob, AccessRole.VIEWER)),
            inherited = listOf(ShareEntry(bob, AccessRole.EDITOR, "Clients"), ShareEntry(cor, AccessRole.VIEWER, "Clients")),
        )
        assertEquals(listOf("ann", "bob", "cor"), sharing.people.map { it.userId })
        assertEquals("bob", DriveFile("f1", "Plan", uploadedById = "bob").ownerId)
        assertEquals("cor", DriveFolder("d1", "Clients", createdById = "cor").ownerId)
    }

    @Test
    fun anUploadHasTheIconOfItsType() {
        fun icon(name: String, mime: String? = null) =
            DriveLogic.icon(DriveFile("f1", name, mimeType = mime, kind = DriveLogic.kindOf(mime, name)))
        assertEquals(FileIcon.PDF, icon("a.pdf", "application/pdf"))
        assertEquals(FileIcon.XLS, icon("a.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"))
        assertEquals(FileIcon.CSV, icon("a.csv", "text/csv"))
        assertEquals(FileIcon.DOC, icon("a.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"))
        assertEquals(FileIcon.TEXT, icon("a.txt", "text/plain"))
        assertEquals(FileIcon.CODE, icon("a.html", "text/html"))
        assertEquals(FileIcon.PPT, icon("a.pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation"))
        assertEquals(FileIcon.ZIP, icon("a.zip", "application/zip"))
        assertEquals(FileIcon.OTHER, icon("a.dwg"))
        assertEquals(FileIcon.AUDIO, DriveLogic.icon(DriveFile("f1", "Call", mimeType = "audio/mpeg", kind = FileKind.RECORDING)))
        assertEquals(null, DriveLogic.icon(DriveFile("f1", "Board", kind = FileKind.WHITEBOARD)))
    }

    @Test
    fun aSearchFilterAsksForItsFileTypes() {
        assertEquals(null, SearchFilter.All.types)
        assertEquals(emptyList<String>(), SearchFilter.Folders.types)
        assertEquals(listOf("pdf"), SearchFilter.Kind(FileKind.PDF).types)
        assertEquals(listOf("document", "rich-document"), SearchFilter.Kind(FileKind.DOCUMENT).types)
        // A button for every kind the lists' filter has.
        assertEquals(2 + FileKind.entries.count { it != FileKind.OTHER && it.filter == it }, SearchFilter.choices.size)
    }

    @Test
    fun aPublicLinkLastsUntilTheEndOfTheDay() {
        val zone = ZoneId.of("Europe/Amsterdam")
        assertEquals(Instant.parse("2026-12-31T22:59:59.999Z"), DriveLogic.endOfDay(LocalDate.of(2026, 12, 31), zone))
    }
}
