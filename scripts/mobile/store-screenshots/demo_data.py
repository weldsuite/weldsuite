"""The made-up company the App Store screenshots show.

Every person, company, amount and phone number here is invented; addresses
end in `.example`, which nobody can own. `APPS` maps an app's operations
(`operationId` in its OpenAPI file) to a function of the path's and the
query's parameters that gives the answer's `data`. An operation left out
answers empty.
"""
import json
from datetime import datetime, timedelta, timezone

NOW = datetime.now(timezone.utc).replace(second=0, microsecond=0)


def at(days=0, hours=0, minutes=0):
    return (NOW + timedelta(days=days, hours=hours, minutes=minutes)).strftime("%Y-%m-%dT%H:%M:%S.000Z")


def day(days=0):
    return (NOW + timedelta(days=days)).strftime("%Y-%m-%d")


WORKSPACE = {"id": "ws_demo", "name": "Fjord Studio", "slug": "fjord-studio"}
ME = {"id": "u_emma", "name": "Emma Jansen", "email": "emma@fjordstudio.example"}
TEAM = [
    ME,
    {"id": "u_noah", "name": "Noah Visser", "email": "noah@fjordstudio.example"},
    {"id": "u_lina", "name": "Lina Berg", "email": "lina@fjordstudio.example"},
    {"id": "u_tom", "name": "Tom Aerts", "email": "tom@fjordstudio.example"},
    {"id": "u_sara", "name": "Sara Lindqvist", "email": "sara@fjordstudio.example"},
]
NAMES = {member["id"]: member["name"] for member in TEAM}


def by_id(rows, key="id"):
    return lambda path, query: next((row for row in rows if row["id"] == path.get(key)), rows[0])


def rows(items):
    return lambda path, query: items


def members(path, query):
    return [
        {"id": f"tm_{m['id']}", "userId": m["id"], "name": m["name"], "email": m["email"], "picture": None,
         "role": "ADMIN" if m is ME else "MEMBER", "status": "ACTIVE", "memberType": "INTERNAL"}
        for m in TEAM
    ]


# --- WeldDrive ---------------------------------------------------------------

def folder(id, name, color, parent=None, access="workspace_edit", days=-20):
    return {"id": id, "name": name, "color": color, "parentId": parent, "createdById": ME["id"], "createdAt": at(days),
            "updatedAt": at(days + 10), "accessRole": "owner", "effectiveAccess": access}


FOLDERS = [
    folder("fld_brand", "Brand", "violet"),
    folder("fld_clients", "Clients", "blue"),
    folder("fld_finance", "Finance", "green", access="restricted"),
    folder("fld_team", "Team", "orange"),
    folder("fld_harbor", "Harbor Coffee", "teal", parent="fld_clients"),
    folder("fld_noord", "Noord Architects", "indigo", parent="fld_clients"),
    folder("fld_lumen", "Lumen Festival", "amber", parent="fld_clients"),
]


def file(id, name, kind, mime, size, parent=None, star=False, hours=-5, owner=ME["id"], access="workspace_edit"):
    return {"id": id, "name": name, "fileType": kind, "mimeType": mime, "fileSize": size, "source": "drive", "folderId": parent,
            "isStarred": star, "isWeldDoc": False, "createdAt": at(-6, hours), "updatedAt": at(0, hours), "uploadedById": owner,
            "accessRole": "owner" if owner == ME["id"] else "editor", "effectiveAccess": access}


PDF = "application/pdf"
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation"
DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
FILES = [
    file("fil_kickoff", "Kick-off presentation.pptx", "presentation", PPTX, 8_412_000, star=True, hours=-1),
    file("fil_planning", "Planning 2027.xlsx", "spreadsheet", XLSX, 214_000, star=True, hours=-3),
    file("fil_contract", "Studio lease.pdf", "pdf", PDF, 1_830_000, hours=-22, access="restricted"),
    file("fil_welcome", "Welcome guide.docx", "document", DOCX, 96_000, hours=-30, owner="u_lina"),
    file("fil_h1", "Proposal Harbor Coffee.pdf", "pdf", PDF, 2_410_000, "fld_harbor", True, -2),
    file("fil_h2", "Menu design v3.pdf", "pdf", PDF, 5_120_000, "fld_harbor", False, -6, "u_noah"),
    file("fil_h3", "Budget.xlsx", "spreadsheet", XLSX, 88_000, "fld_harbor", True, -9),
    file("fil_h4", "Opening film.mp4", "video", "video/mp4", 148_000_000, "fld_harbor", False, -26, "u_sara"),
    file("fil_h5", "Interview barista.m4a", "audio", "audio/mp4", 12_600_000, "fld_harbor", False, -40, "u_tom"),
    file("fil_h6", "Fonts and icons.zip", "archive", "application/zip", 31_000_000, "fld_harbor", False, -50, "u_noah"),
    file("fil_n1", "Floor plans.pdf", "pdf", PDF, 9_700_000, "fld_noord", False, -12, "u_noah"),
    file("fil_l1", "Festival programme.docx", "document", DOCX, 154_000, "fld_lumen", True, -15, "u_lina"),
]


