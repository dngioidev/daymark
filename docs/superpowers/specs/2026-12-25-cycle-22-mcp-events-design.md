# Cycle 22: Events through MCP (design)

Date: 2026-12-25 · Status: scope approved by the owner on 2026-12-25 (one-time events now, recurrence later) · Follows 1.14.0

Tracking task: `task-1795622157735-077r`, "Daymark - Expose calendar events through MCP".

## Why

Cycle 21 added events to the app but left MCP event tools out, so an AI connection cannot see or schedule them. The owner's example: put a daily team sync (weekdays, 11:00–11:30) straight into Daymark instead of another calendar.

## Scope

| Tool | Behavior |
|---|---|
| `list_events` | Events in shared sections over a date range (today by default, at most 92 days, up to 200). Includes events that started earlier and still run into the range. |
| `get_event` | One event with its notes and checklist. |
| `create_event` | Title, section, date, and optionally a start time, time zone, end time or duration, notes and checklist. |
| `update_event` | Partial edit. Omitted fields stay; `null` clears the start time or duration. |
| `delete_event` | Removes the event with a normal sync tombstone. |

`get_day_summary` also returns the day's `events` and names up to three in `spoken`; otherwise "what's my day" would stay silent about a meeting.

## Rules

- **Permission:** an event belongs to a section, so the existing heading grants apply. Moving needs both sections. No new grant type and no change to stored connections.
- **Time zone:** defaults to the connection's Daymark time zone (Settings → AI connections). The result always returns the zone used. Fixed offsets such as `+07:00` are refused because the app stores IANA zones.
- **Schedule:** either `endTime` or `durationMinutes`, never both. An end before the start is refused with a hint to set `endDate`; it is never moved to the next day silently. Skipped local times are refused; repeated start times need `startOccurrence`. A repeated end time needs `durationMinutes`.
- **Edits:** changing the date, time or zone keeps the duration. An edit that leaves the schedule alone keeps the exact saved instant.
- **Order:** new and moved events go after the last item in their section, as in the app.
- Events never touch the daily documents, so rollover, aging and task counts are unaffected.

## Approaches

- **Separate event tools (chosen):** match the separate event model and the existing one-tool-per-action style.
- **An `event` option on the task tools:** fewer tools, but it blurs two models that Cycle 21 kept apart.
- **Build recurrence first:** needs new storage, sync, editor and calendar behavior. The owner chose to do it separately; until then a repeating event is one event per date.

## Not included

Recurrence, `search` and `get_review` coverage for events, ticking single checklist items, and external calendars.
