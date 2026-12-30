"""What every app's demo data starts from: the made-up company, its team, and times around now."""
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
