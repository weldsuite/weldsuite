"""The made-up company in WeldMail, WeldChat, WeldDesk, WeldCalendar, WeldPass,
WeldBooks and WeldHR. `demo_data.py` has the other apps, and adds these to its
`APPS`. Times of day are this machine's, so run the server in the phone's time
zone (`TZ`).
"""
from datetime import datetime, timedelta, timezone

from demo_base import ME, NAMES, NOW, TEAM, at, by_id, day, members, rows

LOCAL = NOW.astimezone()


def clock(days, time):
    """`time` (HH:MM, local) so many days from today."""
    hour, minute = map(int, time.split(":"))
    moment = (LOCAL + timedelta(days=days)).replace(hour=hour, minute=minute, second=0, tzinfo=None).astimezone()
    return moment.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")


def workday(count):
    """How many days from today the `count`th working day is; the first of January is none."""
    days, step = 0, 1 if count >= 0 else -1
    while count:
        days += step
        date = LOCAL + timedelta(days=days)
        if date.weekday() < 5 and (date.month, date.day) != (1, 1):
            count -= step
    return days


def email(user):
    return next(m["email"] for m in TEAM if m["id"] == user)


# --- WeldMail ------------------------------------------------------------------

MILA = {"name": "Mila Dekker", "email": "mila@harborcoffee.example"}
JONAS = {"name": "Jonas Holm", "email": "jonas@noordarchitects.example"}
INES = {"name": "Ines Moreau", "email": "ines@lumenfestival.example"}
EMMA = {"name": ME["name"], "email": ME["email"]}


def colleague(user):
    return {"name": NAMES[user], "email": email(user)}


def mail(id, sender, subject, body, when, labels=(), read=True, star=False, important=False, files=(), thread=None, to=None, box="INBOX"):
    return {"id": id, "accountId": "acc_emma", "messageId": f"<{id}@mail.example>", "threadId": thread or f"thr_{id}", "from": sender,
            "to": to or [EMMA], "cc": [], "bcc": [], "replyTo": None, "subject": subject, "preview": body.replace("\n\n", " ").replace("\n", " ")[:140],
            "textBody": body, "htmlBody": None, "sentDate": when, "receivedDate": when, "isRead": read, "isStarred": star, "isImportant": important,
            "isDraft": False, "hasAttachments": bool(files), "attachmentCount": len(files), "labels": [box, *labels], "references": [],
            "createdAt": when, "spfStatus": "pass", "dkimStatus": "pass", "dmarcStatus": "pass",
            "attachments": [{"id": f"att_{id}_{i}", "fileName": n, "contentType": t, "size": s, "isInline": False} for i, (n, t, s) in enumerate(files)]}


PDF = "application/pdf"
MAILS = [
    mail("msg_harbor", MILA, "The order page looks great",
         "Hi Emma,\n\nThe team loves the second design. The warm colours suit our bars, and ordering in three steps is exactly what we hoped for.\n\n"
         "Two small things:\n\n1. Can the pick-up time show before paying?\n2. Could we use the photos of the new roastery on the first page?\n\n"
         "I added our autumn menu, so you have the right names and prices. Shall we go through it on Monday?\n\nKind regards,\nMila Dekker\nHarbor Coffee",
         at(0, 0, -14), ["Clients"], read=False, star=True, files=[("Autumn menu.pdf", PDF, 1_240_000), ("Roastery.jpg", "image/jpeg", 2_860_000)]),
    mail("msg_noord", JONAS, "Logo directions: we have a favourite", "Hi Emma, we looked at the three directions with all partners. Number two wins, by far. "
         "Can you call me about the next steps?", at(0, 0, -52), ["Clients"], read=False, important=True),
    mail("msg_lina", colleague("u_lina"), "Texts for the menu page", "Morning! The first texts are ready. Could you read them before lunch? Then I can send them to Mila today.",
         at(0, 0, -88), read=False, files=[("Menu texts.docx", "application/msword", 48_000)]),
    mail("msg_lumen", INES, "Festival site visit", "Hello Emma, the site opens for suppliers on the 14th. Shall we meet at the main gate at 10:00?", clock(-1, "16:42"), ["Clients"], star=True),
    mail("msg_print", {"name": "Papier & Co", "email": "orders@papierco.example"}, "Your order is on its way",
         "The business cards for Noord Architects left our workshop today. You can expect them tomorrow before noon.", clock(-1, "14:05")),
    mail("msg_tom", colleague("u_tom"), "Payment page tested", "All three payment methods work, also on older phones. I wrote down two small points for Noah.", clock(-1, "11:31")),
    mail("msg_wout", {"name": "Wout Peeters", "email": "wout@veloworks.example"}, "Photos of the shop", "Hi Emma, here are the photos of the shop. The big window is new, so please use that one.",
         clock(-1, "09:18"), ["Clients"], files=[("Shop window.jpg", "image/jpeg", 3_100_000)]),
    mail("msg_sara", colleague("u_sara"), "Tour of the new office", "The keys are in! Who joins me for a first look next week? There is coffee, I promise.", clock(-2, "15:20")),
    mail("msg_olga", {"name": "Olga Novak", "email": "olga@oliveandthyme.example"}, "Thank you!", "The new menu is on every table and our guests love it. Dinner is on us the next time you are in Utrecht.",
         clock(-2, "10:02"), ["Clients"], star=True),
    mail("msg_astrid", {"name": "Astrid Lund", "email": "astrid@birchfurniture.example"}, "Autumn catalogue: page order", "We would like to start with the oak tables. The rest can stay as it is.", clock(-3, "13:47"), ["Clients"]),
    mail("msg_book", {"name": "Bookkeeping", "email": "books@fjordstudio.example"}, "Three receipts are missing", "Could you send the receipts of last week's trip to Eindhoven? Then the month can be closed.", clock(-3, "09:12"), ["Finance"]),
]
THREADS = {
    "thr_msg_harbor": [
        mail("msg_harbor_1", EMMA, "The order page looks great", "Hi Mila,\n\nHere are both designs for the order page. I'm curious what the team thinks!\n\nEmma",
             clock(-1, "15:02"), to=[MILA], thread="thr_msg_harbor", box="SENT"), MAILS[0]],
}


def mail_list(path, query):
    label = (query.get("label") or "INBOX").upper()
    text = query.get("search", "").lower()
    found = [m for m in MAILS if label in [x.upper() for x in m["labels"]] or label == "ALL" or (label == "STARRED" and m["isStarred"])]
    return [m for m in found if text in f"{m['subject']} {m['preview']} {m['from']['name']}".lower()]


def mail_thread(path, query):
    m = next((m for m in MAILS if m["id"] == path.get("messageId")), MAILS[0])
    return {"threadId": m["threadId"], "messages": THREADS.get(m["threadId"], [m])}


def label(id, name, count, system=False, color=None):
    return {"id": id, "accountId": "acc_emma", "name": name, "color": color, "isSystem": system, "slug": name, "messageCount": count}


