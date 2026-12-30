#!/usr/bin/env python3
"""A stand-in WeldSuite server for App Store screenshots.

Serves one native app its API (`apps/mobile-shared/openapi/<app>.yaml`) with
the made-up company in `demo_data.py`, and a sign-in page that signs straight
in, so the real app shows full screens without an account or anybody's data.
It listens on localhost only. Every answer is checked against the contract:
one that doesn't fit is printed and exits 1 with --check.

    python3 server.py welddrive            # serve on 127.0.0.1:8787
    python3 server.py welddrive --check    # check the demo data and stop
"""
import argparse
import base64
import hashlib
import hmac
import json
import re
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, parse_qsl, quote, urlencode, urlsplit

import yaml

import demo_data
from dutch import dutch, untranslated

SHARED = Path(__file__).resolve().parents[3] / "apps/mobile-shared/openapi"
PORT = 8787
BASE = f"http://localhost:{PORT}"


class Contract:
    def __init__(self, app):
        self.doc = yaml.safe_load((SHARED / f"{app}.yaml").read_text())
        self.routes = []
        for path, methods in self.doc["paths"].items():
            pattern = re.compile("^" + re.sub(r"\{(\w+)\}", r"(?P<\1>[^/]+)", path) + "$")
            for method, op in methods.items():
                if isinstance(op, dict) and "responses" in op:
                    self.routes.append((method.upper(), pattern, path.count("{"), op))
        # `/agents/tools` before `/agents/{id}`.
        self.routes.sort(key=lambda r: r[2])

    def resolve(self, schema):
        while "$ref" in schema:
            node = self.doc
            for part in schema["$ref"].removeprefix("#/").split("/"):
                node = node[part]
            schema = node
        return schema

    def whole(self, schema):
        """The schema with its `allOf` parts put together."""
        schema = self.resolve(schema)
        if "allOf" not in schema:
            return schema
        merged = {"type": "object", "properties": {}, "required": [], "nullable": schema.get("nullable", False)}
        for part in map(self.whole, schema["allOf"]):
            merged["properties"].update(part.get("properties", {}))
            merged["required"] += part.get("required", [])
        return merged

    def find(self, method, path):
        for m, pattern, _, op in self.routes:
            match = pattern.match(path)
            if m == method and match:
                return op, match.groupdict()
        return None, {}

    def success(self, op):
        status = min(int(code) for code in op["responses"] if str(code).startswith("2"))
        response = self.resolve(op["responses"].get(str(status)) or op["responses"][status])
        return status, response.get("content", {}).get("application/json", {}).get("schema")

    def empty(self, schema):
        """The smallest value that fits: only required fields, empty lists, nulls."""
        schema = self.resolve(schema)
        if schema.get("nullable"):
            return None
        if "allOf" in schema:
            merged = {}
            for part in schema["allOf"]:
                merged.update(self.empty(part) or {})
            return merged
        kind = schema.get("type", "object")
        if kind == "object":
            properties = schema.get("properties", {})
            return {name: self.empty(properties[name]) for name in schema.get("required", [])}
        return {"array": [], "string": (schema.get("enum") or [""])[0], "boolean": False, "integer": 0, "number": 0}[kind]

    def problems(self, value, schema, at="$"):
        schema = self.whole(schema)
        if value is None:
            return [] if schema.get("nullable") else [f"{at}: null"]
        kind = schema.get("type")
        types = {"object": dict, "array": list, "string": str, "boolean": bool, "integer": int, "number": (int, float)}
        if kind and (not isinstance(value, types[kind]) or (kind in ("integer", "number") and isinstance(value, bool))):
            return [f"{at}: {type(value).__name__}, not {kind}"]
        if schema.get("enum") and value not in schema["enum"]:
            return [f"{at}: {value!r} isn't one of {schema['enum']}"]
        found = []
        if isinstance(value, list):
            for index, item in enumerate(value):
                found += self.problems(item, schema["items"], f"{at}[{index}]")
        elif isinstance(value, dict):
            properties = schema.get("properties")
            if properties:
                found += [f"{at}.{name}: missing" for name in schema.get("required", []) if name not in value]
                found += [f"{at}.{name}: not in the contract" for name in value if name not in properties]
                for name, item in value.items():
                    if name in properties:
                        found += self.problems(item, properties[name], f"{at}.{name}")
        return found


def answer(contract, app, op, path, query, lang="en"):
    """The demo data's answer for an operation, else an empty one."""
    status, schema = contract.success(op)
    if schema is None:
        return status, None
    make = demo_data.APPS[app].get(op["operationId"])
    if make is None:
        return status, contract.empty(schema)
    body = {"data": make(path, query)}
    if lang == "nl":
        body = dutch(body)
    properties = contract.resolve(schema).get("properties", {})
    if "pagination" in properties:
        total = len(body["data"])
        page = contract.empty(properties["pagination"])
        page.update(totalCount=total, hasMore=False)
        if "page" in page:
            page.update(page=1, pageSize=max(total, 1), totalPages=1)
        body["pagination"] = page
    return status, body


def token():
    claims = {"sub": demo_data.ME["id"], "name": demo_data.ME["name"], "email": demo_data.ME["email"], "exp": 4102444800}
    encode = lambda part: base64.urlsafe_b64encode(json.dumps(part).encode()).decode().rstrip("=")
    return f"{encode({'alg': 'none'})}.{encode(claims)}.demo"


