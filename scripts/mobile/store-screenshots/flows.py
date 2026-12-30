#!/usr/bin/env python3
"""Writes the Maestro flow that takes one app's store pictures:

    python3 flows.py weldcrm android out.yaml

The steps name no English text, so one flow takes the pictures in every
language (`server.py --lang`).
"""
import json
import sys


def link(path):
    return [{"openLink": f"{{app}}://{path}"}, {"runFlow": {"when": {"visible": "Open(en)? in .*"}, "commands": [{"tapOn": "Open|Openen"}]}}]


def tap(id):
    return [{"tapOn": {"id": id}}]


def text(words):
    return [{"tapOn": words}]


BACK = [{"pressKey": "Back"}]
# Per app: what shows once its first screen has loaded, then the steps before
# each next picture. A dict is a step for one platform.
APPS = {
    "welddrive": ({"text": "Clients|Klanten"}, [link("folder/fld_harbor"), tap("tab-recent"), tap("tab-starred"), tap("tab-shared")]),
    "weldflow": ({"text": "Harbor Coffee website"}, [
        link("project/prj_web"), link("task/prj_web/tsk_128"), link("my-tasks"), link("time")]),
    "weldagent": ({"id": "tab-home"}, [
        link("chat/cnv_quarter"), link("chat/cnv_followup"), link("agents"), link("agent/agt_sales")]),
    "weldcrm": ({"text": "(Call Mila|Mila bellen).*"}, [
        link("companies"), link("company/cus_harbor"), link("deals"), link("deal/opp_harbor"), link("people"), link("sequences/seq_welcome")]),
    "weldmeet": ({"text": "(Design review|Ontwerpoverleg).*"}, [
        tap("tab-history"), tap("tab-people"), link("meeting/mtg_live"), link("meeting/mtg_h1")]),
    "weldmail": ({"id": "inbox-list"}, [
        tap("open-mailboxes"), tap("folder-inbox") + link("message/msg_harbor"), link("subscriptions")]),
    "welddesk": ({"text": "Mila Dekker.*"}, [link("conversation/cnv_1284"), link("conversation/cnv_1283"), link("inbox") + tap("filter-unassigned")]),
    "weldcalendar": ({"id": "agenda-list"}, [tap("tab-month"), link("event/evt_review"), link("calendars")]),
    "weldpass": ({"text": "Harbor Coffee website"}, [
        text("Harbor Coffee website"),
        {"android": BACK + tap("tab-vaults"), "ios": tap("tab-vaults")},
        tap("tab-generator"),
        {"android": tap("open-settings") + tap("password-health"), "ios": tap("open-account") + tap("open-settings") + tap("password-health")}]),
    "weldchat": ({"id": "tab-home"}, [tap("tab-activity"), tap("tab-calls"), link("channel/chn_harbor"), link("dm/dm_noah")]),
    "weldbooks": ({"id": "tab-invoices"}, [
        # The Android app has no deep links.
        tap("tab-invoices"),
        {"android": text("2026-0148"), "ios": link("invoice/inv_148")},
        {"android": BACK + tap("tab-expenses"), "ios": tap("tab-expenses")},
        {"android": tap("tab-more") + [{"scrollUntilVisible": {"element": {"id": "more-profit-loss"}}}] + tap("more-profit-loss"),
         "ios": link("reports/profit-loss")}]),
    "weldhr": ({"id": "tab-home"}, [
        tap("tab-schedule"), tap("tab-absence"), tap("tab-expenses"), tap("tab-announcements"), link("announcement/ann_office")]),
}
SETTLE = {"waitForAnimationToEnd": {"timeout": 8000}}


def wait(target, seconds=60):
    return {"extendedWaitUntil": {"visible": target, "timeout": seconds * 1000}}


def sign_in(app, platform):
    # Android keeps its state: run.sh installs the app afresh, and clearing
    # it here would forget the language run.sh sets.
    clear = {"clearState": True, "clearKeychain": True} if platform == "ios" else {}
    yield {"launchApp": {**clear, "permissions": {"all": "allow"}}}
    yield wait({"id": "sign-in"}, 120)
    yield {"tapOn": {"id": "sign-in"}}
    if platform == "ios":
        # iOS asks before it opens the sign-in page, which sends the app straight back.
        words = "Continue|Ga door|Doorgaan|Volgende"
        yield wait(words, 30)
        yield {"tapOn": words}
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
        yield {"tapOn": {"id": "ai-consent-agree"}}


def flow(app, platform):
    home, steps = APPS[app]
    yield from sign_in(app, platform)
    yield wait(home)
    yield SETTLE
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