def drive_files(path, query):
    wanted = query.get("folderId")
    text = query.get("search", "").lower()
    found = [f for f in FILES if (wanted is None or (f["folderId"] or "") == wanted) and text in f["name"].lower()]
    return sorted(found, key=lambda f: f["updatedAt"], reverse=True)


def drive_file(path, query):
    f = by_id(FILES)(path, query)
    record = {key: f[key] for key in ("id", "mimeType", "fileSize", "fileType", "folderId", "isStarred", "createdAt", "updatedAt",
                                      "uploadedById", "accessRole", "effectiveAccess")}
    return {**record, "fileName": f["name"], "generalAccess": f["effectiveAccess"]}


def person(user):
    return {"userId": user, "name": NAMES[user], "email": next(m["email"] for m in TEAM if m["id"] == user), "picture": None}


def sharing(path, query):
    return {"owner": person(ME["id"]), "generalAccess": "restricted", "effectiveGeneralAccess": "restricted", "accessRole": "owner",
            "shares": [{**person("u_noah"), "role": "editor"}, {**person("u_lina"), "role": "editor"}, {**person("u_tom"), "role": "viewer"}],
            "inherited": []}


def public_link(path, query):
    return {"allowed": True, "linkable": True, "configured": True, "link": {
        "id": "lnk_1", "token": "demo", "hasPassword": True, "allowDownload": True, "expiresAt": at(14), "expired": False,
        "viewCount": 12, "downloadCount": 4, "lastViewedAt": at(0, -2), "createdAt": at(-3)}}


def shared_with_me(path, query):
    return {"files": [f for f in FILES if f["uploadedById"] != ME["id"]], "folders": []}


DRIVE = {
    "listFiles": drive_files, "getFile": drive_file, "getFileSharing": sharing, "getFolderSharing": sharing,
    "getPublicLink": public_link, "listFolders": rows(FOLDERS), "getFolder": by_id(FOLDERS),
    "listSharedWithMe": shared_with_me, "listTeamMembers": members,
}

# --- WeldFlow ----------------------------------------------------------------

def project(id, name, color, status, total, done, description, start=-30, end=30):
    return {"id": id, "name": name, "code": None, "description": description, "status": status, "startDate": day(start), "endDate": day(end),
            "isActive": True, "color": color, "totalTasks": total, "completedTasks": done, "openTasks": total - done,
            "progress": str(round(100 * done / total)), "createdAt": at(start), "updatedAt": at(0, -4)}


PROJECTS = [
    project("prj_web", "Harbor Coffee website", "#0EA5E9", "active", 24, 17, "New website and online ordering for four coffee bars."),
    project("prj_brand", "Noord Architects rebrand", "#8B5CF6", "active", 18, 9, "Name, logo and house style."),
    project("prj_fest", "Lumen Festival 2027", "#F59E0B", "active", 32, 8, "Campaign, signs and programme.", -10, 90),
    project("prj_app", "Studio app", "#10B981", "active", 15, 12, "Our own planning app."),
    project("prj_office", "New office", "#EF4444", "planning", 11, 2, "Moving to the harbour.", 5, 120),
]
LABELS = [("lbl_design", "Design", "#8B5CF6"), ("lbl_copy", "Copy", "#F59E0B"), ("lbl_dev", "Development", "#0EA5E9")]


def flow_person(user):
    return {"id": user, "name": NAMES[user], "email": None, "avatar": None}


def task(number, title, status, priority, due, project_id, people, labels=(), description=None, subtasks=(0, 0)):
    p = next(p for p in PROJECTS if p["id"] == project_id)
    return {"id": f"tsk_{number}", "number": number, "projectId": project_id, "title": title, "description": description, "status": status,
            "priority": priority, "type": "task", "progress": "0", "labels": list(labels), "tags": [], "assigneeId": people[0],
            "assigneeIds": list(people), "assignee": flow_person(people[0]), "assignees": [flow_person(u) for u in people],
            "startDate": day(-3), "dueDate": day(due), "completedDate": at(-1) if status == "done" else None, "estimatedHours": "4",
            "isBillable": True, "subtaskCount": subtasks[1], "completedSubtaskCount": subtasks[0],
            "project": {"id": p["id"], "name": p["name"], "color": p["color"], "status": p["status"]}, "createdAt": at(-8), "updatedAt": at(0, -2)}


