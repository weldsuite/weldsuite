# WeldCoach

A client list for personal trainers, built as a WeldApp on top of WeldCRM
people. A trainer sees every client with their plan and payment status, works
through who has not paid, records check-ins (weight, body fat, waist) and keeps
notes, and the client stays one WeldCRM person the rest of the workspace can
use.

| Screen | What it shows |
|---|---|
| Clients (`/`) | Everyone, unpaid first; search and filter by status, plan and limitation |
| Client (`/clients/:id`) | Overview (health, plan, payment), Progress (check-ins and a weight chart), Payments, Notes |
| New or edit client (`/clients/new`, `/clients/:id/edit`) | Contact details, plan, health data consent, health details |
| Unpaid (`/unpaid`) | The clients to chase after a billing check, with call, text, email and Mark as paid |
| Plans (`/plans`) | The plans the trainer sells; picking one on a client fills in its price |

## Where the data lives

- **The client** is a WeldCRM person (`/v1/people`). Everything WeldCoach adds
  is a person custom field in the group *WeldCoach*:
  [`setup/custom-fields.json`](setup/custom-fields.json) lists them (height,
  weight, limitations, plan, plan price and start, payment status, last
  payment, next billing date, Square customer id, team app member id, health
  data consent).
- **Payments and notes** are activities on the person (`/v1/activities`,
  filtered with `personId`). A payment is a completed note tagged `payment`
  with the amount in its custom fields.
- **Check-ins and plans** are app storage collections (`measurements`, `plans`).
  The units setting is the `settings` key (`{ "units": "metric" | "us" }`) and
  the last billing check the `billing:last-check` key
  (`{ "ranOn": "YYYY-MM-DD", "flagged": 3 }`).

Health details stay read-only until the client's health data consent date is
filled in.

## Setting up a workspace

1. Create the custom fields once. An admin can add them under
   Settings → Custom fields (entity *People*), or post each entry of
   `setup/custom-fields.json` to `/api/custom-fields` as a member with
   `settings:manage`. The app shows which fields are missing.
2. Deploy and install the app (below). It asks for `people:read`,
   `people:write`, `activities:read` and `activities:write`.
3. Add the plans you sell under Plans.

## Running and deploying

See [the hosted apps README](../README.md) for `weld login`, `weld app dev` and
`weld app deploy`. In this folder:

```bash
pnpm dev          # Vite on its own; use `weld app dev` to see it inside the platform
pnpm test         # billing rules, initials
pnpm build        # type-check, then build to dist/
```

Bump `version` in `weldapp.json` (and `package.json`) before deploying a
change.

## Not in the app yet

Square is not connected: the Square customer id field and the
`billing:last-check` key are where a Square sync and the billing check on the
1st and 15th would write, but nothing runs them yet, so payments are marked by
hand. Check-ins marked as coming from the team app are shown, but no team app
sends them yet.
