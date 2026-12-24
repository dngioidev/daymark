import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { EventItem, EventTiming } from '../../../src/types/daymark';
import { getCalendarDaysDifference } from '../../../src/utils/lifecycleEngine';
import { eventDateAtInstant, eventEndInstant, eventZonedPartsAt, isValidEventDate, resolveEventTime } from '../../../src/utils/eventTime';
import { nextEventOrder, validateEvent } from '../../../src/utils/events';
import { validTimeZone } from '../../config';
import { assertWrite, headingGranted, normalizeHeading, ScopeError } from '../scope';
import { dayView, knownHeadings, readEvents } from '../vaultView';
import { defineTool, type ToolContext, type ToolOutcome } from './define';
import { checklistItems, oneLine } from './tasks';

const MAX_RANGE_DAYS = 92;
const dateInput = z.string().refine(isValidEventDate, 'Invalid calendar date').describe('YYYY-MM-DD');
const timeInput = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).describe('24-hour HH:mm');
const title = z.string().trim().min(1).max(300);
const heading = z.string().trim().min(1).max(100);
const description = z.string().max(10_000);
const checklist = z.array(z.string().trim().min(1).max(300)).max(100);
const duration = z.number().int().min(1).max(525_600);
const timeZone = z.string().trim().min(1).max(100).describe('IANA zone such as Asia/Ho_Chi_Minh; the Daymark time zone by default');
const eventId = z.string().min(1).max(200);
const occurrence = z.enum(['earlier', 'later']).describe('Only for a start time that occurs twice when clocks go back');

/** An event as an assistant sees it: the original clock times and zone, without notes or checklist. */
export interface EventRow {
  id: string;
  title: string;
  date: string;
  heading: string;
  startTime?: string;
  timeZone?: string;
  endDate?: string;
  endTime?: string;
  durationMinutes?: number;
}

export function eventRow(event: EventItem): EventRow {
  const end = eventEndInstant(event);
  const endParts = end && eventZonedPartsAt(Date.parse(end), event.timing!.timeZone);
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    id: event.id, title: event.title, date: event.date, heading: event.heading,
    ...(event.timing ? { startTime: event.timing.localTime, timeZone: event.timing.timeZone } : {}),
    ...(endParts ? { endDate: endParts.date, endTime: `${pad(endParts.hour)}:${pad(endParts.minute)}` } : {}),
    ...(event.durationMinutes !== undefined ? { durationMinutes: event.durationMinutes } : {}),
  };
}

/** The last original-zone date an event occupies; its end is exclusive, so ending at midnight stays on the day before. */
function lastDate(event: EventItem): string {
  const end = eventEndInstant(event);
  return end ? eventDateAtInstant(new Date(Date.parse(end) - 1).toISOString(), event.timing!.timeZone) ?? event.date : event.date;
}

/** Shared events that touch a date range: by date, then timed before untimed, as in the Calendar agenda. */
export function sharedEvents(ctx: ToolContext, from: string, to: string): EventItem[] {
  return readEvents(ctx.store)
    .filter(event => headingGranted(ctx.connection.grants, event.heading) && event.date <= to && lastDate(event) >= from)
    .sort((a, b) => a.date.localeCompare(b.date)
      || Number(!a.timing) - Number(!b.timing)
      || (a.timing && b.timing ? Date.parse(a.timing.startInstant) - Date.parse(b.timing.startInstant) : 0)
      || a.order - b.order || a.id.localeCompare(b.id));
}

interface ScheduleArgs {
  date?: string;
  startTime?: string | null;
  timeZone?: string;
  startOccurrence?: 'earlier' | 'later';
  durationMinutes?: number | null;
  endTime?: string;
  endDate?: string;
}
type Schedule = Pick<EventItem, 'date' | 'timing' | 'durationMinutes'>;

