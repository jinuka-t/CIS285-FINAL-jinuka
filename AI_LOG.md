# AI log

## 2026-12-08 — CIS 285 final project planning

### Prompt

````text
We are completing the CIS 285 final project in this Spliit Codespace.
Student: Jinuka Gunasekara
Uniqname: jinuka
Selected feature: F1 — Close a group.

This task is planning and documentation only.

First confirm the current branch is feature/jinuka-final.
Inspect existing local changes and preserve them.
Do not create branches, commit, or push.
Do not modify application code, prisma/schema.prisma,
.devcontainer/, or existing migrations.

Read the existing code before writing the documents. Follow any
applicable AGENTS.md instructions.

Create these four files:
- design/final/architecture.puml
- design/final/data-model.puml
- design/final/sequence.puml
- docs/final/feature-plan.md

Also create or append AI_LOG.md with this prompt, the files produced,
and the checks actually performed.

1. Existing architecture diagram
Read src/app/, src/components/, src/trpc/routers/, src/trpc/init.ts,
and the relevant src/lib/ files.
Draw a PlantUML component diagram showing the browser, Next.js
pages/components, tRPC, shared server logic, Prisma and PostgreSQL.
Show actual call directions. Diagram the existing system before
the feature is added.

2. Existing data model diagram
Read prisma/schema.prisma.
Include all eight existing models with their main fields and types:
Group, Participant, Expense, ExpensePaidFor, Category,
ExpenseDocument, RecurringExpenseLink, and Activity.
Include SplitMode, RecurrenceRule and ActivityType with their values.
Show actual relationships and multiplicities from the schema.
Distinguish scalar IDs from real Prisma relationships.
Do not add the proposed closed field to this existing-system diagram.

3. Feature plan
Write approximately 2–3 pages using these sections:

# Feature plan: Close a group

## 1. Existing system
Explain each existing-system diagram in one short paragraph.
Trace adding an expense from the form to PostgreSQL using actual
file paths and function/procedure names.

Inspect at least:
- src/app/groups/[groupId]/expenses/expense-form.tsx
- src/app/groups/[groupId]/expenses/create-expense-form.tsx
- src/trpc/routers/groups/expenses/create.procedure.ts
- src/lib/schemas.ts
- src/lib/api.ts
- the actual Prisma client initialization file

## 2. Existing code I will change
List the files actually needed and explain each in one sentence.
Separate existing files from proposed new files.
Inspect group settings, group queries, expense create/update/delete,
and recurring-expense generation so no expense-writing path is missed.

## 3. Requirements
Write these five functional requirements with Given/When/Then
acceptance criteria:
FR-01: An open group can be closed and the state persists after refresh.
FR-02: A closed group can be reopened and expense changes work again.
FR-03: While closed, the server rejects creation, editing and deletion
of expenses, leaving the existing data unchanged.
FR-04: A closed group displays a clear Closed banner and appropriate
Close group/Reopen group controls. Existing expenses and balances
remain readable.
FR-05: Invalid group IDs or invalid close/reopen input are rejected
on the server without changing data.

Include NFR-01: Existing behavior for open groups remains working,
verified with the existing Jest suite, focused regression tests,
and npm run check-types.

Define how closure applies to reimbursements, imports and recurring
expense creation based on actual code paths. Reimbursements stored
as expenses must obey the same rule. Identify any remaining scope
decision explicitly.

Keep authentication, new roles, and unrelated features out of scope.
Follow Spliit's existing group-access model.

## 4. Design
Database: propose a minimal Group field, such as
isClosed Boolean @default(false), with migration name
add_group_closed_status. Existing groups should remain open.

API: describe the minimal tRPC change, preferably one procedure
that accepts groupId and a boolean closed state using zod.
Follow the existing router structure and error conventions.
Apply server enforcement to all relevant expense-writing paths,
not just disabled UI controls. Explain transaction handling so
closing a group and writing an expense cannot bypass each other
through concurrent requests. Keep the approach proportional to
this feature.

UI: identify the actual settings/page/component files, banner,
button behavior, translated text in messages/en-US.json,
loading/error states, and cache invalidation.
Include a small textual UI sketch.

Sequence: create design/final/sequence.puml showing the proposed
close-group request from UI through tRPC to Prisma, followed by
an expense write rejected because the group is closed.
Show validation and the unchanged database on rejection.

Verification: plan at least three meaningful new Jest unit tests
next to the relevant code. Cover close/reopen behavior and all
three blocked expense operations. Explain which checks require
a real PostgreSQL integration or manual browser test.

Add a Test results table with rows for FR-01 through FR-05 and
NFR-01. Mark new feature tests "Not run — feature not implemented."

