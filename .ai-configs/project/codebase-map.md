# Daymark Codebase Map

Canonical map of key source directories, modules, and component responsibilities.

The desktop rail has five parts: its five direct children (Title, Today, Calendar, Notes, Backlog). The Title part contains Search and a nested Settings button marked `data-rail-part="settings"`; that button is a control inside Title, not a sixth rail part.

## Cycle 10 modules

| File | Layer | Purpose |
| :--- | :--- | :--- |
| `src/utils/backlog.ts` | Logic | Undated ideas, category matching, pick/move/reorder and non-destructive picked-item reconciliation. |
| `src/utils/backlogHistory.ts` | Logic | Unions history without losing park/pick markers, preserving causal order across client clock skew. |
| `src/components/backlog/BacklogView.tsx` | UI | Grouped undated ideas with capture, editing, ordering, delete/Undo and pick-date controls. |
| `src/components/MoveToSectionDialog.tsx`, `src/utils/taskActions.ts` | UI / Logic | Same-day section moves preserving task identity and history; snapshot Undo refuses after newer edits. |
| `src/components/SideRail.tsx` | UI | Desktop five-part navigation, Title sync/capture/search/settings controls, configurable side and Notes focus visibility. |
| `src/utils/railPreference.ts` | Device preference | Safe local persistence of the 168px/64px desktop rail choice; not part of synced settings. |
| `src/components/settings/HelpTab.tsx`, `src/utils/guideData.ts` | UI / Content | Offline Web/Mobile help from canonical `docs/guide/*.md` through Vite raw imports. |
| `scripts/helpers/guide-format.mjs`, `scripts/helpers/guide.mjs` | Tooling | Shared guide parsing, validation, and site Guide generation. |
| `site/zoom.js`, `site/guide.js` | Site | Native screenshot dialog navigation and Guide platform switching, with no-JavaScript fallbacks. |

Backlog uses its own `backlog` sync entity and local kv key. Picked/deleted items remain as tombstones; unreadable local recovery is protected against accidental empty saves or sync deletions. Reconciliation never removes tasks or daily documents: it closes only causally stale parked copies, preserving all fields and notes. Visual daily/Week lists omit these copies; Markdown retains them.

## Directory Organization

```text
daymark/
├── docs/                 # Authoritative technical documentation
├── mobile/               # Native Android Glance & iOS WidgetKit code
├── public/               # Static assets & PWA manifest
├── src/                  # React 19 frontend application
│   ├── components/       # Modular UI components (Desktop, Mobile, Server)
│   ├── types/            # Master TypeScript types (`daymark.ts`)
│   ├── utils/            # Core lifecycle, markdown, and storage engines
│   ├── App.tsx           # Global state orchestrator
│   └── main.tsx          # Client bootstrap
├── .ai-configs/          # Canonical universal AI agent configuration
├── package.json          # Dependencies & build scripts
├── server.ts             # Server entry: config, account bootstrap, Vite (dev) or dist/ (prod)
├── server/               # Sync server: config, auth (scrypt, HMAC tokens, rate limit), file store, REST API
└── vite.config.ts        # Vite configuration
```

## Critical Modules & Responsibilities

