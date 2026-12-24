#!/usr/bin/env node
/**
 * Captures release-doc screenshots into docs/releases/<cycle>/images/.
 *
 * Usage: node scripts/capture-screenshots.mjs <cycle-name> [--url http://localhost:3100]
 * Example: node scripts/capture-screenshots.mjs cycle-0
 *
 * Starts a disposable production server on port 3100 unless --url is given. Uses the locally
 * installed Chrome/Edge (no browser download). Shots are defined in SHOTS below;
 * add per-cycle shots there as features land. For --url, set DAYMARK_PASSWORD;
 * screenshots use that server vault without seeding or resetting it.
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash, randomBytes } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { chromium } from 'playwright-core';
import { signIn, resetServerVault, seedSample, seedVault } from './helpers/server-session.mjs';
import { createNotebook, writeTwoStrokes, openNotes, highlightWords, inkCanvas, waitInk, penDrag } from './helpers/cycle-14-qa.mjs';
import { cycle7Fixture } from './helpers/cycle-7-fixture.mjs';
import { cycle21EventWeekVault, cycle21Vault } from './helpers/cycle-21-events.mjs';
import { assertPortAvailable } from './helpers/port.mjs';

const args = process.argv.slice(2);
const cycle = args.find((a) => !a.startsWith('--'));
if (!cycle) {
  console.error('Usage: node scripts/capture-screenshots.mjs <cycle-name> [--url <url>]');
  process.exit(2);
}
const urlFlag = args.indexOf('--url');
const externalUrl = urlFlag >= 0 ? args[urlFlag + 1] : null;
const PORT = Number(process.env.DAYMARK_SCREENSHOT_PORT ?? 3100);
const password = externalUrl ? process.env.DAYMARK_PASSWORD : 'screenshots-password-123';
if (!password) throw new Error('Set DAYMARK_PASSWORD to sign in to --url');
const baseUrl = externalUrl || `http://localhost:${PORT}`;
// This scenario creates OAuth connections and audit activity, so use only disposable data.
const usesMcp = cycle === 'cycle-19' || cycle === 'cycle-22';
if (usesMcp && externalUrl) throw new Error(`${cycle} requires its disposable server; omit --url.`);
// `guide` writes the in-app Help screenshots next to the guide source.
const outDir = cycle === 'guide' ? path.resolve('docs', 'guide', 'images') : path.resolve('docs', 'releases', cycle, 'images');
fs.mkdirSync(outDir, { recursive: true });

const VIEWPORTS = {
  tablet: { viewport: { width: 1280, height: 800 }, hasTouch: true },
  tabletPortrait: { viewport: { width: 800, height: 1280 }, hasTouch: true },
  desktop: { viewport: { width: 1440, height: 900 } },
  wide: { viewport: { width: 1920, height: 1080 } },
  android: { viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
  laptop: { viewport: { width: 1024, height: 768 } },
  narrow: { viewport: { width: 900, height: 800 } },
};

// { name, viewport, signedOut?, prepare?(page), selector? } - extend per cycle.
// Context setup seeds the sample vault before opening the server app.
const loadSample = async (page) => {
  await page.locator('[data-day-label]').filter({ hasText: /^Today$/ }).waitFor();
  await page.getByRole('button', { name: /sync: synced/i }).waitFor({ timeout: 20000 });
  await page.waitForTimeout(500);
  // Dismiss any toast so it does not cover the shot
  await page.getByRole('button', { name: 'Dismiss' }).click().catch(() => {});
};
const then = (...steps) => async (page) => {
  await loadSample(page);
  for (const step of steps) {
    await step(page);
    await page.waitForTimeout(350);
  }
};
const click = (role, name) => (page) => page.getByRole(role, { name }).first().click();
const settings = (page) => page.getByRole('dialog', { name: 'Settings', exact: true });
const closeSettings = (page) => settings(page).getByRole('button', { name: 'Close', exact: true }).click();
const chooseTheme = async (page, dark) => {
  await click('button', /^settings$/i)(page);
  await settings(page).getByRole('button', { name: dark ? /Dark$/ : /Light$/ }).click();
  await page.waitForFunction((theme) => JSON.parse(localStorage.getItem('daymark_theme') || 'null')?.theme === theme
    && document.documentElement.classList.contains('dark') === (theme === 'dark'), dark ? 'dark' : 'light');
  await closeSettings(page);
};
const photoToday = async (page) => {
  await click('button', /^settings$/i)(page);
  // A reproducible local landscape-like gradient; no downloaded or private photo.
  const data = await page.evaluate(() => {
    const c = document.createElement('canvas'); c.width = 1600; c.height = 1000;
    const ctx = c.getContext('2d'), gradient = ctx.createLinearGradient(0, 0, 1600, 1000);
    gradient.addColorStop(0, '#86a5bb'); gradient.addColorStop(0.5, '#c4c8ab'); gradient.addColorStop(1, '#365b49');
    ctx.fillStyle = gradient; ctx.fillRect(0, 0, c.width, c.height);
    return c.toDataURL('image/png').split(',')[1];
  });
  await page.getByLabel('Add background photo', { exact: true }).setInputFiles({ name: 'calm-background.png', mimeType: 'image/png', buffer: Buffer.from(data, 'base64') });
  await page.getByRole('button', { name: 'Select photo 1', exact: true }).waitFor();
  await closeSettings(page);
  await page.waitForFunction(() => [...document.querySelectorAll('[style]')].some((el) => el.style.backgroundImage.includes('blob:')));
};
const phoneHeader = async (page) => {
  await click('button', /^settings$/i)(page);
  await page.getByRole('button', { name: 'Header colour #1e3a5f', exact: true }).click();
  await closeSettings(page);
};
const weekRowsShot = async (page, today) => {
  await loadSample(page);
  await click('button', /^calendar$/i)(page);
  // Calendar initially selects the most recent past document. Select Today
  // before switching to Week, especially on Sundays and month boundaries.
  const todayCell = page.locator(`button[data-date="${today}"]`);
  // The initially selected yesterday can be in the preceding month's grid.
  if (!await todayCell.count()) await page.getByRole('button', { name: 'Next month', exact: true }).click();
  await todayCell.click();
  await click('button', /^week$/i)(page);
  await page.locator('button[data-date][aria-pressed="true"]').scrollIntoViewIfNeeded();
};
const cycle9Vault = (today) => {
  const timestamp = `${today}T08:00:00Z`;
  const note = (id, title, content) => ({ id, title, content, folder: 'Fieldwork', tags: [], pinned: false, createdAt: timestamp, updatedAt: timestamp });
  return {
    docs: [{ date: today, type: 'daily', updatedAt: timestamp, headings: [{ name: 'Work', notesContent: '', items: [
      'Review field observations', 'Confirm sampling locations', 'Charge the camera', 'Pack water testing kit',
      'Print river access map', 'Check weather forecast', 'Prepare specimen labels', 'Book the survey boat',
      'Brief the field team', 'Upload survey coordinates', 'Check safety equipment', 'Send tomorrow’s field plan',
    ].map((title, order) => ({ id: `c9-task-${order}`, title, status: 'not-started', createdDate: today, originalNoteDate: today, heading: 'Work', order, historyLog: [] })) }] }],
    notes: [
      note('c9-rich', 'River survey — field plan', '# River survey\n\n## Before we leave\n\n- Check the water testing kit\n- Pack spare batteries\n\n- [x] Confirm access with the ranger\n- [ ] Label the sample bottles\n\n| Site | Time | Lead |\n| --- | --- | --- |\n| North bridge | 09:00 | Maya |\n| Willow bend | 10:30 | Linh |\n\n> [!TIP] Keep samples cool\n> Store bottles in the insulated bag after collection.'),
      note('c9-table', 'Water quality — sample register', '## Sample register\n\nMorning readings from the north-bank survey.\n\n| Site | Temperature | pH | Clarity | Follow-up |\n| --- | --- | --- | --- | --- |\n| North bridge | 21 °C | 7.2 | Clear | Baseline recorded |\n| Willow bend | 22 °C | 7.0 | Slight haze | Repeat after rain |\n| Old ferry | 21 °C | 7.1 | Clear | Photograph bank |\n| Meadow inlet | 23 °C | 6.9 | Cloudy | Collect second sample |'),
      note('c9-mermaid', 'Survey workflow', '## From river to report\n\nEach sample follows the same review process.\n\n```mermaid\nflowchart LR\n  A[Collect sample] --> B[Record readings]\n  B --> C{Within baseline?}\n  C -->|Yes| D[Archive result]\n  C -->|No| E[Repeat measurement]\n  E --> B\n```'),
      note('c9-paste', 'Research assistant — pasted plan', ''),
    ],
  };
};
const cycle9Note = (title, ready) => then(async (page) => {
  await click('button', /^notes$/i)(page);
  await page.getByRole('button').filter({ has: page.getByText(title, { exact: true }) }).click();
  await page.getByRole('textbox', { name: 'Note rich text', exact: true }).waitFor();
  if (ready) await ready(page);
});
const cycle9Menu = then(async (page) => {
  const trigger = page.getByRole('button', { name: 'More actions for "Send tomorrow’s field plan"', exact: true });
  await trigger.scrollIntoViewIfNeeded();
  if (page.viewportSize().width >= 768) await trigger.evaluate((el) => el.scrollIntoView({ block: 'end' }));
  await trigger.click();
  await page.getByRole('menu').getByRole('menuitem').first().waitFor();
});
const cycle11Vault = (today) => {
  const stamp = (day) => `${today}T0${day}:00:00Z`;
  const note = (id, title, folder, content, tags, hour, extra = {}) => ({ id, title, folder, content, tags, pinned: false, createdAt: stamp(hour), updatedAt: stamp(hour), ...extra });
  return {
    ...cycle7Fixture(today),
    notes: [
      note('c11-streams', 'Java streams', 'Tech/Java', '# Java streams\n\nA stream pipeline filters, maps and collects elements without changing the source collection.\n\nSee also [[Java collectors]].', ['java'], 1),
      note('c11-collectors', 'Java collectors', 'Tech/Java', '# Java collectors\n\nCollectors end a stream pipeline: groupingBy builds a map of lists, joining builds a string and toList collects the elements.\n\nPractice: group the library books by author with a stream pipeline.', ['java', 'practice'], 2),
      note('c11-records', 'Java records', 'Tech/Java', '# Java records\n\nRecords are compact immutable classes. Use a record as the key when a stream pipeline groups elements into a map.', ['java'], 3),
      note('c11-asyncio', 'Python asyncio', 'Tech/Python', '# Python asyncio\n\nCoroutines, tasks and the event loop run many waiting operations without threads.', ['python'], 4),
      note('c11-atomic', 'Atomic Habits notes', 'Reading', '# Atomic Habits\n\nSmall habits compound. Make the cue obvious and the habit easy to repeat each day.', ['reading', 'habits'], 5),
      note('c11-deep', 'Deep Work notes', 'Reading', '# Deep Work\n\nProtect long blocks of focus. Plan the day so shallow tasks do not crowd out deep work.', ['reading'], 6),
      note('c11-roadmap', 'Daymark roadmap', 'Projects/Daymark', '# Daymark roadmap\n\nFolders, related notes and a knowledge graph for the notebook. Review the habits tracker next.', ['project'], 7),
      note('c11-review', 'Weekly review', '', '# Weekly review\n\nLook back at the week, plan the next focus blocks and move loose ideas into notes.', ['review'], 8),
    ],
  };
};
const cycle11Note = (title) => then(async (page) => {
  await click('button', /^notes$/i)(page);
  await page.getByRole('button').filter({ has: page.getByText(title, { exact: true }) }).first().click();
  await page.getByRole('textbox', { name: 'Note rich text', exact: true }).waitFor();
  const link = page.getByRole('complementary', { name: 'Related panel', exact: true }).getByRole('button', { name: 'Link', exact: true });
  if (await page.getByRole('complementary', { name: 'Related panel', exact: true }).count()) await link.first().waitFor({ timeout: 10000 }).catch(() => {});
});
const cycle11Graph = then((page) => page.emulateMedia({ reducedMotion: 'reduce' }), click('button', /^notes$/i),
  // Open a Java note first so the graph starts with it selected and its suggestions in the Detail pane.
  (page) => page.getByRole('button').filter({ has: page.getByText('Java collectors', { exact: true }) }).first().click(),
  click('button', /^graph$/i), async (page) => {
  await page.getByRole('img', { name: /^Knowledge graph:/ }).waitFor();
  await page.getByText('Finding suggestions…').waitFor({ state: 'detached', timeout: 15000 }).catch(() => {});
});
// Cycle 12: one Notes navigation column. Same sample vault as cycle 11 with one pinned note.
const cycle12Vault = (today) => {
  const vault = cycle11Vault(today);
  vault.notes = vault.notes.map((n) => (n.id === 'c11-roadmap' ? { ...n, pinned: true } : n));
  return vault;
};
const cycle12Open = (title) => then(click('button', /^notes$/i), async (page) => {
  // Folders start collapsed unless they contain the open note: expand Tech, then Java.
  for (const folder of ['Tech', 'Java']) {
    const row = page.getByRole('treeitem', { name: new RegExp(`^${folder}, folder`) }).first();
    if (await row.getAttribute('aria-expanded') === 'false') await row.click();
  }
  await page.getByRole('treeitem', { name: new RegExp(`^${title}`) }).first().click();
  await page.getByRole('textbox', { name: 'Note rich text', exact: true }).waitFor();
  const related = page.getByRole('complementary', { name: 'Related panel', exact: true });
  if (await related.count()) await related.getByRole('button', { name: 'Link', exact: true }).first().waitFor({ timeout: 10000 }).catch(() => {});
});
const cycle12Graph = then(click('button', /^notes$/i), async (page) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.getByRole('radiogroup', { name: 'Notes presentation' }).getByText('Graph', { exact: true }).click();
  await page.getByRole('img', { name: /^Knowledge graph:/ }).waitFor();
  await page.getByText('Finding suggestions…').waitFor({ state: 'detached', timeout: 15000 }).catch(() => {});
});
// Each ink scene creates its notebook through the same UI used by the owner.
const cycle14Ink = (paper = 'Lined', phone = false) => async page => {
  await page.evaluate(() => localStorage.setItem('dm.ink.penSeen', '1'));
  await page.reload({ waitUntil: 'networkidle' });
  await page.evaluate(() => document.documentElement.style.setProperty('--dm-safe-top', '24px'));
  await createNotebook(page, paper, 'Field study notebook');
  await writeTwoStrokes(page);
  await waitInk(page, 2);
  if (phone) {
    await page.evaluate(() => localStorage.removeItem('dm.ink.penSeen'));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload({ waitUntil: 'networkidle' });
    await openNotes(page);
    await page.getByRole('treeitem', { name: 'Field study notebook', exact: true }).click();
    await inkCanvas(page).waitFor();
    if (await page.getByRole('toolbar', { name: 'Writing tools', exact: true }).count()) throw new Error('Phone screenshot must be read only');
    // The screenshot must show the strokes, not an empty page captured before they paint.
    await inkCanvas(page).evaluate(el => new Promise((resolve, reject) => {
      const started = performance.now();
      const painted = () => el.getContext('2d').getImageData(0, 0, el.width, el.height).data.some((v, i) => i % 4 === 3 && v > 0);
      const poll = () => painted() ? resolve() : performance.now() - started > 5000 ? reject(new Error('Read-only page shows no ink')) : requestAnimationFrame(poll);
      poll();
    }));
  }
};
const cycle14Highlight = async page => {
  await openNotes(page);
  await page.getByRole('treeitem', { name: 'Study reading', exact: true }).click();
  await highlightWords(page);
};
// Cycle 17: pen writing and full screen. The notebook is written through the real pen path (CDP pen
// events): freehand ink, draw-and-hold shapes and a text box.
const cycle17Held = async (page, points) => {
  const session = await page.context().newCDPSession(page);
  try {
    const send = (type, { x, y }, buttons) => session.send('Input.dispatchMouseEvent', { type, x, y, pointerType: 'pen', button: buttons || type === 'mouseReleased' ? 'left' : 'none', buttons, force: 0.5 });
    await send('mouseMoved', points[0], 0);
    await send('mousePressed', points[0], 1);
    for (const point of points.slice(1)) await send('mouseMoved', point, 1);
    await send('mouseMoved', points.at(-1), 1);
    await page.waitForTimeout(800); // a stationary hold past the 500 ms recognition threshold
    await send('mouseReleased', points.at(-1), 0);
  } finally { await session.detach(); }
};
const cycle17Tool = async (page, name) => {
  const button = page.getByRole('button', { name, exact: true }).first();
  if (await button.getAttribute('aria-pressed') !== 'true') await button.click();
};
const cycle17Notebook = async page => {
  await page.evaluate(() => localStorage.setItem('dm.ink.penSeen', '1'));
  await page.reload({ waitUntil: 'networkidle' });
  await page.evaluate(() => document.documentElement.style.setProperty('--dm-safe-top', '24px'));
  await createNotebook(page, 'Lined', 'Project brainstorm');
  await writeTwoStrokes(page);
  const box = await inkCanvas(page).boundingBox();
  const at = (fx, fy) => ({ x: box.x + box.width * fx, y: box.y + box.width * fy });
  // A rough box and a rough triangle, each held still at the end so they snap.
  await cycle17Held(page, [at(0.08, 0.36), at(0.3, 0.37), at(0.31, 0.5), at(0.09, 0.51), at(0.08, 0.37)]);
  await cycle17Held(page, [at(0.45, 0.52), at(0.55, 0.35), at(0.66, 0.52), at(0.455, 0.52)]);
  await cycle17Held(page, [at(0.33, 0.44), at(0.42, 0.445)]);
  await penDrag(page, [at(0.72, 0.38), at(0.78, 0.42), at(0.86, 0.37), at(0.9, 0.45)]);
  await waitInk(page, 6);
  await cycle17Tool(page, 'Text');
  await inkCanvas(page).click({ position: { x: box.width * 0.08, y: box.width * 0.6 } });
  await page.getByRole('textbox', { name: 'Text box text', exact: true }).pressSequentially('Launch ideas: share the board on Friday');
  await page.getByRole('textbox', { name: 'Title', exact: true }).click();
  await page.locator('[data-ink-text]').waitFor();
  await cycle17Tool(page, 'Pen');
  return { box, at };
};
const cycle17FullScreen = async page => {
  await cycle17Notebook(page);
  await page.getByRole('button', { name: 'Full screen', exact: true }).click();
  await page.getByRole('toolbar', { name: 'Writing tools', exact: true }).and(page.locator('[aria-orientation="vertical"]')).waitFor();
  await page.waitForTimeout(400);
};
const cycle17Selection = async page => {
  const { at } = await cycle17Notebook(page);
  await cycle17Tool(page, 'Select');
  await penDrag(page, [at(0.05, 0.33), at(0.7, 0.33), at(0.7, 0.55), at(0.05, 0.55), at(0.05, 0.33)]);
  await page.getByRole('toolbar', { name: 'Selection actions', exact: true }).waitFor();
};
const cycle17TextBox = async page => {
  const { box } = await cycle17Notebook(page);
  await cycle17Tool(page, 'Text');
  await page.locator('[data-ink-text]').click();
  const bar = page.getByRole('toolbar', { name: 'Text box', exact: true });
  await bar.waitFor();
  await bar.getByRole('button', { name: 'Larger text', exact: true }).click();
  await bar.getByRole('button', { name: 'Larger text', exact: true }).click();
  void box;
};
const cycle17Typed = then(async page => {
  await openNotes(page);
  await page.getByRole('treeitem', { name: /weekly sprint sync/i }).first().click();
  await page.getByRole('button', { name: 'Full screen', exact: true }).click();
  await page.getByRole('button', { name: 'Exit full screen', exact: true }).waitFor();
});
// Cycle 18 and the in-app guide: tagged project notes and two short notes that are Possibly related.
const cycle18Vault = (today) => {
  const vault = cycle11Vault(today);
  const stamp = (hour) => `${today}T1${hour}:00:00Z`;
  const note = (id, title, folder, content, hour) => ({ id, title, folder, content, tags: [], pinned: false, createdAt: stamp(hour), updatedAt: stamp(hour) });
  vault.notes.push(
    note('c18-kickoff', 'Daymark kickoff', 'Projects/Daymark', '# Daymark kickoff\n\nAgree the scope for tags and the new Help. #project/daymark #planning\n\nNext: [[Budget review]]', 1),
    note('c18-budget', 'Budget review', 'Projects/Daymark', '# Budget review\n\nHosting for the sync server stays under ten dollars a month. #project/daymark', 2),
    note('c18-launch', 'Launch checklist', 'Projects/Daymark', '# Launch checklist\n\n- [ ] Screenshots\n- [ ] Release notes\n\n#project/daymark #release', 3),
    note('c18-sync-a', 'Weekend thoughts', '', 'The sync conflict showed again on the tablet.', 4),
    note('c18-sync-b', 'Bug list', '', 'Conflict after sync, phone lost an edit.', 5),
  );
  return vault;
};
const cycle18Open = async (page, title) => {
  await openNotes(page);
  // Notes inside collapsed folders are found through the Notes search box.
  await page.getByRole('searchbox', { name: 'Search notes' }).fill(title);
  await page.getByRole('treeitem', { name: new RegExp(`^${title}`) }).first().click();
  await page.getByRole('button', { name: 'Clear search' }).click().catch(() => {});
};
const cycle18Tags = then(async page => {
  await openNotes(page);
  await page.getByRole('region', { name: 'Tags', exact: true }).getByRole('button', { name: /^#project,/ }).click();
  await page.getByRole('treeitem', { name: /^Daymark kickoff/ }).first().click();
  await page.getByRole('complementary', { name: 'Related panel', exact: true }).getByRole('button', { name: 'Link', exact: true }).first().waitFor({ timeout: 15000 });
  await page.mouse.move(5, 895);
});
const cycle18Chips = then(async page => {
  await cycle18Open(page, 'Daymark kickoff');
  await page.locator('.dm-tag').first().waitFor();
  await page.getByRole('complementary', { name: 'Related panel', exact: true }).getByRole('button', { name: 'Link', exact: true }).first().waitFor({ timeout: 15000 });
});
const cycle18Related = then(async page => {
  await cycle18Open(page, 'Weekend thoughts');
  await page.getByRole('region', { name: 'Possibly related notes' }).or(page.locator('[aria-label="Possibly related notes"]')).first().waitFor({ timeout: 15000 });
});
const cycle18Linking = then(async page => {
  await cycle18Open(page, 'Launch checklist');
  const editor = page.getByRole('textbox', { name: 'Note rich text', exact: true });
  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' [[Bud');
  await page.waitForTimeout(600);
});
const cycle18Graph = then((page) => page.emulateMedia({ reducedMotion: 'reduce' }), async page => {
  await cycle18Open(page, 'Daymark kickoff');
  await page.getByRole('radio', { name: 'Graph', exact: true }).click();
  await page.getByRole('img', { name: /^Knowledge graph:/ }).waitFor();
  await page.getByText('Finding suggestions…').waitFor({ state: 'detached', timeout: 15000 }).catch(() => {});
  // Show the tag view: faint tag lines, filtered to #project and its nested tags.
  await page.getByRole('checkbox', { name: 'Tag lines', exact: true }).check();
  await page.getByRole('combobox', { name: 'Tag', exact: true }).selectOption('project');
  await page.waitForTimeout(800);
});
const cycle18FirstTask = then(async page => {
  await page.keyboard.press('Control+k');
  await page.keyboard.type('Water the plants');
  await page.keyboard.press('Enter');
  await page.mouse.move(700, 880);
  // Settings (opened to choose the theme) hands focus back to its rail button; drop it so no tooltip shows.
  await page.evaluate(() => (document.activeElement)?.blur?.());
  await page.waitForTimeout(500);
});
const cycle18Help = (topic, { search, platform, list } = {}) => then(async page => {
  const rail = page.getByRole('button', { name: 'Help', exact: true });
  if (await rail.count()) await rail.first().click(); else await page.keyboard.press('?');
  const help = page.getByRole('dialog', { name: 'Help', exact: true });
  await help.waitFor();
  if (list) { await help.getByRole('button', { name: 'All topics' }).click().catch(() => {}); return; }
  if (search) {
    await help.getByRole('searchbox', { name: 'Search help' }).fill(search);
    await help.getByRole('navigation', { name: 'Help topics' }).getByRole('button').first().click();
  }
  if (topic) await help.getByRole('navigation', { name: 'Help topics' }).getByRole('button', { name: topic, exact: true }).click();
  if (platform) await help.getByRole('group', { name: 'Help platform' }).getByRole('button', { name: platform, exact: true }).click();
});
// Real consent and tool calls against the disposable server, without an owner's AI accounts.
const cycle19Consent = async (page) => {
  await loadSample(page);
  // Remove this scenario's prior connections between shots; leave their audit trail visible.
  const session = await signIn(page.context(), baseUrl, password);
  const headers = { Authorization: `Bearer ${session.accessToken}` };
  const overviewResponse = await page.request.get(`${baseUrl}/api/mcp`, { headers });
  if (!overviewResponse.ok()) throw new Error(`Screenshot MCP overview failed: ${overviewResponse.status()}`);
  const overview = await overviewResponse.json();
  for (const connection of overview.connections.filter(c => c.clientName === 'Cycle 19 screenshots')) {
    const revoked = await page.request.delete(`${baseUrl}/api/mcp/connections/${connection.id}`, { headers });
    if (!revoked.ok()) throw new Error(`Screenshot connection cleanup failed: ${revoked.status()}`);
  }
  const redirectUri = `${baseUrl}/__cycle19_callback`;
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const response = await page.request.post(`${baseUrl}/register`, { data: {
    client_name: 'Cycle 19 screenshots', redirect_uris: [redirectUri],
    grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none',
  } });
  if (!response.ok()) throw new Error(`Screenshot OAuth registration failed: ${response.status()}`);
  const client = await response.json();
  const params = new URLSearchParams({
    client_id: client.client_id, redirect_uri: redirectUri, response_type: 'code',
    code_challenge: challenge, code_challenge_method: 'S256', resource: `${baseUrl}/mcp`, scope: 'daymark',
  });
  await page.goto(`${baseUrl}/authorize?${params}`);
  await page.getByRole('heading', { name: 'Connect Cycle 19 screenshots', exact: true }).waitFor();
  await page.getByLabel('Connection name', { exact: true }).fill('Personal assistant');
  await page.getByLabel('Daymark password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByLabel('Everything', { exact: true }).check(); // the scope step appears once the password is verified
  return { clientId: client.client_id, redirectUri, verifier };
};
/** Connects through the real consent page and makes the given MCP tool calls. */
const connectAssistant = async (page, calls) => {
  const { clientId, redirectUri, verifier } = await cycle19Consent(page);
  await page.route(redirectUri + '?*', route => route.fulfill({ contentType: 'text/html', body: '<title>Connected</title>' }));
  await Promise.all([
    page.waitForURL(redirectUri + '?*'),
    page.getByRole('button', { name: 'Allow access', exact: true }).click(),
  ]);
  const code = new URL(page.url()).searchParams.get('code');
  if (!code) throw new Error('Screenshot consent did not return an authorization code.');
  const response = await page.request.post(`${baseUrl}/token`, { form: {
    grant_type: 'authorization_code', client_id: clientId, redirect_uri: redirectUri, code, code_verifier: verifier,
  } });
  if (!response.ok()) throw new Error(`Screenshot token exchange failed: ${response.status()}`);
  const tokens = await response.json();
  const client = new Client({ name: 'cycle-19-screenshots', version: '1.0.0' });
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${tokens.access_token}` } },
    }));
    for (const [name, args] of calls) {
      const result = await client.callTool({ name, arguments: args });
      if (result.isError) throw new Error(`Screenshot MCP call failed: ${name}: ${result.content?.[0]?.text}`);
    }
  } finally { await client.close(); }
};
const cycle19Connections = async (page) => {
  await connectAssistant(page, [['ping', {}], ['get_day_summary', {}]]);
  await page.goto(baseUrl);
  await loadSample(page);
  await click('button', /^settings$/i)(page);
  await settings(page).getByRole('tab', { name: 'AI connections', exact: true }).click();
  await settings(page).getByLabel('Connector address', { exact: true }).waitFor();
  await settings(page).getByText(/get_day_summary/).first().waitFor();
};

// Cycle 22: events an AI connection schedules through the real MCP tools.
const cycle22Events = async (page, today) => {
  const zone = 'Asia/Ho_Chi_Minh';
  await connectAssistant(page, [
    ['list_events', { from: today }],
    ['create_event', { title: 'Team daily sync', heading: 'Work', date: today, startTime: '11:00', endTime: '11:30', timeZone: zone, checklist: ['Share blockers'] }],
    ['create_event', { title: 'Client review', heading: 'Work', date: today, startTime: '15:00', durationMinutes: 60, timeZone: 'Europe/London' }],
    ['get_day_summary', { date: today }],
  ]);
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
  await loadSample(page);
  await page.getByRole('article', { name: 'Event: Team daily sync' }).first().waitFor();
};
const cycle22Activity = async (page, today) => {
  await cycle22Events(page, today);
  await click('button', /^settings$/i)(page);
  await settings(page).getByRole('tab', { name: 'AI connections', exact: true }).click();
  await settings(page).getByText(/create_event/).first().waitFor();
  await settings(page).getByRole('heading', { name: 'Activity', exact: true }).scrollIntoViewIfNeeded();
};

// Cycle 20: a task description whose [[link]] opens a note in a nested folder.
const CYCLE20_NOTE = 'Refresh the open page after AI changes';
const cycle20Vault = (today) => {
  const vault = cycle11Vault(today);
  vault.notes.push({ id: 'c20-bug', title: CYCLE20_NOTE, folder: 'Daymark/Bugs', tags: [], pinned: false, createdAt: `${today}T09:00:00Z`, updatedAt: `${today}T09:00:00Z`,
    content: `# ${CYCLE20_NOTE}

## Expected

Task additions, status changes and note edits made by an AI connection appear on the open page without a reload.` });
  return vault;
};
const cycle20TaskLink = then(async (page) => {
  await page.getByRole('button', { name: /^new task/i }).first().click();
  await page.getByPlaceholder(/what do you need to do/i).fill('Live refresh for AI changes');
  await page.getByRole('button', { name: /^add task$/i }).click();
  await page.getByRole('button', { name: 'Live refresh for AI changes', exact: true }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Live refresh for AI changes', exact: true });
  await sheet.getByLabel('Notes', { exact: true }).fill(`Show changes made by an AI connection without a reload.

Steps and expected behaviour: [[${CYCLE20_NOTE}]]`);
  await sheet.getByRole('heading', { name: 'Checklist', exact: true }).click(); // blur saves and shows the rendered notes
  await sheet.locator('[data-internal-note]').waitFor();
  await page.getByRole('button', { name: 'Dismiss' }).click().catch(() => {}); // the "Added to" toast
});

const cycle21Ready = async (page) => {
  await page.locator('[data-day-label]').waitFor();
  await page.getByRole('button', { name: /sync: synced/i }).waitFor({ timeout: 20000 });
};
const cycle21DismissAllWarnings = async (page) => {
  const queue = page.getByRole('region', { name: 'Upcoming event warnings', exact: true });
  for (let index = 0; index < 20 && await queue.count(); index += 1) {
    const dismiss = queue.getByRole('button', { name: /^Dismiss / }).first();
    if (!await dismiss.count()) break;
    await dismiss.click();
  }
};
const cycle21DismissWarning = async (page) => {
  const queue = page.getByRole('region', { name: 'Upcoming event warnings', exact: true });
  if (await queue.count()) await queue.getByRole('button', { name: /Dismiss C21 Upcoming warning preview/ }).click();
};
const cycle21Mixed = async (page) => {
  await cycle21Ready(page);
  await cycle21DismissWarning(page);
  await page.getByRole('button', { name: 'C21 Partner planning session', exact: true }).waitFor();
  await page.locator('[data-event-id="c21-duration-only"]').waitFor();
};
const cycle21Editor = async (page) => {
  await cycle21Mixed(page);
  await page.getByRole('button', { name: 'C21 Partner planning session', exact: true }).click();
  await page.getByRole('dialog', { name: 'Edit event', exact: true }).waitFor();
};
const cycle21Calendar = async (page) => {
  await cycle21Mixed(page);
  await page.getByRole('button', { name: 'Calendar', exact: true }).first().click();
  const tomorrow = await page.evaluate(() => { const date = new Date(); date.setDate(date.getDate() + 1); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`; });
  let cell = page.locator(`button[data-date="${tomorrow}"]`);
  if (!await cell.count()) { await page.getByRole('button', { name: 'Next month', exact: true }).click(); cell = page.locator(`button[data-date="${tomorrow}"]`); }
  await cell.click();
  const continuation = page.locator('[data-calendar-event-id="c21-midnight"]');
  await continuation.waitFor();
  await continuation.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  if (await page.evaluate(() => window.innerWidth < 768)) {
    const rowBox = await continuation.boundingBox();
    const navigationBox = await page.getByRole('navigation', { name: 'Main', exact: true }).boundingBox();
    if (!rowBox || !navigationBox || rowBox.y + rowBox.height > navigationBox.y) {
      throw new Error(`Calendar continuation row is obscured by phone navigation: row=${JSON.stringify(rowBox)}, navigation=${JSON.stringify(navigationBox)}`);
    }
  }
};
const cycle21EventWeek = async (page) => {
  await cycle21Ready(page);
  await cycle21DismissAllWarnings(page);
  await page.getByRole('button', { name: 'Calendar', exact: true }).first().click();
  await page.getByRole('group', { name: 'Calendar view', exact: true }).getByRole('button', { name: 'Events week', exact: true }).click();
  await page.locator('[data-event-week-scroll]').waitFor();
  await page.getByText('C21 Design review', { exact: true }).waitFor();
};
const cycle21WarningSettings = async (page) => {
  await cycle21Ready(page);
  await cycle21DismissWarning(page);
  await click('button', /^settings$/i)(page);
  await settings(page).getByRole('tab', { name: 'Event warnings', exact: true }).click();
  await settings(page).getByLabel('Minutes before start', { exact: true }).waitFor();
};
const cycle21WarningQueue = async (page) => {
  await cycle21Ready(page);
  await page.getByRole('region', { name: 'Upcoming event warnings', exact: true }).waitFor();
};
const SHOTS = [
  // Cycle 21: events share daily sections, Calendar projects overnight spans, and warnings stay in-app.
  { name: 'events-mixed-desktop', viewport: 'desktop', cycles: ['cycle-21'], prepare: cycle21Mixed },
  { name: 'events-mixed-desktop-dark', viewport: 'desktop', dark: true, cycles: ['cycle-21'], prepare: cycle21Mixed },
  { name: 'events-mixed-android', viewport: 'android', cycles: ['cycle-21'], prepare: cycle21Mixed },
  { name: 'events-mixed-android-dark', viewport: 'android', dark: true, cycles: ['cycle-21'], prepare: cycle21Mixed },
  { name: 'event-editor-desktop', viewport: 'desktop', cycles: ['cycle-21'], prepare: cycle21Editor },
  { name: 'event-editor-desktop-dark', viewport: 'desktop', dark: true, cycles: ['cycle-21'], prepare: cycle21Editor },
  { name: 'event-editor-android', viewport: 'android', cycles: ['cycle-21'], prepare: cycle21Editor },
  { name: 'event-editor-android-dark', viewport: 'android', dark: true, cycles: ['cycle-21'], prepare: cycle21Editor },
  { name: 'events-calendar-desktop', viewport: 'desktop', cycles: ['cycle-21'], prepare: cycle21Calendar },
  { name: 'events-calendar-desktop-dark', viewport: 'desktop', dark: true, cycles: ['cycle-21'], prepare: cycle21Calendar },
  { name: 'events-calendar-android', viewport: 'android', cycles: ['cycle-21'], prepare: cycle21Calendar },
  { name: 'events-calendar-android-dark', viewport: 'android', dark: true, cycles: ['cycle-21'], prepare: cycle21Calendar },
  { name: 'events-week-desktop', viewport: 'desktop', cycles: ['cycle-21'], prepare: cycle21EventWeek },
  { name: 'events-week-desktop-dark', viewport: 'desktop', dark: true, cycles: ['cycle-21'], prepare: cycle21EventWeek },
  { name: 'events-week-android', viewport: 'android', cycles: ['cycle-21'], prepare: cycle21EventWeek },
  { name: 'events-week-android-dark', viewport: 'android', dark: true, cycles: ['cycle-21'], prepare: cycle21EventWeek },
  { name: 'event-warning-settings-desktop', viewport: 'desktop', cycles: ['cycle-21'], prepare: cycle21WarningSettings },
  { name: 'event-warning-settings-desktop-dark', viewport: 'desktop', dark: true, cycles: ['cycle-21'], prepare: cycle21WarningSettings },
  { name: 'event-warning-settings-android', viewport: 'android', cycles: ['cycle-21'], prepare: cycle21WarningSettings },
  { name: 'event-warning-settings-android-dark', viewport: 'android', dark: true, cycles: ['cycle-21'], prepare: cycle21WarningSettings },
  { name: 'event-warning-queue-desktop', viewport: 'desktop', cycles: ['cycle-21'], prepare: cycle21WarningQueue },
  { name: 'event-warning-queue-desktop-dark', viewport: 'desktop', dark: true, cycles: ['cycle-21'], prepare: cycle21WarningQueue },
  { name: 'event-warning-queue-android', viewport: 'android', cycles: ['cycle-21'], prepare: cycle21WarningQueue },
  { name: 'event-warning-queue-android-dark', viewport: 'android', dark: true, cycles: ['cycle-21'], prepare: cycle21WarningQueue },
  // Cycle 20: task notes render [[links]] that open the note.
  { name: 'task-note-link-desktop', viewport: 'desktop', cycles: ['cycle-20'], prepare: cycle20TaskLink },
  { name: 'task-note-link-mobile', viewport: 'android', cycles: ['cycle-20'], prepare: cycle20TaskLink },
  { name: 'linked-note-opened', viewport: 'desktop', cycles: ['cycle-20'], prepare: async (page, today) => {
    await cycle20TaskLink(page, today);
    await page.locator('[data-internal-note]').first().click();
    await page.getByRole('textbox', { name: 'Note rich text', exact: true }).waitFor();
  } },
  // Cycle 19: real OAuth consent, AI connections and populated Activity.
  { name: 'ai-connections-desktop', viewport: 'desktop', cycles: ['cycle-19'], prepare: cycle19Connections },
  { name: 'ai-connections-mobile', viewport: 'android', cycles: ['cycle-19'], prepare: cycle19Connections },
  { name: 'consent', viewport: 'desktop', fullPage: true, cycles: ['cycle-19'], prepare: cycle19Consent },
  { name: 'activity', viewport: 'desktop', cycles: ['cycle-19'], prepare: async (page) => {
    await cycle19Connections(page);
    await settings(page).getByRole('heading', { name: 'Activity', exact: true }).scrollIntoViewIfNeeded();
  } },
  // Cycle 22: events created over MCP, shown in Today and in Activity.
  { name: 'mcp-events-desktop', viewport: 'desktop', cycles: ['cycle-22'], prepare: cycle22Events },
  { name: 'mcp-events-android', viewport: 'android', cycles: ['cycle-22'], prepare: cycle22Events },
  { name: 'mcp-events-activity', viewport: 'desktop', cycles: ['cycle-22'], prepare: cycle22Activity },
  // In-app guide screenshots (node scripts/capture-screenshots.mjs guide -> docs/guide/images)
  { name: 'first-task', viewport: 'desktop', cycles: ['guide'], prepare: cycle18FirstTask },
  { name: 'tags', viewport: 'desktop', cycles: ['guide'], prepare: cycle18Tags },
  { name: 'tags-dark', viewport: 'desktop', dark: true, cycles: ['guide'], prepare: cycle18Tags },
  { name: 'linking', viewport: 'desktop', cycles: ['guide'], prepare: cycle18Linking },
  { name: 'related', viewport: 'desktop', cycles: ['guide'], prepare: cycle18Related },
  { name: 'related-dark', viewport: 'desktop', dark: true, cycles: ['guide'], prepare: cycle18Related },
  { name: 'graph', viewport: 'tablet', cycles: ['guide'], prepare: cycle18Graph },
  { name: 'handwriting-rail', viewport: 'tablet', cycles: ['guide'], prepare: cycle17FullScreen },
  // Cycle 18 release
  { name: 'tags-section', viewport: 'desktop', cycles: ['cycle-18'], prepare: cycle18Tags },
  { name: 'tag-chips', viewport: 'desktop', cycles: ['cycle-18'], prepare: cycle18Chips },
  { name: 'related-reasons', viewport: 'desktop', cycles: ['cycle-18'], prepare: cycle18Related },
  { name: 'graph-tags', viewport: 'tablet', cycles: ['cycle-18'], prepare: cycle18Graph },
  { name: 'help-desktop', viewport: 'desktop', cycles: ['cycle-18'], prepare: cycle18Help('Tags') },
  { name: 'help-desktop-dark', viewport: 'desktop', dark: true, cycles: ['cycle-18'], prepare: cycle18Help('Tags') },
  { name: 'help-search', viewport: 'desktop', cycles: ['cycle-18'], prepare: cycle18Help(null, { search: 'link notes' }) },
  { name: 'help-phone', viewport: 'android', cycles: ['cycle-18'], prepare: cycle18Help(null, { list: true }) },
  { name: 'help-tablet', viewport: 'tablet', cycles: ['cycle-18'], prepare: cycle18Help('Handwriting and pen', { platform: 'Tablet' }) },
  { name: 'fullscreen-rail', viewport: 'tablet', cycles: ['cycle-17'], prepare: cycle17FullScreen },
  { name: 'fullscreen-rail-dark', viewport: 'tablet', dark: true, cycles: ['cycle-17'], prepare: cycle17FullScreen },
  { name: 'fullscreen-portrait', viewport: 'tabletPortrait', cycles: ['cycle-17'], prepare: cycle17FullScreen },
  { name: 'selection', viewport: 'tablet', cycles: ['cycle-17'], prepare: cycle17Selection },
  { name: 'text-box', viewport: 'tablet', cycles: ['cycle-17'], prepare: cycle17TextBox },
  { name: 'text-box-dark', viewport: 'tablet', dark: true, cycles: ['cycle-17'], prepare: cycle17TextBox },
  { name: 'typed-fullscreen', viewport: 'desktop', cycles: ['cycle-17'], prepare: cycle17Typed },
  { name: 'typed-fullscreen-phone', viewport: 'android', cycles: ['cycle-17'], prepare: cycle17Typed },
  { name: 'tablet-layout', viewport: 'tablet', cycles: ['cycle-14'], prepare: cycle14Ink() },
  { name: 'tablet-layout-portrait', viewport: 'tabletPortrait', cycles: ['cycle-14'], prepare: cycle14Ink() },
  { name: 'handwritten-lined', viewport: 'tablet', cycles: ['cycle-14'], prepare: cycle14Ink('Lined') },
  { name: 'handwritten-grid', viewport: 'tablet', cycles: ['cycle-14'], prepare: cycle14Ink('Grid') },
  { name: 'typed-highlighter', viewport: 'tablet', cycles: ['cycle-14'], prepare: cycle14Highlight },
  { name: 'handwritten-phone-read-only', viewport: 'tablet', cycles: ['cycle-14'], prepare: cycle14Ink('Lined', true) },
  { name: 'notes-column', viewport: 'wide', cycles: ['cycle-12'], prepare: cycle12Open('Java collectors') },
  { name: 'notes-search', viewport: 'wide', cycles: ['cycle-12'], prepare: then(cycle12Open('Java collectors'), async (page) => {
    await page.getByRole('searchbox', { name: 'Search notes' }).fill('stream');
    await page.getByText(/notes? match/).waitFor();
  }) },
  { name: 'notes-strip', viewport: 'wide', cycles: ['cycle-12'], prepare: then(cycle12Open('Java collectors'), click('button', /^minimize notes column$/i)) },
  { name: 'notes-drawer', viewport: 'narrow', cycles: ['cycle-12'], prepare: then(click('button', /^notes$/i), async (page) => {
    const drawer = page.getByRole('dialog');
    if (!await drawer.count()) await page.getByRole('button', { name: 'Notes', exact: true }).last().click();
    await page.getByRole('tree', { name: 'Notes' }).waitFor();
  }) },
  { name: 'notes-graph', viewport: 'wide', cycles: ['cycle-12'], prepare: cycle12Graph },
  { name: 'rail-settings', viewport: 'desktop', cycles: ['cycle-12'], prepare: loadSample },
  { name: 'phone-notes-column', viewport: 'android', cycles: ['cycle-12'], prepare: then(click('button', /^notes$/i), (page) => page.getByRole('tree', { name: 'Notes' }).waitFor()) },
  { name: 'phone-header-settings', viewport: 'android', cycles: ['cycle-12'], prepare: loadSample },
  { name: 'notes-three-pane', viewport: 'wide', cycles: ['cycle-11'], prepare: cycle11Note('Java collectors') },
  { name: 'notes-minimized', viewport: 'wide', cycles: ['cycle-11'], prepare: then(cycle11Note('Java collectors'), click('button', /^minimize notes column$/i), click('button', /^minimize related$/i)) },
  { name: 'notes-related', viewport: 'wide', cycles: ['cycle-11'], selector: 'aside[aria-label="Related panel"]', prepare: cycle11Note('Java collectors') },
  { name: 'notes-drawer', viewport: 'narrow', cycles: ['cycle-11'], prepare: then(click('button', /^notes$/i), click('button', /^folders$/i)) },
  { name: 'graph-folder-filter', viewport: 'wide', cycles: ['cycle-11'], prepare: then(cycle11Graph, (page) => page.getByRole('complementary', { name: 'Graph filters' }).getByLabel('Reading, 2 notes', { exact: true }).uncheck()) },
  { name: 'graph-dark', viewport: 'wide', dark: true, cycles: ['cycle-11'], prepare: cycle11Graph },
  { name: 'phone-folders', viewport: 'android', cycles: ['cycle-11'], prepare: then(click('button', /^notes$/i), click('button', /^folders$/i)) },
  { name: 'phone-related', viewport: 'android', cycles: ['cycle-11'], prepare: then(click('button', /^notes$/i), (page) => page.getByRole('button').filter({ has: page.getByText('Java collectors', { exact: true }) }).first().click(), (page) => page.getByRole('button', { name: /^Related · / }).click(), (page) => page.getByRole('dialog', { name: 'Related', exact: true }).waitFor()) },
  { name: 'expanded', viewport: 'desktop', cycles: ['cycle-10-1'], prepare: loadSample },
  { name: 'minimized-left', viewport: 'desktop', cycles: ['cycle-10-1'], prepare: then(click('button', /^minimize menu$/i)) },
  { name: 'minimized-right', viewport: 'desktop', dark: true, cycles: ['cycle-10-1'], prepare: then(async page => {
    await click('button', /^settings$/i)(page);
    await settings(page).getByRole('button', { name: 'Right', exact: true }).click();
    await closeSettings(page);
    await click('button', /^minimize menu$/i)(page);
  }) },
  { name: 'rail-left', viewport: 'desktop', cycles: ['cycle-10'], prepare: loadSample },
  { name: 'rail-right', viewport: 'desktop', cycles: ['cycle-10'], prepare: then(async page => {
    await click('button', /^settings$/i)(page);
    await settings(page).getByRole('button', { name: 'Right', exact: true }).click();
    await closeSettings(page);
  }) },
  { name: 'backlog', viewport: 'desktop', cycles: ['cycle-10'], prepare: then(click('button', /^backlog$/i)) },
  { name: 'backlog-dark', viewport: 'desktop', dark: true, cycles: ['cycle-10'], prepare: then(click('button', /^backlog$/i)) },
  { name: 'capture-backlog', viewport: 'desktop', cycles: ['cycle-10'], prepare: then(async page => {
    await page.keyboard.press('Control+k');
    const modal = page.getByRole('dialog');
    await modal.getByRole('button', { name: 'Backlog', exact: true }).click();
    await modal.getByLabel('Task', { exact: true }).fill('Build a quiet reading corner');
    await modal.getByLabel('Category (optional)', { exact: true }).fill('Home');
  }) },
  { name: 'move-section', viewport: 'desktop', cycles: ['cycle-10'], prepare: then(async page => {
    await page.getByRole('button', { name: /^More actions for/ }).first().click();
    await page.getByRole('menuitem', { name: 'Move to section…', exact: true }).click();
    await page.getByRole('dialog').getByLabel('New section', { exact: true }).fill('Field work');
  }) },
  { name: 'phone-backlog', viewport: 'android', cycles: ['cycle-10'], prepare: then(click('button', /^backlog$/i)) },
  { name: 'help', viewport: 'desktop', cycles: ['cycle-10'], prepare: then(async page => {
    await click('button', /^settings$/i)(page);
    await settings(page).getByRole('tab', { name: 'Help', exact: true }).click();
    await settings(page).getByRole('navigation', { name: 'Help topics' }).getByRole('button', { name: 'Backlog', exact: true }).click();
  }) },
  { name: 'site-lightbox', viewport: 'desktop', signedOut: true, publicSite: true, cycles: ['cycle-10'], prepare: async page => {
    const root = path.resolve('_site');
    await page.route('**/__cycle10site/**', async route => {
      const relative = new URL(route.request().url()).pathname.split('/__cycle10site/')[1] || 'index.html';
      const file = path.resolve(root, relative);
      if (!file.startsWith(root + path.sep)) return route.fulfill({ status: 403, body: '' });
      const contentType = ({ '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.png': 'image/png' })[path.extname(file)] || 'application/octet-stream';
      return route.fulfill({ body: fs.readFileSync(file), contentType });
    });
    await page.goto(baseUrl + '/__cycle10site/index.html');
    await page.locator('a[data-zoom]').first().click();
    await page.getByRole('dialog', { name: 'Screenshot viewer' }).waitFor();
  } },
  { name: 'notes-rich', viewport: 'desktop', cycles: ['cycle-9'], prepare: cycle9Note('River survey — field plan') },
  { name: 'notes-table', viewport: 'desktop', cycles: ['cycle-9'], prepare: cycle9Note('Water quality — sample register', (page) => page.locator('.ProseMirror table').waitFor()) },
  { name: 'notes-mermaid', viewport: 'desktop', cycles: ['cycle-9'], prepare: cycle9Note('Survey workflow', (page) => page.getByRole('button', { name: 'Edit Mermaid diagram', exact: true }).locator('svg').waitFor({ timeout: 20000 })) },
  { name: 'paste-result', viewport: 'desktop', cycles: ['cycle-9'], prepare: cycle9Note('Research assistant — pasted plan', async (page) => {
    const html = fs.readFileSync(new URL('../src/components/notes/fixtures/paste/chatgpt.html', import.meta.url), 'utf8');
    const editor = page.getByRole('textbox', { name: 'Note rich text', exact: true });
    await editor.click();
    await editor.evaluate((element, html) => {
      const clipboardData = new DataTransfer(); clipboardData.setData('text/html', html);
      element.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    }, html);
    await editor.locator('table').waitFor();
    await editor.locator('pre code').waitFor();
    await editor.press('ControlOrMeta+Home');
  }) },
  { name: 'menu-sheet-phone', viewport: 'phone', cycles: ['cycle-9'], prepare: cycle9Menu },
  { name: 'menu-flip-desktop', viewport: 'desktop', cycles: ['cycle-9'], prepare: cycle9Menu },
  { name: 'week-rows', viewport: 'desktop', cycles: ['cycle-7'], prepare: weekRowsShot },
  { name: 'week-rows-phone', viewport: 'phone', cycles: ['cycle-7'], prepare: weekRowsShot },
  { name: 'habits-closed', viewport: 'desktop', cycles: ['cycle-7'], prepare: loadSample },
  { name: 'habits-open', viewport: 'desktop', cycles: ['cycle-7'], prepare: then((page) => page.locator('section[aria-label="Daily habits"] button[aria-expanded]').click()) },
  { name: 'habit-editor', viewport: 'desktop', cycles: ['cycle-7'], prepare: then(
    (page) => page.locator('section[aria-label="Daily habits"] button[aria-expanded]').click(),
    (page) => page.getByRole('region', { name: 'Daily habits', exact: true }).getByRole('button', { name: 'Edit', exact: true }).click(),
  ) },
  { name: 'habit-warning', viewport: 'desktop', cycles: ['cycle-7'], selector: 'section[aria-label="Daily habits"]', prepare: then(async (page) => {
    const habits = page.getByRole('region', { name: 'Daily habits', exact: true });
    await habits.getByText(/1 missed 7 days/).waitFor();
    await habits.locator('button[aria-expanded]').click();
    await habits.getByText('⚠ 7 days', { exact: true }).waitFor();
  }) },
  { name: 'calendar-day-habits', viewport: 'desktop', cycles: ['cycle-7'], prepare: then(click('button', /^calendar$/i), async (page) => {
    // Pick the seeded yesterday document even if it falls in the previous month.
    const d = new Date(); d.setDate(d.getDate() - 1);
    const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const cell = page.locator(`button[data-date="${date}"]`);
    if (!await cell.count()) await page.getByRole('button', { name: 'Previous month', exact: true }).click();
    await cell.click();
    await page.getByRole('checkbox', { name: 'Read a chapter', exact: true }).waitFor();
  }) },
  { name: 'appearance', viewport: 'desktop', cycles: ['cycle-6'], prepare: then(click('button', /^settings$/i)) },
  { name: 'photo-today-light', viewport: 'desktop', cycles: ['cycle-6'], prepare: then(photoToday) },
  { name: 'photo-today-dark', viewport: 'desktop', dark: true, cycles: ['cycle-6'], prepare: then(photoToday) },
  { name: 'today-1920', viewport: 'wide', cycles: ['cycle-6'], prepare: loadSample },
  { name: 'notes-focus', viewport: 'desktop', cycles: ['cycle-6'], prepare: then(click('button', /^notes$/i), click('button', /weekly sprint sync/i), click('button', /^focus mode$/i)) },
  { name: 'calendar-month', viewport: 'desktop', cycles: ['cycle-6'], prepare: then(click('button', /^calendar$/i)) },
  { name: 'calendar-week', viewport: 'desktop', cycles: ['cycle-6'], prepare: then(click('button', /^calendar$/i), click('button', /^week$/i)) },
  { name: 'search', viewport: 'desktop', cycles: ['cycle-6'], prepare: then(async (page) => {
    await page.keyboard.press('Control+Shift+f');
    await page.getByRole('combobox', { name: 'Search tasks and notes' }).fill('pipeline');
    await page.getByRole('option').first().waitFor();
  }) },
  { name: 'settings-fixed-size', viewport: 'desktop', cycles: ['cycle-6'], prepare: then(click('button', /^settings$/i), click('tab', /^sections$/i)) },
  { name: 'phone-header-colour', viewport: 'android', cycles: ['cycle-6'], prepare: then(phoneHeader) },
  { name: 'phone-header-colour-dark', viewport: 'android', dark: true, cycles: ['cycle-6'], prepare: then(phoneHeader) },
  { name: 'desktop-today', viewport: 'desktop', prepare: loadSample },
  { name: 'android-today', viewport: 'android', prepare: loadSample },
  // Server sign-in: a phone viewport still runs the server web app, not native Android.
  { name: 'sign-in', viewport: 'desktop', signedOut: true, cycles: ['server-sign-in'], prepare: async (page) => {
    await page.getByRole('heading', { name: 'Sign in', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Sign in', exact: true }).waitFor();
  } },
  { name: 'sync-account', viewport: 'android', cycles: ['server-sign-in'], prepare: then(
    click('button', /open sync settings/i),
    (page) => page.getByRole('button', { name: 'Sign out', exact: true }).waitFor(),
  ) },
  { name: 'sign-out-warning', viewport: 'android', cycles: ['server-sign-in'], prepare: then(async (page) => {
    await page.route('**/api/**', (route) => route.abort());
    await page.getByRole('button', { name: 'New task', exact: true }).click();
    await page.getByRole('textbox', { name: 'Task', exact: true }).fill('Save this change when the server is back');
    await page.getByRole('button', { name: 'Add task', exact: true }).click();
    await page.getByRole('button', { name: /open sync settings/i }).click();
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await page.getByRole('alertdialog', { name: 'Sign out?', exact: true }).waitFor();
    await page.getByText(/The server could not be reached\./).waitFor();
  }) },
  // Cycle 5: UX redesign
  { name: 'phone-today', viewport: 'android', cycles: ['cycle-5'], prepare: loadSample },
  { name: 'phone-today-dark', viewport: 'android', dark: true, cycles: ['cycle-5'], prepare: loadSample },
  { name: 'phone-task-menu', viewport: 'android', cycles: ['cycle-5'], prepare: then(click('button', /more actions for/i)) },
  { name: 'phone-status-menu', viewport: 'android', cycles: ['cycle-5'], prepare: then(click('button', /^status:/i)) },
  { name: 'phone-task-details', viewport: 'android', cycles: ['cycle-5'], prepare: then((p) => p.getByRole('button', { name: 'Investigate build pipeline failure', exact: true }).click()) },
  { name: 'phone-mark-done', viewport: 'android', cycles: ['cycle-5'], prepare: then(click('button', /more actions for/i), click('menuitem', /another day/i)) },
  { name: 'phone-new-task', viewport: 'android', cycles: ['cycle-5'], prepare: then(click('button', /^new task$/i)) },
  { name: 'phone-inline-add', viewport: 'android', cycles: ['cycle-5'], prepare: then(click('button', /^task$/i)) },
  { name: 'phone-markdown', viewport: 'android', cycles: ['cycle-5'], prepare: then(click('button', /more options for this day/i), click('menuitem', /edit as markdown/i)) },
  { name: 'phone-calendar', viewport: 'android', cycles: ['cycle-5'], prepare: then(click('button', /^calendar$/i)) },
  { name: 'phone-notes', viewport: 'android', cycles: ['cycle-5'], prepare: then(click('button', /^notes$/i)) },
  { name: 'phone-note', viewport: 'android', cycles: ['cycle-5'], prepare: then(click('button', /^notes$/i), click('button', /weekly sprint sync/i)) },
  { name: 'phone-settings', viewport: 'android', cycles: ['cycle-5'], prepare: then(page => page.locator('header').getByRole('button', { name: 'Settings', exact: true }).click()) },
  { name: 'phone-settings-statuses', viewport: 'android', cycles: ['cycle-5'], prepare: then(click('button', /^settings$/i), click('tab', /statuses/i)) },
  { name: 'phone-sync', viewport: 'android', cycles: ['cycle-5'], prepare: then(click('button', /open sync settings/i)) },
  { name: 'desktop-today-light', viewport: 'desktop', cycles: ['cycle-5'], prepare: loadSample },
  { name: 'desktop-today-dark', viewport: 'desktop', dark: true, cycles: ['cycle-5'], prepare: loadSample },
  { name: 'desktop-split', viewport: 'desktop', cycles: ['cycle-5'], prepare: then(click('button', /^split$/i)) },
  { name: 'desktop-calendar', viewport: 'desktop', cycles: ['cycle-5'], prepare: then(click('button', /^calendar$/i)) },
  { name: 'desktop-notes', viewport: 'desktop', cycles: ['cycle-5'], prepare: then(click('button', /^notes$/i)) },
  { name: 'desktop-settings', viewport: 'desktop', cycles: ['cycle-5'], prepare: then(click('button', /^settings$/i)) },
  { name: 'desktop-new-task', viewport: 'desktop', cycles: ['cycle-5'], prepare: then((p) => p.keyboard.press('Control+k')) },
  { name: 'desktop-1024', viewport: 'laptop', cycles: ['cycle-5'], prepare: loadSample },
];

async function waitForServer(url, ms = 30000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      if ((await fetch(url + '/api/health')).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Server did not start at ${url}`);
}

let server;
if (!externalUrl) {
  await assertPortAvailable(PORT);
  server = spawn('npx', ['tsx', 'server.ts', '--production'], {
    env: { ...process.env, PORT: String(PORT), DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'daymark-shots-')), DAYMARK_PASSWORD: password,
      ...(usesMcp ? { DAYMARK_PUBLIC_URL: baseUrl, DAYMARK_MCP: 'on', DAYMARK_TZ: 'UTC' } : {}) },
    shell: true,
    stdio: 'ignore',
  });
}

let browser;
try {
  await waitForServer(baseUrl);
  browser = await chromium.launch({ channel: 'chrome' }).catch(() => chromium.launch({ channel: 'msedge' }));
  // Shots without `cycles` are the generic pair; tagged shots run only for their cycle
  for (const shot of SHOTS.filter((s) => (s.cycles ? s.cycles.includes(cycle) : !SHOTS.some((t) => t.cycles?.includes(cycle)))
    && (!process.env.DAYMARK_SHOT_PREFIX || s.name.startsWith(process.env.DAYMARK_SHOT_PREFIX)))) {
    const ctx = await browser.newContext({ ...VIEWPORTS[shot.viewport], ...(cycle === 'cycle-21' || cycle === 'cycle-22' ? { timezoneId: 'Asia/Ho_Chi_Minh' } : {}), colorScheme: shot.dark ? 'dark' : 'light', ...(shot.publicSite ? { serviceWorkers: 'block' } : {}) });
    if (!shot.signedOut) {
      const session = await signIn(ctx, baseUrl, password);
      if (!externalUrl) await resetServerVault(ctx, baseUrl, session.accessToken);
    }
    const page = await ctx.newPage();
    const d = new Date();
    const todayParts = new Intl.DateTimeFormat('en-CA', { timeZone: cycle === 'cycle-21' || cycle === 'cycle-22' ? 'Asia/Ho_Chi_Minh' : undefined,
      year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d);
    const part = (type) => todayParts.find((item) => item.type === type)?.value;
    const today = `${part('year')}-${part('month')}-${part('day')}`;
    if (!externalUrl && !shot.signedOut) {
      if (cycle === 'cycle-21') {
        await seedVault(page, baseUrl, shot.name.startsWith('events-week-') ? cycle21EventWeekVault(today) : cycle21Vault(today));
      } else if (cycle === 'cycle-20') {
        await seedVault(page, baseUrl, cycle20Vault(today));
      } else if (usesMcp) {
        await seedVault(page, baseUrl, cycle11Vault(today));
      } else if (cycle === 'cycle-18' || cycle === 'guide') {
        await seedVault(page, baseUrl, cycle18Vault(today));
      } else if (cycle === 'cycle-14') {
        await seedVault(page, baseUrl, { notes: [{ id: 'cycle14-reading', title: 'Study reading', content: 'Study these words today', folder: '', tags: [], pinned: false, createdAt: today + 'T08:00:00Z', updatedAt: today + 'T08:00:00Z' }] });
      } else if (cycle === 'cycle-7') {
        await seedVault(page, baseUrl, cycle7Fixture(today));
      } else if (cycle === 'cycle-10' || cycle === 'cycle-10-1') {
        const vault = cycle7Fixture(today);
        vault.backlog = { items: [
          { id: 'c10-home', title: 'Build a quiet reading corner', description: 'Measure the window nook and sketch a low bookshelf.', category: 'Home', order: 0, createdAt: `${today}T08:00:00Z`, updatedAt: `${today}T08:00:00Z` },
          { id: 'c10-work', title: 'Explore a small field-notes app', category: 'Work', order: 1, createdAt: `${today}T08:00:00Z`, updatedAt: `${today}T08:00:00Z` },
          { id: 'c10-unsorted', title: 'Learn to draw local birds', order: 2, createdAt: `${today}T08:00:00Z`, updatedAt: `${today}T08:00:00Z` },
        ] };
        await seedVault(page, baseUrl, vault);
      } else if (cycle === 'cycle-12') {
        await seedVault(page, baseUrl, cycle12Vault(today));
      } else if (cycle === 'cycle-11') {
        await seedVault(page, baseUrl, cycle11Vault(today));
      } else if (cycle === 'cycle-9') {
        await seedVault(page, baseUrl, cycle9Vault(today));
      } else await seedSample(page, baseUrl);
    }
    await page.goto(baseUrl, { waitUntil: cycle === 'cycle-21' ? 'domcontentloaded' : 'networkidle' });
    if (!shot.signedOut) {
      if (cycle === 'cycle-21') await cycle21Ready(page);
      await chooseTheme(page, !!shot.dark);
    }
    if (shot.prepare) await shot.prepare(page, today);
    const file = path.join(outDir, `${shot.name}.png`);
    const target = shot.selector ? page.locator(shot.selector) : page;
    await target.screenshot({ path: file, ...(shot.fullPage ? { fullPage: true } : {}) });
    console.log('captured', path.relative('.', file));
    await ctx.close();
  }
} finally {
  await browser?.close();
  if (server) {
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(server.pid), '/T', '/F'], { stdio: 'ignore' });
    else server.kill();
  }
}