FLOW_TASKS = [
    task(128, "Design the order page", "in_progress", "high", 0, "prj_web", ["u_emma", "u_noah"], ["Design"],
         "Guests order and pay in three steps.\n\nKeep the basket in view on small phones, and show the pick-up time before paying.", (2, 4)),
    task(131, "Write the menu texts", "todo", "medium", 1, "prj_web", ["u_emma"], ["Copy"]),
    task(126, "Connect the payment page", "review", "high", 2, "prj_web", ["u_emma", "u_tom"], ["Development"]),
    task(133, "Photos of the new roastery", "todo", "medium", 4, "prj_web", ["u_sara"], ["Design"]),
    task(134, "Test on older phones", "todo", "low", 6, "prj_web", ["u_tom"], ["Development"]),
    task(119, "Choose the colours", "done", "medium", -4, "prj_web", ["u_emma"], ["Design"]),
    task(121, "Set up the domain", "done", "low", -6, "prj_web", ["u_tom"], ["Development"]),
    task(142, "Present three logo directions", "in_progress", "urgent", 1, "prj_brand", ["u_emma", "u_lina"], ["Design"]),
    task(145, "Business cards", "todo", "low", 9, "prj_brand", ["u_emma"], ["Design"]),
    task(151, "Poster for the opening night", "todo", "high", 3, "prj_fest", ["u_emma"], ["Design"]),
    task(152, "Programme booklet", "todo", "medium", 12, "prj_fest", ["u_emma"], ["Copy"]),
]
for index, (title, status) in enumerate([("Sketch the three steps", "done"), ("Basket on small phones", "done"),
                                         ("Pick-up time picker", "in_progress"), ("Empty basket", "todo")]):
    FLOW_TASKS.append({**task(200 + index, title, status, "medium", 1, "prj_web", ["u_emma"]), "parentTaskId": "tsk_128"})
TOP_TASKS = [t for t in FLOW_TASKS if "parentTaskId" not in t]


def project_tasks(path, query):
    return [t for t in TOP_TASKS if query.get("projectId", t["projectId"]) == t["projectId"] and query.get("status", t["status"]) == t["status"]]


def my_tasks(path, query):
    if query.get("dueDateBucket") == "overdue":
        return []
    without = query.get("excludeStatus", "").split(",")
    return [t for t in TOP_TASKS if "u_emma" in t["assigneeIds"] and t["status"] not in without
            and (not query.get("status") or t["status"] in query["status"].split(","))]


def time_entry(index, days, hours, number, description):
    t = next(t for t in FLOW_TASKS if t["number"] == number)
    return {"id": f"ten_{index}", "projectId": t["projectId"], "taskId": t["id"], "userId": ME["id"], "date": day(days),
            "startTime": None, "endTime": None, "duration": hours, "description": description, "billable": True, "status": "draft",
            "task": {"id": t["id"], "title": t["title"]}, "createdAt": at(days)}


TIME = [
    time_entry(1, 0, "2.50", 128, "Order page, second round"), time_entry(2, 0, "1.25", 142, "Logo sketches"),
    time_entry(3, -1, "3.00", 126, "Payment page review"), time_entry(4, -1, "2.00", 151, "Poster ideas"),
    time_entry(5, -2, "4.50", 128, "First designs"), time_entry(6, -3, "3.75", 142, "Workshop with the client"),
]
FLOW = {
    "listProjects": rows(PROJECTS), "getProject": by_id(PROJECTS), "listProjectTasks": project_tasks, "listMyTasks": my_tasks,
    "getTask": by_id(FLOW_TASKS),
    "listSubtasks": lambda path, query: [t for t in FLOW_TASKS if t.get("parentTaskId") == path.get("id")],
    "listLabels": rows([{"id": i, "name": n, "color": c, "projectId": None, "usageCount": 3} for i, n, c in LABELS]),
    "listProjectMembers": lambda path, query: [
        {"id": f"pm_{m['id']}", "projectId": query.get("projectId", "prj_web"), "userId": m["id"], "role": "member",
         "user": {"id": m["id"], "name": m["name"], "email": m["email"], "avatar": None}} for m in TEAM],
    "listTimeEntries": lambda path, query: [e for e in TIME if query.get("taskId", e["taskId"]) == e["taskId"]
                                            and query.get("projectId", e["projectId"]) == e["projectId"]],
    "getRunningTimer": rows({"id": "tmr_1", "projectId": "prj_web", "taskId": "tsk_128", "userId": ME["id"], "startedAt": at(0, 0, -42),
                             "description": "Order page", "billable": True}),
}

# --- WeldAgent ---------------------------------------------------------------

TOOLS = [
    {"id": "crm", "name": "Look up customers", "description": "Read companies, people and deals.", "requiredPermissions": ["customers:read"]},
    {"id": "tasks", "name": "Create tasks", "description": "Plan follow-ups for the team.", "requiredPermissions": ["tasks:create"]},
    {"id": "mail", "name": "Draft emails", "description": "Write a reply for you to check.", "requiredPermissions": ["mail:create"]},
]


def agent(id, name, icon, description, runs, hours, events=(), status="active"):
    return {"id": id, "name": name, "description": description, "icon": icon, "status": status,
            "systemPrompt": f"You are {name}. {description} Be short and friendly, and ask before you change anything.",
            "modelId": "default", "permissions": ["customers:read", "tasks:create", "mail:create"], "enabledTools": ["crm", "tasks", "mail"],
            "eventSubscriptions": list(events), "ownerId": ME["id"], "createdBy": ME["id"], "visibility": "workspace", "totalRuns": runs,
            "successfulRuns": runs - 2, "failedRuns": 2, "lastRunAt": at(0, hours), "lastRunStatus": "completed", "createdAt": at(-40),
            "updatedAt": at(-2), "capabilities": {"canEdit": True}, "availableTools": TOOLS, "toolPermissions": ["customers:read"], "memberIds": []}


