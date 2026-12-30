---
name: work-items
description: The rules for Work Items (Epics, Features, User Stories, Bugs and Issues) in a Project Manager Workspace, kept in Azure DevOps or in the app's Local store, and the tools to read and change them. Use whenever you create, read, edit, move, reorder, re-parent or close a Work Item, change its State, Queue or rank, or list Work Items to plan work.
---

# Work Items

This Workspace is open in Project Manager. Its Work Items are modelled on Azure DevOps
work items, and the app shows them in a tree, on a Board, on the Calendar and in tabs.
Each Repo keeps its Work Items in one of two places, as the Workspace's
`.project-manager.json` says (the top-level `workItems` block for the Workspace's own,
the home repo; each `repos` entry's `workItems` for that Repo):

- **Azure DevOps** (`"backend": "ado"`, with an `org`, `project` and `areaPath`, or the
  Workspace's `ado` defaults): the Work Items are in that Azure DevOps project. Use
  `az boards` and the command below for them, never the app's Work Item tools, which
  refuse them. The app picks your changes up on its next sync. States come from the
  project's process, not from `.project-manager.json`.
- **Local** (`"backend": "local"`, or no `workItems` block at all): the Work Items are in
  the app's own store on this machine, never in git and never in Azure DevOps. Use the
  app's tools below. They need the app running with this Workspace open.

Files in a `work-items/` folder are not where Work Items live: the app doesn't read
them, and editing one changes nothing on the Board. Don't create or edit them.

## Azure DevOps Repos

ORG, PROJECT and AREA are the Repo's `org`, `project` and `areaPath`; keep the quotes
around them, as an area path has backslashes and may have spaces. Reads, queries,
State changes and new Work Items with no long text are `az boards`, which takes
`--project` for `query` and `create` only:

```sh
az boards work-item show --id 42 --org "ORG"
az boards query --org "ORG" --project "PROJECT" --wiql "SELECT [System.Id], [System.Title] FROM WorkItems WHERE [System.AreaPath] UNDER 'AREA'"
az boards work-item create --type "User Story" --title "Save cards" --area "AREA" --org "ORG" --project "PROJECT"
az boards work-item update --id 42 --state Active --org "ORG"
az boards work-item relation add --id 42 --relation-type parent --target-id 7 --org "ORG"
az boards work-item relation remove --id 42 --relation-type parent --target-id 7 --yes --org "ORG"
```

A Work Item has at most one Parent, so remove the old one before adding another.

### Description, Acceptance Criteria and Repro Steps

`az boards` stores these as HTML, so never pass them to it. Write each to its own UTF-8
Markdown file outside the Repo, then:

```sh
ELECTRON_RUN_AS_NODE=1 "${PROJECT_MANAGER_NODE:-node}" "${CLAUDE_PLUGIN_ROOT}/dist/ado-work-item.mjs" create --type "User Story" --title "Save cards" --parent 7 --description-file description.md --ac-file acceptance.md
ELECTRON_RUN_AS_NODE=1 "${PROJECT_MANAGER_NODE:-node}" "${CLAUDE_PLUGIN_ROOT}/dist/ado-work-item.mjs" update --id 42 --ac-file acceptance.md
```

In PowerShell, write each file with `Set-Content -Encoding utf8` (Windows PowerShell 5.1's
`>` writes UTF-16, which is refused), and run it as
`$env:ELECTRON_RUN_AS_NODE=1; & $env:PROJECT_MANAGER_NODE "${CLAUDE_PLUGIN_ROOT}/dist/ado-work-item.mjs" update --id 42 --ac-file acceptance.md | Write-Output`
(`node` in place of `$env:PROJECT_MANAGER_NODE` where that isn't set).

- It takes the organization, project and area path from `.project-manager.json`, for the
  Repo of the folder you run it in. `--repo NAME` picks another (`--repo ""` is the home
  repo); `--org`, `--project` and `--area` override. A folder added to the Workspace or a
  git checkout in it that isn't a checked Repo is refused, not filed in the home repo.
- A Bug also takes `--repro-file`. `--parent` sets the Parent of an item that has none.
- On `update`, each file replaces its field. `--append-description-file` adds to the
  Description instead, and refuses one stored as HTML, which appending would convert.
- In a field's text, write placeholders in capitals with no angle brackets (`NAME.csv`,
  `REPO/src/ID.ts`): Azure DevOps strips anything that looks like an HTML tag, even inside
  backticks. After writing examples that matter, read the item back with
  `az boards work-item show` and compare.
- Azure DevOps gives a Markdown field back with `"`, `&`, `<` and `>` as `&quot;`, `&amp;`,
  `&lt;` and `&gt;`. That is how it stores them. If you write a field you read back into a
  file, turn each back into its character first, once.

### Custom fields

A Custom field is a field on the Work Item's type that the app has no place of its own
for, such as `Custom.Risk`. Always name one by its reference name, never its display name.
To list a type's fields and their reference names (a space in the project or type is `%20`, as in `User%20Story`):

```sh
az rest --method get --url "ORG/PROJECT/_apis/wit/workitemtypes/User%20Story/fields?api-version=7.1" --resource 499b84ac-1321-427f-aa17-267ca6975798 --headers X-VSS-ForceMsaPassThrough=true --query "value[].{ref:referenceName, name:name}" -o table
```

Set a short one (text, number, true/false, a picklist value or a date) with `az boards`,
and read it back with `az boards work-item show`:

```sh
az boards work-item update --id 42 --fields "Custom.Risk=High" "Custom.Onshore=true" --org "ORG"
```

A long one (plain or rich text) goes in a UTF-8 Markdown file, as for the Description,
with `--field-file REF=FILE`, which `create` and `update` both take, once per field:

```sh
ELECTRON_RUN_AS_NODE=1 "${PROJECT_MANAGER_NODE:-node}" "${CLAUDE_PLUGIN_ROOT}/dist/ado-work-item.mjs" update --id 42 --field-file Custom.Notes=notes.md
```

The app picks the change up on its next sync, like any other.

## The tools, for a Local Repo

Each takes `repo`: a Repo's name in the Workspace, or `""` for the home repo. Left out,
it's the Repo you are running in. IDs and Parents are per Repo.

- `list_work_items`: every Work Item in the Repo, with its `id`, `type`, `title`,
  `state`, `queue`, `parent`, `rank`, `priority`, `due`, `scheduled` and `tags`.
- `get_work_item`: one Work Item by `id`, every field and its sections.
- `create_work_item`: takes `title` and `type` (required), and `parent`, `state` (the
  Workspace's first State by default), `queue` (Backlog by default), `due`, `scheduled`,
  `description`, `acceptanceCriteria` and `reproSteps` (Bugs only). It picks the next
  ID safely while the app or another Claude creates Work Items too, sets `created`,
  `updated` and a `rank` at the bottom, checks the Parent, and returns `{"id", "path"}`.
- `update_work_item`: takes `id` and only the fields to change: `title`, `state`,
  `queue`, `parent`, `priority`, `storyPoints`, `tags`, `rank`, `due`, `scheduled`,
  `timeSpent` (minutes), and `description`, `acceptanceCriteria` or `reproSteps`, each
  replacing that section. `null` clears an optional field. It checks the result by the
  rules below and refuses a change that breaks them, and stamps `updated`.
- `link_calendar_event`: records or clears the external calendar event a Work Item was
  put on (see the calendar-events skill). It also works for an Azure DevOps Repo's Work
  Items, since the link stays on this machine and is never sent to Azure DevOps.

The `path` a tool returns, such as `work-items/8-remember-me.md`, is how the app names
the Work Item (for `open_in_app`, or a link in a note); there is no file there.

## The fields

- `id`: assigned on create, unique within the Repo. Never reused or changed.
- `type`: `Epic`, `Feature`, `User Story`, `Bug` or `Issue` (a research question, spec thread or blocker rather than deliverable code). Fixed once created.
- `title`: at most 255 characters.
- `state`: one of the Repo's States. A Local Repo's are the Workspace's, which its `.project-manager.json` lists in order under `states`, each `{ "name", "done" }`; without that key they are `Open`, `In-Progress` and `Closed` (done). Any type may be in any State; a State marked done counts as finished. Never edit `states` to make a Work Item valid: use one of the names it lists.
- `queue`: which view it lives in: `Backlog` for ideas to prepare, `Active` for work now, or `Archive` for finished work. It's set by hand and never follows from `state`: a Work Item in a done State may sit in the Backlog. Any type has one, Epics included. Changing a Parent's `queue` never changes its children's; to move a group, set `queue` on each Work Item in it. In an Azure DevOps Repo it is kept on this machine only.
- `priority`: 1 (highest) to 4.
- `storyPoints`: a number from 0, User Stories and Bugs only.
- `tags`: a list of words; no tag may contain `,` or `;`.
- `parent`: the Parent's ID.
- `due`: the day it must be done by, `YYYY-MM-DD`. The Calendar shows it, and marks it overdue once the day has passed and the Work Item isn't in a done State.
- `scheduled`: the day set aside to work on it, `YYYY-MM-DD`, or a local date and time `YYYY-MM-DDTHH:MM` (no zone). Also shown on the Calendar.
- `created`, `updated`: the app stamps these; a change to `rank` alone doesn't change `updated`.
- `rank`: the Work Item's order within its Board Column (see below).
- `calendar`: the external calendar event it was put on. Only `link_calendar_event` changes it.

Sections: Description, Acceptance Criteria, and for a Bug only, Repro Steps, each in
Markdown.

## Parents

- An Epic has no Parent.
- A Feature's Parent is an Epic.
- A User Story's or Bug's Parent is a Feature.
- An Issue's Parent is an Epic or a Feature. It has no children.

The Parent is optional for Features, User Stories, Bugs and Issues, but if `parent` is
set, a Work Item with that ID and the right type must exist in the same Repo. Before
deleting or retyping a Work Item, re-parent or clear `parent` on its children first.

## State and the Board

The Board shows the Work Items whose `queue` is `Active`, one level at a time (Epics,
Features, or User Stories, Bugs and Issues together), in one Column per State, in the
Repo's order; to put a Work Item on it, set its `queue` to `Active`. Done Work Items
stay there until their `queue` is changed. To move a Work Item to another Column, set
its `state`; State moves from any State to any other. There is no Removed: to set work
aside, move its `queue` to `Archive`; a "Won't do" is a done State of its own, if the
Workspace lists one.

Within a Column, Work Items are in ascending `rank` order; Work Items without a `rank`
come after the ranked ones, by ID. To place a Work Item where the Board would when it's
dragged there:

- Between two neighbours: the midpoint of their ranks (between 2 and 3, use 2.5).
- At the top: the first rank minus 1. At the bottom: the last rank plus 1.
- If the neighbours' ranks are too close to split, renumber that Column's ranks 1, 2, 3… in their current order.

Moving to another Column means setting `state` and a `rank` among that Column's Work
Items at the same level.

The Backlog is an outline of the Work Items whose `queue` is `Backlog`: each one under
its Parent (a Parent in Active or the Archive is shown there for them), siblings in
ascending `rank` order, the top level Repo by Repo. Its ranks follow the same rules, the
neighbours being the Work Item's siblings: the Backlog's Work Items in the same Repo with
the same Parent (or with none), whatever their type and State. Renumbering there
renumbers those siblings only.

The Archive is one table of the Work Items whose `queue` is `Archive`, newest first by
`updated`, under month headings; `rank` plays no part there. Restoring one sets its
`queue` to `Backlog` (or `Active`) and leaves its `state` as it is.