Demo setup: describe an idempotent seed:demo script for a group
with ID final-demo, three participants and sample expenses.
The fresh Codespace setup already runs seed:demo if it exists.
Plan the demo so the grader can close, attempt a blocked action,
and reopen the group without editing the database.

Baseline evidence:
The student ran npm test before feature changes.
Reported result: 42 test suites passed, 510 tests passed.
Label this as student-provided baseline evidence.

4. Review and handoff
Check the plan against the code and assignment requirements.
Render the three PlantUML files if tooling is available.
If rendering is unavailable, state that clearly.
Summarize files created, decisions made, checks performed and any
questions needing review.
Stop after producing the planning documents.
````

### Files produced

- `design/final/architecture.puml`
- `design/final/data-model.puml`
- `design/final/sequence.puml`
- `docs/final/feature-plan.md`
- `AI_LOG.md`

### Checks actually performed

- Confirmed `feature/jinuka-final` and a clean initial working tree using Git status and staged and unstaged diff summaries. Checked the repo and parent directories for applicable `AGENTS.md` files and found none.
- Read the group settings, group and expense queries, expense forms and mutations, recurring generation, reimbursements, legacy import, Prisma schema and client initialization, and Codespace demo seed hook. Looked for direct expense writes and participant deletion cascades.
- Compared all eight diagram models and their scalar field names and types against the schema. Compared all three enum value lists, checked the nine relation lines against the schema by inspection and count, and checked PlantUML start/end markers.
- Reviewed the plan against the prompt and verified that all six requirements appear in both the requirements and test results tables. Ran `git diff --check` and checked the final workspace scope.
- Checked for PlantUML, Java and an existing PlantUML installation. Rendering was unavailable.
- Student-provided baseline evidence for `npm test` before feature changes was 42 test suites passed and 510 tests passed. Feature tests, type checking, database integration and browser checks were deferred to implementation.

### ChatGPT review follow-up

The committed plan was reviewed with ChatGPT. The revised plan records the proposed scope for pending recurrence, catch-up after reopening and whole-group deletion/restoration. It requires rereading the current expense and pending link under the group lock, retaining the atomic duplicate-generation guard, and refreshing expense, balance and stats views after reopening. The plan was condensed while retaining the requirements, verification and demo. Checked query names and the existing recurrence transaction against the starter code.

### Manual PlantUML previews and scope confirmation

The student reported successful manual previews of `design/final/architecture.puml`, `design/final/data-model.puml`, and `design/final/sequence.puml` in the Codespace PlantUML extension and visual review of all three in ChatGPT. The plan now records those previews and the confirmed scope. Closed groups retain pending recurrence links without generating expenses, reopening resumes existing catch-up, and whole-group deletion and restoration follow their existing lifecycle. Verified that the earlier plan already requires rereading recurrence data under the group lock, preserving duplicate protection, and refreshing expense and balance views after reopening.

## 2026-12-09 — F1 implementation

### Prompt