AGENTS = [
    agent("agt_sales", "Sales assistant", "TrendingUp", "Follows up on new leads and keeps deals moving.", 184, -1, ["crm.lead.created"]),
    agent("agt_support", "Support helper", "Headphones", "Drafts answers to customer questions.", 326, -2, ["helpdesk.ticket.created"]),
    agent("agt_plan", "Planner", "CalendarCheck", "Turns meeting notes into tasks.", 97, -5),
    agent("agt_report", "Weekly report", "BarChart", "Sums up sales every Monday morning.", 21, -26),
]


def visual(spec):
    return f"\u001evisual:{json.dumps(spec)}\u001e"


EUR = {"style": "currency", "currency": "EUR", "decimals": 0}
CHATS = [
    ("cnv_quarter", "How did we do this quarter?", "agt_sales", -1), ("cnv_followup", "Who should I call today?", "agt_sales", -3),
    ("cnv_notes", "Tasks from the Harbor Coffee meeting", "agt_plan", -6), ("cnv_refund", "Answer about the refund", "agt_support", -9),
    ("cnv_lumen", "Budget for Lumen Festival", None, -28),
]


def message(id, chat, role, content, minutes, tools=()):
    return {"id": id, "conversationId": chat, "role": role, "content": content, "createdAt": at(0, 0, minutes),
            "toolInvocations": [{"toolName": name, "state": "result"} for name in tools]}


CHAT_MESSAGES = {
    "cnv_quarter": [
        message("m1", "cnv_quarter", "user", "How did we do this quarter?", -12),
        message("m2", "cnv_quarter", "assistant", "A strong quarter: you won 14 deals, 18% more revenue than last quarter.\n\n"
                + visual({"type": "stats", "items": [
                    {"label": "Won", "value": 86400, "format": EUR, "change": 18, "changeLabel": "vs last quarter"},
                    {"label": "Open deals", "value": 23, "change": 9, "changeLabel": "vs last quarter"}]})
                + visual({"type": "chart", "kind": "bar", "title": "Won per month", "labels": ["October", "November", "December"],
                          "series": [{"name": "Won", "values": [21800, 28900, 35700]}], "format": EUR})
                + "\nHarbor Coffee was the biggest deal. Shall I plan a follow-up for the three deals that went quiet?", -11),
    ],
    "cnv_followup": [
        message("m3", "cnv_followup", "user", "Who should I call today?", -60),
        message("m4", "cnv_followup", "assistant", "These three are waiting for you:\n\n"
                + visual({"type": "records", "items": [
                    {"entityType": "opportunity", "id": "opp_harbor", "label": "Harbor Coffee website", "subtitle": "Proposal sent 5 days ago",
                     "status": "Proposal", "fields": [{"label": "Value", "value": "€24,500"}, {"label": "Contact", "value": "Mila Dekker"}]},
                    {"entityType": "opportunity", "id": "opp_noord", "label": "Noord Architects rebrand", "subtitle": "Asked for a call",
                     "status": "Negotiation", "fields": [{"label": "Value", "value": "€18,000"}, {"label": "Contact", "value": "Jonas Holm"}]},
                    {"entityType": "opportunity", "id": "opp_lumen", "label": "Lumen Festival 2027", "subtitle": "Opened your email twice",
                     "status": "Qualified", "fields": [{"label": "Value", "value": "€32,000"}, {"label": "Contact", "value": "Ines Moreau"}]}]})
                + "\nStart with Jonas: the decision is planned for this Friday.", -59),
    ],
}
RUNS = {
    "agt_sales": ["Added a follow-up for Harbor Coffee", "Welcomed 2 new leads"],
    "agt_support": ["Drafted 4 replies", "Answered a question about invoices"],
    "agt_plan": ["Made 6 tasks from the meeting notes"], "agt_report": ["Sent the weekly sales report"],
}


def runs(path, query):
    id = path.get("id", "agt_sales")
    base = -sorted(RUNS).index(id) - 1
    return [{"id": f"run_{id}_{i}", "agentId": id, "status": "completed", "triggerType": "event" if i else "chat", "startedAt": at(0, base - 3 * i),
             "completedAt": at(0, base - 3 * i, 1), "durationMs": 14200 + 3100 * i, "error": None, "result": {"summary": summary},
             "createdAt": at(0, base - 3 * i)} for i, summary in enumerate(RUNS.get(id, []))]


