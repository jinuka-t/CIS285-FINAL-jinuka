# Feature plan: Close a group

Jinuka Gunasekara · jinuka · CIS 285 final project · F1

## 1. Existing system

Next.js renders the group pages and client components. Browser calls pass through the tRPC HTTP handler to shared server logic and Prisma. Group metadata calls `cached.getGroup` directly through `src/app/cached-functions.ts`. [Existing architecture](../../design/final/architecture.puml)

Groups own participants, expenses and activities. Expenses link to a payer and beneficiaries through split rows and may have documents and a recurrence link. The diagram distinguishes foreign keys from scalar IDs and shows the optional Prisma category field alongside its required database foreign key. [Existing data model](../../design/final/data-model.puml)

**Adding an expense.** In `src/app/groups/[groupId]/expenses/`, `create/page.tsx` renders `CreateExpenseForm` from `create-expense-form.tsx`. In `expense-form.tsx`, `ExpenseForm` uses `expenseFormSchema` from `src/lib/schemas.ts` as its Zod resolver and submits through `form.handleSubmit(submit)`. The wrapper sends the validated values, group ID, pre-minted expense ID and optional participant ID via `trpc.groups.expenses.create.useMutation()`. The client in `src/trpc/client.tsx` calls `src/app/api/trpc/[trpc]/route.ts`. In `src/trpc/routers/groups/expenses/create.procedure.ts`, `createGroupExpenseProcedure` validates the payload and calls `createExpense` in `src/lib/api.ts`. It checks participant membership, calls `logActivity`, and saves the expense and nested splits, documents and recurrence link through `prisma.expense.create`. `src/lib/prisma.ts` initializes `PrismaClient` with `PrismaPg` for PostgreSQL.

## 2. Existing code I will change

For the UI paths below, `G/` means `src/app/groups/[groupId]/`.

**Existing files**

| File | Planned change |
| --- | --- |
| `prisma/schema.prisma` | Add a closure flag to `Group`. |
| `src/lib/api.ts` | Set closure state and enforce it within transactions for expense mutations, recurring generation, and participant removal that could cascade into expense data. |
| `src/trpc/routers/groups/index.ts` | Register `groups.setClosed`. |
| `G/edit/edit-group.tsx` | Add a status control in Settings, outside the ordinary group form. |
| `G/layout.client.tsx` | Show the Closed banner above the group pages using the existing group query. |
| `G/expenses/page.client.tsx` | Hide Add and receipt extraction while closed. |
| `G/expenses/expense-list.tsx` | Hide the empty-list Add link while closed. |
| `G/expenses/create-expense-form.tsx` | Show a closed notice on direct create links and surface a rejection if the group closes during entry. |
| `G/expenses/edit-expense-form.tsx` | Use closure state to put existing expenses in read-only mode and handle stale update/delete requests. |
| `G/balances/balances-and-reimbursements.tsx` | Pass the current closure state to suggested reimbursements. |
| `src/components/expense-documents-input.tsx` | Let read-only details display document previews without a Delete button. |
| `src/components/group-form.tsx` | Disable removal of existing participants while closed. |
| `G/reimbursement-list.tsx` | Hide Mark as paid using the current group context and keep reimbursement amounts visible. |
| `messages/en-US.json` | Add labels, pending text, the banner and error messages. |
| `src/lib/api.test.ts` | Add transaction-aware regression tests next to the shared write logic. |
| `package.json` | Register the `seed:demo` command using the existing `tsx` dependency. |

**Proposed new files**

| File | Purpose |
| --- | --- |
| `prisma/migrations/<timestamp>_add_group_closed_status/migration.sql` | Add the column with a default for existing rows. |
| `src/trpc/routers/groups/setClosed.procedure.ts` | Validate the explicit desired state and invoke the shared update. |
| `src/trpc/routers/groups/setClosed.procedure.test.ts` | Exercise input validation and close/reopen through a tRPC caller. |
| `G/expenses/read-only-expense.tsx` | Render stored expense details with no editing or upload controls. |
| `G/expenses/use-expense-write-feedback.ts` | Share translated mutation feedback and refresh stale group status. |
| `src/scripts/seed-demo.ts` | Insert the demo group and sample rows atomically on the first run. |

The existing group queries return the full group from `getGroup`. The three expense mutation procedures delegate to shared write functions in `src/lib/api.ts`.

## 3. Requirements

| ID | Requirement and acceptance criteria |
| --- | --- |
| FR-01 | **Given** an open group, **when** I close it and refresh, **then** it still shows Closed. |
| FR-02 | **Given** a closed group, **when** I reopen it, **then** the open state persists and valid expense creates, edits and deletes succeed. |
| FR-03 | **Given** a closed group, **when** a client submits a valid expense create, edit or delete, **then** the server rejects it and expense data and activity records are unchanged. |
| FR-04 | **Given** a closed group with expenses, **when** I visit its pages and Settings, **then** I see a Closed banner, a Reopen group control, and readable expenses and balances. Open groups offer Close group. |
| FR-05 | **Given** an invalid or unknown group ID or a missing or non-boolean status, **when** I submit a status change, **then** the server rejects it without writes. |
| NFR-01 | **Given** the implementation, **when** I run the existing Jest suite, focused regressions and `npm run check-types`, **then** all pass and verify open-group behavior. |

**Confirmed project scope.** While closed, skip recurring generation and retain pending links. After reopening, the next eligible read resumes existing catch-up behavior. Whole-group deletion, restoration and scheduled purge retain their existing lifecycle.

