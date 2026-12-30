#!/usr/bin/env python3
"""Writes the Maestro flow that takes one app's store pictures:

    python3 flows.py weldcrm android out.yaml

The steps name no English text, so one flow takes the pictures in every
language (`server.py --lang`).
"""
import json
import sys


OPEN_IN = "Open(en)? in .*"


def link(path, shows=None):
    """Opens a deep link; `shows` is what is only on the screen it opens."""
    steps = [{"openLink": f"{{app}}://{path}"}]
    ask = {"runFlow": {"when": {"visible": OPEN_IN}, "commands": [{"tapOn": "Open|Openen"}]}}
    if not shows:
        return steps + [ask]
    # iOS asks first, sometimes after a while.
    return steps + [wait(f"{OPEN_IN}|{shows}", 30, optional=True), ask, wait(shows, 30, optional=True)]


def tap(id):
    return [{"tapOn": {"id": id}}]


def text(words):
    return [{"tapOn": words}]


def wait(target, seconds=120, **extra):
    return {"extendedWaitUntil": {"visible": target, "timeout": seconds * 1000, **extra}}


def tab(id, words):
    """A tab; on iOS its button has a name but no identifier."""
    return {"android": tap(f"tab-{id}"), "ios": text(words)}


def on(android, ios):
    return {"android": android, "ios": ios}



# WeldChat on iOS scrolls to the newest message after a while, see run.sh.
def settled(steps):
    return on(steps, steps + [wait("Nothing says this", 8, optional=True)])


BACK = [{"pressKey": "Back"}]
# Per app: what shows once its first screen has loaded, then the steps before
# each next picture.
APPS = {
    "welddrive": ("Clients|Klanten", [
        link("folder/fld_harbor", "Budget.xlsx|Begroting.xlsx"), tab("recent", "Recent"), tab("starred", "Starred|Met ster"), tab("shared", "Shared|Gedeeld")]),
    "weldflow": ("Harbor Coffee website", [
        link("project/prj_web", "New website and.*|Nieuwe website en.*"), link("task/prj_web/tsk_128", "Subtasks|Subtaken"),
        link("my-tasks", "Search tasks|Zoek taken"), link("time", "This week|Deze week")]),
    "weldagent": ("Recent chats|Recente chats", [
        link("chat/cnv_quarter", "Won per month|Gewonnen per maand"), link("chat/cnv_followup", "Asked for a call|Vroeg om een telefoontje"),
        link("agents", "Drafts answers.*|Stelt antwoorden.*"), link("agent/agt_sales", "Instructions|Instructies")]),
    "weldcrm": ("(Call Mila|Mila bellen).*", [
        link("companies", "hello@noordarchitects.example"), link("company/cus_harbor", "Mobile|Mobiel"), link("deals", "Booking site|Boekingssite"),
        link("deal/opp_harbor", "Closing date|Verwachte sluitdatum"), link("people", "Jonas Holm"), link("sequences/seq_welcome", "Three friendly.*|Drie vriendelijke.*")]),
    "weldmeet": ("(Design review|Ontwerpoverleg).*", [
        link("history", "Harbor Coffee: (first designs|eerste ontwerpen)"), tab("people", "People|Personen"),
        link("meeting/mtg_live", "abc-defg-hij"), # The iOS app opens a meeting only from a list.
        on(link("meeting/mtg_h1"), link("history", "Budget Lumen.*|Begroting Lumen.*") + link("meeting/mtg_h1", "Mila (and the|en het) team.*"))]),
    "weldmail": ({"id": "inbox-list"}, [
        tap("open-mailboxes"), tap("folder-inbox") + link("message/msg_harbor", "Reply|Beantwoorden"), link("subscriptions", "Harbour Market|Havenmarkt")]),
    "welddesk": ("Mila Dekker.*", [
        link("conversation/cnv_1284", "Our meeting is.*|Ons overleg is.*"),
        # The iOS app opens a conversation only from the inbox.
        on(link("conversation/cnv_1283"), link("inbox", "Olga Novak.*") + link("conversation/cnv_1283", "Hello Finn.*|Hallo Finn.*")),
        link("inbox", "Olga Novak.*") + tap("filter-unassigned")]),
    "weldcalendar": ("(Design review|Ontwerpoverleg).*", [
        on(tap("tab-month"), text("List|Lijst")), link("event/evt_review", "Lina Berg"), on(link("calendars"), link("month"))]),
    "weldpass": ("Harbor Coffee website.*", [
        text("Harbor Coffee website.*"), on(BACK + tap("tab-vaults"), text("Vaults|Kluizen")), tab("generator", "Generator"),
        on(tap("open-settings") + tap("password-health"), tap("open-account") + text("Settings|Instellingen") + tap("password-health"))]),
    "weldchat": ("harbor-coffee.*", [
        tab("activity", "Activity.*|Activiteit.*"), tab("calls", "Calls|Gesprekken"),
        settled(link("channel/chn_harbor", "Just did.*|Net gedaan.*")),
        settled(link("dm/dm_noah", "Already on it.*|Ben er al.*"))]),
    "weldbooks": ("(You have enough|Je hebt genoeg).*", [
        # The Android app has no deep links.
        on(tap("tab-invoices"), link("invoices", "2026-0147")),
        on(text("2026-0148"), link("invoice/inv_148", "finance@harbor.example")),
        on(BACK + tap("tab-expenses"), link("expenses", "INK-91")),
        on(tap("tab-more") + [{"scrollUntilVisible": {"element": {"id": "more-profit-loss"}}}] + tap("more-profit-loss"),
           link("reports/profit-loss", "This year|Dit jaar"))]),
    "weldhr": ("Emma Jansen", [
        on(tap("tab-schedule"), link("schedule", "Week .*")), on(tap("tab-absence"), link("absence", "Report sick|Ziek melden")),
        on(tap("tab-expenses"), link("expenses", "Train to.*|Trein naar.*")),
        on(tap("tab-announcements"), link("announcements", "Join the.*|Doe mee.*")), link("announcement/ann_office", "By Sara.*|Door Sara.*")]),
}
SETTLE = {"waitForAnimationToEnd": {"timeout": 8000}}


