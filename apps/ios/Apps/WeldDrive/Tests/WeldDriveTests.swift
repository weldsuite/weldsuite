import WeldDriveAPI
import XCTest
@testable import WeldDrive

final class WeldDriveTests: XCTestCase {
    func testTheAppHasAName() {
        XCTAssertFalse(DriveStrings.appName.isEmpty)
    }
}

/// The Android app's `DriveLogicTest`, rule for rule.
final class DriveLogicTests: XCTestCase {
    private let now = Date(timeIntervalSince1970: 1_798_113_600)
    private let origin = URL(string: "https://app.weldsuite.eu/")!

    private func folder(_ id: String, in parent: String? = nil, role: AccessRole = .owner) -> DriveFolder {
        DriveFolder(id: id, name: id, parentID: parent, role: role)
    }

    private func file(_ id: String, size: Int64? = nil, updated: Date? = nil) -> DriveFile {
        DriveFile(id: id, name: id, size: size, updatedAt: updated)
    }

    func testANameSplitsAtItsLastDot() {
        for (name, base, suffix) in [("report.final.pdf", "report.final", ".pdf"), ("notes", "notes", ""), (".env", ".env", ""), ("odd.", "odd.", "")] {
            let parts = DriveLogic.splitExtension(name)
            XCTAssertEqual(parts.base, base)
            XCTAssertEqual(parts.suffix, suffix)
        }
    }

    func testNamesTheServerRefusesAreRefusedHere() {
        XCTAssertTrue(DriveLogic.isValidName("Q4 (final).pdf"))
        for name in ["", "  ", ".", "..", "a/b", "a\\b", "a:b", "what?", "a\u{7}b", String(repeating: "x", count: 501)] {
            XCTAssertFalse(DriveLogic.isValidName(name), name)
        }
        XCTAssertTrue(DriveLogic.hasInvalidCharacters("a|b"))
    }

    func testADiskNameStaysInItsFolder() {
        XCTAssertEqual(DriveLogic.diskName(".."), "file")
        XCTAssertFalse(DriveLogic.diskName("../../x").contains("/"))
        XCTAssertTrue(DriveLogic.diskName(String(repeating: "a", count: 400) + ".pdf").hasSuffix(".pdf"))
    }

    func testAListSortsByNameDateOrSize() {
        let listing = Listing(
            folders: [folder("z"), folder("y")],
            files: [file("b 10", size: 5, updated: now), file("B 2", size: 10, updated: now.addingTimeInterval(-60))]
        )
        XCTAssertEqual(DriveLogic.sorted(listing, by: .name).files.map(\.id), ["B 2", "b 10"])
        XCTAssertEqual(DriveLogic.sorted(listing, by: .modified).files.map(\.id), ["b 10", "B 2"])
        XCTAssertEqual(DriveLogic.sorted(listing, by: .size).files.map(\.id), ["B 2", "b 10"])
        XCTAssertEqual(DriveLogic.sorted(listing, by: .size).folders.map(\.id), ["y", "z"])
    }

    func testAFolderWhoseParentIsHiddenShowsInMyDrive() {
        let folders = [folder("a"), folder("b", in: "a"), folder("c", in: "hidden")]
        XCTAssertEqual(DriveLogic.folders(folders, in: nil).map(\.id), ["a", "c"])
        XCTAssertEqual(DriveLogic.folders(folders, in: "a").map(\.id), ["b"])
    }

    func testAPathRunsFromTheTopAndSurvivesALoop() {
        let folders = [folder("a"), folder("b", in: "a"), folder("c", in: "b")]
        XCTAssertEqual(DriveLogic.path(folders, to: "c").map(\.id), ["a", "b", "c"])
        XCTAssertTrue(DriveLogic.path(folders, to: nil).isEmpty)
        XCTAssertEqual(DriveLogic.path([folder("x", in: "y"), folder("y", in: "x")], to: "x").count, 2)
    }

    func testAFolderDoesNotMoveIntoItself() {
        let (a, b, c, viewOnly) = (folder("a"), folder("b", in: "a"), folder("c"), folder("v", role: .viewer))
        let all = [a, b, c, viewOnly]
        XCTAssertFalse(DriveLogic.canMove(.folder(a), to: a, folders: all))
        XCTAssertFalse(DriveLogic.canMove(.folder(a), to: b, folders: all))
        XCTAssertFalse(DriveLogic.canMove(.folder(b), to: a, folders: all), "where it is")
        XCTAssertFalse(DriveLogic.canMove(.folder(a), to: viewOnly, folders: all))
        XCTAssertFalse(DriveLogic.canMove(.folder(a), to: nil, folders: all))
        XCTAssertTrue(DriveLogic.canMove(.folder(a), to: c, folders: all))
        XCTAssertTrue(DriveLogic.canMove(.folder(b), to: nil, folders: all))
        XCTAssertTrue(DriveLogic.canMove(.file(file("f")), to: a, folders: all))
    }