ACCOUNTS = [("acc_emma", ME["email"], ME["name"], True), ("acc_hello", "hello@fjordstudio.example", "Fjord Studio", False)]
MAIL = {
    "listMailAccounts": rows([{"id": i, "name": n, "email": e, "displayName": n, "provider": "weldmail", "status": "active", "isDefault": d, "isShared": not d}
                              for i, e, n, d in ACCOUNTS]),
    "listMailboxes": rows([{"workspaceId": "ws_demo", "workspaceName": "Fjord Studio", "slug": "fjord-studio", "imageUrl": None, "accounts": [
        {"id": i, "email": e, "displayName": n, "provider": "weldmail", "isDefault": d, "status": "active"} for i, e, n, d in ACCOUNTS]}]),
    "listMessages": mail_list, "getMessage": by_id(MAILS, "messageId"), "getThread": mail_thread,
    "messageStats": rows({"total": len(MAILS), "unread": 3, "inboxUnread": 3, "starred": 3, "snoozed": 0, "scheduled": 1, "drafts": 2}),
    "listLabels": rows([label("lab_inbox", "INBOX", 3, True), label("lab_starred", "STARRED", 3, True), label("lab_drafts", "DRAFTS", 2, True),
                        label("lab_sent", "SENT", 48, True), label("lab_clients", "Clients", 7, color="#3B82F6"), label("lab_finance", "Finance", 4, color="#22C55E"),
                        label("lab_press", "Press", 2, color="#8B5CF6")]),
    "listMailSignatures": rows([{"id": "sig_1", "name": "Emma", "content": "<p>Kind regards,<br>Emma Jansen<br>Fjord Studio</p>", "isDefault": True, "type": "personal",
                                 "accountIds": [], "userIds": [], "includeInReplies": True, "includeInForwards": True, "position": "above", "tags": [],
                                 "createdAt": at(-90), "updatedAt": at(-20), "deletedAt": None}]),
    "listPeople": rows([{"id": "per_mila", "email": MILA["email"], "firstName": "Mila", "lastName": "Dekker", "fullName": "Mila Dekker", "directPhone": None,
                         "mobilePhone": "+31 6 5550 0142", "department": None, "notes": None, "linkedinUrl": None, "bestTimeToContact": None, "avatarUrl": None}]),
    "listSubscriptions": rows([{"id": f"sub_{i}", "accountId": "acc_emma", "senderEmail": f"news@{slug}.example", "senderName": name, "lastSubject": subject,
                                "messageCount": count, "lastReceivedAt": at(-i - 1), "status": "active", "unsubscribedAt": None,
                                "unsubscribeUrl": f"https://{slug}.example/unsubscribe", "unsubscribeMailto": None, "oneClick": True}
                               for i, (slug, name, subject, count) in enumerate([
                                   ("typeweekly", "Type Weekly", "Ten new typefaces", 38), ("papierco", "Papier & Co", "New paper samples", 12),
                                   ("harbourmarket", "Harbour Market", "This weekend at the harbour", 21), ("lightandlens", "Light and Lens", "Photo tips for winter", 16)])]),
}

# --- WeldDesk ------------------------------------------------------------------


def conversation(number, name, title, preview, minutes, channel="messenger", assignee=None, priority="medium", tags=(), waiting=True, sla=None, state="open"):
    slug = name.split()[0].lower()
    return {"id": f"cnv_{number}", "createdAt": at(-1, 0, minutes), "updatedAt": at(0, 0, minutes), "conversationNumber": number, "title": title, "state": state,
            "channel": channel, "visitorId": f"vis_{number}", "name": name, "email": f"{slug}@mail.example", "contactId": None, "assigneeId": assignee,
            "priority": priority, "tags": list(tags), "slaStatus": "active" if sla else None, "slaDueAt": at(0, 0, sla) if sla else None,
            "slaMetric": "next_response" if sla else None, "waitingSince": at(0, 0, minutes) if waiting else None, "lastMessageAt": at(0, 0, minutes),
            "lastMessagePreview": preview}


CONVERSATIONS = [
    conversation(1284, "Mila Dekker", "Change the pick-up time", "Yes please, 11:30 would be perfect!", -3, assignee="u_emma", tags=["Orders"], sla=57),
    conversation(1283, "Finn Bakker", "Group booking for Saturday", "We are with twelve people now. Is that still possible?", -11, "whatsapp", "u_emma", "high", ["Bookings"], sla=34),
    conversation(1281, "Olga Novak", "Invoice with our new address", "Could you send the invoice again with the new address?", -26, "email", None, tags=["Invoices"], sla=95),
    conversation(1279, "Bram de Wit", "Parcel arrived, one cup broken", "Here is a photo of the cup.", -48, "email", "u_lina", "high", ["Returns"]),
    conversation(1278, "Astrid Lund", "Beans for the office", "Thanks, that is clear. I will let you know tomorrow.", -75, assignee="u_emma", tags=["Subscriptions"], waiting=False),
    conversation(1275, "Wout Peeters", "Gift card doesn't work", "It works now, thank you!", -130, assignee="u_tom", waiting=False),
    conversation(1272, "Ines Moreau", "Coffee bar at the festival", "Can we plan a call about it this week?", -190, "email", "u_emma", tags=["Events"]),
    conversation(1270, "Jonas Holm", "Opening hours around New Year", "Great, see you on Saturday then.", -245, "whatsapp", "u_sara", waiting=False),
    conversation(1268, "Noor Smit", "Do you have oat milk?", "Do you have oat milk in every bar?", -300, assignee=None),
    conversation(1262, "Daan Kok", "Lost umbrella", "Yes, the blue one is mine!", -1500, assignee="u_lina", waiting=False),
]


def entry(id, minutes, author, body, kind="message", who=None, files=(), **metadata):
    return {"id": id, "createdAt": at(0, 0, minutes), "conversationId": "cnv_1284", "kind": kind, "body": body, "authorType": author, "authorId": who,
            "attachments": list(files), "metadata": metadata or None}


DESK_MESSAGES = {
    "cnv_1284": [
        entry("dm_1", -21, "visitor", "Hi! I ordered coffee and lunch for our team today, order 4471. Can I still change the pick-up time?"),
        entry("dm_2", -20, "system", None, "event", eventType="assigned", assigneeId="u_emma"),
        entry("dm_3", -17, "agent", "Good morning Mila! Of course. Your order is planned for 12:15 now. What time suits you better?", who="u_emma"),
        entry("dm_4", -14, "visitor", "Our meeting is over earlier, so somewhere around 11:30?"),
        entry("dm_5", -10, "agent", "The kitchen says 11:30 works. Large order, so please ask Noah to keep the counter free.", "note", "u_emma"),
        entry("dm_6", -6, "agent", "Good news: the kitchen can have everything ready at 11:30. Shall I change it for you?", who="u_emma"),
        entry("dm_7", -3, "visitor", "Yes please, 11:30 would be perfect!"),
    ],
    "cnv_1283": [{**line, "conversationId": "cnv_1283"} for line in (
        entry("dg_1", -18, "visitor", "Hi! I booked the long table for Saturday at 14:00, for eight people."),
        entry("dg_2", -15, "agent", "Hello Finn, I see your booking. How can I help?", who="u_emma"),
        entry("dg_3", -11, "visitor", "We are with twelve people now. Is that still possible?"),
    )],
}


def desk_list(path, query):
    found = [c for c in CONVERSATIONS if c["state"] == query.get("state", "open")]
    if query.get("unassigned") == "true":
        found = [c for c in found if not c["assigneeId"]]
    if query.get("assigneeId"):
        found = [c for c in found if c["assigneeId"] == query["assigneeId"]]
    return found


def desk_detail(path, query):
    c = by_id(CONVERSATIONS)(path, query)
    fallback = [{**entry("dm_x", -11, "visitor", c["lastMessagePreview"]), "conversationId": c["id"]}]
    return {**c, "messages": DESK_MESSAGES.get(c["id"], fallback)}


DESK = {"listDeskConversations": desk_list, "getDeskConversation": desk_detail, "listTeamMembers": members}

# --- WeldCalendar --------------------------------------------------------------


def calendar(id, name, color, default=False, own=True):
    return {"id": id, "name": name, "description": None, "color": color, "ownerId": ME["id"] if own else "u_sara", "isDefault": default, "isActive": True,
            "createdAt": at(-200), "updatedAt": at(-20), "isOwn": own, "permission": "manage" if own else "edit"}


CALENDARS = [calendar("cal_work", "Work", "#3B82F6", True), calendar("cal_clients", "Clients", "#8B5CF6"), calendar("cal_private", "Private", "#22C55E"),
             calendar("cal_team", "Studio team", "#F59E0B", own=False)]


