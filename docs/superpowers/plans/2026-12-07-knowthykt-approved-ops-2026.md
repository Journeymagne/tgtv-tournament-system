# Approved Ops 2026 and admin captain results

> **For agentic workers:** Use superpowers:executing-plans inline. User has approved implementation and production release. Local automated tests are prohibited by AGENTS.md; execute affected tests in GitHub Actions.

**Goal:** Publish the 23 reviewed Tac Op questions, preserve historical credit, add the shared AO2026 course with registration cohorts, and release the existing admin-captain result fix.

**Architecture:** One question ID and answer record shared by the general and named course. A persisted profile curriculum is assigned using account registration against a single database activation timestamp. Existing accounts keep the legacy general requirements; both cohorts can earn the permanent AO2026 title.

**Tech stack:** Node.js, PostgreSQL service schemas, shared browser/CommonJS training modules.

**Spec:** User-approved review in the main workspace at review/knowthykt-approved-ops-2026-20261207/DESIGN.txt, plus nine comments in X:/Downloads/knowthykt-approved-ops-2026-with-comments.html (fingerprint fec2e49370f2ac6ae01d897793b7ca2e04a19696feaade5522aa98b30fba5b10).

## Constraints and review focus

- Preserve prior question rows, snapshots, English history, earned XP and titles. Archive 21 active Tac Ops 2025; keep kt-192 and kt-287 inactive under review.
- Publish 23 new IDs, covering all 12 Tac Ops. Apply all nine comments; replace ao26-008. Make ao26-009 a question about the rule's maximum so its answer is defined after deleting the marker-status clause.
- Existing account with no training profile is still legacy; account registration determines cohort. Existing guest state stays legacy, empty new guest state uses AO2026. Sign-in uses the account cohort.
- Cohort filtering applies in API session creation, answer validation, shared progression, guest sessions, bank selection and reconciliation. Named course uses the same IDs and awards after one correct answer on each active question.
- Carry exact local commit 1bef329a5525e9bf9ccff66f50a5fd3dd19d5e50 into the release. A captain needs management rights for this tournament to finalize immediately. Ordinary captains/players retain confirmation rules.
- Use version 1.10.7 if still free on the release target. Include matching CHANGELOG, bilingual documentation seeds, a preserving database notes migration and the KnowThyKT tab entry.

## Tasks

- [ ] Import the reviewed corrections into src/training-data/approved-ops-2026.json and public/training/questions-en.json; keep source/card evidence and old snapshots intact.
- [ ] Extend public/training/team-courses.js, progression.js and session-bank.js for course membership and curriculum; extend src/domain/training-progression.js.
- [ ] Add migration 154 for the activation timestamp, persisted curriculum, session course constraint, shared read contracts, archiving and 23 inserts. Register it in src/db/migrate.js.
- [ ] Apply registration-aware profile creation in src/db/repositories/training.js, expose curriculum in state/public progress, and use it in API creation/answer checks. Preserve course metadata during moderation saves.
- [ ] Update public/training/guest-progress.js, app.js and journey-ui.js for both curricula and the new named course. Refresh training cache keys and shared assets.
- [ ] Add meaningful unit/integration coverage for registration cohorts, dormant accounts, shared credit, title permanence, migration preservation and old/new guest state. Do not execute local automated tests.
- [ ] Verify the imported captain fix follows the button, result permissions and finalization handler. Existing and new CI checks must exercise authorized admin/judge captains and denied ordinary/unrelated roles.
- [ ] Write RU/EN release notes and scoped migration 155, bump versions, obtain whole-branch review, create PR and validate its exact SHA in CI.
- [ ] Merge and tag the verified release. Follow deployment, both-app post-deploy checks and server backup to completion for the tag SHA. Verify public course/catalogue and both documentation APIs, then run the Windows backup sync once and inspect last-sync.json and snapshot count.

## Verification

JavaScript syntax, static JSON/schema checks and manual browser/API inspection are local checks. Automated unit/integration checks run only in CI. A production release is complete after the tag's deployment, application verification and server backup succeed, the public RU/EN notes show the version, and the Windows sync is verified or explicitly pending if the PC is unavailable.
