---
name: calendar-events
description: How to put a Work Item on the user's Google or Outlook calendar, move its event, or take it off, and record the link in the Work Item. Use when asked to schedule a Work Item, block time for it, add it to a calendar, or change or remove its event.
---

# Calendar events for Work Items

The app shows the user's calendars read-only. Writing to a calendar goes through
you: you create or update the event with the user's own calendar tools, then record
it on the Work Item with the app's `link_calendar_event` tool. The Calendar Tab and
the Work Item's tab then show the Work Item as linked.

## Putting a Work Item on a calendar

1. **Read the Work Item**: with `get_work_item` in a Local Repo, or `az boards work-item show`
   in an Azure DevOps one (the work-items skill says which a Repo is). You need its
   `title`, `due`, `scheduled`, Description, and any `calendar` link it already has
   (`get_work_item` gives it; for an Azure DevOps Work Item, it's the link
   `link_calendar_event` last recorded, which only the app keeps).
2. **Find a calendar tool.**
   - Google: the Google Calendar connector's tools, with provider `google`.
   - Outlook: a Microsoft 365 or Outlook MCP server's tools, with provider `microsoft`.

   Use the one the user names. If they name none and only one is connected, use it.
   With neither connected, tell the user to connect one in Claude's settings and stop
   here: nothing gets recorded without a real event.
3. **Work out when**, in the user's local time zone (`date +%z` gives its offset):
   - Whatever the user asked for wins. Offer to set the Work Item's `scheduled` to match.
   - Otherwise `scheduled` with a time, `YYYY-MM-DDTHH:MM`, makes an event at that time, an hour long.
   - Otherwise `scheduled` as a day, or failing that `due`, makes an all-day event on that day.
   - With no date at all, ask the user when.
4. **Create or update the event.**
   - If its `calendar` link already names an event from the same provider, update that event; never make a second one.
   - Otherwise create one: the Work Item's title as its title, and `Work Item #<id>` plus the Description's first paragraph as its description.
5. **Record it** with `link_calendar_event`: the Work Item's `id`, and `event` set to
   the `provider`, the `calendarId` the event is in (Google's default is `primary`),
   the `eventId` the calendar tool returned, and the event's web link as `url`
   (Google's `htmlLink`, Outlook's `webLink`) when it gave one.

Done when the event exists and `link_calendar_event` has returned the Work Item's
path. Tell the user the day and time you used and on which calendar.

## Taking a Work Item off a calendar

Delete the event its `calendar` link names with the same provider's tools, if the user
wants it gone from the calendar, then call `link_calendar_event` with `event: null`.

## The `calendar:` key

Only `link_calendar_event` writes a Work Item's `calendar:` link, in a Local Repo or an
Azure DevOps one alike: it is kept by the app on this machine only and never sent to
Azure DevOps. No other tool, and no `az boards` command, changes it.