    func testRecentGoesBackThirtyDaysAndTheTrashCountsDown() {
        func ago(_ days: Double) -> Date { now.addingTimeInterval(-days * 86400) }
        XCTAssertTrue(DriveLogic.isRecent(file("a", updated: ago(29)), now: now))
        XCTAssertFalse(DriveLogic.isRecent(file("a", updated: ago(31)), now: now))
        XCTAssertFalse(DriveLogic.isRecent(file("a"), now: now))
        XCTAssertEqual(DriveLogic.daysLeft(now, now: now), 30)
        XCTAssertEqual(DriveLogic.daysLeft(ago(29), now: now), 1)
        XCTAssertEqual(DriveLogic.daysLeft(ago(40), now: now), 0)
    }

    func testAnUploadGetsTheServersKind() {
        XCTAssertEqual(DriveLogic.kind(mimeType: "image/png", name: "a.png"), .image)
        XCTAssertEqual(DriveLogic.kind(mimeType: "application/pdf", name: "a.pdf"), .pdf)
        XCTAssertEqual(DriveLogic.kind(mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", name: "a.xlsx"), .spreadsheet)
        XCTAssertEqual(DriveLogic.kind(mimeType: "application/vnd.ms-powerpoint", name: "a.ppt"), .presentation)
        XCTAssertEqual(DriveLogic.kind(mimeType: "application/zip", name: "a.zip"), .archive)
        XCTAssertEqual(DriveLogic.kind(mimeType: "application/octet-stream", name: "main.rs"), .code)
        XCTAssertEqual(DriveLogic.kind(mimeType: nil, name: "thing"), .other)
    }

    func testOnlySmallImagesOutsideTheTrashGetAThumbnail() {
        func shows(_ mime: String, size: Int64, deleted: Date? = nil) -> Bool {
            DriveLogic.hasThumbnail(DriveFile(id: "a", name: "a", mimeType: mime, size: size, deletedAt: deleted))
        }
        XCTAssertTrue(shows("image/png", size: 1000))
        XCTAssertFalse(shows("image/png", size: 1000, deleted: now))
        XCTAssertFalse(shows("image/png", size: 11 * 1024 * 1024))
        XCTAssertFalse(shows("application/pdf", size: 1000))
    }

    func testASizeReadsInThePhonesLanguage() {
        XCTAssertEqual(DriveLogic.formatSize(512, locale: Locale(identifier: "en_US")), "512 B")
        XCTAssertEqual(DriveLogic.formatSize(1536, locale: Locale(identifier: "en_US")), "1.5 KB")
        XCTAssertEqual(DriveLogic.formatSize(2_516_582, locale: Locale(identifier: "nl_NL")), "2,4 MB")
    }

    func testAWeldDocumentOpensInItsEditor() {
        func path(_ to: String?, source: String = "drive", doc: Bool = false) -> String? {
            DriveLogic.webPath(DriveFile(id: "f1", name: "f1", source: source, navigateTo: to, isWeldDoc: doc))
        }
        XCTAssertEqual(path(nil, doc: true), "/documents/f1")
        XCTAssertEqual(path("/weldsheets/s1"), "/weldsheets/s1")
        XCTAssertEqual(path("/weldflow/project/p/table/f1"), "/weldflow/project/p/table/f1")
        XCTAssertNil(path("/weldmail/inbox/m1", source: "mail"))
        XCTAssertNil(path(nil))
    }

    func testAListIsFilteredByTheKindsInIt() {
        let listing = Listing(folders: [folder("d1")], files: [
            DriveFile(id: "f1", name: "f1", kind: .richDocument),
            DriveFile(id: "f2", name: "f2", kind: .document),
            DriveFile(id: "f3", name: "f3", kind: .image),
            DriveFile(id: "f4", name: "f4"),
        ])
        XCTAssertEqual(DriveLogic.filters(listing, chosen: nil), [.image, .document])
        XCTAssertEqual(DriveLogic.filters(Listing(), chosen: .pdf), [.pdf])
        XCTAssertEqual(DriveLogic.filtered(listing, by: nil), listing)
        XCTAssertEqual(DriveLogic.filtered(listing, by: .document).files.map(\.id), ["f1", "f2"])
        XCTAssertTrue(DriveLogic.filtered(listing, by: .document).folders.isEmpty)
    }

    func testAWeldDocumentCarriesItsAppsLogo() {
        func app(_ to: String?, kind: FileKind = .other, doc: Bool = false) -> EditorApp? {
            DriveLogic.app(DriveFile(id: "f1", name: "f1", kind: kind, navigateTo: to, isWeldDoc: doc))
        }
        XCTAssertEqual(app("/weldsheets/s1"), .weldsheets)
        XCTAssertEqual(app("/weldflow/project/p/table/f1"), .weldsheets)
        XCTAssertEqual(app("/weldboard/b1"), .weldboard)
        XCTAssertEqual(app("/weldflow/project/p/whiteboard/b1"), .weldboard)
        XCTAssertEqual(app("/weldslides/p1"), .weldslides)
        XCTAssertEqual(app("/welddocs/d1"), .welddocs)
        XCTAssertEqual(app("/weldflow/project/p/documents"), .welddocs)
        XCTAssertEqual(app(nil, doc: true), .welddocs)
        XCTAssertNil(app(nil, kind: .spreadsheet))
    }

    func testAnUploadHasTheIconOfItsType() {
        func icon(_ name: String, _ mime: String? = nil) -> FileIcon? {
            DriveLogic.icon(DriveFile(id: "f1", name: name, kind: DriveLogic.kind(mimeType: mime, name: name), mimeType: mime))
        }
        XCTAssertEqual(icon("a.pdf", "application/pdf"), .pdf)
        XCTAssertEqual(icon("a.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"), .xls)
        XCTAssertEqual(icon("a.csv", "text/csv"), .csv)
        XCTAssertEqual(icon("a.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"), .doc)
        XCTAssertEqual(icon("a.txt", "text/plain"), .text)
        XCTAssertEqual(icon("a.html", "text/html"), .code)
        XCTAssertEqual(icon("a.pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation"), .ppt)
        XCTAssertEqual(icon("a.zip", "application/zip"), .zip)
        XCTAssertEqual(icon("a.dwg"), .other)
        XCTAssertEqual(DriveLogic.icon(DriveFile(id: "f1", name: "Call", kind: .recording, mimeType: "audio/mpeg")), .audio)
        XCTAssertNil(DriveLogic.icon(DriveFile(id: "f1", name: "Board", kind: .whiteboard)))
    }

    func testALinkOpensTheItemInItsWorkspace() {
        XCTAssertEqual(DriveLogic.itemLink(origin: origin, workspace: "acme", item: .file(file("f1"))), "https://app.weldsuite.eu/w/acme/welddrive?file=f1")
        XCTAssertEqual(DriveLogic.itemLink(origin: origin, workspace: "acme", item: .folder(folder("d1"))), "https://app.weldsuite.eu/w/acme/welddrive?folderId=d1")
        XCTAssertEqual(DriveLogic.publicLink(origin: origin, token: "tok"), "https://app.weldsuite.eu/s/drive/tok")
    }

    func testAppLinksLeadToFilesAndFoldersOnly() {
        XCTAssertEqual(DriveLogic.route(forLink: "welddrive://file/f_1"), .file("f_1"))
        XCTAssertEqual(DriveLogic.route(forLink: "welddrive://folder/d-1"), .folder("d-1"))
        for link in ["", "https://file/f1", "welddrive://sso-callback", "welddrive://file/", "welddrive://file/a%2Fb", "welddrive://other/x"] {
            XCTAssertNil(DriveLogic.route(forLink: link), link)
        }
    }

    func testANotificationLeadsToWhatWasShared() {
        XCTAssertEqual(DriveLogic.route(forPush: ["actionUrl": "/welddrive?file=f1"]), .file("f1"))
        XCTAssertEqual(DriveLogic.route(forPush: ["actionUrl": "/welddrive?folderId=d1"]), .folder("d1"))
        XCTAssertEqual(DriveLogic.route(forPush: ["actionUrl": "/weldsheets/s1"]), .web("/weldsheets/s1"))
        XCTAssertEqual(DriveLogic.route(forPush: ["entityType": "file", "entityId": "f1"]), .file("f1"))
        XCTAssertEqual(DriveLogic.route(forPush: ["actionUrl": "https://evil.test/"]), .shared)
        XCTAssertEqual(DriveLogic.route(forPush: [:]), .shared)
    }

    func testOnlyPeopleWithoutAccessCanBeAdded() {
        func person(_ id: String, _ name: String?) -> DrivePerson { DrivePerson(userID: id, name: name, email: "\(id)@a.test", picture: nil) }
        let (ann, bob, cor) = (person("ann", "Ann"), person("bob", "Bob"), person("cor", nil))
        let sharing = SharingInfo(
            owner: ann, general: .restricted, effectiveGeneral: .restricted, role: .owner,
            shares: [ShareEntry(person: bob, role: .viewer)], inherited: []
        )
        XCTAssertEqual(DriveLogic.addable([ann, bob, cor], sharing: sharing, me: "me", query: "").map(\.userID), ["cor"])
        XCTAssertTrue(DriveLogic.addable([ann, bob, cor], sharing: sharing, me: "cor", query: "").isEmpty)
        XCTAssertEqual(DriveLogic.addable([cor], sharing: sharing, me: "me", query: "COR@").map(\.userID), ["cor"])
    }

    func testEveryoneWithAccessIsShownOnceWithTheOwnerFirst() {
        func person(_ id: String) -> DrivePerson { DrivePerson(userID: id, name: id, email: nil, picture: nil) }
        let sharing = SharingInfo(
            owner: person("ann"), general: .restricted, effectiveGeneral: .restricted, role: .owner,
            shares: [ShareEntry(person: person("bob"), role: .viewer)],
            inherited: [
                ShareEntry(person: person("bob"), role: .editor, folderName: "Clients"),
                ShareEntry(person: person("cor"), role: .viewer, folderName: "Clients"),
            ]
        )
        XCTAssertEqual(sharing.people.map(\.userID), ["ann", "bob", "cor"])
    }

    func testASearchFilterAsksForItsFileTypes() {
        XCTAssertNil(SearchFilter.all.types)
        XCTAssertEqual(SearchFilter.folders.types, [])
        XCTAssertEqual(SearchFilter.kind(.pdf).types, ["pdf"])
        XCTAssertEqual(SearchFilter.kind(.document).types, ["document", "rich-document"])
        // A button for every kind the lists' filter has.
        XCTAssertEqual(SearchFilter.choices.count, 2 + FileKind.allCases.filter { $0 != .other && $0.filter == $0 }.count)
    }

    func testAPublicLinkLastsUntilTheEndOfTheDay() throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(identifier: "Europe/Amsterdam"))
        let noon = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 12, day: 31, hour: 12)))
        let end = DriveLogic.endOfDay(noon, calendar: calendar)
        XCTAssertEqual(calendar.dateComponents([.year, .month, .day, .hour, .minute, .second], from: end),
                       DateComponents(year: 2026, month: 12, day: 31, hour: 23, minute: 59, second: 59))
    }
}

