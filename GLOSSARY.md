# Project Manager

A personal desktop workspace that brings notes, canvases, planned work and Claude Code into one window, so a day's work happens in one place instead of across a browser, an editor and several web apps.

## Language

### Containers

**Workspace**:
The top-level container: one folder on disk holding a person's **Notes**, **Canvases** and **Work Items**, where Claude Code runs.
_Avoid_: Project, Vault, Space

**Home repo**:
A **Workspace** folder that holds **Repos** side by side, such as `~/projects`, with its own cross-repo **Work Items**, `CLAUDE.md` and shared skills. Its own Work Items are shown under the Workspace folder's name.
_Avoid_: Monorepo, Root repo, Parent repo

**Repo**:
A git repo the **Workspace** works on, inside it or anywhere on disk, that the Workspace's `.project-manager.json` lists in `repos`. Repos are never inferred: **Settings** offers the folders one level below the Workspace root with their own `.git`, and any folder added from elsewhere; the user checks the ones to use, which writes that file, and an unchecked folder is never read. A Repo's name stands for its folder, so its files are addressed as `<name>/<path>` wherever the folder is. A git worktree of a Repo is not a Repo, and neither is a folder the file excludes.
_Avoid_: Project, Child repo, Module

**Note**:
A Markdown file in the **Workspace**'s `notes/` folder, when it has one at its root. A Workspace with no `notes/` folder has no **Repo files**, and every Markdown file in it outside a `work-items/` folder is a Note. The **Explorer** shows a Note in the folder it sits in, like any other file.
_Avoid_: Page, Doc, Document

**Repo files**:
The Markdown files and **PDFs** outside `notes/` and `work-items/` in a **Workspace** that has a `notes/` folder: the files written for agents and for the repo itself, such as `AGENTS.md`, `CLAUDE.md`, `README.md` and `docs/`. They open, move, are searched and attach as a **Context chip** as Notes do, and the **Explorer** shows them in the folders they sit in, like any other file. In a Workspace with no `notes/` folder they are Notes.
_Avoid_: Docs, Project files, Agent files

**Canvas**:
An Excalidraw drawing kept as a file in a **Workspace**.
_Avoid_: Drawing, Whiteboard, Diagram

**PDF**:
A `.pdf` file kept in a **Workspace**, shown read-only in a **Tab** by Chromium's own viewer. The app never writes it.
_Avoid_: Document

**Spreadsheet**:
An `.xlsx` or `.csv` file kept in a **Workspace**, opened in a **Tab**.
_Avoid_: Workbook, Excel file

### Planned work

**Work Item**:
A unit of planned work belonging to a **Repo** (or the **Home repo**), stored in either **Azure DevOps** or a **Local** store (never as git-tracked files). Every Work Item has exactly one type: **Epic**, **Feature**, **User Story**, **Bug** or **Issue**, and its **Parent** is in the same Repo (or Azure DevOps project).
_Avoid_: Ticket, Card, Task

**Issue**:
A **Work Item** holding a research question, spec thread or blocker rather than deliverable code, optionally the child of an **Epic** or **Feature**. It has no story points and no children.
_Avoid_: Thread, Discussion

**Epic**:
The largest **Work Item**: a broad goal that groups **Features** and **Issues**.
_Avoid_: Initiative, Theme

**Feature**:
A **Work Item** describing a deliverable capability, optionally the child of an **Epic**, that groups **User Stories**, **Bugs** and **Issues**.

**User Story**:
A **Work Item** describing a piece of value from the user's point of view, optionally the child of a **Feature**.
_Avoid_: Story, Requirement, PBI

**Bug**:
A **Work Item** describing a defect, optionally the child of a **Feature**. The fix is the work done against it, not a separate thing.
_Avoid_: Bugfix, Defect

**Parent**:
The one **Work Item** another sits directly under: an **Epic** for a **Feature**, a **Feature** for a **User Story** or **Bug**, and an **Epic** or a **Feature** for an **Issue**. An **Epic** has no Parent.
_Avoid_: Owner, container

**State**:
Where a **Work Item** is in its workflow. For an Azure DevOps-backed **Repo**, its States and which ones are **Done** come from the Azure DevOps project's process, and differ by type; for a **Local** Repo, they come from the **Workspace**'s Settings (defaulting to Open, In-Progress and Closed). Distinct from a **Queue**, which says which view it lives in, and from a **Column**, which is where the **Board** shows it.
_Avoid_: Status, stage

