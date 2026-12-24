import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NO_GRANTS } from '../../../src/sync/mcpProtocol';
import type { McpAccess, McpGrants } from '../../../src/sync/mcpProtocol';
import type { DailyDocument, EventItem } from '../../../src/types/daymark';
import { validateEvent } from '../../../src/utils/events';
import { FileStore } from '../../store';
import { VaultQueue } from '../../vault';
import { AuditLog } from '../audit';
import { McpStore } from '../mcpStore';
import { NOT_SHARED } from '../scope';
import { createCommit } from './define';
import { registerAllTools } from './index';

const today = '2026-12-25';
const ZONE = 'Asia/Ho_Chi_Minh';
let dir: string;
let store: FileStore;
let mcp: McpStore;
let audit: AuditLog;
let closers: (() => Promise<void>)[];

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'daymark-mcp-events-'));
  store = new FileStore(dir);
  mcp = new McpStore(dir);
  mcp.settings.enabled = true;
  audit = new AuditLog(path.join(dir, 'audit'));
  closers = [];
  const doc: DailyDocument = { date: today, type: 'daily', updatedAt: `${today}T00:00:00Z`, headings: ['Team', 'Personal'].map(name => ({
    name, notesContent: '', items: [{ id: `task-${name}`, title: name, status: 'in-progress', heading: name, order: 4, createdDate: today, originalNoteDate: today, historyLog: [] }],
  })) };
  put(`doc:${today}`, doc);
});
afterEach(async () => {
  for (const close of closers) await close();
  fs.rmSync(dir, { recursive: true, force: true });
});

function put(key: string, value: unknown) {
  store.vault.entities[key] = { rev: ++store.vault.rev, value, updatedBy: 'test', updatedAt: `${today}T00:00:00Z` };
}
const event = (id: string, extra: Partial<EventItem> = {}): EventItem => ({
  id, title: id, date: today, heading: 'Team', order: 1, createdAt: `${today}T00:00:00.000Z`, updatedAt: `${today}T00:00:00.000Z`, ...extra,
});
const seed = (...events: EventItem[]) => { for (const e of events) { expect(validateEvent(e), e.id).toBe(true); put(`event:${e.id}`, e); } };
const saved = (id: string) => store.vault.entities[`event:${id}`]?.value as EventItem | null;
const at = (localTime: string, timeZone: string, startInstant: string) => ({ timing: { localTime, timeZone, startInstant } });