def room_token():
    """A token for the local LiveKit server's development key."""
    claims = {"iss": "devkey", "sub": demo_data.ME["id"], "name": demo_data.ME["name"], "nbf": 0, "exp": 4102444800,
              "video": {"room": "demo", "roomJoin": True, "canPublish": True, "canSubscribe": True, "canPublishData": True}}
    encode = lambda raw: base64.urlsafe_b64encode(raw).decode().rstrip("=")
    text = f"{encode(json.dumps({'alg': 'HS256', 'typ': 'JWT'}).encode())}.{encode(json.dumps(claims).encode())}"
    return f"{text}.{encode(hmac.new(b'secret', text.encode(), hashlib.sha256).digest())}"


def handler(app, contract, lang):
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def reply(self, status, body=None, kind="application/json", headers=()):
            data = b"" if body is None else body if isinstance(body, bytes) else json.dumps(body).encode()
            self.send_response(status)
            for name, value in headers:
                self.send_header(name, value)
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def serve(self):
            url = urlsplit(self.path)
            query = {name: values[0] for name, values in parse_qs(url.query, keep_blank_values=True).items()}
            self.rfile.read(int(self.headers.get("Content-Length") or 0))
            if url.path == "/config.json":
                return self.reply(200, {
                    "backend": "rust",
                    "version": "demo",
                    "edition": "eu",
                    "unavailableFeatures": [],
                    "videoProvider": "livekit",
                    "videoUrl": "ws://localhost:7880",
                    "auth": {
                        "provider": "oidc", "issuer": BASE, "mobileClientId": "demo", "workspaceSource": "header",
                        "scopes": ["openid", "profile", "email", "offline_access"],
                    },
                })
            if url.path == "/.well-known/openid-configuration":
                return self.reply(200, {
                    "issuer": BASE,
                    "authorization_endpoint": f"{BASE}/authorize",
                    "token_endpoint": f"{BASE}/token",
                    "jwks_uri": f"{BASE}/jwks",
                    "response_types_supported": ["code"],
                    "subject_types_supported": ["public"],
                    "id_token_signing_alg_values_supported": ["RS256"],
                })
            if url.path == "/authorize":
                asked = dict(parse_qsl(url.query))
                back = f"{app}://sso-callback?" + urlencode({"code": "demo", "state": asked.get("state", "")}, quote_via=quote)
                if "Android" in self.headers.get("User-Agent", ""):
                    # Chrome opens an app from a page only after a tap.
                    page = f'<!doctype html><meta name="viewport" content="width=device-width"><title>Demo</title><a href="{back}" style="font:32px sans-serif">Sign me in</a>'
                    return self.reply(200, page.encode(), "text/html; charset=utf-8")
                return self.reply(302, headers=[("Location", back)])
            if url.path == "/token":
                # No id token: AppAuth takes one from an https issuer only, and the app reads the access token then.
                return self.reply(200, {"access_token": token(), "refresh_token": "demo", "token_type": "Bearer", "expires_in": 86400})
            if url.path == "/api/me/permissions":
                # Not in a contract: everything of the person's own, and the team's schedule.
                return self.reply(200, {"data": {"permissions": demo_data.PERMISSIONS, "denies": []}})
            if url.path == "/api/workspaces":
                return self.reply(200, {"data": [demo_data.WORKSPACE]})
            if app == "weldmeet" and self.command == "POST" and re.search(r"/meeting-sessions/([^/]+/join|start)$", url.path):
                return self.reply(200, {"data": {"sessionId": "ses_live", "status": "active", "authToken": room_token(), "participants": []}})
            op, path = contract.find(self.command, url.path)
            if op is None:
                print(f"NOT FOUND {self.command} {self.path}", flush=True)
                return self.reply(404, {"error": {"code": "NOT_FOUND", "message": "Not in the demo"}})
            status, body = answer(contract, app, op, path, query, lang)
            return self.reply(status, body)

        do_GET = do_POST = do_PATCH = do_PUT = do_DELETE = serve

        def log_message(self, *args):
            print(self.command, self.path, args[1] if len(args) > 1 else "", flush=True)

    return Handler


def check(contract, app):
    failed = False
    # Everything made up, also what the sample paths below don't reach.
    made_up = [value for module in (demo_data, demo_data.demo_more) for name, value in vars(module).items()
               if name.isupper() and isinstance(value, (dict, list))]
    for text in dict.fromkeys(untranslated(made_up)):
        print(f"no Dutch for {text!r}")
        failed = True
    known = {op["operationId"]: op for method, _, _, op in contract.routes}
    for name in demo_data.APPS[app]:
        if name not in known:
            print(f"{app}: {name} isn't in the contract")
            failed = True
            continue
        path = demo_data.SAMPLE_PATHS.get((app, name), {})
        _, schema = contract.success(known[name])
        for lang in ("en", "nl"):
            _, body = answer(contract, app, known[name], path, {}, lang)
            for text in untranslated(body) if lang == "en" else []:
                print(f"{app} {name} no Dutch for {text!r}")
                failed = True
            for problem in contract.problems(body, schema):
                print(f"{app} {name} {lang} {problem}")
                failed = True
    print(f"{app}: {'the demo data does not fit' if failed else 'ok'}")
    return failed


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("app", choices=sorted(demo_data.APPS))
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--lang", choices=["en", "nl"], default="en", help="the demo data's language")
    args = parser.parse_args()
    spec = Contract(args.app)
    if args.check:
        sys.exit(check(spec, args.app))
    print(f"{args.app} on {BASE}", flush=True)
    ThreadingHTTPServer(("127.0.0.1", PORT), handler(args.app, spec, args.lang)).serve_forever()