**Done** (of a **State**):
A **State** that counts as finished. A **Work Item** in a done State is never overdue, and it counts as done in its **Parent**'s counts and on the **Calendar**.

**Queue**:
Which view a **Work Item** lives in: Backlog, Active or Archive. Always local to the user (never pushed to Azure DevOps), set by hand, with newly synced Azure DevOps Work Items placed in a default Queue from their **State** and whether they are assigned to the current user.
_Avoid_: List, bucket, sprint

**Backlog**:
The **Queue** where ideas are dumped and prepared, shown as a ranked outline: each **Work Item** under its **Parent**, siblings in rank order.

**Archive**:
The **Queue** for finished work, shown as one table, newest first.

**Board**:
The Active **Work Items** at the levels its type pills choose (**Epics**, **Features**, **User Stories**, **Bugs**, **Issues**): the lowest level chosen as cards, inside boxes for the levels above it, laid out in a **Column** per **State** they may be in, nested under their **Parents** and ordered by hand. A Board tab also switches to the Backlog and the Archive, and shows a **Family**.
_Avoid_: Kanban, Taskboard

**Family**:
An **Epic** or **Feature** and all its descendants (an Epic's Features and **Issues**, and the Features' **User Stories**, **Bugs** and Issues), whatever **Queue** each is in. A Board tab shows one as an outline in rank order, each **Work Item** with its Queue and **State**, reached by "Show family" on the Epic or Feature.
_Avoid_: Tree, Hierarchy, Subtree

**Due date**:
The day a **Work Item** must be done by, stored as `due`. Past that day and not in a **Done** State, the Work Item is overdue.
_Avoid_: Deadline, Target date

**Scheduled**:
The day, or day and time, set aside to work on a **Work Item**, stored as `scheduled`.
_Avoid_: Planned, Start date

**Time spent**:
The time worked on a **Work Item**, in whole minutes, stored as `timeSpent`. Stopping a timer started on the Work Item from the **Calendar** adds to it; it can also be set in the Work Item's **Tab**.
_Avoid_: Logged time, Completed work, Hours

**Custom field**:
A field on an Azure DevOps **Work Item**'s type that the app has no built-in place for: one the project's process adds (such as `Custom.Risk`), or a standard Azure DevOps field the app does not model. Shown and edited in the Work Item's **Tab**, and on the **Board** where the **Workspace** chooses it.
_Avoid_: Extra field, Property, Attribute

**Calendar**:
A **Tab** showing **Work Items** by their **Due date** and **Scheduled** day, and **Events** from **Calendar accounts**, in a month, week or agenda view, with the overdue Work Items called out.
_Avoid_: Schedule, Planner, Agenda (the view, not the Tab)

**Calendar account**:
One external calendar the **Calendar** shows read-only: an ICS feed by URL, a CalDAV server (iCloud) with a user name and password, or a Google account signed in through the browser. Set up in **Settings**, kept on this machine and never in a **Workspace**; its password or sign-in is stored in the OS keychain.
_Avoid_: Connector, Integration, Subscription

**Snowflake connection**:
One Snowflake account a **Chat**'s **Providers** can query, read-only. Set up in **Settings**, kept on this machine and never in a **Workspace**; its token is stored outside the app. Each Workspace switches it on for its own Chats.
_Avoid_: Connector, Integration, Data source

**Event**:
One occurrence from a **Calendar account**, read-only in the app: a title, a day or a start and end time, and where it is. Not a **Work Item**; a Work Item on the Calendar is an entry, not an Event.
_Avoid_: Appointment, Meeting

**Linked event**:
The event on the user's Google or Outlook calendar that Claude put a **Work Item** on, recorded in the Work Item so the **Calendar** and its **Tab** show the link. Only Claude writes to external calendars; the app never does.
_Avoid_: Synced event, Booking

