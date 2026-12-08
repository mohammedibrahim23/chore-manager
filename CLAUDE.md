# Roommate Chore Manager — CLAUDE.md

Permanent rules for every task in this project (features, fixes, refactors, tests, deploys). They stay active until the owner changes them. Full user-facing docs: `README.md`.

## Priorities (in order)
1. Preserve existing working functionality.
2. Security, data integrity, scheduling accuracy, notification reliability.
3. Clean, maintainable, production-quality code.
4. Minimize tokens, repeated work and cost.

**Token savings never override correctness.** If a cheap shortcut risks security, data, scheduling, notifications or existing features, take the reliable approach.

## Project context
- **Stack:** React 18 + Vite + TypeScript (Vercel) · Supabase (Postgres, Auth, RLS, Realtime, Edge Functions, pg_cron, pg_net, Vault) · Web Push (VAPID). Tests: Vitest (+ PGlite for DB).
- **Key files:** rotation engine `src/lib/rotation.ts` (TS mirror of SQL in `supabase/migrations/*_rotation_engine.sql`), dates `src/lib/dates.ts`, push `src/lib/push.ts`, RPC wrappers `src/lib/api.ts`, RLS `*_security.sql`, write API `*_rpc.sql`, cron `*_scheduler.sql`, delivery `supabase/functions/_shared/`.
- **Live:** Vercel project `roommate-chores` → https://roommate-chores-brown.vercel.app · Supabase project `roommate-chores` (us-east-2). Redeploy: `sh scripts/deploy-vercel.sh`. Not a git repo yet.

## Business rules (must always hold)
- Household timezone `America/Chicago`; CST/CDT handled by computing `remind_at` in Postgres from the Chicago calendar date.
- Rice: Mon–Fri only, one roommate per weekday; weekends skipped without advancing. Reminder 5:00 PM.
- Kitchen + hall cleaning: weekly (Mon–Sun), advances every Monday. Reminder Saturday 10:00 AM.
- Trash: that week's cleaner, Tue & Fri. Reminder 7:00 PM.
- Both rotations start Mon 2026-12-07 with Person 1. Assignments come from calendar dates, never from completion, misses or hand-offs.
- No duplicate tasks (unique `(schedule_id, due_date)`) or notifications (unique log index + `ON CONFLICT DO NOTHING`). Scheduled jobs stay idempotent.
- Push only (`channel = 'web_push'` enforced). Never add or fall back to email.
- Never silently reassign overdue tasks. Handle permission denial, failures, retries (404/410 or 5 failures disable a subscription) and duplicate delivery safely.

## Security & data
- Keep RLS on every table; browsers are read-only, writes go through RPCs that check permissions server-side.
- No service-role keys, VAPID private key or other secrets in frontend code or committed files (`.env.local`, `.env.vapid.local` stay local).
- Users must never see another household's data. Validate inputs; handle errors safely.
- Keep constraints and referential integrity. Prefer additive, reversible migrations; avoid needless schema changes.
- Never delete or overwrite production data, push, deploy or change production resources without explicit authorization.

## How to work
1. **Inspect:** read only the files relevant to the task; check for an existing implementation before writing one. Don't re-read the whole codebase.
2. **Plan:** pick the smallest safe change. Ask one short question only if an essential requirement is missing; otherwise state the assumption and proceed.
3. **Implement:** targeted edits, never whole-file rewrites when an edit will do. Reuse existing components, hooks, utils, styles and DB structures. No new dependencies, abstractions or patterns without a clear reason. No unrelated refactors or unrequested features (unless needed for safety or correctness). Keep interfaces backward compatible.
4. **Verify:** run targeted tests, `npm run typecheck`, and focused checks. Full `npm test` before any deploy. Never claim a test passed unless it ran; name tests that could not run.
   - Scheduling changes: weekday rotation, weekend skip, Monday week advance, DST transitions, overdue tasks, duplicate prevention.
   - Security changes: authorization and household isolation.
   - Notification changes: permissions, recipient targeting, timing, duplicate prevention.
5. **Document:** update the Status section below (completed work, files/DB changes, tests, known issues, next task). Edit only the relevant lines; keep this file short.
6. **Report** in this format only:
   - Status: Completed / Partially completed / Blocked
   - Changes: files and functionality modified
   - Tests: checks actually run
   - Remaining issues: only unresolved ones
   - Next task: one recommended step

Git: inspect the working tree first, never overwrite, reset or discard user changes, commit only when asked, with clear messages.

Models: Sonnet for normal implementation, UI, bug fixes, reviews and tests; Opus only for hard architecture, security or debugging. Keep replies concise and don't repeat known context.

## Status
- **Completed:** v1 built and deployed (schema, rotation engine, RLS, RPCs, Realtime, pg_cron scheduler, `send-reminders` and `send-test-push` Edge Functions, PWA frontend).
- **Verified 2026-12-02:** VAPID secrets are set; 3 test pushes sent 2/2 devices, no failures. Both cron jobs active, `project_url` Vault secret present, both functions ACTIVE. 1 household, 2 push subscriptions.
- **Known issues:** none open. No scheduled chore reminder has fired yet (rotations start 2026-12-07).
- **Next task:** on Mon 2026-12-07 after 5:00 PM Chicago, confirm the first rice reminder in `notification_logs` (kind ≠ `test`, status `sent`).