AGENT = {
    "listAgents": rows(AGENTS), "getAgent": by_id(AGENTS), "listAgentTools": rows(TOOLS), "listAgentRuns": runs,
    "listGrantablePermissions": rows(["customers:read", "tasks:create", "mail:create"]),
    "listConversations": lambda path, query: [
        {"id": i, "name": n, "moduleKey": None, "agentId": a, "isPinned": False, "lastMessageAt": at(0, h), "messageCount": 2, "createdAt": at(0, h)}
        for i, n, a, h in CHATS if query.get("agentId", a) == a],
    "listConversationMessages": lambda path, query: CHAT_MESSAGES.get(path.get("conversationId", "cnv_quarter"), []),
    "getCreditsBalance": rows({"currentBalance": 7420, "planCredits": 7420, "subscribedCredits": 0, "monthlyAllocation": 10000,
                               "rolledOverCredits": 0, "periodStart": at(-12), "periodEnd": at(18), "daysRemaining": 18, "usagePercentage": 25.8,
                               "isLow": False, "isExhausted": False}),
}

# --- WeldCRM, and the contacts WeldMeet shows ----------------------------------

def address(city, country="NL"):
    return {"street": "Havenstraat", "houseNumber": "12", "postalCode": "1012 AB", "city": city, "country": country}


def company(id, name, industry, city, status, stage, owner="u_emma", lead=False):
    slug = name.lower().replace(" ", "")
    return {"id": id, "name": name, "displayName": name, "industry": industry, "website": f"https://{slug}.example",
            "email": f"hello@{slug}.example", "phone": "+31 20 555 01 42", "description": None, "employeeCount": "11-50",
            "primaryAddress": address(city), "ownerId": owner, "accountManagerId": owner, "status": status, "lifecycleStage": stage,
            "preferredLanguage": "en", "tags": ["Design"], "isLead": lead, "isSupplier": False, "createdAt": at(-90), "updatedAt": at(0, -3)}


COMPANIES = [
    company("cus_harbor", "Harbor Coffee", "Food and drinks", "Amsterdam", "active", "customer"),
    company("cus_noord", "Noord Architects", "Architecture", "Groningen", "active", "customer", "u_noah"),
    company("cus_lumen", "Lumen Festival", "Events", "Eindhoven", "prospect", "opportunity"),
    company("cus_tide", "Tide Surf School", "Sports", "The Hague", "prospect", "lead", "u_lina", True),
    company("cus_olive", "Olive and Thyme", "Restaurants", "Utrecht", "active", "customer", "u_sara"),
    company("cus_velo", "Velo Works", "Bicycles", "Ghent", "prospect", "lead", "u_tom", True),
    company("cus_birch", "Birch Furniture", "Interior", "Rotterdam", "active", "customer"),
    company("cus_polar", "Polar Outdoor", "Retail", "Arnhem", "inactive", "customer", "u_noah"),
]
COMPANY_NAMES = {c["id"]: c["name"] for c in COMPANIES}


def contact(id, first, last, title, company_id, status="active", owner="u_emma"):
    slug = COMPANY_NAMES[company_id].lower().replace(" ", "")
    return {"id": id, "firstName": first, "lastName": last, "fullName": f"{first} {last}", "displayName": f"{first} {last}", "title": title,
            "department": None, "email": f"{first.lower()}@{slug}.example", "directPhone": None, "mobilePhone": "+31 6 5550 0142", "avatarUrl": None,
            "primaryAddress": address("Amsterdam"), "ownerId": owner, "accountManagerId": owner, "status": status, "lifecycleStage": "customer",
            "preferredLanguage": "en", "tags": ["Decision maker"], "notes": None}


PEOPLE = [
    contact("per_mila", "Mila", "Dekker", "Owner", "cus_harbor"), contact("per_jonas", "Jonas", "Holm", "Partner", "cus_noord"),
    contact("per_ines", "Ines", "Moreau", "Festival director", "cus_lumen", "prospect"),
    contact("per_finn", "Finn", "Bakker", "Head coach", "cus_tide", "prospect", "u_lina"),
    contact("per_olga", "Olga", "Novak", "Chef", "cus_olive", "active", "u_sara"),
    contact("per_wout", "Wout", "Peeters", "Founder", "cus_velo", "prospect", "u_tom"),
    contact("per_astrid", "Astrid", "Lund", "Marketing manager", "cus_birch"),
    contact("per_bram", "Bram", "de Wit", "Buyer", "cus_polar", "inactive", "u_noah"),
]
WORKS_AT = dict(zip([p["id"] for p in PEOPLE], [c["id"] for c in COMPANIES]))
CRM_PEOPLE = [{**p, "isLead": p["status"] == "prospect", "isSupplier": False, "createdAt": at(-60), "updatedAt": at(0, -5)} for p in PEOPLE]
STATUSES = [("active", "Active", "#22C55E"), ("prospect", "Prospect", "#3B82F6"), ("inactive", "Inactive", "#6B7280")]
STAGES = [("stg_new", "New", "#6B7280", 10), ("stg_qualified", "Qualified", "#3B82F6", 30), ("stg_proposal", "Proposal", "#8B5CF6", 60),
          ("stg_negotiation", "Negotiation", "#F59E0B", 80), ("stg_won", "Won", "#22C55E", 100)]