def event(id, cal, title, days, start, end, kind="meeting", guests=(), place=None, video=False, text=None, all_day=False):
    return {"id": id, "calendarId": cal, "title": title, "description": text, "type": kind, "startTime": clock(days, start), "endTime": clock(days, end),
            "allDay": all_day, "timezone": None, "location": place, "isVirtual": video, "meetingUrl": "https://meet.example/fjord-studio" if video else None,
            "status": "confirmed", "priority": "normal", "color": None, "recurrenceRule": None, "recurrenceId": None, "organizerId": ME["id"],
            "attendees": [{"email": email(u) if u in NAMES else u["email"], "name": NAMES[u] if u in NAMES else u["name"], "status": s,
                           "role": "organizer" if u == "u_emma" else "attendee"} for u, s in ((g if isinstance(g, tuple) else (g, "accepted")) for g in guests)],
            "sourceType": None, "sourceId": None, "autoScheduled": False, "notes": None, "createdAt": at(-6), "updatedAt": at(-1)}


class Guest(dict):
    __hash__ = object.__hash__


MILA_GUEST, JONAS_GUEST = Guest(MILA), Guest(JONAS)
D = [workday(n) for n in range(9)]
EVENTS = [
    event("evt_review", "cal_work", "Design review: order page", 0, "10:00", "10:45", guests=["u_emma", "u_noah", ("u_lina", "tentative"), "u_tom"], place="Studio, room 2", video=True,
          text="We go through the order page together and pick the final version. Bring the test results of the payment page."),
    event("evt_harbor", "cal_clients", "Harbor Coffee: planning", 0, "11:30", "12:00", "call", ["u_emma", MILA_GUEST], video=True),
    event("evt_lunch", "cal_private", "Lunch with Sara", 0, "12:30", "13:30", "event", place="Harbour Market"),
    event("evt_logo", "cal_clients", "Logo directions with Noord Architects", 0, "15:00", "16:00", "meeting", ["u_emma", "u_lina", (JONAS_GUEST, "pending")], place="Noord Architects, Groningen"),
    event("evt_dentist", "cal_private", "Dentist", D[1], "08:30", "09:00", "appointment"),
    event("evt_photo", "cal_work", "Photo day at the roastery", D[1], "10:00", "14:00", "event", ["u_emma", "u_sara"], place="Harbor Coffee roastery"),
    event("evt_swim", "cal_private", "Swimming", D[1], "18:30", "19:30", "event"),
    event("evt_week", "cal_team", "Weekly start", D[2], "09:00", "09:30", guests=["u_emma", "u_noah", "u_lina", "u_tom", "u_sara"], video=True),
    event("evt_budget", "cal_work", "Budget 2027", D[2], "13:00", "14:00", guests=["u_emma", "u_lina"]),
    event("evt_office", "cal_team", "Tour of the new office", D[3], "15:30", "16:30", "event", ["u_emma", "u_sara", "u_tom"], place="Harbour quay 8"),
    event("evt_kick", "cal_clients", "Lumen Festival kick-off", D[4], "11:00", "12:00", guests=["u_emma", "u_lina", "u_sara"], video=True),
    event("evt_run", "cal_private", "Running club", D[4], "19:00", "20:00", "event"),
    event("evt_demo", "cal_work", "Show the new website", D[5], "14:00", "15:00", guests=["u_emma", MILA_GUEST, "u_noah"]),
    event("evt_dinner", "cal_private", "Dinner at Olive and Thyme", D[6], "19:00", "21:30", "event", place="Utrecht"),
    event("evt_train", "cal_work", "Workshop: writing for the web", D[7], "09:30", "12:30", "event", ["u_emma", "u_lina"]),
]
# Something on most working days before today too, for the month's page.
for index, (title, cal, start, end) in enumerate([
        ("First designs", "cal_work", "10:00", "11:00"), ("Call with Velo Works", "cal_clients", "14:00", "14:30"), ("Weekly start", "cal_team", "09:00", "09:30"),
        ("Birch catalogue", "cal_clients", "13:00", "14:00"), ("Swimming", "cal_private", "18:30", "19:30"), ("Interview: photographer", "cal_work", "11:00", "11:40"),
        ("Studio drinks", "cal_team", "17:00", "18:30"), ("Test on older phones", "cal_work", "15:00", "16:00"), ("Tide Surf School", "cal_clients", "10:30", "11:30"),
        ("Running club", "cal_private", "19:00", "20:00"), ("Weekly start", "cal_team", "09:00", "09:30"), ("Menu photos", "cal_clients", "12:00", "14:00"),
        ("Budget Lumen Festival", "cal_clients", "16:00", "16:35"), ("Logo sketches", "cal_work", "09:30", "12:00")]):
    EVENTS.append(event(f"evt_past_{index}", cal, title, workday(-index - 1), start, end))


def events_in_range(path, query):
    start, end, wanted = query.get("startDate", ""), query.get("endDate", "9"), query.get("calendarIds")
    return sorted((e for e in EVENTS if start <= e["startTime"] <= end and (not wanted or e["calendarId"] in wanted.split(","))), key=lambda e: e["startTime"])


CALENDAR = {"listCalendars": rows(CALENDARS), "listEventsInRange": events_in_range, "getEvent": by_id(EVENTS, "eventId")}

# --- WeldPass ------------------------------------------------------------------


def vault(id, name, kind, description, items, people):
    return {"id": id, "kind": kind, "ownerId": ME["id"] if kind == "personal" else None, "name": name, "description": description, "createdBy": ME["id"],
            "createdAt": at(-200), "updatedAt": at(-2), "role": "manager", "itemCount": items, "memberCount": people}


def item(id, vault_id, title, subtitle=None, host=None, kind="login", totp=False, passkey=False, days=-40, version=2):
    return {"id": id, "vaultId": vault_id, "type": kind, "title": title, "subtitle": subtitle, "url": f"https://{host}" if host else None, "host": host,
            "hasTotp": totp, "passwordChangedAt": at(days) if kind == "login" else None, "version": version, "createdBy": ME["id"], "updatedBy": "u_noah",
            "createdAt": at(-180), "updatedAt": at(days), "hasPasskey": passkey}


PASS_ITEMS = [
    item("itm_bank", "vlt_me", "Harbour Bank", "emma.jansen", "harbourbank.example", totp=True),
    item("itm_rail", "vlt_me", "North Rail", ME["email"], "northrail.example"),
    item("itm_card", "vlt_me", "Studio card", "•••• 4821", kind="card"),
    item("itm_wifi", "vlt_me", "Wi-Fi at home", kind="note"),
    item("itm_harbor", "vlt_clients", "Harbor Coffee website", "studio", "harborcoffee.example", totp=True, passkey=True, days=-12, version=4),
    item("itm_noord", "vlt_clients", "Noord Architects domain", "admin@noordarchitects.example", "noordarchitects.example"),
    item("itm_lumen", "vlt_clients", "Lumen Festival tickets", "fjord-studio", "lumenfestival.example"),
    item("itm_velo", "vlt_clients", "Velo Works shop", "design@veloworks.example", "veloworks.example"),
    item("itm_fonts", "vlt_team", "Type Library", "hello@fjordstudio.example", "typelibrary.example"),
    item("itm_photos", "vlt_team", "Light and Lens", "hello@fjordstudio.example", "lightandlens.example", days=-400),
    item("itm_print", "vlt_team", "Papier & Co", "fjord-studio", "papierco.example"),
    item("itm_office", "vlt_team", "Alarm code of the office", kind="note"),
    item("itm_card2", "vlt_team", "Company card", "•••• 7730", kind="card"),
]
VAULTS = [vault("vlt_me", "Personal", "personal", None, 4, 1), vault("vlt_clients", "Clients", "shared", "Logins of our clients' sites.", 4, 3),
          vault("vlt_team", "Studio", "shared", "What everyone in the studio uses.", 5, 5)]


def issue(id, *issues, reuse=1):
    return {**next(i for i in PASS_ITEMS if i["id"] == id), "issues": list(issues), "reuseCount": reuse}


def reveal(path, query):
    i = by_id(PASS_ITEMS, "itemId")(path, query)
    return {**i, "fields": {"username": i["subtitle"] or "", "password": "Kade-Zeil-Lantaarn-58", "notes": "Ask Noah before you change this one."}, "customFields": [], "passkeys": []}