Reimbursements and receipt-prefilled expenses use the ordinary create form and follow the same write rules. The legacy `src/scripts/migrate.ts` skips existing groups. A future importer into existing groups must use the shared guard. Keep existing group-link access. Authentication and new roles are out of scope.

## 4. Design

**Database and API.** Add `isClosed Boolean @default(false)` in migration `add_group_closed_status`. Use `baseProcedure` and strict Zod input with `groupId: z.string().min(1)` and `closed: z.boolean()`. Set and return the requested state so retries are idempotent. Use `BAD_REQUEST` for invalid input, `NOT_FOUND` for a missing group and `PRECONDITION_FAILED` for writes to a closed group.

**Transactions.** The close/reopen update and all expense-writing transactions contend on the same Group row. Take a parameterized `SELECT … FOR UPDATE` lock before checking closure. Use the Prisma transaction client for membership checks, expense changes and activity logging. Scope expense lookups and update/delete targets by both IDs because the existing `getExpense(groupId, expenseId)` ignores the group ID. Use the same lock in `updateGroup` and block participant removal while closed, since removal can cascade to expenses and split rows.

**Recurrence.** `createRecurringExpenses` can run during expense and stats reads. For each occurrence, treat the candidate scan as a hint and lock the Group row identified by the candidate's current expense. After the lock, check closure and reread the pending link and its current expense in the transaction. Verify group ownership, that the link is still pending and due, and that the expense still recurs. Build the successor from the fresh data, including its splits, documents and recurrence settings. Keep the conditional update requiring `nextExpenseCreatedAt: null` in the same transaction as the successor insert. If the update cannot claim the link, roll back the insert.

**UI.** `G/edit/page.tsx` renders the Settings control through `EditGroup`. Disable it during loading or saving. Show translated errors and refresh status after stale form rejections. Invalidate `groups.get` and `groups.getDetails` for the group after a status change. On reopening, await a fresh `groups.expenses.list` request to trigger catch-up, then invalidate the group's expense lists, `groups.balances.list`, `groups.balances.forUser` and stats so active views refetch and inactive views refresh on return. Keep expense details, exports and balances readable while closed.

```text
Group header     Expenses | Balances | Settings
Closed           You can view expenses and balances.
Settings         [Reopen group]     (open groups show [Close group])
```

A stale form can still reach the server, where the transaction rejects the write and rolls back. [Proposed sequence](../../design/final/sequence.puml)

**Verification.** Test close, reopen, repeated requests, invalid input and unknown IDs in the procedure test. In `api.test.ts`, independently test blocked create, edit and delete with zero expense or activity writes. Also test cross-group targets, participant removal, pending links while closed, and changed or consumed candidates after the scan. Run Jest and `npm run check-types`. Use two PostgreSQL connections to verify both close/write lock orderings and that concurrent generators produce one successor per link. In a browser, verify status after refresh, read-only details, stale-form feedback, restored editing, and refreshed expenses and balances after reopening with a due link.

**Test results**

Student-provided baseline evidence for `npm test` before feature changes: **42 test suites passed, 510 tests passed**.

| Requirement | Planned check | Result |
| --- | --- | --- |
| FR-01 | Procedure, persistence and browser refresh | Passed. Mocked tRPC procedure, PostgreSQL status write, and Chromium close and refresh. |
| FR-02 | Procedure and reopened expense mutations | Passed. Mocked open-group writes, PostgreSQL edit and delete after reopening, and Chromium reopen, edit, and catch-up refresh. |
| FR-03 | Mutation, recurrence and PostgreSQL concurrency tests | Passed. Mocked blocked writes and group mismatch, PostgreSQL lock ordering, rollback and duplicate-free recurrence, and Chromium stale-form HTTP 412. |
| FR-04 | Browser checks for banner, controls and reads | Passed in Chromium. Closed banner, Settings controls, read-only details and balances, and hidden Mark as paid. |
| FR-05 | Procedure validation and unknown group checks | Passed in mocked tRPC caller tests for bad input and missing group. |
| NFR-01 | Existing Jest suite, focused regressions and type check | Passed. Focused Jest 4 suites / 54 tests, full Jest 44 suites / 542 tests, and `npm run check-types`. |

**Student-performed Codespace browser checks (FR-02 and FR-04)**

- While closed, the Add expense button was hidden. Existing expense details and balances remained readable, and editing, Save, and Delete were unavailable.
- After reopening, editing was available again. Jinuka renamed **Groceries** to **Groceries — checked** and saved successfully.

**Demo setup.** Register `seed:demo` as `tsx --env-file-if-exists=.env src/scripts/seed-demo.ts`. Atomically create `final-demo` if absent with three participants and three sample expenses, each with a valid category and split rows. Preserve existing edits and closure state on reruns. Codespace setup runs the seed after migrations. Open `/groups/final-demo/expenses`, leave an editor open in another tab, and close in Settings. Try saving from the stale editor or load it directly to see the read-only state. Check expenses and balances, reopen, and save an edit. The API integration test covers server rejection if the tab refreshes before Save.

The diagrams were checked against the schema and request paths. The student reported that all three PlantUML diagrams rendered successfully in the Codespace extension and were visually reviewed in ChatGPT.


**Implementation notes.** Closed expense links render a dedicated read-only view, keeping attachment previews and split amounts available without mounting editing or upload controls. Expense updates create new attachment rows by ID instead of reconnecting an attachment from another expense. The seed accepts an optional `.env` file so the same script works with exported database configuration.