| File / Directory | Layer | Purpose |
| :--- | :--- | :--- |
| `src/types/daymark.ts` | Types | Master TypeScript interfaces (`TaskItem`, `DailyDocument`, `AppSettings`, `SyncPayload`). |
| `src/utils/lifecycleEngine.ts` | Logic | Pure algorithms for task rollover (source-day removals prevent deleted tasks returning) (`performDailyRollover`), aging calculation (`calculateTaskAge`, `getAgingSeverity`), and historical correction (`correctHistoricalCompletion`). |
| `src/utils/markdownEngine.ts` | Logic | Canonical Markdown parsing and serialization with frontmatter and `<!-- daymark: ... -->` comments. |
| `src/utils/vaultStore.ts` | Storage | IndexedDB persistence with in-memory cache (`initVaultStore`), localStorage migration/fallback, onboarding flag, sample-data load, JSON/ZIP download. |
| `src/utils/vaultArchive.ts` | Storage | Pure ZIP build/import (`buildVaultZip`, `importVaultFromZip`); exports include a full-fidelity `.daymark/vault.json`, import falls back to Markdown parsing. |
| `src/utils/clock.ts` | Logic | Real local date helpers; `resolveToday` applies the optional developer date override. |
| `src/hooks/useRealToday.ts`, `src/hooks/usePwa.ts` | Hooks | Midnight/visibility-aware current date; online status and PWA install prompt. |
| `public/sw.js`, `public/manifest.json`, `public/icons/` | PWA | Offline app-shell service worker, install manifest, PNG icons (regenerate with `node scripts/generate-icons.mjs`). |
| `mobile/android/` | Native | Capacitor Android project: `DaymarkBridgePlugin`, `WidgetStore`, `WidgetModel` (JVM unit tests), `DaymarkGlanceWidget`. Build with `npm run android:build`. |
| `src/native/daymarkBridge.ts`, `src/hooks/useWidgetSync.ts`, `src/utils/widgetSnapshot.ts`, `src/utils/taskActions.ts` | Native bridge | JS side of the widget: snapshot builder, queued-action handling, shared task toggle. No-ops in the browser. |
| `src/native/backButton.ts` | Native | Android Back handling: dialogs, editor and tabs register handlers; otherwise the app minimises. |
| `scripts/ux-audit.mjs` | Tooling | Screenshots of every main screen (phone/desktop, light/dark) for UI review. |
| `src/components/WelcomeModal.tsx` | UI | First-run choice: start fresh, sample data, or restore a backup. |
| `src/components/ui/Dialog.tsx` | UI | Shared accessible dialog/sheet (focus trap, Esc, backdrop, inert app) and button styles. |
| `src/components/ui/Menu.tsx` | UI | Dropdown menu that closes on outside tap/Esc, keyboard navigable. |
| `src/components/ui/feedback.tsx` | UI | In-app `confirmDialog`/`alertDialog` and `showToast` (with Undo); mount `<FeedbackHost />` once. |
| `src/utils/dateFormat.ts` | Logic | The UI's date vocabulary: Today/Yesterday/Tomorrow, "Fri 16 Oct", long dates, ages. No ISO dates on screen. |
| `src/utils/notes.ts` | Logic | Note previews without Markdown syntax, pinned-first sorting and last-edited date labels. |
| `src/components/TodayView.tsx` | UI | Full-width daily notebook with visual, split and Markdown modes, collapsible sections and progress/planned-day sidebar. |
| `src/utils/events.ts`, `src/utils/eventTime.ts` | Logic | Event validation, occupied-date projection, time-zone resolution, elapsed spans and schedule formatting. |
| `src/utils/eventMarkdown.ts`, `src/utils/vaultArchive.ts` | Backup | Readable versioned event Markdown plus JSON/ZIP snapshot import and export. |
| `src/utils/eventMerge.ts`, `src/sync/syncClient.ts`, `server/app.ts` | Sync | Per-event and checklist merge, feature negotiation, event tombstones and capability-filtered entity exchange. |
| `src/components/events/` | UI | Event fields, editor, mixed-list card, selected-day Calendar agenda and foreground warning queue. |
| `src/hooks/useEventWarnings.ts`, `src/hooks/useDeviceTimeZone.ts` | Hooks | Foreground-only upcoming event notices and device-zone changes on focus/resume/visible polling. |
| `src/utils/eventDraft.ts` | Logic | Pure event editor draft conversion, span-mode arithmetic and validation. |
| `scripts/helpers/cycle-21-events.mjs`, `scripts/helpers/port.mjs`, `scripts/e2e-qa-regressions.mjs`, `scripts/e2e-sync.mjs` | QA | Isolated event fixtures, exclusive disposable-server port preflight, UI regression coverage and offline/two-device event convergence. |
| `src/components/StandaloneNotesView.tsx` | UI | Notes page: one navigation column (`NoteNavigation`), editor and Related panel, templates, word count and focus mode; no page header row. Owns pane modes (`paneMode`), the wide/minimised-strip/drawer/phone switch and folder/dismissal writes. |
| `src/components/notes/NoteNavigation.tsx`, `useNoteNavigationState.ts`, `useTreeWindow.ts` | UI / Hook | The single Notes column: search, New note / New folder / List \| Graph switch, then a windowed tree of folders with notes inside (Pinned group, unfiled notes after top-level folders, in-place search, current folder, drag and drop, arrow/Home/End/Enter and Shift+F10 keys). |
| `src/utils/noteTree.ts` | Logic | `buildNoteTreeRows`, `defaultExpanded` and `ancestorPaths`: flatten folders and notes into tree rows, with search matches and the dimmed open note. |
| `src/components/notes/NotesStrip.tsx`, `NotesDrawer.tsx`, `PhoneNotes.tsx`, `ViewSwitch.tsx` | UI | Minimised strip (Search, New note, New folder, up to 8 folders plus +N), drawer for windows of 768-1099px, phone column-then-editor flow with Back, and the List \| Graph switch. |
| `src/utils/noteFolders.ts` | Logic | Folder paths (`Tech/Java`), tree building with counts, normalisation, rename/move/delete rewrites, `folderMatches`; empty folders live in `notemeta`. |
| `src/components/notes/FolderDialogs.tsx`, `FolderPicker.tsx`, `folderActions.ts` | UI / Types | New/Rename/Move dialogs, the phone Move to folder picker, and shared folder action types. Folder navigation lives in `NoteNavigation`. |
| `src/utils/notesPanes.ts` | Logic | Per-device pane preferences (folder tree, Related, graph filter/detail) and the width-driven pane layout (`inline`, `overlay`, `drawers`). |
| `src/utils/noteRelated.ts`, `src/hooks/useRelatedNotes.ts` | Logic | On-device relatedness engine (shared-term scoring, `NoteIndex`, `pairKey`, safe wiki-link writes) and the hook that scores the active note. |
| `src/components/notes/RelatedPanel.tsx`, `RelatedSheet.tsx` | UI | Related panel (Link / Not related, Linked, Hidden suggestions), overlay drawer and phone sheet. |
| `src/utils/graphData.ts`, `graphLayout.ts`, `graphSuggestions.ts` | Logic | Knowledge graph projection (folder/tag/orphan/local filters), deterministic force layout and idle-time progressive suggestion scoring. |
| `src/components/notes/graph/*` | UI | Graph canvas view, filters, detail pane and the paged accessible list view with the same Link / Not related actions. |
| `notemeta` sync entity (`src/sync/*`, `server/*`) | Sync | Synced empty-folder list and dismissed Related pairs; gated by the `notemeta` feature flag so older clients keep working. |
| `src/components/CalendarView.tsx` | UI | Calendar: month grid and week rows, future planning, day notes and habits, open any day and desktop drag to move. |
| `src/components/TaskItemCard.tsx` | UI | Compact task row: checkbox, title (opens details), status menu, age, "…" menu (Mark done on…, Rename, Delete). Details live in `TaskHistoryDrawer.tsx` (the task details sheet). |
| `src/components/MarkdownPreview.tsx` | UI | Markdown renderer supporting GFM checklists, callouts, and wikilinks. |
| `server.ts`, `server/app.ts` | Backend | Express API (auth, devices, sync, stats, log) built by `createApp(config, store)`; tested in-process by `server/app.test.ts`. |
| `server/store.ts` | Backend | Atomic JSON-file persistence in `DATA_DIR` (account, vault entities with revisions, devices, audit log). |
| `src/sync/merge.ts` | Sync | Three-way merge for daily notes (per task), notes (conflict copies) and settings; shared by server and client. |
| `src/sync/syncClient.ts`, `src/hooks/useSync.ts` | Sync | Client protocol (push changes vs. bases, apply results) and the React hook with auto-sync triggers. |
| `src/components/sync/SyncPanel.tsx`, `src/components/server/ServerDashboard.tsx` | UI | Connect/disconnect, status; server stats, devices, activity, password. |

