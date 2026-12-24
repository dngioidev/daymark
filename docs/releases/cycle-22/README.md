# Cycle 22: Events through MCP

Date: 2026-12-25 · Branch: `feat/mcp-event-tools` · Release: 1.15.0 (tag `v1.15.0`)

A connected AI can now schedule and read Daymark events, which Cycle 21 had left to the app only. See the [design](../../superpowers/specs/2026-12-25-cycle-22-mcp-events-design.md).

## What shipped

- **Five MCP tools:** `list_events`, `get_event`, `create_event`, `update_event` and `delete_event`. Events reach open pages and other devices like any other change, and every call is listed in Activity.
- **Sections decide access:** sharing a section shares its events. **Existing connections get this without being asked again**; read-only connections can only read.
- **No guessed schedules:** time and duration stay optional. An end before the start, a skipped local time or a repeated one is refused with an explanation. New events use the AI connections time zone unless another is named.
- **"What's my day":** `get_day_summary` returns the day's events and names up to three in its spoken line.
- **Fix:** when an AI edited a checklist, two lines with the same text could end up sharing one ID.
- **Docs:** the Daymark skill, MCP instructions, guides and API reference cover events.

## Screenshots

Captured with `node scripts/capture-screenshots.mjs cycle-22` against a disposable server with sample data. The events were created through the real MCP endpoint after OAuth consent.

| Screen | Image |
| :--- | :--- |
| Desktop 1440x900: events an AI created, beside tasks | ![Events created over MCP on desktop](./images/mcp-events-desktop.png) |
| Android 412x915: the same day on a phone | ![Events created over MCP on Android](./images/mcp-events-android.png) |
| Desktop 1440x900: the calls in Activity | ![Event tool calls in Activity](./images/mcp-events-activity.png) |

## How it was verified

- `npm run lint` and `npm run build`: clean.
- `npm test`: 2,703 passed, 1 skipped. New tests cover all five tools, section and read-only refusals, optional time and duration, overnight spans, skipped and repeated clock times, zone changes, delete tombstones, and an event created over MCP reaching a synced device and back.
- `npm run test:helpers`: 45 of 45. `npm run validate:ai`: 82 of 82.
- `npm run test:sync`: 61 of 61. `npm run test:qa -- C21` (events in the browser): 35 of 35.
- `npm run test:e2e` (Android PWA): 56 of 56 on the release version; see the intermittent check under Known gaps.
- `npm run android:build -- --release --test`: signed APK, versionName 1.15.0 / versionCode 1150, and 59 of 59 Kotlin tests.

## Known gaps

- Events do not repeat; an AI creates one per date. `search`, `get_day` and `get_review` do not cover events, and an AI cannot tick a single event checklist item.
- The PWA check "offline capture survives offline reload" fails intermittently: 5 of 8 runs on unchanged 1.14.0 and 2 of 5 on this branch. It adds a task offline and reloads at once. Whether a task can really be lost that way, or only the test is too fast, is not yet known.
- The full browser QA suite was not run, as no screen changed; its 58 known failures from Cycle 21 remain open.

## Upgrading

Update the server first. AI apps cache their tool list, so refresh the Daymark connector afterwards: **Settings → AI connections** marks the ones that need it. There is no data migration. The phone app has no functional change beyond the updated help.