final class DriveMappingTests: XCTestCase {
    private func decode<T: Decodable>(_ json: String) throws -> T {
        try JSONDecoder().decode(T.self, from: Data(json.utf8))
    }

    func testAPublicLinkChangeSendsOnlyWhatChanged() {
        XCTAssertTrue(DriveStore.body(PublicLinkChange()).isEmpty)
        XCTAssertEqual(DriveStore.body(PublicLinkChange(password: "")) as? [String: String], ["password": ""])
        XCTAssertTrue(DriveStore.body(PublicLinkChange(neverExpires: true))["expiresAt"] is NSNull)
        XCTAssertEqual(DriveStore.body(PublicLinkChange(allowDownload: false)) as? [String: Bool], ["allowDownload": false])
    }

    func testMovingToMyDriveSendsNull() {
        XCTAssertTrue(DriveStore.nullable(nil) is NSNull)
        XCTAssertEqual(DriveStore.nullable("d1") as? String, "d1")
    }

    func testAFileKeepsWhatTheServerSays() throws {
        let item: Components.Schemas.DriveFile = try decode(Self.file)
        let file = DriveStore.file(item)
        XCTAssertEqual(file.id, "f1")
        XCTAssertEqual(file.kind, .pdf)
        XCTAssertEqual(file.role, .viewer)
        XCTAssertFalse(file.canChange)
        XCTAssertTrue(file.isStarred)
    }

    private static let file = """
    {"id":"f1","name":"Plan.pdf","fileType":"pdf","mimeType":"application/pdf","fileSize":12,"source":"drive","isWeldDoc":false,
     "isStarred":true,"accessRole":"viewer","effectiveAccess":"restricted","createdAt":"2026-12-24T12:00:00Z","updatedAt":"2026-12-24T12:00:00Z"}
    """
}