def deal(id, name, company_id, contact_id, amount, stage, close, owner="u_emma", status="open"):
    label, probability = next((n, p) for i, n, _, p in STAGES if i == stage)
    return {"id": id, "name": name, "description": "Design and build, with a year of support.", "customerId": company_id,
            "customerName": COMPANY_NAMES[company_id], "companyDeleted": False, "primaryContactId": contact_id, "amount": amount, "currency": "EUR",
            "stageId": stage, "stage": label, "probability": probability, "pipeline": "pip_sales", "status": status, "closeDate": at(close),
            "ownerId": owner, "leadSource": "Referral", "nextStep": "Call about the planning", "tags": ["Design"], "createdAt": at(-25), "updatedAt": at(0, -3)}


DEALS = [
    deal("opp_harbor", "Harbor Coffee website", "cus_harbor", "per_mila", "24500.00", "stg_proposal", 9),
    deal("opp_noord", "Noord Architects rebrand", "cus_noord", "per_jonas", "18000.00", "stg_negotiation", 4, "u_noah"),
    deal("opp_lumen", "Lumen Festival 2027", "cus_lumen", "per_ines", "32000.00", "stg_qualified", 30),
    deal("opp_tide", "Booking site", "cus_tide", "per_finn", "9500.00", "stg_new", 40, "u_lina"),
    deal("opp_velo", "Shop launch", "cus_velo", "per_wout", "14200.00", "stg_new", 35, "u_tom"),
    deal("opp_birch", "Autumn catalogue", "cus_birch", "per_astrid", "7800.00", "stg_qualified", 21),
    deal("opp_birch2", "Showroom signs", "cus_birch", "per_astrid", "11250.00", "stg_proposal", 14, "u_sara"),
    deal("opp_olive", "Menu and photos", "cus_olive", "per_olga", "6400.00", "stg_won", -2, "u_sara", "won"),
]


def activity(id, kind, subject, description, hours, company_id="cus_harbor", person_id="per_mila"):
    return {"id": id, "type": kind, "subject": subject, "description": description, "status": "completed", "relatedTo": "customer",
            "relatedToName": COMPANY_NAMES[company_id], "assignedToId": "u_emma", "createdAt": at(0, hours), "updatedAt": at(0, hours),
            "customerId": company_id, "personId": person_id, "relatedToId": company_id, "isFavorite": False}


ACTIVITIES = [
    activity("act_1", "note", "Wants to open before spring", "Mila would like the site live two weeks before the fourth bar opens.", -3),
    activity("act_2", "call", "Call about the proposal", "Went through the planning. Online ordering is the most important part.", -26),
    activity("act_3", "note", "Likes the second design", "The team chose the warm colours and the large photos.", -50),
]


def of_contact(items):
    def filtered(path, query):
        found = items
        if query.get("type"):
            found = [a for a in found if a["type"] in query["type"].split(",")]
        if query.get("customerId"):
            found = [a for a in found if a.get("customerId") == query["customerId"]]
        if query.get("personId"):
            found = [a for a in found if a.get("personId", a.get("primaryContactId")) == query["personId"]]
        return found
    return filtered


def crm_task(number, title, status, priority, due, company_id, person_id):
    contact_name = next(p["displayName"] for p in PEOPLE if p["id"] == person_id)
    return {"id": f"tsk_{number}", "number": number, "title": title, "description": None, "status": status, "priority": priority, "dueDate": day(due),
            "labels": [], "assignees": [{"id": "u_emma", "name": "Emma Jansen", "avatar": None}],
            "linkedCompany": {"id": company_id, "name": COMPANY_NAMES[company_id], "avatar": None},
            "linkedPerson": {"id": person_id, "name": contact_name, "avatar": None}, "createdAt": at(-4)}


CONTACT_TASKS = [
    crm_task(41, "Call Mila about the planning", "todo", "high", 0, "cus_harbor", "per_mila"),
    crm_task(42, "Send the new quote", "in_progress", "urgent", 0, "cus_noord", "per_jonas"),
    crm_task(43, "Plan a visit to the festival site", "todo", "medium", 1, "cus_lumen", "per_ines"),
    crm_task(44, "Ask for the shop photos", "todo", "low", 2, "cus_velo", "per_wout"),
    crm_task(45, "Share the first catalogue pages", "review", "medium", 3, "cus_birch", "per_astrid"),
    crm_task(46, "Introduce Lina as contact", "todo", "medium", 5, "cus_tide", "per_finn"),
    crm_task(39, "Thank Olga for the review", "done", "low", -1, "cus_olive", "per_olga"),
]
CRM_TASKS = [{**t, "assigneeIds": ["u_emma"], "assignee": t["assignees"][0], "customerId": t["linkedCompany"]["id"],
              "personId": t["linkedPerson"]["id"]} for t in CONTACT_TASKS]


