// The app's Work Item tools (ADO #573): what Claude may ask of a Local Repo's
// Work Items, the same in the Chat's in-process server and the plugin's own.
// Both reach the running app's store; neither opens the database itself. An
// Azure DevOps Repo's Work Items are worked with through `az boards` (ADR 0011).

import { z } from 'zod'
import { APP_TOOLS } from './appPlugin'
import { CALENDAR_PROVIDERS, MAX_TITLE_LENGTH, QUEUES, WORK_ITEM_TYPES } from './workItems'

const repo = z
  .string()
  .optional()
  .describe(
    'The Repo, by its name in the Workspace, or "" for the Workspace\'s own (the home repo). IDs and Parents are per Repo. Left out, the Repo you are running in.',
  )
const id = z.number().int().describe('The Work Item’s ID in its Repo.')
const parent = z
  .number()
  .int()
  .describe("The Parent's ID: an Epic for a Feature, a Feature for a User Story or Bug, an Epic or Feature for an Issue. An Epic has none.")
const state = z
  .string()
  .describe("One of the Workspace's States (.project-manager.json's states; Open, In-Progress and Closed by default).")
const queue = z
  .enum(QUEUES)
  .describe('Which view it lives in: Backlog for ideas to prepare, Active for work now (the Board), Archive for finished work.')
const due = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('The day it must be done by, YYYY-MM-DD.')
const scheduled = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/)
  .describe('The day, or local date and time YYYY-MM-DDTHH:MM, set aside to work on it.')

export const listWorkItemsInput = { repo }

export const getWorkItemInput = { repo, id }

export const createWorkItemInput = {
  repo,
  title: z.string().min(1).max(MAX_TITLE_LENGTH).describe('The title.'),
  type: z.enum(WORK_ITEM_TYPES).describe('Epic, Feature, User Story, Bug or Issue (a research question, spec thread or blocker).'),
  parent: parent.optional(),
  state: state.optional().describe('One of the Workspace\'s States; the first one when left out.'),
  queue: queue.optional().describe('Backlog (the default), Active or Archive.'),
  due: due.optional(),
  scheduled: scheduled.optional(),
  description: z.string().optional().describe('Markdown for the Description section.'),
  acceptanceCriteria: z.string().optional().describe('Markdown for the Acceptance Criteria section.'),
  reproSteps: z.string().optional().describe('Markdown for the Repro Steps section. Bugs only.'),
}

export const updateWorkItemInput = {
  repo,
  id,
  title: createWorkItemInput.title.optional(),
  state: state.optional(),
  queue: queue.optional(),
  parent: parent.nullable().optional().describe('The new Parent’s ID, or null for none.'),
  priority: z.number().int().min(1).max(4).nullable().optional().describe('1 (highest) to 4, or null for none.'),
  storyPoints: z.number().nonnegative().nullable().optional().describe('User Stories and Bugs only; null for none.'),
  tags: z.array(z.string()).optional().describe('The whole list of tags; none may contain , or ;.'),
  rank: z.number().finite().optional().describe('Its order within its Board Column or Backlog siblings: lower comes first.'),
  due: due.nullable().optional(),
  scheduled: scheduled.nullable().optional(),
  timeSpent: z.number().int().nonnegative().nullable().optional().describe('Minutes spent on it in all, or null for none.'),
  description: z.string().optional().describe('Markdown replacing the Description section.'),
  acceptanceCriteria: z.string().optional().describe('Markdown replacing the Acceptance Criteria section.'),
  reproSteps: z.string().optional().describe('Markdown replacing the Repro Steps section. Bugs only.'),
}

export const linkCalendarEventInput = {
  repo,
  id,
  event: z
    .object({
      provider: z.enum(CALENDAR_PROVIDERS).describe('google for the Google Calendar connector, microsoft for Outlook through a Microsoft MCP server.'),
      calendarId: z.string().min(1).describe('The calendar the event is in, as the calendar tool named it (Google’s default is "primary").'),
      eventId: z.string().min(1).describe('The event’s ID, as the calendar tool returned it.'),
      url: z
        .string()
        .regex(/^https?:\/\//)
        .optional()
        .describe('The event’s web link (Google’s htmlLink, Outlook’s webLink), so the app can open it.'),
    })
    .nullable()
    .describe('The event the Work Item is now on, or null to remove the link.'),
}

const AZ_BOARDS = ' For a Repo whose Work Items are in Azure DevOps, use az boards instead: this tool refuses it.'

/** Each Work Item tool's input and description, by name. */
export const WORK_ITEM_TOOL_SPECS = {
  [APP_TOOLS.listWorkItems]: {
    input: listWorkItemsInput,
    description:
      'List a Local Repo’s Work Items: for each its id, type, title, state, queue, parent, rank, priority, due, scheduled and tags.' + AZ_BOARDS,
  },
  [APP_TOOLS.getWorkItem]: {
    input: getWorkItemInput,
    description: 'Read one of a Local Repo’s Work Items by ID: every field and its Description, Acceptance Criteria and Repro Steps.' + AZ_BOARDS,
  },
  [APP_TOOLS.createWorkItem]: {
    input: createWorkItemInput,
    description:
      'Create a Work Item in a Local Repo. It allocates the next ID safely, even while the app or another Claude creates one, fills in created, updated and a ' +
      'rank at the bottom, and checks the Parent and State. Returns {"id", "path"}.' + AZ_BOARDS,
  },
  [APP_TOOLS.updateWorkItem]: {
    input: updateWorkItemInput,
    description:
      'Change a Local Work Item: only the fields given change, null clears one, and a section given replaces that section. It checks the result as the app does ' +
      'and stamps updated. Returns {"id", "path"}.' + AZ_BOARDS,
  },
  [APP_TOOLS.linkCalendarEvent]: {
    input: linkCalendarEventInput,
    description:
      'Record on a Work Item the external calendar event it was put on, after creating or updating that event with a calendar tool, ' +
      'or remove the link with event: null. Works in a Local Repo and an Azure DevOps one alike: the link is kept by the app on this machine ' +
      'and never sent to Azure DevOps, so az boards can’t set it. The only way to change a Work Item’s calendar link. Returns {"id", "path"}.',
  },
} as const
