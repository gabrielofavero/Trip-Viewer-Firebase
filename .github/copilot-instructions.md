# TripViewer Copilot Skill Registration

## Registered skills

All project-specific skills are located in `.github/skills/` and must be discovered and used proactively. Before working in a skill's domain, read its `SKILL.md`; do not rely on general knowledge where the skill applies.

| Skill | Use when |
|---|---|
| `backlog-management` | MANDATORY end-of-task check **for project changes only** (core code, workers/functions, scripts, skills, docs, config, authored migrations): find/create the ticket and move it to `Done`. Data-only Firestore work (feeding/editing documents, backfills, running existing migrations, `tmp/` scratch scripts) gets **no ticket**, and anything inside a feature that is still **uncommitted** gets **no ticket of any type** — no bugfix, no improvement, no follow-up idea. AI/infra/dev-tooling tickets get a `[DEV]` prefix. Also covers updating or interpreting `README.md` tasks, IDs, counts, versions, or `readme.py` |
| `backup-restore` | Working on account/document backup or restore flows |
| `browser-navigation` | Building app URLs, browser/emulator sign-in, load-state diagnosis, or browser validation |
| `build-pipeline` | Building, watching, diagnosing build issues, or editing build configuration |
| `css-ui-patterns` | Editing CSS, UI components, themes, or visual patterns |
| `data-model` | Working with Firestore schemas, protected storage, security rules, or data access |
| `destination-feeding` | Populating/refreshing a destination with real data (places, descriptions, prices, images) — auth, write safety, and the no-API image pipeline |
| `firebase-emulators` | Managing, seeding, inspecting, exporting, or importing Firebase emulators |
| `git-workflow` | Performing Git operations or creating commit messages |
| `i18n-system` | Editing translations, language packs, language switching, or translation resolution |
| `implementation-plans` | Writing/updating/executing a proposal in `docs/implementation-plans/` — before starting, prompt each unanswered open question |
| `migration-system` | Creating, running, or debugging Firestore migrations — new migrations (18+) must be registered in `scripts/build/migrations-config.json` |
| `mymaps-editing` | Adding/removing/renaming places in the Google My Maps map linked from a destination — fetch KML, edit, validate, hand back an import-ready file with instructions |
| `ntfy-notifications` | Every task; send the required ntfy notification before ending a completed, blocked, or input-seeking turn |
| `query-firestore` | Reading current local Firestore emulator data |
| `static-export` | Working on offline/static web export, manifests, bundled assets, or image-proxy integration |
| `typescript-conventions` | Editing TypeScript, HTML page routing, modules, services, or DOM conventions |

Honor each skill's `applyTo` scope. For task-scoped skills without `applyTo`, select them from the task itself. Read `ntfy-notifications` at the start of every task.

## Local build and scratch cleanup

Follow the [local cleanup policy](../copilot-instructions.md#local-build-and-scratch-cleanup)
for builds, emulator runs, and diagnostics.

## Operational constraints

- **🚫 EMULATOR-ONLY. NEVER PRD/REAL DATA.** Always run/validate against the local Firebase emulator stack (`npm run dev`, tab shows `[LOCAL]`). Never use `npm run dev:prd`, `--use-emulator false`, `firebase serve`, or any real-project data path for agent-driven work unless the user explicitly asks for production work. If a page tab shows `[LOCAL PRD]`, it is the PRD build — rebuild in emulator mode (`node scripts/build/build.js --use-emulator true`) and reload before proceeding.
- Do not use Playwright or browser tools unless the user explicitly approves browser validation for the current task.
- Prefer non-browser validation unless browser validation is approved.
- **💾 PRD DATA CHANGES ALWAYS START WITH A BACKUP.** Before ANY write to production Firestore (user/trip/destination/listing/expense documents, bulk patches, backfills, REST scripts, migrations), export a snapshot of the affected documents to `tmp/prd-backup-<timestamp>.json` (include the user doc when its arrays drive the change) and keep a way back (`tmp/*restore*.mjs` or a documented PATCH plan). Never apply the write with no backup in place, and report the backup path at the end.
- **Indexed copies in user data:** a direct data edit that changes a mirrored field of `trips`, `destinations` or `listings` must also patch the owner's summary document (`users/{owner}/tripSummaries|destinationSummaries|listingSummaries/{id}`). REST scripts, migrations and manual edits bypass the app's automatic summary write — see the summary-sync table in the repository-root `copilot-instructions.md`.
- **🚫 NO AUTO-COMMIT / NO AUTO-DEPLOY.** Never run `git commit`, `git push`, `npm run sync`, `firebase deploy`, `wrangler deploy`, or any equivalent version-control/deployment command without the user's explicit authorization. Propose the exact command(s) and wait for approval before executing.
- Follow the full project guidance in the repository-root `copilot-instructions.md`, including coding conventions and validation requirements.