PASS = {
    "listVaults": rows(VAULTS), "revealItem": reveal, "listTemplates": rows([]), "listDevices": rows([]),
    "listItems": lambda path, query: [i for i in PASS_ITEMS if query.get("vaultId", i["vaultId"]) == i["vaultId"]],
    "passwordHealth": rows({"checked": 9, "healthy": 6, "weak": 1, "reused": 2, "old": 1,
                            "items": [issue("itm_print", "weak"), issue("itm_velo", "reused", reuse=2), issue("itm_lumen", "reused", reuse=2), issue("itm_photos", "old")]}),
    "listItemVersions": rows([{"id": f"ver_{v}", "version": v, "action": "update" if v > 1 else "create", "createdBy": "u_noah" if v % 2 == 0 else ME["id"],
                               "createdAt": at(-12 * (5 - v))} for v in (4, 3, 2, 1)]),
}

# --- WeldChat ------------------------------------------------------------------


def chat_member(user):
    return {"id": f"cm_{user}", "userId": user, "memberType": "user", "role": "owner" if user == "u_emma" else "member", "isMuted": False,
            "notificationPreference": "all", "name": NAMES[user], "email": email(user), "picture": None}


def channel(id, name, minutes, preview, unread=0, mentions=0, kind="public", topic=None, section=None, people=5):
    return {"id": id, "name": name, "slug": name, "type": kind, "description": topic, "topic": topic, "isArchived": False, "threadsEnabled": True, "memberCount": people,
            "lastMessageAt": at(0, 0, minutes), "lastMessagePreview": preview, "sectionId": section, "createdAt": at(-200), "isMuted": False,
            "lastReadAt": at(0, 0, minutes - 9 if unread else 0), "unreadMentionCount": mentions, "unreadCount": unread, "metadata": {"pinnedBy": []},
            "members": [chat_member(m["id"]) for m in TEAM[:people]]}


CHANNELS = [
    channel("chn_harbor", "harbor-coffee", -2, "Perfect, then I'll send it to Mila", 0, 0, topic="Website and online ordering", people=4),
    channel("chn_general", "general", -23, "Coffee is ready in the kitchen ☕", 2, topic="News for everyone"),
    channel("chn_design", "design", -41, "@Emma Jansen which blue do you like best?", 3, 1, topic="Share your work"),
    channel("chn_noord", "noord-architects", -150, "Number two it is!", kind="private", topic="New name and logo", people=3),
    channel("chn_lumen", "lumen-festival", -1300, "The poster can go to the printer", topic="Campaign, signs and programme", people=4),
    channel("chn_office", "new-office", -1420, "The keys are in!", topic="Moving to the harbour"),
]


def dm(id, users, minutes, preview, unread=0, name="", pinned=False):
    people = [{"userId": u, "name": NAMES[u], "email": email(u), "picture": None, "lastReadAt": at(0, 0, -1)} for u in users]
    return {"id": id, "name": name, "type": "dm", "isArchived": False, "lastMessageAt": at(0, 0, minutes), "lastMessagePreview": preview, "isMuted": False,
            "metadata": {"pinnedBy": ["u_emma"] if pinned else []}, "lastReadAt": at(0, 0, minutes - 9 if unread else 0), "unreadCount": unread,
            "members": [{"userId": ME["id"], "name": ME["name"], "email": ME["email"], "picture": None, "lastReadAt": at()}, *people], "otherMembers": people}


DMS = [
    dm("dm_noah", ["u_noah"], -6, "The basket stays in view now, have a look", 1, pinned=True),
    dm("dm_lina", ["u_lina"], -34, "Texts are in your mail"),
    dm("dm_sara", ["u_sara"], -95, "Lunch at 12:30?", 1),
    dm("dm_tom", ["u_tom"], -210, "All payment methods work 🎉"),
    dm("dm_kick", ["u_lina", "u_sara"], -1500, "I'll bring the floor plan", name="Lumen kick-off"),
]


def chat(id, room, user, text, minutes, reactions=None, replies=0, pinned=False):
    return {"id": id, "channelId": room, "authorId": user, "authorName": NAMES[user], "authorAvatar": None, "authorType": "user", "content": text, "type": "text",
            "parentId": None, "threadReplyCount": replies, "threadLastReplyAt": at(0, 0, minutes + 4) if replies else None, "isEdited": False, "isPinned": pinned,
            "hasAttachments": False, "attachments": [], "reactions": reactions or {}, "createdAt": at(0, 0, minutes)}


ROOMS = {
    "chn_harbor": [
        chat("cm_1", "chn_harbor", "u_noah", "Good morning! The order page is on the test site.", -58, {"👋": ["u_emma", "u_lina"]}),
        chat("cm_2", "chn_harbor", "u_noah", "New since yesterday:\n• the basket stays in view on small phones\n• the pick-up time shows before paying", -57, {"🎉": ["u_emma", "u_lina", "u_tom"]}),
        chat("cm_3", "chn_harbor", "u_tom", "I tested paying on three older phones. Everything works, and it is fast too.", -44, {"👍": ["u_noah", "u_emma"]}, replies=3),
        chat("cm_4", "chn_harbor", "u_lina", "The menu texts are done as well. <@u_emma> could you read them before lunch?", -31),
        chat("cm_5", "chn_harbor", "u_emma", "Just did, they read really well! I changed one word in the lunch menu.", -19, {"❤️": ["u_lina"]}),
        chat("cm_6", "chn_harbor", "u_emma", "Mila chose the *second design*, with the warm colours.", -18, {"🥳": ["u_noah", "u_lina", "u_tom"]}),
        chat("cm_7", "chn_harbor", "u_noah", "Great choice. The photos of the roastery fit in nicely there.", -9),
        chat("cm_8", "chn_harbor", "u_emma", "Perfect, then I'll send it to Mila", -2, {"🚀": ["u_noah", "u_tom"]}),
    ],
    "dm_noah": [
        chat("nm_1", "dm_noah", "u_emma", "Hi Noah, did you see the note about small phones?", -48),
        chat("nm_2", "dm_noah", "u_noah", "Yes! The basket was hiding behind the keyboard.", -45),
        chat("nm_3", "dm_noah", "u_emma", "Ah, that explains it. Can you fix it before the review at ten?", -43),
        chat("nm_4", "dm_noah", "u_noah", "Already on it 💪", -42, {"🙌": ["u_emma"]}),
        chat("nm_5", "dm_noah", "u_noah", "The basket stays in view now, have a look", -6),
    ],
}


def chat_messages(path, query):
    if query.get("parentId"):
        return []
    room = query.get("channelId", "chn_harbor")
    known = next((c for c in CHANNELS if c["id"] == room), None)
    fallback = [chat("cm_x", room, "u_sara", known["lastMessagePreview"] if known else "Hi!", -20)]
    return list(reversed(ROOMS.get(room, fallback)))


def chat_activity(id, kind, title, body, room, name, user, minutes, read=True):
    return {"id": id, "type": kind, "title": title, "body": body, "channelId": room, "channelName": name, "messageId": f"msg_{id}", "actorId": user,
            "actorName": NAMES[user], "actorAvatarUrl": None, "actionUrl": f"/weldchat/{room}", "readAt": at(0, 0, minutes + 1) if read else None, "createdAt": at(0, 0, minutes)}


def call(id, room, kind, name, user, direction, outcome, minutes, length, video=False):
    other = {"userId": user, "name": NAMES[user], "avatar": None}
    return {"id": id, "channelId": room, "channelType": kind, "channelName": name, "callType": "video" if video else "audio", "status": "ended", "direction": direction,
            "outcome": outcome, "initiatorId": user if direction == "incoming" else ME["id"], "initiatorName": NAMES[user] if direction == "incoming" else ME["name"],
            "counterpart": other, "otherMembers": [other], "duration": length, "createdAt": at(0, 0, minutes)}