**Column**:
One vertical section of the Active **Board**, holding the **Work Items** in one **State**. Each **Repo** chooses which States get a Column (its chosen Columns, every State when it hasn't chosen); any other State shows as a Column only while it holds a Work Item the Board shows.
_Avoid_: Lane, Swimlane, Stage

### The window

**Tab**:
One thing open in the window (a **Note**, **Canvas**, **PDF**, **Work Item**, **Board**, **Calendar**, **Terminal**, **Chat** or **Browser Tab**), shown by its title in a **Tab group**.
_Avoid_: Panel, Editor, Document

**Tab group**:
A set of **Tabs** sharing one area of the window and showing one at a time. Splitting the window makes another Tab group.
_Avoid_: Pane, Split, Group

**Browser Tab**:
A **Tab** showing a web page in the app's own Chromium, titled after the page. Every Browser Tab shares one sign-in session, kept apart from the app's own page and from the system browser. The last active Browser Tab is a **Chat**'s automatic **Context chip**.
_Avoid_: Web view, Embedded browser, Webview

**New tab page**:
A **Tab** offering things to open or create; whatever is picked takes its place.
_Avoid_: Start page, Launcher

**Preview tab**:
A **Tab** opened by a single click in the **Explorer**, the Work Items tree or the **Board**, its title in italics, that the next Preview opened in its **Tab group** replaces. A double-click, an edit, or a double-click on the tab keeps it as an ordinary Tab, as in VS Code.
_Avoid_: Temporary tab, Italic tab

**Sidebar**:
The area at the left of the window, showing one view at a time: the **Explorer**, Work Items, Search or Settings.
_Avoid_: Side panel, Drawer

**Explorer**:
The **Sidebar** view holding the open Claude **Sessions** and the **Files tree**. Each of its sections collapses from its header.
_Avoid_: File tree, Navigator

**Files tree**:
The **Explorer**'s one tree of a **Workspace**'s files: the **Home repo** as its first root, named after the Workspace and open, then each **Repo** as a root of its own, collapsed, as VS Code shows the folders of a multi-root workspace. Every root lists its **Notes**, **Canvases**, **PDFs**, **Spreadsheets** and **Repo files** in the folders they sit in, under its own ignore rules, and leaves out its `work-items/` folder, since **Work Items** have a view of their own.
_Avoid_: Notes section, Repos section, File explorer

**Settings**:
The **Sidebar** view holding the app's own settings for this machine, starting with **Calendar accounts**, kept in the app's data folder; and, under a heading naming the **Workspace**, the Workspace's own settings, starting with its **Repos**, kept in its `.project-manager.json` and never copied to the machine. Claude Code's settings stay in their own files, where Claude and the CLI read them.
_Avoid_: Preferences, Options, Config

**Read aloud**:
The app speaking the rendered text of a **Note**, a **Work Item** or one of the **Repo files** in a **Tab**: the whole file, or from the caret, or just the selection, with the sentence being read highlighted. One read plays at a time, from a player in the top bar, and it carries on across Tabs. It uses a local voice model or, at home, a cloud API, set up in **Settings**; nothing is read until one is.
_Avoid_: Text-to-speech, TTS, Speak, Narration

### Providers

**Provider**:
The coding agent a **Chat** talks to, such as Claude Code, Codex, Antigravity or OpenCode. A model is a choice within a Provider, not a Provider.
_Avoid_: Agent, Backend, Model

**Agent Workspace**:
The folder, in the app's data, that a **Chat** at the **Workspace** root works in on T3: one per Workspace, holding only instruction files the app writes from the Workspace's own. The Workspace folder and its checked **Repos** are its **Tracked folders**.
_Avoid_: Shadow workspace, Sandbox

**Tracked folder**:
A folder a T3 project gives its **Provider** to work in besides the project's own. The app adds the **Workspace** folder and the checked **Repos** to the projects its **Chats** run in, and takes out only those it added.
_Avoid_: Added directory, Mount

**Terminal**:
A **Tab** running the person's own shell in the Workspace root or a **Repo**, as any terminal would. Typing `claude` there runs Claude Code through its full command-line interface, with nothing added by the app.
_Avoid_: Console, Shell

**Chat**:
A **Tab** where a person talks to a **Provider** through the app, which knows what is on screen and shows the Provider's work as it happens. A Chat works in the **Workspace** root or in one **Repo**, and reaches the other checked Repos too.
_Avoid_: Assistant, Agent, Copilot

**Session**:
One conversation, with one **Provider** at a time: a **Chat**'s Session can change Provider partway and stays one Session. A Session belongs to either the **Terminal**, where it is always Claude Code, or the **Chat**.
_Avoid_: Thread, Conversation

**Context chip**:
An on-screen item (a **Note**, a **Work Item**, a **Canvas**, a **PDF**, a **Spreadsheet** or a **Browser Tab**) attached to a **Chat** message so the **Provider** knows what it refers to. A Work Item's chip carries its ID, type and title, and on T3 also its State, Parent, Description and Acceptance Criteria, the last two each cut to about 20,000 characters; a Spreadsheet's chip also carries its sheet, its selection and the selected cells as CSV; a Browser Tab's carries its page's URL, title and main text, cut to about 20,000 characters.
_Avoid_: Attachment, Mention
