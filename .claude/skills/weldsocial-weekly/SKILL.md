---
name: weldsocial-weekly
description: >-
  Weekly WeldSuite social content routine for Cursor Automations / cloud agents.
  Plans next week's posts, generates base creatives with Higgsfield MCP, stamps
  brand chrome via scripts/social/brand_overlay.py, hosts assets, and submits
  WeldSocial posts for human approval with scheduledAt set as the planned
  time. WeldSocial only plans posts, it never sends them. Use for the Monday
  social automation or Buffer → WeldSocial migration.
---

# WeldSocial weekly approval queue

Twin of `.cursor/automations/weldsocial-weekly-prompt.md`.

## Goal

Submit next week's posts for **human approval** with an intended `scheduledAt`.
A human approves in `/social/approvals`, which marks the post approved. WeldSocial
plans posts; it does not send them to the networks.

## Forbidden tools

- `approve_social_approval` (humans approve in the UI)
- **Any Buffer tool / API / CLI**

## Required MCP tools

| Tool | Use |
|------|-----|
| Higgsfield generate tools | Base stills/Reels |
| `search_social_accounts` | Live channel IDs |
| `search_social_posts` / `search_social_approvals` | Idempotency |
| `create_social_media` | Register hosted URLs |
| `create_social_post` | `status: pending_approval` + `scheduledAt` + timezone |
| `create_social_approval` | Open the Approvals queue item |

## Flow

1. Higgsfield → `brand_overlay.py` → host → `create_social_media`
2. `create_social_post` (`pending_approval`, `scheduledAt`, accounts, media)
3. `create_social_approval` `{ postId }`
4. Stop. A human approves in the UI.

## Buffer coexistence

Additive only. Never touch Buffer. Avoid colliding channel+time slots.

## Done criteria

Table: title | post id | approval id | platform | scheduledAt | media source.
Confirm zero approve/Buffer calls. Point humans at `/social/approvals`.
