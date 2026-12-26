# Shared sources for the native apps

What `apps/ios` and `apps/android` are both built from:

| Path | What |
|---|---|
| `openapi/<module>.yaml` | The API contract per module, hand-written (OpenAPI 3.0). Both apps generate their clients from it at build time. |
| `strings/<source>/{en,nl}.json` | The apps' strings: `core` for the shared screens, one folder per app. Nested keys, `{name}` placeholders, `{ one, other }` plurals on `{count}`. |
| `tokens.json` | Design tokens taken from the web platform's theme: its light and dark palette, status colours, radii, spacing. |
| `brands.json` | The company logos WeldPass shows with a login: the sites each one belongs to and its shapes, on a white tile in its own colours. From [Simple Icons](https://simpleicons.org) (CC0), a few redrawn in their real colours. `letters` lists the companies whose logo isn't ours to use: their site's first letter gets their own colour. They ship with the apps, so no server learns which sites are in a vault. |
| `maestro/<app>/` | The apps' end-to-end flows, one set per app for both platforms ([`maestro/README.md`](maestro/README.md)). |
| `panel/contract.json` | WeldPanel's wire format for the apps' analytics clients (`WeldPanel` in `WeldCore` and in `:core`): what their validators accept and refuse, and the batches they send for one scenario. Both apps' unit tests and the collector's schema (`packages/domains/panel`) are tested against it, so change all three together. Not read by `pnpm mobile:generate`. |

After changing anything here, run from the repo root:

```bash
pnpm mobile:generate
```

It writes the string catalogs and Swift accessors (iOS), `strings.xml`
(Android), `Tokens.swift` and `Tokens.kt`, the logos of `brands.json` as images
for both, and copies the OpenAPI files into the Swift package targets. Commit what it writes; CI runs
`node scripts/mobile/generate.mjs --check` and fails when something is stale.

Every string needs `en` and `nl`; the generator refuses a key or a
placeholder that one locale lacks.

## The server is tested against the contract

Rust tests send every operation in `openapi/` through the server's router
and hold each answer against the file, as strictly as the generated clients
decode it: the success status (201 is not 200 to the Swift client), the
`{ data }` envelope, every `required` property, `null` only where the file
says `nullable`, the types, and enum values within the enum. A property the
file doesn't list is fine. An error must decode as the file's
`ErrorResponse`, a validation failure included.

A file is tested in its module's `tests/openapi_contract.rs`
(`openapi/weldpass.yaml` in `rust/modules/pass/tests/openapi_contract.rs`).
An operation another module serves is tested there, in
`tests/<app>_openapi_contract.rs` or `tests/openapi_contract_<app>.rs`
(WeldCRM's mail operations in `rust/modules/mail/tests/weldcrm_openapi_contract.rs`).
`openapi/core.yaml` is tested in `rust/bins/weldsuite/src/server.rs`
(`getRuntimeConfig`) and `rust/modules/core-team/tests/openapi_contract.rs`
(`listWorkspaces`).

The checker is `weldsuite_kit::openapi_contract` (feature
`openapi-contract`). It reads the YAML itself, a subset of YAML and of
OpenAPI 3.0, and refuses anything else (anchors, folded text, `oneOf`, an
unknown `format`) rather than skip it: extend it before using those. Its
`CHECKED_IN` list names where each file is tested, and its own tests fail
when a file here isn't listed or an operation isn't named in one of its test
files, so a new operation needs a test that sends it.

CI's Rust job runs them, and a change under `openapi/` starts it. The
WeldPass and workspace tests need the test databases
(`WELDSUITE_TEST_TENANT_URL`, `WELDSUITE_TEST_MASTER_URL`, see
`rust/README.md`) and skip without them. From `rust/`:

```bash
cargo test -p weldsuite-kit --features openapi-contract openapi_contract
cargo test -p weldsuite-pass --test openapi_contract
cargo test -p weldsuite-core-team --test openapi_contract
```

## Changing the contract

Apps already on phones keep reading the server's answers with the contract
they were built with:

- A new field in a response is safe. Don't mark a response object
  `additionalProperties: false`: the Swift client then throws on any key it
  doesn't know.
- A new value in a response enum is not. Both clients throw on a value they
  don't know, and the whole response fails (Android reads it as null only
  where the field is nullable). Ship the apps that know the value first, then
  raise `mobile.minVersions` in `/config.json` before the server sends it.
  The server serves it from `MOBILE_MIN_VERSIONS` (the Helm chart's
  `config.mobile.minVersions`; see `rust/README.md`).
- A field that becomes optional, or a type that changes, breaks both.