/** Works out the saved schedule, refusing anything that would need a guess. Omitted fields keep the previous value. */
function buildSchedule(args: ScheduleArgs, previous: Schedule | undefined, defaults: { date: string; timeZone: string }): Schedule {
  const date = args.date ?? previous?.date ?? defaults.date;
  const localTime = args.startTime === undefined ? previous?.timing?.localTime : args.startTime ?? undefined;
  if (args.endTime !== undefined && args.durationMinutes != null) throw new ScopeError('Set endTime or durationMinutes, not both.');
  if (args.endDate !== undefined && args.endTime === undefined) throw new ScopeError('endDate needs endTime.');
  if (!localTime && [args.endTime, args.timeZone, args.startOccurrence].some(value => value !== undefined)) {
    throw new ScopeError('endTime, timeZone and startOccurrence need a startTime.');
  }

  let timing: EventTiming | undefined;
  if (localTime) {
    const zone = args.timeZone ?? previous?.timing?.timeZone ?? defaults.timeZone;
    // Fixed offsets pass Intl here but are not zones, and older phones cannot read them.
    if (!validTimeZone(zone) || /^[+-]/.test(zone)) throw new ScopeError(`"${zone}" is not an IANA time zone.`);
    const kept = previous?.timing;
    if (kept && !args.startOccurrence && previous.date === date && kept.localTime === localTime && kept.timeZone === zone) {
      timing = kept;
    } else {
      const start = resolveEventTime(date, localTime, zone);
      if (start.kind === 'invalid') throw new ScopeError(start.message);
      if (start.instants.length > 1 && !args.startOccurrence) {
        throw new ScopeError('That start time occurs twice in this time zone. Set startOccurrence to "earlier" or "later".');
      }
      timing = { localTime, timeZone: zone, startInstant: start.instants.at(args.startOccurrence === 'later' ? -1 : 0)! };
    }
  }

  let durationMinutes = args.durationMinutes === undefined ? previous?.durationMinutes : args.durationMinutes ?? undefined;
  if (args.endTime !== undefined) {
    const end = resolveEventTime(args.endDate ?? date, args.endTime, timing!.timeZone);
    if (end.kind === 'invalid') throw new ScopeError(end.message);
    if (end.instants.length > 1) throw new ScopeError('That end time occurs twice in this time zone. Use durationMinutes instead.');
    durationMinutes = (Date.parse(end.instants[0]) - Date.parse(timing!.startInstant)) / 60_000;
    if (durationMinutes <= 0) throw new ScopeError('The end is not after the start. If it ends on a later day, set endDate or use durationMinutes.');
  }
  return { date, ...(timing ? { timing } : {}), ...(durationMinutes !== undefined ? { durationMinutes } : {}) };
}

/** The stored spelling of a section, so an event joins it instead of making a near-duplicate. */
function sectionName(ctx: ToolContext, date: string, name: string): string {
  const names = [
    ...dayView(ctx.store, date, ctx.today()).headings.map(section => section.name),
    ...knownHeadings(ctx.store, ctx.today()),
    ...readEvents(ctx.store).map(event => event.heading),
  ];
  return names.find(known => normalizeHeading(known) === normalizeHeading(name)) ?? oneLine(name);
}

const orderIn = (ctx: ToolContext, date: string, section: string) =>
  nextEventOrder([dayView(ctx.store, date, ctx.today())], readEvents(ctx.store), date, section);

function checked(event: EventItem): EventItem {
  if (!validateEvent(event)) throw new ScopeError('The event schedule is not valid. Check the date, time, time zone and duration.');
  return event;
}

function findShared(ctx: ToolContext, id: string): EventItem {
  const event = readEvents(ctx.store).find(item => item.id === id);
  if (!event || !headingGranted(ctx.connection.grants, event.heading)) throw new ScopeError();
  return event;
}

const outcome = (event: EventItem, action: ToolOutcome['action']): ToolOutcome =>
  ({ result: eventRow(event), action, targets: [{ key: `event:${event.id}` }] });