def sign_in(app, platform):
    # Android keeps its state: run.sh installs the app afresh, and clearing
    # it here would forget the language run.sh sets.
    clear = {"clearState": True, "clearKeychain": True} if platform == "ios" else {}
    yield {"launchApp": {**clear, "permissions": {"all": "allow"}}}
    if platform == "ios":
        # A slow start can be too early for the demo server.
        retry = "Try again|Probeer het opnieuw|Opnieuw proberen"
        yield wait(f"{retry}|.*(Sign in|Inloggen|Aanmelden).*", optional=True)
        yield {"runFlow": {"when": {"visible": retry}, "commands": [{"tapOn": retry}]}}
    yield wait({"id": "sign-in"})
    yield {"tapOn": {"id": "sign-in"}}
    if platform == "ios":
        # iOS asks before it opens the sign-in page, which sends the app straight back.
        words = "Continue|Ga door|Doorgaan|Volgende"
        yield wait(words, 30)
        yield {"tapOn": words}
        if app == "weldpass":
            # run.sh made its lock open without a question.
            yield wait({"id": "unlock"})
            yield {"tapOn": {"id": "unlock"}}
    else:
        for words in ("Use without an account", "No thanks"):
            yield {"runFlow": {"when": {"visible": words}, "commands": [{"tapOn": words}]}}
        yield wait("Sign me in")
        yield {"tapOn": "Sign me in"}
        if app == "weldpass":
            # The phone's own lock screen, with the PIN run.sh sets.
            yield SETTLE
            yield {"runFlow": {"when": {"visible": {"id": "unlock"}}, "commands": [{"tapOn": {"id": "unlock"}}, SETTLE]}}
            yield {"inputText": "1111"}
            yield {"pressKey": "Enter"}
    if app == "weldagent":
        yield wait({"id": "ai-consent-agree"})
        yield SETTLE
        yield {"tapOn": {"id": "ai-consent-agree"}}


def flow(app, platform):
    home, steps = APPS[app]
    yield from sign_in(app, platform)
    if platform == "ios":
        # Maestro sometimes keeps looking at the closed sign-in page.
        yield wait(home, 60, optional=True)
        yield {"runFlow": {"when": {"notVisible": home}, "commands": [{"launchApp": {"stopApp": False}}]}}
    yield wait(home)
    yield SETTLE
    if platform == "ios":
        yield {"runFlow": {"when": {"visible": "Don.t Allow"}, "commands": [{"tapOn": "Allow"}, SETTLE]}}
    yield {"takeScreenshot": "01"}
    for number, step in enumerate(steps, 2):
        yield from step[platform] if isinstance(step, dict) else step
        yield SETTLE
        yield {"takeScreenshot": f"{number:02}"}


if __name__ == "__main__":
    app, platform, path = sys.argv[1:]
    # JSON is YAML too.
    commands = json.dumps(list(flow(app, platform)), indent=1, ensure_ascii=False).replace("{app}", app)
    with open(path, "w") as file:
        file.write(json.dumps({"appId": f"com.weldsuite.{app}"}) + "\n---\n" + commands + "\n")