def get_channel(path, query):
    for room in DMS:
        if room["id"] == path.get("channelId"):
            return channel(room["id"], room["name"] or room["otherMembers"][0]["name"], -6, room["lastMessagePreview"], kind="dm", people=2)
    return by_id(CHANNELS, "channelId")(path, query)


CHAT = {
    "listChannels": rows(CHANNELS), "getChannel": get_channel, "listChannelMembers": rows([chat_member(m["id"]) for m in TEAM[:4]]),
    "listChannelMemberships": lambda path, query: [{"id": "cm_u_emma", "channelId": query.get("channelId", "chn_harbor"), "userId": ME["id"], "isMuted": False, "notificationPreference": "all"}],
    "listMessages": chat_messages, "listDms": rows(DMS), "listTeamMembers": members,
    "listMemberStatuses": rows([{"userId": u, "status": s, "statusText": t, "statusEmoji": e} for u, s, t, e in [
        ("u_emma", "online", None, None), ("u_noah", "online", None, None), ("u_lina", "online", None, None), ("u_tom", "busy", "Testing", "🧪"), ("u_sara", "away", None, None)]]),
    "listChatActivity": rows([
        chat_activity("act_1", "chat_mention", "Lina Berg mentioned you", "Could you read them before lunch?", "chn_harbor", "harbor-coffee", "u_lina", -31, False),
        chat_activity("act_2", "chat_mention", "Sara Lindqvist mentioned you", "Which blue do you like best?", "chn_design", "design", "u_sara", -41, False),
        chat_activity("act_3", "chat_thread_reply", "Tom Aerts replied to a thread", "It also works with a slow connection", "chn_harbor", "harbor-coffee", "u_tom", -76),
        chat_activity("act_4", "chat_mention", "Noah Visser mentioned you", "Do you have the new logo for me?", "chn_noord", "noord-architects", "u_noah", -160),
        chat_activity("act_5", "chat_thread_reply", "Lina Berg replied to a thread", "Then I'll make it a bit shorter", "chn_lumen", "lumen-festival", "u_lina", -1310),
        chat_activity("act_6", "chat_mention", "Sara Lindqvist mentioned you", "Are you joining the tour?", "chn_office", "new-office", "u_sara", -1430),
    ]),
    "getChatActivityUnreadCount": rows({"count": 2}), "getUnreadNotificationCount": rows({"count": 2}),
    "listCallHistory": rows([
        call("cal_1", "dm_noah", "dm", None, "u_noah", "outgoing", "answered", -65, 412, True), call("cal_2", "dm_sara", "dm", None, "u_sara", "incoming", "missed", -118, 0),
        call("cal_3", "chn_harbor", "public", "harbor-coffee", "u_tom", "incoming", "answered", -1090, 1860, True),
        call("cal_4", "dm_lina", "dm", None, "u_lina", "incoming", "answered", -1230, 305), call("cal_5", "dm_tom", "dm", None, "u_tom", "outgoing", "answered", -1490, 128),
        call("cal_6", "chn_design", "public", "design", "u_sara", "outgoing", "answered", -2700, 2430, True),
    ]),
}

# --- WeldBooks -----------------------------------------------------------------

HOME_ADDRESS = {"line1": "Havenstraat 12", "city": "Amsterdam", "postalCode": "1012 AB", "country": "NL"}
ENTITY = {"id": "ent_nl", "name": "Fjord Studio", "legalName": "Fjord Studio B.V.", "jurisdictionCode": "NL", "baseCurrency": "EUR", "locale": "nl-NL", "timezone": "Europe/Amsterdam",
          "taxIdentifiers": {"vatNumber": "NL000000000B00", "registrationNumber": "00000000"}, "bankDetails": {"iban": "NL00 DEMO 0123 4567 89"}, "address": HOME_ADDRESS,
          "fiscalYearStart": 1, "isDefault": True, "isActive": True}
CUSTOMERS = {"con_harbor": ("Harbor Coffee", "Amsterdam"), "con_noord": ("Noord Architects", "Groningen"), "con_lumen": ("Lumen Festival", "Eindhoven"),
             "con_birch": ("Birch Furniture", "Rotterdam"), "con_olive": ("Olive and Thyme", "Utrecht")}
SUPPLIERS = {"con_papier": ("Papier & Co", "Haarlem"), "con_quay": ("Harbour Quay Offices", "Amsterdam"), "con_type": ("Type Library", "Utrecht"), "con_lens": ("Light and Lens", "Leiden"),
             "con_rail": ("North Rail", "Utrecht")}


def books_contact(id, name, city, role):
    slug = name.lower().replace(" ", "").replace("&", "")
    return {"id": id, "name": name, "kind": "company", "role": role, "companyName": name, "email": f"finance@{slug}.example", "phone": "+31 20 555 01 42", "vatNumber": None,
            "billingAddress": {**HOME_ADDRESS, "city": city}, "shippingAddress": None, "contactPerson": None}


CONTACTS = [books_contact(i, n, c, "customer") for i, (n, c) in CUSTOMERS.items()] + [books_contact(i, n, c, "supplier") for i, (n, c) in SUPPLIERS.items()]


def lines(items, rate=21):
    made = [{"id": f"lin_{i}", "description": d, "quantity": str(q), "unitPrice": f"{p:.2f}", "taxRate": str(rate), "taxAmount": f"{q * p * rate / 100:.2f}",
             "lineTotal": f"{q * p:.2f}", "sortOrder": i} for i, (d, q, p) in enumerate(items)]
    net = sum(q * p for _, q, p in items)
    return made, net, net * rate / 100


def invoice(number, contact_id, status, issued, due, items, paid=0.0):
    made, net, tax = lines(items)
    total = net + tax
    paid = total if status == "paid" else paid
    return {"id": f"inv_{number}", "invoiceNumber": None if status == "draft" else f"2026-{number:04d}", "type": "invoice", "status": status, "contactId": contact_id,
            "contactName": CUSTOMERS[contact_id][0], "contactEmail": f"finance@{contact_id[4:]}.example", "issueDate": day(issued), "dueDate": day(due), "currency": "EUR",
            "subtotal": f"{net:.2f}", "taxTotal": f"{tax:.2f}", "total": f"{total:.2f}", "amountPaid": f"{paid:.2f}", "balanceDue": f"{total - paid:.2f}",
            "notes": "Thank you for working with us.", "reference": None, "billingAddress": {**HOME_ADDRESS, "city": CUSTOMERS[contact_id][1]}, "shippingAddress": None,
            "taxBreakdown": [{"taxRateName": "21%", "taxRate": 21, "taxableAmount": net, "taxAmount": tax}], "taxWarnings": [], "items": made}


INVOICES = [
    invoice(148, "con_harbor", "sent", -2, 12, [("Design of the order page", 24, 95.0), ("Development", 32, 105.0), ("Photos of the roastery", 1, 640.0)]),
    invoice(147, "con_noord", "viewed", -6, 8, [("Three logo directions", 1, 4200.0), ("Workshop with the partners", 2, 380.0)]),
    invoice(146, "con_lumen", "partially_paid", -14, 3, [("Campaign plan", 1, 5400.0)], 3267.0),
    invoice(145, "con_birch", "sent", -20, -6, [("Autumn catalogue, first part", 1, 1950.0)]),
    invoice(144, "con_olive", "paid", -23, -9, [("Menu and photos", 1, 6400.0)]),
    invoice(143, "con_harbor", "paid", -31, -17, [("First designs", 30, 95.0)]),
    invoice(142, "con_birch", "paid", -38, -24, [("Showroom signs", 1, 3150.0)]),
    invoice(141, "con_noord", "paid", -44, -30, [("House style, preparation", 16, 95.0)]),
    invoice(140, "con_lumen", "paid", -52, -38, [("Festival poster", 1, 1250.0)]),
]