```text
Implement F1 — Close a group for my CIS 285 final project.

Repository: jinuka-t/CIS285-FINAL-jinuka
Required current branch: feature/jinuka-final

First confirm the branch and inspect git status. Preserve existing work.
Read docs/final/feature-plan.md and the relevant source files.
Follow applicable AGENTS.md instructions.

Implement the working feature according to the committed plan.
Do not create branches, commit, push or merge.
Do not modify .devcontainer/ or any existing migration.
Keep the existing-system architecture and data-model diagrams as
snapshots of the original system.

Requirements
- Add Close group / Reopen group controls in Settings.
- Persist Group.isClosed with default false for existing groups.
- Show a clear Closed banner.
- Keep existing expenses and balances readable.
- Reject expense creation, editing and deletion on the server while
  closed, including reimbursements.
- Display understandable errors for stale forms and invalid input.
- Restore expense operations after reopening.
- Follow existing tRPC, zod, Prisma, shadcn/ui and translation patterns.
  Add UI text to messages/en-US.json.

Database and server
- Update prisma/schema.prisma and create a new migration:
  npx prisma migrate dev --name add_group_closed_status
- If Prisma requests a database reset, stop and report the reason.
- Use the shared Group row lock described in the plan to serialize
  closing/reopening with expense mutations.
- Run checks, expense changes and activity logging within the same
  transaction. Rejected requests must leave related data unchanged.
- Scope expense lookups and writes by both groupId and expenseId.
- Reject participant removal while closed if it could cascade into
  expense records.
- Preserve normal open-group behavior and existing public interfaces.

Recurring expenses
- Skip generation while closed and preserve pending recurrence links.
- Resume existing catch-up behavior after reopening.
- After acquiring the group lock, reread the current expense and pending
  recurrence link. Do not trust stale candidate data from before locking.
- Retain duplicate-generation protection.
- Keep group deletion/restoration on its existing lifecycle.

UI
- Use the existing group query/context.
- Disable or hide expense mutation controls while closed, while keeping
  details readable.
- Handle direct links and server rejections from stale forms.
- Refresh closure status and affected expense, balance and stats queries
  after changes, including recurring catch-up after reopening.
- Provide loading and error states.

Tests
Write at least three meaningful new Jest unit tests next to the code.
Cover all requirements in the plan, including:
- Close, reopen and repeated state requests.
- Invalid input and unknown group.
- Blocked create, update and delete, without expense or activity writes.
- Open-group operations still work.
- Expense/group mismatch cannot bypass closure.
- Recurrence skipping and resuming.
- Participant-removal protection.

Run focused tests, then:
npm test
npm run check-types

Fix issues caused by the changes. Preserve existing tests' intent.
Where practical, also verify the shared lock with real PostgreSQL
transactions using both close/write orderings. Clearly distinguish
mock-based unit tests from real database integration checks.
Do not claim any check passed unless you actually executed it.

Demo seed
Add the package.json script seed:demo and its implementation.
Use the project's existing tsx, Prisma client and configuration.
Create group final-demo, three participants, and a few valid expenses
that make the close/reopen feature easy to demonstrate.

The seed must:
- Work automatically through the existing Codespace setup hook.
- Be idempotent and preserve existing demo edits and closure state.
- Preserve other groups and their data.
- Work against a fresh database with the existing category setup.
- Disconnect its Prisma client when finished.

Run npm run seed:demo twice and verify that it creates no duplicate
participants or expenses. Confirm /groups/final-demo opens and the
feature can be demonstrated.

Documentation
- Append this implementation prompt and a concise account of the
  generated work and actual checks to AI_LOG.md.
- Update the Test results table in docs/final/feature-plan.md.
  Mark browser checks as pending unless actually performed.
- Record any deviations from the plan and their reasons.
- Update the feature sequence diagram only if needed to match the
  implementation.
- Keep Spliit's LICENSE and original credit.

Finish with:
1. Features implemented.
2. Files created or modified.
3. Migration and seed results.
4. Exact test and type-check results.
5. Remaining manual checks or limitations.
6. The files I need to review and commit.

Complete implementation and verification before stopping.
```

### Implementation and verification

- Confirmed `feature/jinuka-final` and a clean initial working tree. Implemented persistent group closure, the tRPC status mutation, transaction-scoped expense and participant guards, recurrence rereads under the Group row lock, Settings controls, the read-only expense view, cache refresh, and the demo seed.
- `npx prisma migrate dev --name add_group_closed_status` created and applied `20261209000131_add_group_closed_status` without a reset. Regenerated Prisma Client. Restored Prisma's incidental migration lockfile rewrite so only the new migration is included.
- Ran `npm run seed:demo` twice in the Codespace and confirmed 3 participants and 3 expenses. On a separate fresh PostgreSQL database created for verification, applied all migrations and ran the seed twice. The second run preserved the closed status, edited group and expense names, another group, and the counts of 3 participants, 3 expenses and 9 split rows. Removed the temporary database.
- Mock-based Jest verification passed in both configured time zones. The focused command `npm test -- --runInBand src/lib/api.test.ts src/trpc/routers/groups/setClosed.procedure.test.ts` passed 4 suites and 54 tests. `npm test` passed 44 suites and 542 tests. `npm run check-types` exited 0.
- Used real PostgreSQL connections to queue close before an expense write and then reverse the ordering. Observed the lock waits and verified rejection with zero writes in the first case and an expense plus activity committed in the second. Also checked rollback on a duplicate-ID write, closed participant-removal protection, resumed edit/delete, pending recurrence while closed and one successor from concurrent reopened reads.
- Used headless Chromium against the local server. Opened `/groups/final-demo`, closed and refreshed it, confirmed a reseed preserved closure, submitted a stale edit and observed HTTP 412 with translated feedback, checked read-only details and visible balances, then reopened and saved. In a separate browser fixture, reopening refreshed previously visited expense and balance views after catch-up. Cleaned up the fixtures and restored the demo values. Restarted Next.js after Prisma generation to replace the cached old database client.
- The plan now records the read-only component and the seed's optional dotenv file. Existing-system diagrams and the feature sequence were left as committed. `git diff --check` passed.

### Student-performed Codespace browser verification

Jinuka Gunasekara reported these manual checks separately from the automated results above.

- While closed, the Add expense button was hidden. Existing expense details and balances remained readable, and editing, Save, and Delete were unavailable.
- After reopening, editing was available again. Jinuka renamed **Groceries** to **Groceries — checked** and saved successfully.
