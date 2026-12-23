---
title: WeldConnect
description: Automate work across WeldSuite and connected apps with workflows, triggers, steps and run history.
---

WeldConnect automates work across WeldSuite and the apps you connect. A workflow starts from a **trigger** (a record changes, a schedule fires, a feed has news, a webhook is called, another workflow finishes) and then runs its **steps** one after the other. {% .lead %}

{% figure src="/images/help/weldconnect-editor-overview.png" alt="WeldConnect workflow editor: a Lead created trigger, a task step, a Hot lead? condition with If true and If false branches, and the Test, Pause and Publish changes buttons" caption="A workflow in the editor: the trigger at the top, then its steps, with a condition that splits into If true and If false." /%}

{% quick-links %}

{% quick-link title="Create a workflow" icon="installation" href="/weldconnect/create-workflow" description="Build, test and publish your first workflow." /%}

{% quick-link title="Triggers" icon="presets" href="/weldconnect/triggers" description="Record events, schedules, feeds, webhooks and chained workflows." /%}

{% quick-link title="Logic steps" icon="plugins" href="/weldconnect/logic-steps" description="Conditions, loops, delays and approvals." /%}

{% quick-link title="Runs and history" icon="theming" href="/weldconnect/runs-and-history" description="Follow runs, fix failures and restore older versions." /%}

{% /quick-links %}

---

## What you can do

- **Workflows**: build automations in a visual editor, test them, then publish.
- **Triggers**: start a run when a record is created or changed, on a schedule, from an RSS or Atom feed, from a webhook call, or after another workflow finishes. See [Triggers](/weldconnect/triggers).
- **WeldSuite steps**: create companies, contacts, leads, deals and tasks, move deals, log activities, post to WeldChat, notify teammates, send email and call any API. See [WeldSuite steps](/weldconnect/weldsuite-steps).
- **Logic**: branch with conditions, repeat steps for each item in a list, wait, and pause for an approval. See [Logic steps](/weldconnect/logic-steps).
- **AI**: generate text or classify it inside a run, with a credit limit per run. See [AI steps](/weldconnect/ai-steps).
- **Apps**: post to Slack, write to Google Sheets, send from Gmail, create Google Calendar events and open GitHub issues. See [Connect apps](/weldconnect/connect-apps).
- **Runs**: every run is recorded with its status, input, output and errors. See [Runs and history](/weldconnect/runs-and-history).

The WeldConnect sidebar has **Overview**, **Workflows** and **Executions**, then **Templates**, **Variables** and **Webhooks**, and **Analytics**.

{% figure src="/images/help/weldconnect-workflows-list.png" alt="WeldConnect Workflows page listing active, paused and draft workflows with their trigger type and last change" caption="Workflows groups your workflows by status and shows what triggers each one." /%}

---

## A workflow acts as its owner

The person who created a workflow is its **owner**. Every run acts on the owner's behalf: a step can only do what the owner's role allows, and that is checked each time the step runs, not only when you publish.

- If the owner loses a permission (for example they can no longer create leads), steps that need it start failing with a clear message in the run.
- If the owner leaves the workspace, the workflow's WeldSuite steps and app steps stop working. To take a workflow over, open the row menu on **Workflows** and choose **Duplicate**: you become the owner of the copy, which starts as a draft. Publish the copy and delete the original.
- Steps that post to Slack, Google or GitHub use the **workspace's** connection to that app, not the owner's personal account. They still stop once the owner has left the workspace.

{% callout title="Tip" %}
Build workflows that the whole team relies on from an account that stays in the workspace and has the permissions those steps need. Ask an admin to check the role under [Team and permissions](/settings/team-and-permissions).
{% /callout %}

---

## Templates

Open **Templates** in the WeldConnect sidebar to start from a ready-made workflow instead of a blank one. The gallery has two groups:

- **Starter templates**: ready-made workflows for common jobs, such as following up on new leads, celebrating won deals in WeldChat, a weekly AI kickoff email, turning a supplier's required changes into tasks or alerting you when a workflow fails.
- **Your templates**: workflows your team saved with **Save as template** on a workflow's **Settings** page.

Each template shows whether it is ready to use or how many fields you still need to fill in, and which app connections it needs (for example Slack or Google Sheets). **Use template** creates a draft workflow and opens it in the editor; fill in the steps marked as needing setup, then publish it as described in [Create a workflow](/weldconnect/create-workflow).

---

## Connected apps

Workflows use the apps your workspace connects in **Settings** → **Integrations**: Slack, Gmail, Google Sheets, Google Calendar and GitHub for app steps, and the connectors (Shopify, WooCommerce, Moneybird, Picqer, Odoo) that import data into WeldSuite. Connections belong to the workspace, not to WeldConnect. See [Integrations](/settings/integrations) and [App steps](/weldconnect/connect-apps).

---

## Next steps

- [Create a workflow](/weldconnect/create-workflow)
- [App steps: Slack, Google and GitHub](/weldconnect/connect-apps)
- [WeldCRM overview](/weldcrm), a common source of record events