def bill(number, contact_id, status, issued, due, what, amount, rate=21, approval="approved"):
    made, net, tax = lines([(what, 1, amount)], rate)
    paid = net + tax if status == "paid" else 0
    return {"id": f"bil_{number}", "billNumber": f"INK-{number}", "status": status, "approvalStatus": approval, "contactId": contact_id, "contactName": SUPPLIERS[contact_id][0],
            "issueDate": day(issued), "dueDate": day(due), "currency": "EUR", "subtotal": f"{net:.2f}", "taxTotal": f"{tax:.2f}", "total": f"{net + tax:.2f}",
            "amountPaid": f"{paid:.2f}", "balanceDue": f"{net + tax - paid:.2f}", "notes": None, "reference": None, "externalReference": None, "sourceDocumentId": None,
            "taxBreakdown": [{"taxRateName": f"{rate}%", "taxRate": rate, "taxableAmount": net, "taxAmount": tax}], "items": made}


BILLS = [
    bill(92, "con_papier", "pending", -1, 13, "Business cards", 186.0, approval="pending"), bill(91, "con_quay", "approved", -3, 5, "Rent of the studio", 1850.0),
    bill(90, "con_lens", "approved", -7, 7, "Rent of a camera", 240.0), bill(89, "con_type", "paid", -9, 5, "Fonts for a year", 348.0),
    bill(88, "con_rail", "paid", -12, -12, "Train to Groningen", 46.2, 9), bill(87, "con_papier", "paid", -18, -4, "Paper samples", 92.5),
    bill(86, "con_quay", "paid", -33, -25, "Rent of the studio", 1850.0), bill(85, "con_lens", "paid", -40, -26, "New lens", 729.0),
]