async function assistant(grants: Partial<McpGrants> = { headings: ['Team'] }, access: McpAccess = 'full') {
  const connection = mcp.createConnection({ name: 'Test', clientName: 'Test', clientId: 'test', access, grants: { ...NO_GRANTS, ...grants } });
  const server = new McpServer({ name: 'test', version: '1' });
  const vault = new VaultQueue();
  const now = () => new Date(`${today}T03:00:00Z`);
  registerAllTools(server, { store, mcp, audit, vault, connection, now, today: () => today, timezone: () => ZONE, commit: createCommit(store, vault, connection, now) });
  const client = new Client({ name: 'test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  closers.push(async () => { await client.close(); await server.close(); });
  const call = (name: string, args: Record<string, unknown> = {}) => client.callTool({ name, arguments: args }) as Promise<{ isError?: boolean; content: { text: string }[] }>;
  return {
    connection,
    ok: async (name: string, args: Record<string, unknown> = {}) => {
      const result = await call(name, args);
      expect(result.isError, result.content[0].text).toBeFalsy();
      return JSON.parse(result.content[0].text);
    },
    /** The error text of a call that must fail without writing anything. */
    refused: async (name: string, args: Record<string, unknown> = {}) => {
      const rev = store.vault.rev;
      const result = await call(name, args);
      expect(result.isError, result.content[0].text).toBe(true);
      expect(store.vault.rev).toBe(rev);
      return result.content[0].text;
    },
  };
}

describe('create_event', () => {
  it('schedules a timed event in the default zone after the section\'s last item, leaving the day itself alone', async () => {
    const ai = await assistant();
    const before = structuredClone(store.vault.entities[`doc:${today}`]);
    const result = await ai.ok('create_event', { title: ' Team\n daily sync ', heading: 'team', startTime: '11:00', endTime: '11:30', description: 'Bring notes', checklist: ['Prepare'] });
    expect(result).toMatchObject({ title: 'Team daily sync', date: today, heading: 'Team', startTime: '11:00', timeZone: ZONE, endDate: today, endTime: '11:30', durationMinutes: 30 });
    const value = saved(result.id)!;
    expect(validateEvent(value)).toBe(true);
    expect(value).toMatchObject({ order: 5, durationMinutes: 30, description: 'Bring notes', checklist: [{ text: 'Prepare', done: false }],
      timing: { localTime: '11:00', timeZone: ZONE, startInstant: '2026-12-25T04:00:00.000Z' } });
    expect(store.vault.entities[`event:${result.id}`].updatedBy).toBe(`mcp:${ai.connection.id}`);
    expect(store.vault.entities[`doc:${today}`]).toEqual(before);
    const entries = await audit.list({});
    expect(entries[0]).toMatchObject({ tool: 'create_event', action: 'create', targets: [{ key: `event:${result.id}` }] });
    expect(JSON.stringify(entries)).not.toContain('daily sync');
  });

  it('keeps time and duration independently optional', async () => {
    const ai = await assistant();
    const dateOnly = await ai.ok('create_event', { title: 'Holiday', heading: 'Team', date: '2027-01-01' });
    expect(dateOnly).toEqual({ id: dateOnly.id, title: 'Holiday', date: '2027-01-01', heading: 'Team' });
    expect(await ai.ok('create_event', { title: 'Repair', heading: 'Team', durationMinutes: 120 })).toMatchObject({ durationMinutes: 120 });
    const startOnly = await ai.ok('create_event', { title: 'Call', heading: 'Team', startTime: '09:00' });
    expect(startOnly).not.toHaveProperty('endTime');
    expect(startOnly).not.toHaveProperty('durationMinutes');
  });

  it('spans midnight only when told the end date or duration', async () => {
    const ai = await assistant();
    const base = { title: 'Maintenance', heading: 'Team', startTime: '23:00' };
    expect(await ai.refused('create_event', { ...base, endTime: '01:00' })).toContain('endDate');
    expect(await ai.ok('create_event', { ...base, endTime: '01:00', endDate: '2026-12-26' })).toMatchObject({ durationMinutes: 120, endDate: '2026-12-26' });
    expect(await ai.ok('create_event', { ...base, durationMinutes: 120 })).toMatchObject({ endDate: '2026-12-26', endTime: '01:00' });
  });

  it('refuses schedules it would have to guess', async () => {
    const ai = await assistant();
    const base = { title: 'X', heading: 'Team' };
    expect(await ai.refused('create_event', { ...base, startTime: '09:00', endTime: '10:00', durationMinutes: 60 })).toContain('not both');
    expect(await ai.refused('create_event', { ...base, endTime: '10:00' })).toContain('startTime');
    expect(await ai.refused('create_event', { ...base, timeZone: ZONE })).toContain('startTime');
    expect(await ai.refused('create_event', { ...base, startTime: '09:00', endDate: today })).toContain('endTime');
    expect(await ai.refused('create_event', { ...base, startTime: '9am' })).toBe('Invalid arguments: startTime');
    expect(await ai.refused('create_event', { ...base, durationMinutes: 0 })).toBe('Invalid arguments: durationMinutes');
    expect(await ai.refused('create_event', { ...base, date: '2026-02-30' })).toBe('Invalid arguments: date');
    for (const timeZone of ['Mars/Base', '+07:00']) expect(await ai.refused('create_event', { ...base, startTime: '09:00', timeZone })).toContain('IANA');
  });

  it('handles skipped and repeated local times', async () => {
    const ai = await assistant();
    const base = { title: 'NY', heading: 'Team', timeZone: 'America/New_York' };
    expect(await ai.refused('create_event', { ...base, date: '2026-03-08', startTime: '02:30' })).toContain('does not exist');
    const fold = { ...base, date: '2026-11-01', startTime: '01:30' };
    expect(await ai.refused('create_event', fold)).toContain('startOccurrence');
    const first = await ai.ok('create_event', { ...fold, startOccurrence: 'earlier' });
    const second = await ai.ok('create_event', { ...fold, startOccurrence: 'later' });
    expect(saved(first.id)!.timing!.startInstant).toBe('2026-11-01T05:30:00.000Z');
    expect(saved(second.id)!.timing!.startInstant).toBe('2026-11-01T06:30:00.000Z');
    expect(await ai.refused('create_event', { ...base, date: '2026-11-01', startTime: '00:30', endTime: '01:30' })).toContain('durationMinutes');
  });

  it('refuses sections outside the grant and read-only connections', async () => {
    const args = { title: 'Secret', heading: 'Personal' };
    expect(await (await assistant()).refused('create_event', args)).toBe(NOT_SHARED);
    expect(await (await assistant({ all: true }, 'read-only')).refused('create_event', args)).toBe(NOT_SHARED);
  });
});

describe('list_events and get_event', () => {
  beforeEach(() => seed(
    event('late', at('15:00', ZONE, '2026-12-25T08:00:00.000Z')),
    event('early', { ...at('09:00', ZONE, '2026-12-25T02:00:00.000Z'), description: 'private notes', checklist: [{ id: 'c', text: 'step', done: true }] }),
    event('untimed', { durationMinutes: 45 }),
    event('overnight', { date: '2026-12-24', ...at('23:00', ZONE, '2026-12-24T16:00:00.000Z'), durationMinutes: 120 }),
    event('until-midnight', { date: '2026-12-24', ...at('23:00', ZONE, '2026-12-24T16:00:00.000Z'), durationMinutes: 60 }),
    event('tomorrow', { date: '2026-12-26' }),
    event('hidden', { heading: 'Personal' }),
  ));

  it('lists shared events for today by default, timed first, including one still running from yesterday', async () => {
    const ai = await assistant({ headings: ['Team'] }, 'read-only');
    const list = await ai.ok('list_events');
    expect(list.map((e: { id: string }) => e.id)).toEqual(['overnight', 'early', 'late', 'untimed']);
    expect(JSON.stringify(list)).not.toContain('private notes');
  });

  it('filters by range, section and limit', async () => {
    const ai = await assistant({ all: true });
    const ids = async (args: Record<string, unknown>) => (await ai.ok('list_events', args)).map((e: { id: string }) => e.id);
    expect(await ids({ from: '2026-12-26' })).toEqual(['tomorrow']);
    expect(await ids({ from: '2026-12-24', to: '2026-12-26', heading: ' personal ' })).toEqual(['hidden']);
    expect(await ids({ from: '2026-12-24', to: '2026-12-26', limit: 2 })).toEqual(['overnight', 'until-midnight']);
    expect(await ai.refused('list_events', { from: '2026-12-26', to: today })).toContain('92 days');
    expect(await ai.refused('list_events', { from: '2026-01-01', to: today })).toContain('92 days');
  });

  it('get_event returns notes and checklist; unshared and missing events look the same', async () => {
    const ai = await assistant();
    expect(await ai.ok('get_event', { eventId: 'early' })).toMatchObject({ description: 'private notes', checklist: [{ text: 'step', done: true }] });
    for (const eventId of ['hidden', 'missing']) expect(await ai.refused('get_event', { eventId })).toBe(NOT_SHARED);
  });

  it('get_day_summary includes the shared events of the day', async () => {
    const ai = await assistant();
    const summary = await ai.ok('get_day_summary');
    expect(summary.events.map((e: { id: string }) => e.id)).toEqual(['overnight', 'early', 'late', 'untimed']);
    expect(summary.spoken).toContain('4 events: overnight (continues), early at 09:00, late at 15:00 and 1 more.');
    expect(summary.counts.open).toBe(1);
  });
});

describe('update_event', () => {
  beforeEach(() => seed(event('sync', { ...at('11:00', ZONE, '2026-12-25T04:00:00.000Z'), durationMinutes: 30, description: 'Notes', order: 2, checklist: [{ id: 'keep', text: 'Prepare', done: true }] })));

  it('changes only what was sent and keeps ticked checklist items', async () => {
    const ai = await assistant();
    const before = saved('sync')!;
    await ai.ok('update_event', { eventId: 'sync', title: 'Standup', checklist: ['Prepare', 'Prepare'] });
    expect(saved('sync')).toEqual({ ...before, title: 'Standup', updatedAt: '2026-12-25T03:00:00.000Z', checklist: [{ id: 'keep', text: 'Prepare', done: true }, { id: expect.any(String), text: 'Prepare', done: false }] });
  });

  it('moves the start or zone and keeps the duration', async () => {
    const ai = await assistant();
    expect(await ai.ok('update_event', { eventId: 'sync', date: '2026-12-28', startTime: '14:00' })).toMatchObject({ date: '2026-12-28', startTime: '14:00', endTime: '14:30', durationMinutes: 30 });
    expect(await ai.ok('update_event', { eventId: 'sync', timeZone: 'Europe/London' })).toMatchObject({ startTime: '14:00', timeZone: 'Europe/London' });
    expect(saved('sync')!.timing!.startInstant).toBe('2026-12-28T14:00:00.000Z');
  });

  it('clears the start time or duration with null, and notes with an empty string', async () => {
    const ai = await assistant();
    const untimed = await ai.ok('update_event', { eventId: 'sync', startTime: null, description: '' });
    expect(untimed).toEqual({ id: 'sync', title: 'sync', date: today, heading: 'Team', durationMinutes: 30 });
    expect(saved('sync')).not.toHaveProperty('timing');
    expect(saved('sync')).not.toHaveProperty('description');
    expect(await ai.ok('update_event', { eventId: 'sync', durationMinutes: null })).not.toHaveProperty('durationMinutes');
  });

  it('keeps the chosen occurrence of a repeated time when the schedule is untouched', async () => {
    seed(event('fold', { date: '2026-11-01', ...at('01:30', 'America/New_York', '2026-11-01T06:30:00.000Z') }));
    const ai = await assistant();
    await ai.ok('update_event', { eventId: 'fold', title: 'Renamed', startTime: '01:30' });
    expect(saved('fold')!.timing!.startInstant).toBe('2026-11-01T06:30:00.000Z');
  });

  it('needs both sections to move, and goes last in the new one', async () => {
    const ai = await assistant();
    expect(await ai.refused('update_event', { eventId: 'sync', heading: 'Personal' })).toBe(NOT_SHARED);
    await (await assistant({ all: true })).ok('update_event', { eventId: 'sync', heading: 'personal' });
    expect(saved('sync')).toMatchObject({ heading: 'Personal', order: 5 });
    expect(await ai.refused('update_event', { eventId: 'sync', title: 'x' })).toBe(NOT_SHARED);
  });
});

it('delete_event leaves a tombstone, and only for shared events', async () => {
  seed(event('gone'), event('hidden', { heading: 'Personal' }));
  const ai = await assistant();
  expect(await ai.refused('delete_event', { eventId: 'hidden' })).toBe(NOT_SHARED);
  expect(await ai.ok('delete_event', { eventId: 'gone' })).toMatchObject({ id: 'gone' });
  expect(store.vault.entities['event:gone']).toMatchObject({ value: null, updatedBy: `mcp:${ai.connection.id}` });
  expect(await ai.refused('delete_event', { eventId: 'gone' })).toBe(NOT_SHARED);
  expect(await ai.ok('list_events')).toEqual([]);
});