def sequence(id, name, description, steps, counts, status="active"):
    enrolled, active, done = counts
    return {"id": id, "name": name, "description": description, "status": status, "lastExecutedAt": at(0, -2), "createdAt": at(-45),
            "steps": [{"id": f"{id}_{i}", "type": kind, "name": title} for i, (kind, title) in enumerate(steps)],
            "enrolledCount": enrolled, "activeEnrolledCount": active, "pendingEnrolledCount": 0, "completedEnrolledCount": done, "failedEnrolledCount": 0}


SEQUENCES = [
    sequence("seq_welcome", "Welcome new leads", "Three friendly emails in the first two weeks.",
             [("email", "Nice to meet you"), ("delay", "Wait 3 days"), ("email", "Our work"), ("delay", "Wait 7 days"), ("email", "Shall we talk?")], (48, 21, 27)),
    sequence("seq_quote", "Follow up on a quote", "A reminder, then a call.", [("email", "Any questions?"), ("task", "Call the customer")], (19, 7, 12)),
    sequence("seq_back", "Stay in touch", "Twice a year, for past customers.", [("email", "How is it going?")], (64, 40, 24)),
]
STATUS_ROWS = [{"id": f"cst_{s}", "name": n, "slug": s, "color": c, "sortOrder": i} for i, (s, n, c) in enumerate(STATUSES)]


def person_companies(path, query):
    c = next(c for c in COMPANIES if c["id"] == WORKS_AT.get(path.get("id") or path.get("personId"), "cus_harbor"))
    return [{"id": "lnk_1", "companyId": c["id"], "role": "Owner", "isPrimary": True,
             "company": {"id": c["id"], "displayName": c["name"], "name": c["name"], "industry": c["industry"], "avatarUrl": None}}]


def company_people(path, query):
    return [{"id": f"lnk_{p['id']}", "personId": p["id"], "companyId": WORKS_AT[p["id"]], "role": p["title"], "isPrimary": True,
             "person": {"id": p["id"], "displayName": p["displayName"], "firstName": p["firstName"], "lastName": p["lastName"], "email": p["email"], "avatarUrl": None}}
            for p in PEOPLE if WORKS_AT[p["id"]] == path.get("id", "cus_harbor")]


CRM = {
    "listPeople": rows(CRM_PEOPLE), "getPerson": by_id(CRM_PEOPLE),
    "listPersonCompanies": lambda path, query: [{**row, "personId": path.get("id", "per_mila")} for row in person_companies(path, query)],
    "listCompanies": rows(COMPANIES), "getCompany": by_id(COMPANIES), "listCompanyPeople": company_people,
    "listActivities": of_contact(ACTIVITIES), "getActivity": by_id(ACTIVITIES),
    "listPipelines": rows([{"id": "pip_sales", "name": "Sales", "color": "#3B82F6", "isDefault": True}]),
    "listPipelineStages": rows([{"id": i, "name": n, "color": c, "position": k, "probability": p, "isWon": i == "stg_won", "isLost": False, "pipeline": "pip_sales"}
                                for k, (i, n, c, p) in enumerate(STAGES)]),
    "listOpportunities": of_contact(DEALS), "getOpportunity": by_id(DEALS), "listCustomerStatuses": rows(STATUS_ROWS),
    "listSequences": rows(SEQUENCES), "getSequence": by_id(SEQUENCES),
    "listSequenceEnrollments": lambda path, query: [
        {"id": f"enr_{p['id']}", "sequenceId": path.get("id", "seq_welcome"), "customerId": p["id"], "status": "active", "currentStepIndex": i % 4, "totalSteps": 5,
         "enrolledAt": at(-i - 1), "customerEmail": p["email"], "customerFirstName": p["firstName"], "customerLastName": p["lastName"],
         "customerFullName": p["displayName"], "customerCompanyName": COMPANY_NAMES[WORKS_AT[p["id"]]]} for i, p in enumerate(PEOPLE[:6])],
    "listTeamMembers": members, "getWorkspaceSettings": rows({"currency": "EUR"}),
    "listTasks": of_contact(CRM_TASKS), "getTask": by_id(CRM_TASKS),
}

# --- WeldMeet ------------------------------------------------------------------

def meeting(id, title, hours, length, status, people, organizer="u_emma", description=None, session=None):
    m = {"id": id, "title": title, "description": description, "organizerId": organizer, "organizer": {"userId": organizer, "name": NAMES[organizer], "avatar": None},
         "attendees": [{"userId": u, "email": None, "name": NAMES[u], "avatar": None, "status": "accepted", "role": "organizer" if u == organizer else "attendee"} for u in people],
         "meetingType": "video", "status": status, "accessType": "workspace", "waitingRoom": True, "allowRecording": True, "allowScreenShare": True,
         "hostMustJoinFirst": False, "lockAfterStart": False, "joinCode": "abc-defg-hij", "scheduledStart": at(0, hours), "scheduledEnd": at(0, hours, length),
         "isRecurring": False, "createdAt": at(-5), "updatedAt": at(-1)}
    if session:
        m["lastSession"] = session
    return m