## Cycle 19: AI connections and MCP

| File / Directory | Layer | Purpose |
| :--- | :--- | :--- |
| `server/config.ts`, `server.ts`, `server/app.ts` | Backend | Public MCP URL, feature switch and time zone; directory locking, audit pruning, OAuth/MCP mounting outside the HTML gate and device-only admin API. |
| `server/mcp/router.ts` | Protocol | Stateless Streamable HTTP `/mcp`, SDK OAuth discovery/routes and connection bearer verification. |
| `server/mcp/oauth.ts`, `server/mcp/consentPage.ts` | Authentication | Password consent, scoped connections, PKCE code flow, rotating non-idle-expiring refresh credentials and revocation. |
| `server/mcp/mcpStore.ts` | Storage | Atomic `mcp.json`: settings, client registrations, connection grants and refresh hashes; built-in Local connection. |
| `server/mcp/audit.ts` | Storage | Append-only UTC daily `mcp-audit/*.jsonl`, filtering and retention pruning. |
| `server/mcp/adminRoutes.ts` | API | Device-only `/api/mcp` overview, settings, connection edit/revoke and audit list; credentials excluded from summaries. |
| `server/mcp/scope.ts`, `server/mcp/vaultView.ts` | Logic | Heading/folder and whole-area grants, scoped reads, time zone dates and shared rollover views. |
| `server/mcp/tools/define.ts`, `server/mcp/tools/index.ts` | Tool infrastructure | Registration, master/access checks, validation, audit wrapper, serialized vault revisions and backlog reconciliation. |
| `server/mcp/tools/read.ts`, `server/mcp/tools/summary.ts` | Tools | Scoped day/review/search/list reads and compact spoken summary. |
| `server/mcp/tools/tasks.ts`, `server/mcp/tools/content.ts`, `server/mcp/tools/feedback.ts` | Tools | Task/section, note, backlog and habit mutations; submission-only feedback exception. |
| `server/mcp/tools/events.ts` | Tools | Event list/read/create/update/delete over `event:<id>` entities, and the schedule rules shared with the day summary. |
| `server/mcp/instructions.ts`, `skills/daymark/SKILL.md` | Client guidance | Condensed MCP instructions and installable Daymark skill for summaries, safe edits and feedback. |
| `server/mcp/lock.ts`, `server/mcp-stdio.ts` | Local transport | Exclusive data-directory ownership and OS-user-trusted stdio via `npm run mcp:stdio -- --data <folder>`. |
| `src/sync/mcpProtocol.ts`, `src/components/server/AiConnectionsPanel.tsx` | Types / UI | Shared settings/grants/activity types; Settings → AI connections, master switch, scope, retention, time zone and feedback controls. |
| `docs/guide/ai-connections.md`, `scripts/capture-screenshots.mjs` | Docs / Tooling | Automatically loaded Help topic and disposable-server `cycle-19` screenshot scenario. |