export function registerEventTools(server: McpServer, initialContext: ToolContext): void {
  defineTool(server, initialContext, {
    name: 'list_events', description: 'Lists shared calendar events over at most 92 inclusive days (today by default; up to 200).',
    input: { from: dateInput.optional(), to: dateInput.optional(), heading: heading.optional(), limit: z.number().int().min(1).max(200).optional() }, readOnly: true,
    run: async ({ from = initialContext.today(), to = from, heading: section, limit = 200 }, ctx) => {
      if (from > to || getCalendarDaysDifference(from, to) + 1 > MAX_RANGE_DAYS) throw new ScopeError(`Date range must be ordered and at most ${MAX_RANGE_DAYS} days.`);
      const result = sharedEvents(ctx, from, to)
        .filter(event => section === undefined || normalizeHeading(event.heading) === normalizeHeading(section))
        .slice(0, limit).map(eventRow);
      return { result, action: 'read', count: result.length };
    },
  });
  defineTool(server, initialContext, {
    name: 'get_event', description: 'Reads a shared event with its notes and checklist.', input: { eventId }, readOnly: true,
    run: async ({ eventId: id }, ctx) => {
      const event = findShared(ctx, id);
      return { ...outcome(event, 'read'), result: {
        ...eventRow(event),
        ...(event.description ? { description: event.description } : {}),
        ...(event.checklist?.length ? { checklist: event.checklist.map(({ text, done }) => ({ text, done })) } : {}),
        createdAt: event.createdAt, updatedAt: event.updatedAt,
      } };
    },
  });
  defineTool(server, initialContext, {
    name: 'create_event',
    description: 'Creates a one-time event under a shared heading (today by default). Start time and duration are each optional; give endTime or durationMinutes, not both. For a repeating event, create one per date.',
    input: {
      title, heading, date: dateInput.optional(), startTime: timeInput.optional(), timeZone: timeZone.optional(), startOccurrence: occurrence.optional(),
      endTime: timeInput.optional(), endDate: dateInput.optional(), durationMinutes: duration.optional(),
      description: description.optional(), checklist: checklist.optional(),
    },
    readOnly: false,
    run: async (args, ctx) => {
      let created: EventItem | undefined;
      await ctx.commit(() => {
        const schedule = buildSchedule(args, undefined, { date: ctx.today(), timeZone: ctx.timezone() });
        const section = sectionName(ctx, schedule.date, args.heading);
        assertWrite(ctx.connection, { kind: 'heading', name: section });
        const nowIso = ctx.now().toISOString();
        created = checked({
          id: `event-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          title: oneLine(args.title), ...schedule, heading: section, order: orderIn(ctx, schedule.date, section),
          ...(args.description ? { description: args.description } : {}),
          ...(args.checklist?.length ? { checklist: checklistItems(args.checklist) } : {}),
          createdAt: nowIso, updatedAt: nowIso,
        });
        return [{ key: `event:${created.id}`, value: created }];
      });
      return outcome(created!, 'create');
    },
  });
  defineTool(server, initialContext, {
    name: 'update_event',
    description: 'Edits a shared event; omitted fields stay as they are. Moving the date, time or zone keeps the duration. Null clears startTime or durationMinutes.',
    input: {
      eventId, title: title.optional(), heading: heading.optional(), date: dateInput.optional(), startTime: timeInput.nullable().optional(),
      timeZone: timeZone.optional(), startOccurrence: occurrence.optional(), endTime: timeInput.optional(), endDate: dateInput.optional(),
      durationMinutes: duration.nullable().optional(), description: description.optional(), checklist: checklist.optional(),
    },
    readOnly: false,
    run: async (args, ctx) => {
      let updated: EventItem | undefined;
      await ctx.commit(() => {
        const current = findShared(ctx, args.eventId);
        assertWrite(ctx.connection, { kind: 'heading', name: current.heading });
        const { timing: _timing, durationMinutes: _duration, description: oldDescription, checklist: oldChecklist, ...rest } = current;
        const schedule = buildSchedule(args, current, { date: ctx.today(), timeZone: ctx.timezone() });
        const sameSection = args.heading === undefined || normalizeHeading(args.heading) === normalizeHeading(current.heading);
        const section = sameSection ? current.heading : sectionName(ctx, schedule.date, args.heading!);
        assertWrite(ctx.connection, { kind: 'heading', name: section });
        const notes = args.description ?? oldDescription;
        const steps = args.checklist ? checklistItems(args.checklist, oldChecklist) : oldChecklist;
        updated = checked({
          ...rest, ...schedule, heading: section,
          title: args.title === undefined ? current.title : oneLine(args.title),
          order: sameSection && schedule.date === current.date ? current.order : orderIn(ctx, schedule.date, section),
          ...(notes ? { description: notes } : {}),
          ...(steps?.length ? { checklist: steps } : {}),
          updatedAt: ctx.now().toISOString(),
        });
        return [{ key: `event:${updated.id}`, value: updated }];
      });
      return outcome(updated!, 'update');
    },
  });
  defineTool(server, initialContext, {
    name: 'delete_event', description: 'Deletes a shared event from every device.', input: { eventId }, readOnly: false, destructive: true,
    run: async ({ eventId: id }, ctx) => {
      let deleted: EventItem | undefined;
      await ctx.commit(() => {
        deleted = findShared(ctx, id);
        assertWrite(ctx.connection, { kind: 'heading', name: deleted.heading });
        return [{ key: `event:${id}`, value: null }];
      });
      return outcome(deleted!, 'delete');
    },
  });
}