def trend():
    months, year, month = [], LOCAL.year, LOCAL.month
    for back in range(23, -1, -1):
        index = year * 12 + month - 1 - back
        season = [0, 1200, 2600, 1800, 3400, 4200, 1500, 900, 3900, 5200, 6400, 7100][index % 12]
        revenue = (15800 if index // 12 == year else 12100) + season
        costs = 7900 + season * 0.35
        months.append({"month": f"{index // 12}-{index % 12 + 1:02d}", "revenue": f"{revenue:.2f}", "expenses": f"{costs:.2f}", "profit": f"{revenue - costs:.2f}"})
    return months


TREND = trend()
OPEN = [i for i in INVOICES if float(i["balanceDue"]) > 0]
LATE = [i for i in OPEN if i["dueDate"] < day()]
OPEN_BILLS = [b for b in BILLS if float(b["balanceDue"]) > 0]


def total_of(documents):
    return f"{sum(float(d['balanceDue']) for d in documents):.2f}"


def year_of(field):
    return f"{sum(float(m[field]) for m in TREND if m['month'].startswith(str(LOCAL.year))):.2f}"


def profit_loss(path, query):
    start, end = query.get("from") or f"{LOCAL.year}-01-01", query.get("to") or day()
    month = start[:7] == end[:7]
    revenue, expenses, profit = (TREND[-1][f] if month else year_of(f) for f in ("revenue", "expenses", "profit"))
    return {"period": {"from": start[:10], "to": end[:10]}, "totalRevenue": revenue, "totalExpenses": expenses, "netProfit": profit}


BANK = [
    {"id": "bnk_main", "name": "Business account", "iban": "NL00 DEMO 0123 4567 89", "bankName": "Harbour Bank", "accountType": "checking", "currency": "EUR", "currentBalance": "38412.65",
     "isActive": True, "lastImportDate": at(0, -2)},
    {"id": "bnk_save", "name": "Savings", "iban": "NL00 DEMO 0987 6543 21", "bankName": "Harbour Bank", "accountType": "savings", "currency": "EUR", "currentBalance": "25000.00",
     "isActive": True, "lastImportDate": at(0, -2)},
]


def transaction(id, days, name, what, amount, status="matched"):
    return {"id": f"btx_{id}", "bankAccountId": "bnk_main", "date": day(days), "description": what, "amount": f"{amount:.2f}", "status": status, "counterpartyName": name, "reference": None}


TRANSACTIONS = [
    transaction(1, 0, "Light and Lens", "Card payment", -84.5, "unmatched"), transaction(2, -1, "Olive and Thyme", "Invoice 2026-0144", 7744.0),
    transaction(3, -1, "North Rail", "Train to Groningen", -50.36), transaction(4, -2, "Harbor Coffee", "Invoice 2026-0143", 3448.5),
    transaction(5, -2, "Harbour Market", "Lunch with the team", -46.8, "unmatched"), transaction(6, -3, "Type Library", "Fonts for a year", -421.08),
    transaction(7, -5, "Birch Furniture", "Invoice 2026-0142", 3811.5), transaction(8, -6, "Papier & Co", "Paper samples", -111.93),
    transaction(9, -8, "Lumen Festival", "Part of invoice 2026-0146", 3267.0), transaction(10, -9, "Harbour Quay Offices", "Rent of the studio", -2238.5),
]


def account(id, code, name):
    return {"accountId": id, "code": code, "name": name, "taxRateId": None, "contactId": None}


FOOD, TRAVEL, TOOLS_ACCOUNT = account("gla_food", "4510", "Lunches and drinks"), account("gla_travel", "4500", "Travel costs"), account("gla_tools", "4710", "Tools and equipment")


def question(kind, line, choices=(), answer=None, **more):
    return {"id": line["id"], "kind": kind, "line": {"id": line["id"], "date": line["date"], "amount": line["amount"], "currency": "EUR", "description": line["description"],
                                                      "counterpartyName": line["counterpartyName"], "contactId": None},
            "answer": answer, "choices": list(choices), "alsoLineIds": [], "hasDocument": False, "canRemember": True, **more}


def balance_row(code, name, amount):
    return {"accountId": f"gla_{code}", "accountCode": code, "accountName": name, "balance": f"{amount:.2f}"}


ASSETS = [balance_row("0210", "Computers and cameras", 9850.0), balance_row("1100", "Bank", 63412.65), balance_row("1300", "To receive from customers", float(total_of(OPEN)))]
LIABILITIES = [balance_row("1500", "VAT to pay", 6184.0), balance_row("1600", "To pay to suppliers", float(total_of(OPEN_BILLS)))]
TOTAL_ASSETS = sum(float(r["balance"]) for r in ASSETS)
TOTAL_LIABILITIES = sum(float(r["balance"]) for r in LIABILITIES)
PROFIT = float(year_of("profit"))
EQUITY = [balance_row("0500", "Own capital", TOTAL_ASSETS - TOTAL_LIABILITIES - 31000.0), balance_row("0590", "Result of this year", 31000.0)]
QUARTER = (LOCAL.month - 1) // 3


def vat_return(back, status, sales, costs):
    index = LOCAL.year * 4 + QUARTER - back
    year, quarter = index // 4, index % 4
    last = [31, 30, 30, 31][quarter]
    return {"id": f"vat_{back}", "periodType": "quarter", "periodStart": f"{year}-{quarter * 3 + 1:02d}-01", "periodEnd": f"{year}-{quarter * 3 + 3:02d}-{last}",
            "periodLabel": f"Q{quarter + 1} {year}", "status": status, "filedAt": at(-80 * back) if status == "filed" else None, "filingReference": None,
            "rubrieken": {"r1a": sales, "r5a": sales, "r5b": costs, "r5c": sales - costs}}


NL = {"code": "NL", "name": "Netherlands", "defaultLocale": "nl-NL", "defaultCurrency": "EUR", "invoiceRequiredFields": [],
      "features": {"vatReturn": True, "icp": True, "xafExport": True, "smallBusinessScheme": True, "gstReturn": False, "salesTax": False, "form1099": False, "brTaxReturn": False,
                   "fiscalDocuments": False, "spedEcd": False},
      "terminology": {"tax": "vat", "taxId": "vat_number", "registrationId": "kvk", "supplier": "supplier", "creditNote": "credit_note"}}


def pick(items, *names):
    """Lists filtered on the status, a search and a contact, as the list screens ask."""
    def filtered(path, query):
        text = (query.get("search") or "").lower()
        found = [i for i in items if text in " ".join(str(i.get(n) or "") for n in names).lower()]
        if query.get("status"):
            found = [i for i in found if i["status"] in query["status"].split(",")]
        if query.get("contactId") or path.get("id", "").startswith("con_"):
            found = [i for i in found if i["contactId"] == (query.get("contactId") or path["id"])]
        return found
    return filtered


BOOKS = {
    "listAccountingEntities": rows([ENTITY]), "getAccountingEntity": rows(ENTITY), "listJurisdictions": rows([NL]),
    "listGlAccounts": rows([{"id": a["accountId"], "code": a["code"], "name": a["name"], "type": "expense", "isActive": True} for a in (FOOD, TRAVEL, TOOLS_ACCOUNT)]),
    "getAccountingDashboard": rows({
        "currency": "EUR", "pendingDocuments": 0, "cashBalance": "63412.65",
        "revenue": {"month": TREND[-1]["revenue"], "year": year_of("revenue")}, "expenses": {"month": TREND[-1]["expenses"], "year": year_of("expenses")},
        "profit": {"month": TREND[-1]["profit"], "year": year_of("profit")},
        "receivables": {"outstanding": total_of(OPEN), "outstandingCount": len(OPEN), "overdue": total_of(LATE), "overdueCount": len(LATE)},
        "payables": {"outstanding": total_of(OPEN_BILLS), "outstandingCount": len(OPEN_BILLS), "overdue": "0.00", "overdueCount": 0},
        "bankAccounts": [{key: b[key] for key in ("id", "name", "iban", "currentBalance", "currency")} for b in BANK],
        "upcomingDue": [{key: i[key] for key in ("id", "invoiceNumber", "contactName", "dueDate", "balanceDue")} for i in OPEN],
        "recentPayments": [{"id": f"pay_{i['id']}", "type": "received", "date": day(-1 - n), "amount": i["total"], "currency": "EUR", "paymentMethod": "bank_transfer",
                            "reference": i["invoiceNumber"], "contactId": i["contactId"], "invoiceId": i["id"], "billId": None} for n, i in enumerate(INVOICES[4:7])],
        "monthlyTrend": TREND}),
    "getAccountingForecast": rows({"currency": "EUR", "today": day(), "until": day(56), "balance": "38412.65", "keepAtLeast": 10000, "events": [
        {"date": day(d), "amount": f"{a:.2f}"} for d, a in [(3, 3267.0), (5, -2238.5), (8, 6001.6), (12, 7598.8), (22, -6184.0), (26, -9400.0), (33, 5200.0), (36, -2238.5), (44, 8600.0), (52, 3900.0)]]}),
    "getAccountingTodoSummary": rows({"total": 3, "kinds": {"vat_return": {"count": 1, "amount": None, "currency": None}, "bills_to_approve": {"count": 1, "amount": "225.06", "currency": "EUR"},
                                                            "invoices_overdue": {"count": len(LATE), "amount": total_of(LATE), "currency": "EUR"}}}),
    "listAssistantQuestions": rows({"mine": 3, "others": 0, "questions": [
        question("usual", TRANSACTIONS[4], [TRAVEL, TOOLS_ACCOUNT], FOOD), question("new", TRANSACTIONS[0], [TOOLS_ACCOUNT, TRAVEL, FOOD]),
        question("match", transaction(11, -2, "Noord Architects", "Logo", 6001.6, "unmatched"), suggestion={"type": "invoice", "id": "inv_147", "number": "2026-0147", "contactName": "Noord Architects"})]}),
    "getProfitLoss": profit_loss,
    "getBalanceSheet": rows({"assets": ASSETS, "liabilities": LIABILITIES, "equity": EQUITY, "totalAssets": f"{TOTAL_ASSETS:.2f}", "totalLiabilities": f"{TOTAL_LIABILITIES:.2f}",
                             "totalEquity": f"{TOTAL_ASSETS - TOTAL_LIABILITIES:.2f}", "totalLiabilitiesAndEquity": f"{TOTAL_ASSETS:.2f}"}),
    "listVatReturns": rows([vat_return(0, "calculated", 9420.0, 3236.0), vat_return(1, "filed", 8115.0, 2874.0), vat_return(2, "filed", 8630.0, 3120.0), vat_return(3, "filed", 7390.0, 2655.0)]),
    "getVatReturn": rows(vat_return(0, "calculated", 9420.0, 3236.0)),
    "listInvoices": pick(INVOICES, "invoiceNumber", "contactName"), "getInvoice": by_id(INVOICES), "listBills": pick(BILLS, "billNumber", "contactName"), "getBill": by_id(BILLS),
    "listAccountingContacts": rows(CONTACTS), "getAccountingContact": by_id(CONTACTS), "listContactInvoices": pick(INVOICES), "listContactBills": pick(BILLS),
    "getContactBalance": lambda path, query: {"receivable": {"totalOutstanding": total_of([i for i in OPEN if i["contactId"] == path.get("id")]), "totalOverdue": "0.00"},
                                              "payable": {"totalOutstanding": "0.00", "totalOverdue": "0.00"}},
    "listBankAccounts": rows(BANK), "getBankAccount": by_id(BANK),
    "listBankTransactions": lambda path, query: [t for t in TRANSACTIONS if query.get("status", t["status"]) == t["status"] and query.get("bankAccountId", "bnk_main") == "bnk_main"],
}

# --- WeldHR --------------------------------------------------------------------

STUDIO, BAR = "Fjord Studio", "Harbor Coffee"


def shift(id, days, start, end, place=STUDIO, kind=None, **more):
    return {"id": id, "startsAt": clock(days, start), "endsAt": clock(days, end), "workType": kind, "breakStartsAt": clock(days, "12:30"), "breakEndsAt": clock(days, "13:00"),
            "companyName": place, **more}


MONDAY = -LOCAL.weekday()
WEEKS = [(MONDAY + 7 * week + n, place, kind) for week in range(-3, 4) for n, place, kind in
         [(0, STUDIO, "Design"), (1, BAR, "On location"), (2, STUDIO, "Design"), (3, STUDIO, "Design")]]
MY_SHIFTS = [shift(f"shf_{days}", days, "09:00", "17:00", place, kind, notes=None, hourlyRate=None, currency=None) for days, place, kind in WEEKS]
MY_HOURS = [{"id": f"clk_{days}", "date": day(days), "clockIn": clock(days, "08:56"), "clockOut": clock(days, "17:04") if days else None, "breakMinutes": 30,
             "workedMinutes": 458 if days else None, "lateMinutes": 0, "status": "present", "source": "portal", "approved": days < MONDAY, "companyName": place, "shiftId": f"shf_{days}",
             "notes": None, "hourlyRate": None, "currency": None} for days, place, _ in WEEKS if days <= 0]
LEAVE_TYPES = [("lvt_holiday", "Holiday", "#3B82F6", 25, 17, 3), ("lvt_extra", "Extra days off", "#8B5CF6", 5, 2, 0), ("lvt_care", "Care leave", "#F59E0B", 10, 1, 0)]


def leave(id, kind, start, end, days, status, reason):
    _, name, color, *_ = next(t for t in LEAVE_TYPES if t[0] == kind)
    done = status != "pending"
    return {"id": id, "leaveTypeId": kind, "leaveTypeName": name, "leaveTypeColor": color, "startDate": day(start), "endDate": day(end), "days": days, "reason": reason, "status": status,
            "reviewNote": None, "reviewedAt": at(start - 10) if done else None, "reviewedByName": "Sara Lindqvist" if done else None, "createdAt": at(min(start - 14, -1))}


NEXT_FRIDAY = MONDAY + 11
MY_LEAVE = [leave("lvr_ski", "lvt_holiday", MONDAY + 28, MONDAY + 32, 5, "pending", "Skiing with the family"), leave("lvr_day", "lvt_extra", NEXT_FRIDAY, NEXT_FRIDAY, 1, "approved", "Long weekend"),
            leave("lvr_autumn", "lvt_holiday", -72, -68, 5, "approved", "Autumn break"), leave("lvr_summer", "lvt_holiday", -145, -132, 10, "approved", "Summer holiday"),
            leave("lvr_care", "lvt_care", -190, -190, 1, "approved", None)]


def expense(id, days, kind, what, amount, status):
    return {"id": id, "expenseDate": day(days), "category": kind, "description": what, "amount": amount, "currency": "EUR", "status": status, "hasReceipt": True, "receiptFileName": "receipt.jpg",
            "reviewNote": None, "reviewedAt": at(days + 2) if status in ("approved", "paid") else None, "paidAt": at(days + 5) if status == "paid" else None, "createdAt": at(days)}


EXPENSES = [expense("exp_1", -1, "travel", "Train to Groningen", 50.36, "pending"), expense("exp_2", -2, "meals", "Lunch with Harbor Coffee", 38.4, "pending"),
            expense("exp_3", -6, "equipment", "Cable for the camera", 24.95, "approved"), expense("exp_4", -13, "training", "Workshop: writing for the web", 145.0, "paid"),
            expense("exp_5", -20, "travel", "Parking in Eindhoven", 12.5, "paid"), expense("exp_6", -27, "accommodation", "Hotel in Ghent", 118.0, "paid"),
            expense("exp_7", -41, "meals", "Dinner with Birch Furniture", 86.2, "paid")]


def news(id, title, body, days, pinned=False, read=True, by="Sara Lindqvist"):
    return {"id": id, "title": title, "body": body, "pinned": pinned, "publishedAt": at(days, -1), "createdByName": by, "readAt": at(days) if read else None}


NEWS = [
    news("ann_office", "We are moving to the harbour", "The keys of our new office are in! From 1 March you can find us at Harbour quay 8, with more light, more room and a better coffee machine.\n\n"
         "Next week there is a tour for everyone. After that you can choose your desk.", -1, True, False),
    news("ann_drinks", "New Year's drinks on Friday the 8th", "We start the new year together at 16:30, in the bar of Harbor Coffee. Partners are welcome too.", -2, read=False),
    news("ann_lina", "Lina is five years with us", "Five years of clear words and good jokes. Congratulations, Lina! There is cake at 15:00.", -6),
    news("ann_sport", "Join the running club", "Every Tuesday at 19:00 from the studio. All speeds are welcome.", -12, by="Tom Aerts"),
    news("ann_plan", "Plan your holiday", "Would you like to be off in spring? Then send in your request before 1 February.", -16),
]
PAYSLIPS = []
for back in range(6):
    index = LOCAL.year * 12 + LOCAL.month - 1 - back
    first = datetime(index // 12, index % 12 + 1, 1)
    last_day = (first.replace(day=28) + timedelta(days=4)).replace(day=1) - timedelta(days=1)
    PAYSLIPS.append({"id": f"psl_{back}", "number": f"{first:%Y-%m}", "employerName": "Fjord Studio B.V.", "currency": "EUR", "periodStart": f"{first:%Y-%m-%d}", "periodEnd": f"{last_day:%Y-%m-%d}",
                     "payDate": f"{first.replace(day=24):%Y-%m-%d}", "grossPay": "3850.00", "netPay": "2914.62", "viewedAt": at(-20 * back) if back else None})
JOBS = {"u_emma": ("Designer", "Design"), "u_noah": ("Developer", "Development"), "u_lina": ("Copywriter", "Design"), "u_tom": ("Tester", "Development"), "u_sara": ("Studio manager", "Office")}
EMPLOYEES = [{"id": f"emp_{m['id'][2:]}", "displayName": m["name"], "email": m["email"], "avatarUrl": None, "jobTitle": JOBS[m["id"]][0], "departmentName": JOBS[m["id"]][1], "status": "active"} for m in TEAM]


def in_range(items, field):
    return lambda query: [i for i in items if query.get("from", "0") <= i[field][:10] <= query.get("to", "9")]


def attendance(path, query):
    return {"records": in_range(MY_HOURS, "date")(query), "shifts": in_range(MY_SHIFTS, "startsAt")(query), "requests": []}


def team_shifts(path, query):
    return [{**{k: v for k, v in s.items() if k not in ("notes", "hourlyRate", "currency")}, "id": f"{s['id']}_{e['id']}", "employeeId": e["id"], "employeeName": e["displayName"]}
            for s in in_range(MY_SHIFTS, "startsAt")(query) for e in EMPLOYEES[:4]]


TODAY_PLACE = next((place for days, place, _ in WEEKS if days == 0), None)
HR = {
    "getMe": rows({"employee": {"id": "emp_emma", "displayName": ME["name"], "firstName": "Emma", "lastName": "Jansen", "email": ME["email"], "phone": "+31 6 5550 0142", "avatarUrl": None,
                                "jobTitle": "Designer", "employeeNumber": "0012", "status": "active", "employmentType": "full_time", "startDate": day(-1210), "location": "Amsterdam",
                                "departmentName": "Design", "manager": {"displayName": "Sara Lindqvist", "email": email("u_sara")}},
                   "features": {"selfClockIn": True, "clockInRequiresLocation": False, "leaveRequests": True, "declarations": True}}),
    "getMyOverview": rows({
        "clock": {"clockedIn": TODAY_PLACE is not None, "since": clock(0, "08:56") if TODAY_PLACE else None, "shiftId": "shf_0" if TODAY_PLACE else None},
        "upcomingShifts": [{key: s[key] for key in ("id", "startsAt", "endsAt", "companyName")} for s in MY_SHIFTS if s["startsAt"] >= clock(0, "00:00")][:5],
        "openTasks": 1, "toAcknowledge": {"coaching": 0, "evaluations": 0}, "unreadAnnouncements": 2, "openShifts": 1,
        "latestEvaluation": {"id": "evl_1", "overallScore": 88, "formName": "Yearly review", "submittedAt": at(-24)}, "milestones": {"achieved": 3, "open": 1}}),
    "getMyAttendance": attendance,
    "getMyLeave": rows({"types": [{"id": i, "name": n, "color": c, "requiresApproval": True} for i, n, c, *_ in LEAVE_TYPES],
                        "balances": [{"leaveTypeId": i, "name": n, "color": c, "isPaid": True, "overAllowance": "allow", "allowance": a, "prorated": False, "used": u, "pending": p, "remaining": a - u - p}
                                     for i, n, c, a, u, p in LEAVE_TYPES], "requests": MY_LEAVE}),
    "listMyOpenShifts": rows([{**shift("osh_1", MONDAY + 12, "10:00", "15:00", BAR, "Opening day"), "notes": "Help with the opening of the fourth bar.", "departmentName": "Design", "spots": 3, "spotsLeft": 2,
                               "myRequest": None}]),
    "listMyAnnouncements": rows({"announcements": NEWS, "unread": 2}), "getMyAbsences": rows({"current": None, "history": []}),
    "getMyDeclarations": rows({"declarations": EXPENSES, "open": [{"currency": "EUR", "pending": 88.76, "approved": 24.95}]}),
    "listMyTasks": rows([{"id": "tsk_1", "title": "Choose your desk in the new office", "description": None, "dueDate": day(9), "assigneeRole": "employee", "completedAt": None, "canComplete": True,
                          "checklistName": "New office", "checklistKind": "onboarding"}]),
    "listMyPayslips": rows(PAYSLIPS), "listMyAnnualStatements": rows([{"year": LOCAL.year - n, "employerId": "ent_nl", "employerName": "Fjord Studio B.V.", "kind": "annual"} for n in (1, 2)]),
    "listEmployees": rows(EMPLOYEES), "listShifts": team_shifts,
    "listMyEvaluations": rows([]), "listMyCoaching": rows([]),
}

APPS = {"weldmail": MAIL, "welddesk": DESK, "weldcalendar": CALENDAR, "weldpass": PASS, "weldchat": CHAT, "weldbooks": BOOKS, "weldhr": HR}