See [API and persistence details](./api-and-sync.md#7-ai-connections-cycle-19-mcp) and [Cycle 19 handoff](../../docs/releases/cycle-19/README.md).

## Cycle 6 Modules

| File | Layer | Purpose |
| :--- | :--- | :--- |
| `src/utils/appearance.ts` | Logic | One-time upgrade theme choice and resolved appearance, including opaque header colour and safe photo dim. |
| `src/utils/color.ts` | Logic | Colour parsing, luminance, compositing and contrast calculations. |
| `src/hooks/useAppearance.ts` | Hook | Apply class-driven theme, text size, CSS colours and the `daymark_theme` pre-paint mirror; live preview. |
| `src/components/settings/AppearanceTab.tsx` | UI | Light/Dark theme, text size, colour controls, dim and blur. |
| `src/components/settings/ColorField.tsx` | UI | Automatic/custom colour choice and contrast warning. |
| `src/components/settings/PreviewInput.tsx` | UI | Preview colour/range edits live, commit on completion. |
| `src/components/settings/useInstantSettings.ts` | Hook | Validated instant preference saves, draft handling and tab resets. |
| `src/utils/photoEncoder.ts` | Logic | Resize/re-encode photos at 2560px and thumbnails at 320px, quality 0.82; measure luminance. |
| `src/utils/photoStore.ts` | Storage | Five device-only photo slots in existing `daymark`/`kv`: `bgPhoto:*`, `bgThumb:*`, `bgMeta`, `ui:bgSlot`; serialized mutations. |
| `src/hooks/useBackgroundPhoto.ts` | Hook | Load/select/add/remove device photos and manage object URL lifetime. |
| `src/components/settings/BackgroundPhotoSection.tsx` | UI | Photo picker, thumbnails, remove and sixth-photo replacement dialog. |
| `src/utils/collapsedSections.ts` | Storage | Persist section collapse choices per device. |
| `src/utils/dayStats.ts` | Logic | Seven-day done trend and next planned day. |
| `src/utils/noteTemplates.ts` | Logic | Built-in note templates and word counting. |
| `src/utils/calendarGrid.ts` | Logic | Month/week cells with future dates, task totals, titles and note markers. |
| `src/utils/search.ts` | Logic | Search newest live task copies and notes; exclude deleted tasks and label archived ones. |
| `src/utils/shortcuts.ts` | Logic | Central shortcut mapping with field guards and g-prefix navigation. |
| `src/components/SearchDialog.tsx` | UI | Debounced grouped search, arrow/Enter selection, open result. |
| `src/components/ShortcutHelp.tsx` | UI | Keyboard shortcut cheat sheet dialog. |
| `src/utils/widgetStyle.ts` | Logic | Widget style defaults, parsing and app/custom colour resolution. |
| `src/components/settings/WidgetTab.tsx` | UI | Android-only default and per-widget style editors. |
| `src/components/settings/WidgetPreview.tsx` | UI | Live HTML approximation of widget appearance. |
| `mobile/android/app/src/main/java/app/daymark/notes/WidgetStyle.kt` | Native | Kotlin widget style model, JSON round-trip and resolved colours. |
| `mobile/android/app/src/main/java/app/daymark/notes/WidgetConfigActivity.kt` | Native | Place/configure widget and queue its editor request in the app. |
| `scripts/e2e-qa-regressions.mjs`, `scripts/ux-suite.mjs`, `scripts/e2e-sync.mjs`, `scripts/capture-screenshots.mjs` | Tooling | Cycle-6 D1–D8 regressions, layout/theme checks, two-device move/appearance and release captures. |

## Cycle 7 Modules

| File / Directory | Layer | Purpose |
| :--- | :--- | :--- |
| `src/utils/habits.ts` | Logic | Habit lifetime, editing, ticks, streaks, missed days and summaries. |
| `src/utils/habitsOpen.ts` | Storage | Device-only Habits disclosure state in IndexedDB with localStorage fallback. |
| `src/utils/habitWidgetSnapshot.ts` | Native bridge | Compact habit snapshot and replay-safe dated widget actions. |
| `src/components/habits/HabitsBar.tsx` | UI | Daily disclosure, progress, warning chip and checklist entry point. |
| `src/components/habits/HabitChecklist.tsx` | UI | Labelled habit checkboxes, streaks and missed-day warnings. |
| `src/components/habits/HabitEditor.tsx` | UI | Add, rename, reorder, remove and warning-day controls in a shared dialog. |
| `src/components/WeekRows.tsx` | UI | Seven full-width day rows, all task titles, habit dots and selection/drop targets. |
| `mobile/android/app/src/main/java/app/daymark/notes/HabitWidgetModel.kt` | Native | Habit snapshot parsing, dated queued actions and midnight streak/warning calculations. |
| `mobile/android/app/src/main/java/app/daymark/notes/DaymarkHabitsGlanceWidget.kt` | Native | Separate Daymark Habits widget with checklist, progress and per-widget styles. |
| `mobile/android/app/src/main/java/app/daymark/notes/WidgetDateChangeReceiver.kt` | Native | Refresh widgets after date/time/timezone changes. |
| `scripts/helpers/cycle-7-fixture.mjs` | Tooling | Relative-date tasks and habits shared by release captures and UX checks. |
| `scripts/helpers/cycle-7-fixture.test.mjs`, `scripts/helpers/server-session.test.mjs` | Testing | Fixture weekday/year-boundary regressions and server seeding/reset tests; both run once via explicit file arguments in `npm run test:helpers`. |

## Cycle 6 test files

New test files accompany these modules and the integration boundaries:

- App: `src/App.moveTask.test.ts`, `src/App.search.test.ts`.
- Components: `src/components/CalendarView.test.ts`, `src/components/CalendarView.interactions.test.ts`, `src/components/SearchDialog.test.ts`, `src/components/StandaloneNotesView.test.ts`, `src/components/TodayView.test.ts`, `src/components/TaskHistoryDrawer.test.ts`.
- Settings: `src/components/settings/AppearanceTab.test.ts`, `BackgroundPhotoFlow.test.ts`, `BackgroundPhotoSection.test.ts`, `PreviewInput.test.ts`, `SettingsModal.test.ts`, `WidgetPreview.test.ts`, `instantSettingsDraft.test.ts`, `useInstantSettings.test.ts` (all in the same settings directory).
- Dialog/shortcut boundary: `src/components/ui/overlayShortcuts.test.ts`.
- Hooks: `src/hooks/previewAppearance.test.ts`, `src/hooks/useAppearance.test.ts`, `src/hooks/useBackgroundPhoto.test.ts`, `src/hooks/useWidgetSync.test.ts`.
- Native bridge: `src/native/daymarkBridge.test.ts`; Kotlin model: `mobile/android/app/src/test/java/app/daymark/notes/WidgetStyleTest.kt`.
- Utilities (all in `src/utils/`): `appearance.test.ts`, `appearanceSafety.test.ts`, `calendarGrid.test.ts`, `collapsedSections.test.ts`, `color.test.ts`, `dayStats.test.ts`, `noteTemplates.test.ts`, `photoEncoder.test.ts`, `photoStore.test.ts`, `photoVault.test.ts`, `search.test.ts`, `shortcuts.test.ts`, `themePrepaint.test.ts`, `vaultAppearance.test.ts`, `widgetStyle.test.ts`.

## Cycle 8 Modules

| File | Layer | Purpose |
| :--- | :--- | :--- |
| `site/` | Website | Static GitHub Pages site (intro, features, screenshots, download, license) with `{{VERSION}}`-style placeholders. |
| `scripts/build-site.mjs`, `scripts/helpers/site.mjs` | Tooling | Build `_site/` and fill the latest release's version, date and APK link from the GitHub API. |
| `.github/workflows/pages.yml` | CI | Publish the site on every published release and when `site/` changes on main (public repo only). |
| `src/utils/taskActions.ts` (`closeEarlierCopies`, `reopenEarlierCopies`, `followDoneChanges`, `isDoneLater`) | Logic | Finishing a carried task closes its open copies on earlier days as "done later"; unticking reopens them. |
| `LICENSE.md` | Legal | PolyForm Noncommercial License 1.0.0. |

## Cycle 9 Modules

| File / Directory | Layer | Purpose |
| :--- | :--- | :--- |
| `src/components/ui/Menu.tsx`, `src/utils/menuPlacement.ts` | UI / Logic | Portal menus: bottom sheets below 768 px, desktop flip/shift/scroll placement, keyboard focus and dismissal. |
| `src/utils/noteAssets.ts`, `src/utils/notePicture.ts` | Storage / Logic | SHA-256 picture storage and references, compression, authenticated asset transfers and missing-picture recovery. |
| `server/assets.ts`, `server/app.ts` | Server | Protected `/api/assets` list/download/upload/delete routes, hash and size validation, file persistence separate from `/api/sync`. |
| `src/components/StandaloneNotesView.tsx` | UI | Lazy rich editor entry point, Markdown toggle, note state, focus mode and templates. |
| `src/components/notes/RichNoteEditor.tsx`, `src/components/notes/editorExtensions.ts` | Editor | TipTap setup and extensions, Markdown fidelity and editor lifecycle. |
| `src/components/notes/EditorToolbar.tsx`, `src/components/notes/richNoteEditor.css` | UI | Formatting, table and picture controls and editor styling. |
| `src/components/notes/rawMarkdownNode.ts`, `src/components/notes/calloutNode.ts`, `src/components/notes/pictureNode.tsx` | Editor | Verbatim raw blocks, callouts and saved-picture rendering with missing-picture placeholders. |
| `src/components/notes/clipboard.ts`, `src/components/notes/fixtures/paste/` | Editor / Fixtures | Sanitised styled paste, Markdown/plain-text paste and HTML plus Markdown copy; AI chat and article fixtures. |
| `src/components/notes/wikiLink.ts`, `src/components/notes/WikiSuggest.tsx` | Editor / UI | `[[link]]` autocomplete, keyboard selection and create-note option. |
| `src/utils/noteMarkdown.ts`, `src/utils/noteTextSerialization.ts` | Logic | Markdown/editor conversion, raw-block preservation and Markdown text serialisation. |
| `src/components/notes/mermaidNode.tsx`, `src/components/notes/mermaidDiagram.tsx` | Editor / UI | Editable Mermaid code, lazy strict-mode diagram rendering and error fallback. |
| `src/utils/vaultArchive.ts`, `src/utils/vaultStore.ts`, `src/components/SettingsModal.tsx` | Storage / UI | Picture backup/restore, ZIP relative links, storage usage and explicit unused-picture cleanup. |

### Phone navigation (cycle 12 Task 4b)

`MobileAppShell.tsx` has five bottom controls: Today, Calendar, New task (centred plus), Backlog and Notes. Settings is a 44 x 44 gear button in the top header; its callback opens general Settings, while the sync button continues to open the Sync tab. Notes action controls share `notes/controlHeight.ts`: 44px on phones/compact, 36px on desktop.