def ended(id, hours, minutes, people, recorded=True):
    return {"id": id, "status": "ended", "startedAt": at(0, hours), "endedAt": at(0, hours, minutes), "duration": minutes * 60,
            "recordingStatus": "ready" if recorded else None,
            "participants": [{"userId": u, "userName": NAMES[u], "userAvatar": None, "joinedAt": at(0, hours), "leftAt": at(0, hours, minutes)} for u in people]}


ALL = [m["id"] for m in TEAM]
UPCOMING = [
    meeting("mtg_live", "Design review: order page", -0.25, 45, "in_progress", ALL[:4], description="We go through the order page together and pick the final version."),
    meeting("mtg_harbor", "Harbor Coffee: planning", 1.5, 30, "scheduled", ["u_emma", "u_tom"]),
    meeting("mtg_week", "Weekly start", 24, 30, "scheduled", ALL),
    meeting("mtg_logo", "Logo directions with Noord Architects", 27, 60, "scheduled", ["u_noah", "u_emma", "u_lina"], "u_noah"),
    meeting("mtg_lumen", "Lumen Festival kick-off", 74, 60, "scheduled", ["u_emma", "u_lina", "u_sara"]),
    meeting("mtg_office", "Tour of the new office", 98, 45, "scheduled", ALL, "u_sara"),
]
HISTORY = [
    meeting("mtg_h1", "Harbor Coffee: first designs", -21, 48, "completed", ["u_emma", "u_noah", "u_tom"],
            description="Mila and the team saw the first two designs.", session=ended("ses_1", -21, 48, ["u_emma", "u_noah", "u_tom"])),
    meeting("mtg_h2", "Weekly start", -144, 27, "completed", ALL, session=ended("ses_2", -144, 27, ALL, False)),
    meeting("mtg_h3", "Budget Lumen Festival", -52, 35, "completed", ["u_emma", "u_lina"], "u_lina", session=ended("ses_3", -52, 35, ["u_emma", "u_lina"])),
    meeting("mtg_h4", "Interview: photographer", -76, 40, "completed", ["u_sara", "u_emma"], "u_sara", session=ended("ses_4", -76, 40, ["u_sara", "u_emma"])),
    meeting("mtg_h5", "Studio app: test results", -100, 31, "completed", ["u_tom", "u_emma", "u_noah"], "u_tom", session=ended("ses_5", -100, 31, ["u_tom", "u_emma", "u_noah"], False)),
]
HISTORY.sort(key=lambda m: m["scheduledStart"], reverse=True)
TRANSCRIPT = [
    ("Emma Jansen", "Good morning, everyone. Shall we start with the order page?", 2), ("Noah Visser", "Yes. The basket now stays in view on small phones.", 9),
    ("Tom Aerts", "Paying takes three steps. I tested it on my own phone yesterday.", 17), ("Emma Jansen", "Great. Mila prefers the warm colours, so let's use those.", 26),
    ("Noah Visser", "Then I'll finish the photos this week.", 34),
]
MEET_PERSON = ("isLead", "isSupplier", "createdAt", "updatedAt")
MEET = {
    "listMeetings": lambda path, query: HISTORY if query.get("view") == "history" else UPCOMING,
    "getMeeting": by_id([{k: v for k, v in m.items()} for m in UPCOMING + HISTORY], "meetingId"),
    "getMeetingRecording": rows({"sessionId": "ses_1", "status": "ready", "durationSeconds": 2880, "url": None, "audioUrl": None, "expiresAt": None}),
    "getMeetingTranscription": rows({
        "id": "trs_1", "status": "completed", "fullText": " ".join(t for _, t, _ in TRANSCRIPT),
        "segments": [{"id": f"seg_{i}", "speakerName": n, "speakerLabel": n, "text": t, "startTime": s} for i, (n, t, s) in enumerate(TRANSCRIPT)],
        "summary": "The team chose the warm design for the order page. Noah finishes the photos this week, and Tom tests paying on older phones.",
        "summaryStatus": "completed"}),
    "listMeetingMessages": lambda path, query: {"messages": [], "hasMore": False, "nextCursor": None},
    "listPeople": rows(PEOPLE), "getPerson": by_id(PEOPLE, "personId"), "listPersonCompanies": person_companies,
    "getCompany": by_id([{k: v for k, v in c.items() if k not in MEET_PERSON} for c in COMPANIES], "companyId"),
    "listCustomerStatuses": rows([{"slug": s, "name": n, "color": c} for s, n, c in STATUSES]),
    "listTeamMembers": rows([{"userId": m["id"], "name": m["name"], "picture": None} for m in TEAM]),
    "listTasks": lambda path, query: [t for t in CONTACT_TASKS if t["linkedPerson"]["id"] == query.get("personId", "per_mila")],
}

APPS = {"welddrive": DRIVE, "weldflow": FLOW, "weldagent": AGENT, "weldcrm": CRM, "weldmeet": MEET}
# What `server.py --check` asks for where the first row won't do.
SAMPLE_PATHS = {("weldflow", "listSubtasks"): {"id": "tsk_128"}}
