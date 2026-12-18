# Exponential CLI

CLI tool to interact with the [Exponential](https://www.exponential.im) productivity app. Pull actions, projects, and workspaces from your Exponential account for use with LLMs and automation.

**[CLI overview](https://www.exponential.im/features/integrations/cli)** · **[Full command reference](https://www.exponential.im/docs/developers/cli)** · **[API tokens](https://www.exponential.im/docs/developers/api-tokens)** · **[External agents](https://www.exponential.im/docs/developers/external-agents)**

Built on the [Exponential SDK](https://github.com/exponential-im/exponential-sdk). For Claude, Cursor or Codex, see the [MCP server](https://github.com/exponential-im/exponential-mcp).

## Installation

```bash
npm install -g exponential-cli
```

Or run directly with npx:

```bash
npx exponential-cli --help
```

## Quick Start

### 1. Generate an API Token

1. Log into Exponential
2. Open `/settings/api-keys` (for example https://www.exponential.im/settings/api-keys)
3. Create a new API key. Choose the type **JWT Token**, not **Hex Key**. The page selects Hex Key first
4. Copy the token. A JWT has three parts separated by dots and starts with `eyJ`

### 2. Configure the CLI

```bash
exponential auth login --api-url https://www.exponential.im
```

The CLI says which token to use, then asks for it. What you type is hidden, so the
token stays out of your shell history. You can also pipe the token in
(`pbpaste | exponential auth login --api-url …`) or give it with `--token <token>`.

Login checks the shape of the token before it saves anything. It accepts a JWT or an
external-agent key (`exp_agent_...`). It refuses anything else (for example a hex key),
says what it expected, and keeps the saved config as it was.

An external-agent key works the same way as a JWT. The CLI stores the token as-is
and leaves expiry to the server.

When a token expires, each command fails with `Error [UNAUTHORIZED]`. The message
gives the login command for your API URL, the page to get a new JWT from, and what
a JWT looks like.

#### Or: credentials from the environment

Agent software that shells out to the CLI can skip the config file:

```bash
export EXPONENTIAL_TOKEN=exp_agent_...                  # or a personal JWT
export EXPONENTIAL_API_URL=https://www.exponential.im   # only needed when nothing is saved
exponential actions list                                # runs as the agent
```

`EXPONENTIAL_TOKEN` wins over the saved token for as long as it is set, and `auth whoami` /
`auth status` say which one is in use. `EXPONENTIAL_API_URL` is read only together with
`EXPONENTIAL_TOKEN`, so a shell that sets it for the MCP server never re-points a logged-in CLI.

### 3. Verify Authentication

```bash
exponential auth whoami
```

## Commands

### Authentication

```bash
# Login: asks for a personal JWT (from <url>/settings/api-keys, type "JWT Token") with hidden input
exponential auth login --api-url <url>

# ...or give the token: a personal JWT (eyJ...) or an external-agent key (exp_agent_...)
exponential auth login --token <jwt-or-agent-key> --api-url <url>

# ...or set EXPONENTIAL_TOKEN (and EXPONENTIAL_API_URL) instead of logging in

# Who the token signs in as: name, user id, and whether it is an external agent (and its owner)
exponential auth whoami
exponential auth whoami --json

# Where the credentials live (offline; shows the token prefix)
exponential auth status

# Logout
exponential auth logout
```

### Actions

```bash
# List all active actions
exponential actions list

# List actions for a specific project
exponential actions list --project <project-id>

# List actions with a specific kanban status
exponential actions list --status IN_PROGRESS

# Create an action
exponential actions create -n "Task name" -d "Description" -p <project-id> --priority "1st Priority"

# Update an action
exponential actions update --id <action-id> --kanban DONE
exponential actions update --id <action-id> -n "New name" --priority "2nd Priority" --due 2026-03-15

# Set the do-date (when you plan to work on it). This is what `today` partitions on,
# and it takes precedence over --due.
exponential actions update --id <action-id> --scheduled-start 2026-08-05T09:00
exponential actions update --id <action-id> --scheduled-start null   # clear it

# Assign people (user id or email; repeat the flag or comma-separate).
# On create the assignees land with the action. On update --assignee is additive:
# existing assignees stay. --unassign removes; --clear-assignees removes everyone,
# and runs first, so --clear-assignees --assignee <x> leaves exactly <x>.
exponential actions create -n "Follow up" -p <project-id> --assignee ada@example.com
exponential actions update --id <action-id> --assignee <user-id> --assignee bob@example.com
exponential actions update --id <action-id> --unassign bob@example.com
exponential actions update --id <action-id> --clear-assignees

# What's actually on your plate: overdue + today + inbox
exponential actions today

# Just the actions whose dueDate is today (excludes overdue — see note below)
exponential actions today --due-only

# Get actions in a date range
exponential actions range --start 2024-01-01 --end 2024-01-31

# Get kanban board view
exponential actions kanban --project <project-id>
```

#### Triaging an overdue pile

A large overdue count is usually not a large number of missed commitments — it's
a few bulk writes (a generated project plan, an import) that stamped every row
with one identical timestamp. `actions overdue` separates the two:

```bash
exponential actions overdue
```

```
Overdue: 43

21 of these were bulk-created — stamped with one identical timestamp,
so almost certainly never individually due.

  17 actions stamped 2026-07-25T08:29:55.483Z (10d overdue)
    Projects: Entity Money Map, Net Worth Baseline, Tax Reserve System, …
    Amnesty: exponential actions defer --ids cmqcgvtlh…,cmqcgvtnn…,…

19 individually dated — real debt, oldest first.
   12d  Send out the job description for the data engineering role [Hiring]
```

Then pick a disposition:

```bash
# Amnesty: clear the dates, back to the project backlog untimed.
# For work that was never really due on the date it carries.
exponential actions defer --ids id1,id2,id3

# Reschedule: still due, just later.
exponential actions reschedule --ids id1,id2 --to today
exponential actions reschedule --ids id1,id2 --to 2026-08-10
```

> **Note on `actions today`:** as of v1.9.0 this returns the same
> overdue/today/inbox partition the `/today` page renders, rather than a
> due-date-only list. The old behaviour silently omitted the overdue pile — it
> would report 6 actions while 43 sat overdue. Pass `--due-only` for the
> previous output shape.

### Goals and OKRs

Objectives are goals; they carry **integer** ids. Their key results carry CUIDs
and live under `goals kr`.

```bash
# List a workspace's objectives, or the annual → quarterly cascade
exponential goals list --workspace clear --period Q3-2026
exponential goals list --workspace clear --tree
exponential goals list --all-workspaces       # "what am I neglecting" is cross-workspace
exponential goals list --project <cuid>       # objectives (yours) linked to a project

exponential goals get 46
exponential goals create --workspace clear --title "Ship the CLI" --period Q3-2026

# Close a quarter. set-status/close write ONLY the status column.
exponential goals close --id 46                       # → completed
exponential goals set-status --id 46 --status on-hold

# Everything else is a partial update: fields you don't pass are left alone,
# and "none" is how you clear one.
exponential goals update --id 46 --title "Ship the CLI, properly"
exponential goals update --id 46 --workspace none     # make it personal
exponential goals reparent --id 47 --parent 46        # or --parent none
exponential goals delete --id 46                      # refuses if it has key results

exponential goals periods
exponential goals stats --workspace clear --period Q3-2026

# The quarter at a glance: objectives with their key results nested
exponential okrs list --workspace clear
```

Key results:

```bash
exponential goals kr list --goal 46
exponential goals kr list --workspace clear --status at-risk
exponential goals kr create --goal 46 --title "Weekly active agents" --target 500 --unit count
exponential goals kr checkin --id <cuid> --value 120 --note "post-launch bump"
exponential goals kr update --id <cuid> --target 600
exponential goals kr link --id <cuid> --feature <feature-cuid>   # or --project <cuid>
exponential goals kr unlink --id <cuid> --project <cuid>
exponential goals kr delete --id <cuid>
```

### Meetings and meeting notes

```bash
# List meetings you can see (owned, attended, or shared via project/workspace)
exponential meetings list
exponential meetings list --workspace clear --mine
exponential meetings list --archived

# One meeting: details, participants, summary and notes
exponential meetings get <cuid>
exponential meetings get <cuid> --transcript   # also print the raw transcript

# Create a meeting manually (a transcript is required by the API)
exponential meetings create -t "Weekly sync" --transcript-file ./sync.txt --notes "Decisions: ..."
cat transcript.txt | exponential meetings create -t "Standup" --transcript-file - --date 2026-08-25T14:00

# Update — only the fields you pass are written
exponential meetings update --id <cuid> -t "Renamed" --summary "Recap ..."

# Permanently delete meetings you own. More than one id requires --force; ids that
# aren't yours are skipped and reported (and the exit code is non-zero).
exponential meetings delete <cuid>
exponential meetings delete --force <cuid> <cuid> <cuid>
# DANGER: deletes every meeting the filter matches — permanently. Filter deliberately.
exponential meetings list --mine --archived | jq -r '.meetings[] | select(.archivedAt != null) | .id' | exponential meetings delete --force --ids-file -

# Meeting notes: read raw Markdown (safe to redirect), replace, or append a block
exponential meetings notes get <cuid> > notes.md   # --json for a {id, notes} envelope
exponential meetings notes set <cuid> --file notes.md          # or inline, or --file - for stdin
exponential meetings notes append <cuid> "Follow-up: ship it"  # separated by a blank line
```

### Ceremonies and occurrences

Ceremonies are a workspace's recurring meetings (Settings → Ceremonies). Each
scheduled instance is an **occurrence**: the page at
`/w/<slug>/ceremonies/<ceremonyId>/<occurrenceId>`. Anywhere a command takes a
ceremony or occurrence you can paste that URL. The URL carries its own workspace,
so you don't need `--workspace`.

```bash
# Definitions
exponential ceremonies list --workspace clear            # --include-inactive for retired ones
exponential ceremonies get leadership-weekly --workspace clear   # id, slug or URL
exponential ceremonies templates

# Occurrences: 14 days either side of now by default
exponential ceremonies occurrences list --workspace clear --ceremony leadership-weekly
exponential ceremonies occurrences list --workspace clear --from 2026-09-01 --to 2026-10-31

# One meeting instance: agenda, recordings, and (opt-in) notes, decisions, async updates
exponential ceremonies occurrences get https://www.exponential.im/w/<workspace>/ceremonies/<cid>/<oid> \
  --notes --decisions --updates

# Async standup updates
exponential ceremonies occurrences updates <occurrence>             # everyone's
exponential ceremonies occurrences my-update <occurrence> --draft   # draft yours from your activity
exponential ceremonies occurrences my-update <occurrence> --answer "today=Review PRs" --submit

# Agenda (owner, or workspace owner/admin, for generate/skip)
exponential ceremonies occurrences generate-agenda <occurrence> --circulate   # notifies and posts to Matrix, again each run
exponential ceremonies occurrences agenda add <occurrence> --section <key> --title "Pricing"
exponential ceremonies occurrences agenda resolve <occurrence> <itemId>   # --reopen to undo
exponential ceremonies occurrences skip <occurrence> --reason "Nothing to discuss"   # a booked one-off: cancels it for every attendee, no undo
exponential ceremonies occurrences attach <occurrence> --meeting <meeting-cuid>

# Off the cadence: add a meeting at another time, or move one that hasn't happened
exponential ceremonies occurrences add --ceremony leadership-weekly --at 2026-11-04T10:00
exponential ceremonies occurrences move <occurrence> --to 2026-11-05T10:00

# A project's Meetings timeline (one-offs included)
exponential ceremonies occurrences list --project <project-cuid>

# Which ceremony meets in a video room, and the occurrence on now
exponential ceremonies match-url https://talk.example.com/rooms/standup

# Create / edit definitions. update only changes the flags you pass.
exponential ceremonies create --template daily-standup --timezone Europe/Madrid --starts-on 2026-10-05 \
  --participant <userId> --participant <userId>
# Careful: --cadence, --timezone, --starts-on and --duration delete future PLANNED occurrences with no
# booking or recording (agenda, notes link and async updates included) and recreate them with new ids.
exponential ceremonies update leadership-weekly --duration 45
exponential ceremonies update leadership-weekly --meeting-url https://talk.example.com/rooms/lw --auto-extract-outputs
exponential ceremonies update leadership-weekly --inactive
exponential ceremonies import ceremonies.json --timezone Europe/Madrid   # upsert by slug
exponential ceremonies backfill            # dry run; --apply attaches recordings by alias
```

### Decisions and open questions

The workspace Decision Log. **An open question is a decision with `--status OPEN`** —
there is no separate model, and that is exactly what a meeting's "Open questions"
panel shows.

```bash
# The log, and the open questions in it
exponential decisions list --workspace clear
exponential decisions list --workspace clear --status OPEN
exponential decisions list --workspace clear --product clear --search "retention"
exponential decisions list --workspace clear --number 3 --limit 20   # D-0003; cap the page

# Everything logged from one meeting — both panels (drafts too, if you can edit it)
exponential decisions list --meeting <meeting-cuid>

# Everything logged in one ceremony occurrence
exponential decisions list --workspace clear --occurrence <occurrence-cuid>

# One decision in full: body, evidence, deciders, chain, links, Pillars and labels.
# Anything that takes a decision accepts its D-number or its id.
exponential decisions get D-0006
exponential decisions get <cuid>

# Log a decision from a meeting. Markdown bodies come from a file or stdin.
# --title is the outcome in six words or fewer: the row text in every decision
# list, with the statement under it. Optional; longer titles warn but save.
exponential decisions create -t "Importer ships behind a flag" \
  -s "Ship the importer behind a flag" \
  --status ACCEPTED --source AGENT --meeting <meeting-cuid> \
  --body-file ./decision.md \
  --decider "Ada Lovelace <ada@example.com>" --decider "Grace Hopper"

# Log an open question from the same meeting
exponential decisions create -s "Do we backfill historical rows?" \
  --status OPEN --meeting <meeting-cuid>

# Log an open question on a feature: created and linked in one call
exponential decisions create -s "Which store backs the cache?" \
  --status OPEN --feature <feature-cuid> --body-file ./options.md --json

# Bulk: a JSON array of decisions in one call — the flags become its defaults.
# This is the path for filing everything that came out of one meeting.
exponential decisions create --from-file ./decisions.json --meeting <meeting-cuid> --source AGENT
jq '.decisions' notes.json | exponential decisions create --from-file - --meeting <meeting-cuid>

# Answer an open question; supersede or deprecate a decision (`set-status` is an alias)
exponential decisions status D-0006 --status ACCEPTED
exponential decisions status D-0006 --status SUPERSEDED --superseded-by <cuid>

# Retitle a decision, or clear its title so it reads by its statement again
exponential decisions update D-0006 --title "Text place beats Dataminr location"
exponential decisions update D-0006 --title null

# Record what implements it (unlink takes the LINK id, from `decisions get`).
# --scope links one of a feature's scopes (V1, V2, ...): the decision shows on
# the feature page with the scope's version, and groups under it on a Pillar page.
exponential decisions link D-0006 --ticket <ticket-cuid>
exponential decisions link D-0006 --scope <scope-cuid>
exponential decisions create -s "Geolocate from the text" --scope <scope-cuid>
exponential decisions unlink --link <link-cuid>

# Let the server propose decisions from a meeting, then review them
exponential decisions draft extract --meeting <meeting-cuid>
exponential decisions draft confirm <cuid>
exponential decisions draft reject <cuid>

# Confirm a draft and accept it in one command, as the signed-in person.
# Agent keys can't confirm. Works on already-confirmed decisions too.
# A draft's D-number can't be looked up until it's confirmed, so pass its id.
exponential decisions confirm <cuid> --status ACCEPTED

# Discuss a decision: one flat thread. --decision takes an id or a D-number
# (a draft: its id). More under "Comments and @mentions".
exponential decisions comment list   --decision D-0006
exponential decisions comment add    --decision D-0006 -m "Agreed, with one caveat"
exponential decisions comment update --comment-id <comment-cuid> -m "Edited"
exponential decisions comment rm     --comment-id <comment-cuid>
```

`--from-file` takes a JSON array (or `{"decisions": [...]}`), each entry a create
input — `statement` is the only required field:

```json
[
  {
    "title": "Importer ships behind a flag",
    "statement": "Ship the importer behind a flag",
    "body": "## Context\n...\n## Consequences\n...",
    "status": "ACCEPTED",
    "deciders": ["Ada Lovelace <ada@example.com>"],
    "evidence": [{ "turnIndex": 41, "speaker": "Ada", "text": "Behind a flag then." }]
  },
  { "statement": "Do we backfill historical rows?", "status": "OPEN" }
]
```

Entries are written one at a time so a failure names the entry that failed; the
exit code is non-zero unless every entry landed.

Scope flags on the command (`--meeting`, `--workspace`, `--product`, `--source`,
`--status`, `--decided-at`, `--decider`, ...) apply to every entry that doesn't
set its own. `--title`, `--body`, `--body-file` and `--evidence-file` are
per-decision content rather than shared scope, so they are refused alongside
`--from-file` — put `title`, `body` and `evidence` on the entries. An entry carrying a field this format
doesn't know (a typo'd `"decider"`, say) is rejected rather than filed without
it.

**Evidence is checked.** Turns are quotes from the meeting's transcript: the
`turnIndex` must resolve and the words must be that turn's (compared loosely for
case, punctuation and whitespace). Quotes that don't match are dropped by the
server without complaint, and `speaker`/`startTime` are replaced with the
transcript's own values — so evidence always needs `--meeting`, and the CLI
refuses it without one rather than letting the server reject the whole call.

Statuses: `OPEN` (an open question) · `PROPOSED` · `ACCEPTED` · `SUPERSEDED` ·
`DEPRECATED`. The last two are reached with `decisions status`, never at creation.

#### Pillars and labels

A decision is filed under Pillars and carries labels. Each flag takes a name
(case-insensitive), a slug or an id, resolved within the decision's workspace;
a name that matches nothing, or more than one tag, is an error and nothing is
written. A Pillar passed as `--label` (or the reverse) is refused too.

```bash
# The log, filtered: a decision carrying ANY of the given Pillars or labels.
# Each row shows its Pillars and labels; --json rows carry `tags`.
exponential decisions list --workspace clear --pillar "Data Quality"
exponential decisions list --workspace clear --pillar data-quality --label infra --label urgent

# `get` shows them (and --json adds `tags`)
exponential decisions get D-0006

# File under a Pillar, take one off, add and remove labels
exponential decisions update D-0006 --add-pillar "Data Quality"
exponential decisions update D-0006 --remove-pillar "Data Quality" --remove-label urgent

# Replace all Pillars (labels untouched), or all labels (Pillars untouched)
exponential decisions update D-0006 --clear-pillars --add-pillar Platform
exponential decisions update D-0006 --clear-labels --add-label infra

# Tag at creation (applied right after the create; works with --from-file too)
exponential decisions create -s "Dedupe on ingest" --pillar "Data Quality" --label infra
```

The server only replaces a decision's whole tag set, so `--add-*` and
`--remove-*` read the current set first and write the result back; with nothing
to change, nothing is written. Clears run first, then removes, then adds.
Creating or promoting a Pillar needs a workspace admin, in the app.

### Projects

```bash
# List all projects
exponential projects list

# List projects in a workspace (slug or CUID)
exponential projects list --workspace clear

# One project, with its objectives, key results, DRI and actions
exponential projects get <cuid|slug>

# Create — in --workspace (default: your default workspace), or --personal
exponential projects create --name "KR support" --workspace clear --priority HIGH
exponential projects create --name "Side quest" --personal

# Partial update — unnamed fields are preserved
exponential projects update --id <cuid> --name "KR support" --status COMPLETED
exponential projects update --id <cuid> --product none

# Refuses while the project still has actions or OKR links
exponential projects delete --id <cuid> [--force]

# Project updates: the short posted status on the project's Overview tab
exponential projects updates add --project <cuid|slug> --health at-risk -m "Waiting on the partner's written yes."
exponential projects updates list --project <cuid|slug> [--limit 5]
exponential projects updates delete --id <update-cuid>
```

### Products, tickets, epics and user stories

```bash
# Products take a slug or a CUID
exponential products list --workspace clear
exponential products update <slug|cuid> --workspace clear --description "..." [--fun-ticket-ids|--no-fun-ticket-ids]
# Deleting a product cascades its features, tickets and epics: refuses unless --force
exponential products delete <slug|cuid> --workspace clear [--force]

# Free-text ticket search within a product: title, shortId or ticket number
exponential tickets search "login redirect" --product <slug|cuid> --workspace clear [--limit 50]

# Epics: their tickets and actions are unlinked, not deleted
exponential epics delete --id <cuid>

# A feature's native user stories
exponential features stories list --feature <cuid>
exponential features stories update --id <story-cuid> --i-want "..." [--scope <scope-cuid>|null]
exponential features stories rm --id <story-cuid>
```

### Ticket label rules

A label rule adds a label to each ticket whose repo, epic, type or product
matches. Rules run when a ticket is created, and again when its PR, epic, type
or product changes. Rules only add labels. They never remove one.

Any member can list rules. Only workspace owners and admins can change them.
Other accounts get: "Only workspace owners and admins can change label rules."

```bash
exponential labels rules list --workspace clear [--json]
exponential labels rules add --workspace clear --kind REPO --match CLEAR-Initiative/clear-api --label clear-api
exponential labels rules delete --id <rule-id>   # tickets keep their labels

# Make the workspace's rules match a file
exponential labels rules apply --workspace clear --file rules.yaml --dry-run
exponential labels rules apply --workspace clear --file rules.yaml [--prune]
```

| `--kind` | `--match` |
|---|---|
| `REPO` | `owner/name`, or a GitHub URL |
| `EPIC` | an epic name or id |
| `TYPE` | a ticket type, in any case |
| `PRODUCT` | a product name, slug or id |

`--label` takes a label name, slug or id. A name that matches no label, or
more than one, stops the command.

The rules file is YAML:

```yaml
rules:
  - { kind: REPO, match: CLEAR-Initiative/clear-api, label: clear-api }
  - { kind: TYPE, match: BUG, label: bug }
  - { kind: EPIC, match: cmwnzkksl0001k20766kzfmny, label: Reliability }
```

`apply`:

- Resolves every rule first. If one rule fails, it writes nothing.
- Adds the rules that are missing. It leaves the rules that exist.
- Lists the rules that are not in the file. It deletes them only with `--prune`.
- Writes nothing with `--dry-run`.
- Is safe to run again: a second run adds nothing.

### Pages

Knowledge pages (strategy, vision, PRDs, specs). Reads are Markdown-only by default (the
editor's document is never sent) and every write lands in the page's history.

```bash
# Find pages by meaning (semantic hits first, then title/body text matches)
exponential pages search "how we price enterprise" --workspace acme

# Read a page: Markdown body only. --outline shows its headings; --section reads one part.
exponential pages get <page-id>
exponential pages get <page-id> --outline
exponential pages get <page-id> --section "Goals"

# Write with a reason, a base version (so a newer edit is a CONFLICT, not an overwrite),
# and provenance: where the facts come from and when they were true
exponential pages update --id <page-id> --body-file strategy.md --base-version 7 \
  --note "Q4 pricing decided 2026-10-21" --source "https://…/board-deck" --as-of 2026-10-21

# History: who changed what and why, the diff each revision made, and a way back
exponential pages history <page-id>
exponential pages diff <page-id>                      # latest revision vs the one before
exponential pages diff <page-id> --revision <rev-id> --against current
exponential pages restore <page-id> --revision <rev-id> --note "Undo the agent rewrite"
```

`exponential search "<text>" --semantic --workspace acme` runs the same search by meaning
across meetings, resources, documents and pages (`--types page` to narrow).

### Databases — typed tables inside pages

A database is a block in a page's body, owned by that page; each row is a page of its own
(body, comments, history) hidden from the Pages list. **Writes are typed**: every value is
checked against its property and a bad one is refused naming the property. Not a work
tracker — use tickets, actions and projects for work.

```bash
# Create one on a page: it gets a title property and its block is placed at the end of the body
exponential databases create --page <page-id> --name Metrics

# Schema: types are text, number, select, multiSelect, date, checkbox, url, person,
# createdTime, lastEditedTime, createdBy (title exists from creation; relation arrives with V3)
exponential databases properties add <db-id> --name Status --type select \
  --options "Not measured,Instrumenting,Tracked:green"
exponential databases properties add <db-id> --name Owner --type person
exponential databases properties update <db-id> Status --name Stage      # ids stay; no row is rewritten
exponential databases properties reorder <db-id> <id1> <id2> <id3>

# Rows: property by name or id; a select by option name; lists comma-separated; checkboxes yes/no
exponential databases rows add <db-id> --set Name="Alert latency" --set Status=Tracked -n "From the CLEAR page"
exponential databases rows update <row-id> --set Status=Instrumenting --clear Owner
exponential databases rows list <db-id>                              # through the first view
exponential databases rows list <db-id> --view-id Sinks              # through a named view (id or name)
exponential databases rows list <db-id> --filter "Status=Tracked" --filter "Score>5" --sort Score:desc
exponential databases rows list <db-id> --filter "Status in Tracked,Instrumenting"

# Named views: each block of the database on its page shows one
exponential databases views add <db-id> --name Sinks --filter "Category=Sink" --place   # --place appends a block showing it
exponential databases views add <db-id> --name "Sinks by price" --copy-from Sinks --sort Price:desc
exponential databases views update <db-id> Sinks --name Basins --clear-sort
exponential databases views remove <db-id> Basins                    # blocks showing it fall back to the first view
exponential databases views reorder <db-id> Sinks,Table              # the first view is the default

# The page shows the table; a row is a page
exponential pages get <page-id>
exponential pages get <row-id>                                       # its property header, then its prose
exponential databases get <db-id>
exponential databases list --page <page-id>                          # detached ones too
exponential databases delete <db-id> --yes                           # rows go with it
```

A block is a marker line in the page body: `<!-- database:<id> -->` shows the first view,
`<!-- database:<id> view:<viewId> -->` a named one, so one database can appear on its page
several times, filtered differently. `views add` prints the marker for its view.

Removing the block from the page **detaches** the database (its rows wait 30 days for the
purge); writing the marker line back re-attaches it. Rows follow the holding page for access,
placement and publishing — `pages move`/`publish` on a row page are refused.

### Deals and pipelines

A workspace can hold several pipelines (Sales, Hiring, Grants…). Every board
command takes `--pipeline <id|name>`; the id may be bare or the slug-prefixed
form the web app puts in project URLs.

```bash
# Which pipelines does this workspace have? The default is the oldest one that is not retired.
exponential deals pipelines --workspace syntrofi

# Board, stages and deals of one pipeline
exponential deals pipeline --workspace <workspace-id> --pipeline "Close 3 paying clients by Dec 2026"
exponential deals stages   --workspace <workspace-id> --pipeline close_3-cmtv8ufge0001gu04f9dz1irm
exponential deals list     --workspace <workspace-id> --pipeline cmtv8ufge0001gu04f9dz1irm

# Create a deal; --stage is an id or name on THAT pipeline
exponential deals create --workspace <workspace-id> --pipeline Sales --stage "Intro call" --title "Acme"

# Create a pipeline (default stages: Lead, Qualified, Proposal, Negotiation, Won, Lost)
exponential deals pipelines create --workspace syntrofi --name "Hiring"

# Move a deal to another pipeline; --stage is an id or name on that pipeline
exponential deals move --id <deal-id> --pipeline Hiring --stage Lead
```

Without `--pipeline`, `deals move` keeps the deal on its current pipeline, and
the server rejects a stage that belongs to another pipeline.

Without `--pipeline`, every command uses the workspace's default pipeline (the
oldest one that is not retired), exactly as before, so existing scripts keep
working unchanged.

### Workspaces

```bash
# List all workspaces
exponential workspaces list

# Set default workspace
exponential workspaces set-default <workspace-slug>

# List members — each row carries the mention markup for that person
exponential workspaces members --search andi
```

### Positions — roles & responsibilities

The roles on a workspace's settings page (`/w/<slug>/settings`). `roles` is an
alias for `positions`. A position is referenced by id or by title
(case-insensitive); holders by name, email or user id.

Writes need **your own login**: agent keys are refused. Owners and admins can
do everything. A member who holds a position may edit its remit.

```bash
exponential positions list --workspace clear [--gaps]   # --gaps: members with no stated remit
exponential positions show "Technical Director" --workspace clear

exponential positions create --workspace clear \
  --title "Travel researcher" \
  --remit-file remit.md \
  --not-accountable-for "Booking and payment" \
  --holder andi --holder james@example.com

exponential positions update "Travel researcher" --remit "Flights, hotels, visas" --clear-not-accountable-for
exponential positions update "Travel researcher" --holder andi        # replaces holders
exponential positions holders add "Travel researcher" james
exponential positions holders remove "Travel researcher" andi
exponential positions delete "Travel researcher"

# Upsert many by title, all or nothing. Preview first with --dry-run.
exponential positions import roles.json --dry-run
```

`roles.json` is `[{ "title", "remit", "notAccountableFor"?, "holders"?: ["name|email|id"] }]`.
An import never renames a position or removes a holder.

### Comments and @mentions

Features, tickets, actions, pages, goals, and decisions all take comments:

```bash
exponential features comment list --feature <feature-id>
exponential features comment add  --feature <feature-id> -m "Looks good to me"
exponential tickets  comment add  --id <ticket-id>       -m "Reproduced on staging"
exponential pages    comment add  --page <page-id>       -m "Needs a diagram"
exponential goals    comment add  --goal 42              -m "On track for Q3"
exponential decisions comment add --decision D-0042      -m "Agreed, with one caveat"
```

A mention is the literal markup `@[Display Name](userId)` — writing plain `@andi`
notifies nobody. `--mention` expands a name, email, or user id into that markup:

```bash
exponential features comment add --feature <feature-id> \
  --mention andi \
  -m "@andi — could you sanity-check the scope here?"
```

`@andi` is substituted in place so the sentence still reads. If the body has no
matching `@handle` the mention is prepended instead. `--mention` is repeatable,
and an ambiguous name is an error rather than a guess.

On a page, `--quote` anchors the comment to a span of the body, the way a
highlight-and-comment does in the editor. Copy the text as it reads on the
page, without Markdown syntax. If it appears more than once, `--quote-prefix` /
`--quote-suffix` pick one occurrence by the text just before or after it. A
quote that matches nothing, or several spans with nothing to choose between
them, is refused rather than posted unanchored:

```bash
exponential pages comment add --page <page-id> \
  --quote "the indicator" --quote-prefix "We pick " \
  -m "Which indicator do we mean here?"
exponential pages comment reply   --comment-id <comment-id> -m "The 7-day one"
exponential pages comment resolve --page <page-id> --thread <thread-id>
```

The JSON output carries the new thread's `threadId` and an `anchor` object;
`anchor.anchored` is false only when you can view the page but not edit it.

A decision has one flat thread: `decisions comment list|add|update|rm`, with no
replies. `--decision` takes a row id or a label (`D-0042`); a draft has no label
yet, so pass its id. `list` and `add` read the decision from `--workspace`, or
your default workspace.

Editing and deleting are author-only. Find ids with `exponential search "<text>"`.

### Runner — run your Assistant on this machine

An Assistant whose executor is **My machine (local runner)** (Settings → AI assistant → Delegation) is never run on the server. Instead this CLI claims its queued runs with the Assistant's runner key and works them with Claude Code under your own login, in a directory you choose. The server never names the directory or the CLI.

```bash
# 1. Log in with the Assistant's runner key (Settings → AI assistant → New runner key)
exponential auth login --token exp_agent_... --api-url https://www.exponential.im

# 2. Choose where the spawned session works (local config only)
exponential runner config set cwd ~/code/my-project

# 3. Work queued runs until stopped, or claim one and exit
exponential runner start
exponential runner start --once --runner-id laptop

# 4. Keep it running as a user service (launchd on macOS, systemd --user on Linux)
exponential runner install --dry-run   # show the service file first
exponential runner install
exponential runner uninstall
```

For each run the runner spawns `claude -p <brief> --output-format stream-json --append-system-prompt <persona>` with a per-run Exponential MCP server (`npx -y exponential-mcp serve`, `exponential-mcp` ≥ 0.8) so the session can `report_progress`, `ask_owner` and `finish_run`; the stream is parsed into the run's transcript, heartbeats keep the run alive, and the run is finished with the session's summary. Calls to the app retry with backoff and are idempotent, so a laptop going to sleep loses nothing. Add tools the session may use without asking with `runner config set allowed-tools "Read,Bash(git:*)"`.

### Agent guidance

The context and method every agent surface reads (D-0010). Guidance, not authority (ADR-0071).

- `context --workspace <slug> [--project <id>]`: instructions, decisions and ADRs
- `method`: the published method

In a terminal these pretty-print; with `--json` or when piped they print the raw payload unchanged.

## Output Formats

### JSON Output (for LLMs and automation)

By default, output is JSON when piped. Force JSON output:

```bash
exponential actions list --json
```

Example output:

```json
{
  "actions": [
    {
      "id": "clx123abc",
      "name": "Fix authentication bug",
      "description": "JWT tokens expiring too early",
      "status": "ACTIVE",
      "priority": "1st Priority",
      "kanbanStatus": "IN_PROGRESS",
      "dueDate": "2024-01-15T00:00:00.000Z",
      "project": {
        "id": "clx456def",
        "name": "Exponential App"
      },
      "assignees": []
    }
  ],
  "total": 1,
  "filters": {}
}
```

### Pretty Output (for humans)

Force human-readable output:

```bash
exponential actions list --pretty
```

## Works with OpenClaw

If you use [OpenClaw](https://github.com/openclaw/openclaw), install the Exponential skill to give your AI agent full access to actions, projects, and kanban boards:

```bash
npx clawhub install exponential
```

Your agent can then create tasks, update statuses, and manage projects through natural conversation.

## LLM Integration

### Python Example

```python
import subprocess
import json

def get_exponential_actions(project_id=None):
    cmd = ['exponential', 'actions', 'list', '--json']
    if project_id:
        cmd.extend(['--project', project_id])

    result = subprocess.run(cmd, capture_output=True, text=True)
    return json.loads(result.stdout)

# Get all actions
actions = get_exponential_actions()

# Get actions for a specific project
project_actions = get_exponential_actions('clx456def')
```

### Shell Example

```bash
# Get actions and pipe to jq
exponential actions list --json | jq '.actions[] | {name, priority, status: .kanbanStatus}'

# Count actions by status
exponential actions kanban --json | jq '.actions | group_by(.kanbanStatus) | map({status: .[0].kanbanStatus, count: length})'
```

### Claude/LLM Prompt Example

```
I have access to the Exponential CLI. Here are my current actions:

$(exponential actions list --json)

Based on these actions, what should I work on next considering priority and due dates?
```

## Configuration

Configuration is stored in:
- macOS: `~/Library/Preferences/exponential-cli-nodejs/config.json`
- Linux: `~/.config/exponential-cli-nodejs/config.json`
- Windows: `%APPDATA%\exponential-cli-nodejs\config.json`

## Kanban Status Values

- `BACKLOG` - In backlog
- `TODO` - Ready to work on
- `IN_PROGRESS` - Currently being worked on
- `IN_REVIEW` - In review
- `DONE` - Completed
- `CANCELLED` - Cancelled

## Priority Values

- `1st Priority` through `5th Priority`
- `Quick` - Quick tasks
- `Scheduled` - Scheduled tasks
- `Errand` - Errands
- `Remember` - Things to remember
- `Watch` - Items to watch
- `Someday Maybe` - Future possibilities

## Development

```bash
# Install dependencies
npm install

# Build
npm run build

# Run locally
node bin/exponential.js --help

# Link for local testing
npm link
```

## License

GNU Affero General Public License v3.0 or later (AGPL-3.0-or-later). See [LICENSE](LICENSE).
