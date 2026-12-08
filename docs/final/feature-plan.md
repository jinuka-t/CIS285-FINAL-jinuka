# Feature plan: Close a group

Jinuka Gunasekara · jinuka · CIS 285 final project · F1

## 1. Existing system

The [architecture diagram](../../design/final/architecture.puml) shows Next.js App Router pages rendering client components. The group layout's server metadata calls `cached.getGroup` in `src/app/cached-functions.ts`, which delegates to the shared API. Browser components use the tRPC React client for reads and writes through the Next.js HTTP handler. The handler dispatches to the routers, whose procedures call shared server logic, which uses Prisma to access PostgreSQL. Balances are calculated from stored expenses.

The [data model diagram](../../design/final/data-model.puml) shows groups owning participants, expenses and activities. An expense has a payer, split rows connecting it to beneficiaries, and optional documents and recurrence links. The diagram marks foreign keys separately from scalar identifiers, including the activity's participant and expense IDs. It also shows the optional Prisma category field alongside its required database foreign key.

**Adding an expense.** Under `src/app/groups/[groupId]/expenses/`, `create/page.tsx` renders `CreateExpenseForm` from `create-expense-form.tsx`. In `expense-form.tsx`, `ExpenseForm` uses React Hook Form and the Zod resolver for `expenseFormSchema` from `src/lib/schemas.ts`. `form.handleSubmit(submit)` calls the wrapper's `onSubmit` with parsed values and the active participant ID when present. The wrapper submits those values, the group ID and its pre-minted expense ID through `trpc.groups.expenses.create.useMutation()`. The client in `src/trpc/client.tsx` sends the request to `src/app/api/trpc/[trpc]/route.ts`. `createGroupExpenseProcedure` in `src/trpc/routers/groups/expenses/create.procedure.ts` validates the payload with Zod and calls `createExpense` in `src/lib/api.ts`. That function loads the group, checks participant membership, calls `logActivity`, and uses `prisma.expense.create` with nested splits, documents and any recurrence link. `src/lib/prisma.ts` initializes `PrismaClient` with `PrismaPg`, which sends the writes to PostgreSQL. On success, the wrapper invalidates expense and stats queries and navigates to the group.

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
| `G/expenses/expense-form.tsx` | Support read-only expense details, including disabling inputs and uploads and removing Save and Delete. |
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
| `src/scripts/seed-demo.ts` | Insert the demo group and sample rows atomically on the first run. |

`get.procedure.ts` and `getDetails.procedure.ts` already return the full group from `getGroup`, and the current group context infers that result type. The three existing expense mutation procedures already delegate to `createExpense`, `updateExpense` and `deleteExpense`. The central change covers their callers without duplicating guards.

## 3. Requirements

| ID | Requirement and acceptance criteria |
| --- | --- |
| FR-01 | An open group can be closed. **Given** an open group, **when** I select Close group and refresh, **then** the group still shows Closed. |
| FR-02 | A closed group can be reopened. **Given** a closed group, **when** I select Reopen group, **then** its open state persists and valid expense creation, editing and deletion succeed again. |
| FR-03 | The server rejects expense changes while closed. **Given** a closed group, **when** a client submits a valid create, edit or delete request, **then** the server rejects each operation and the expense data and activity log are unchanged. |
| FR-04 | Closed status and controls are visible while expense and balance reads work. **Given** a closed group with expenses, **when** I visit its pages and Settings, **then** I see a Closed banner, Reopen group in Settings, and readable expenses and balances. An open group offers Close group. |
| FR-05 | Invalid requests leave data unchanged. **Given** a malformed or unknown group ID, or a missing or non-boolean closed value, **when** I submit a status change, **then** the server rejects it and writes no data. |
| NFR-01 | Existing open-group behavior keeps working. **Given** the implementation, **when** I run the existing Jest suite, focused regressions and `npm run check-types`, **then** all pass. |

**Scope.** Mark as paid opens the create form with reimbursement query parameters and saves through the ordinary expense procedure with `isReimbursement`. Reimbursement creates, edits and deletes follow FR-03. Receipt extraction prefills that same form. The repo has no in-app expense importer, and the legacy `src/scripts/migrate.ts` script skips existing group IDs before inserting into newly created groups. Any future import into an existing group must use the same transactional guard. Expense and recurring-summary reads can call `createRecurringExpenses`, which currently scans due links across groups. Skip closed groups per candidate, leave due links pending, and resume the existing catch-up behavior on the next eligible read after reopening. Review whether installments missed during closure should instead be skipped.

Keep Spliit's existing group-link access model. Authentication and new roles are out of scope. Participant removal can cascade through `paidById` and split rows, so block removal while closed through `updateGroup`. Group deletion, restoration and scheduled purge retain their existing lifecycle as a separate operation. Confirm that scope with the reviewer.

## 4. Design

**Database and API.** Add `isClosed Boolean @default(false)` in migration `add_group_closed_status`. Existing groups are open after migration. Use `baseProcedure` and a strict Zod object with `groupId: z.string().min(1)` and `closed: z.boolean()`. Group IDs are strings, including `final-demo`. Return the saved boolean. Repeating the same request is safe because it sets an absolute state. Use tRPC's `BAD_REQUEST` for invalid input, `NOT_FOUND` for a missing group as in `getDetails`, and `PRECONDITION_FAILED` for a closed group.

**Transactions.** Update the Group row by ID for close/reopen. For each expense mutation, open an interactive Prisma transaction and take a parameterized PostgreSQL `SELECT … FOR UPDATE` lock on that Group row before reading its state. Run membership checks, nested expense writes and activity logging on the transaction client so a rejection or failure rolls them back together. The status update takes a conflicting lock on the same row. A write holding the lock finishes before close can commit, or a write following close sees the closed state and aborts. Scope expense lookups and update/delete targets by both group ID and expense ID. The existing `getExpense(groupId, expenseId)` ignores `groupId`, so using it unchanged could let an open group ID bypass a closed target's guard. Acquire the same lock before `updateGroup` checks for participant removal and before each recurring occurrence is created. For recurrence, lock using the actual current expense's group ID, skip before writes if closed, and retain the same-transaction pending-link update that prevents duplicate generation.

**UI.** The existing Settings route, `G/edit/page.tsx`, renders `EditGroup`. Its separate button uses the fetched state and disables itself while loading or saving. After success, invalidate `groups.get` and `groups.getDetails` for that group to refresh the banner, controls and forms. On error, display translated feedback and refetch status when stale. Stale expense actions surface the closure rejection and refresh group state without navigating away as if the write succeeded. Existing card, activity and stats links can still open the expense details in read-only mode. Export and balances remain accessible.

```text
Group header     Expenses | Balances | Settings
Closed           You can view expenses and balances.
Settings         [Reopen group]     (open groups show [Close group])
```

The [proposed sequence diagram](../../design/final/sequence.puml) shows input validation, a committed close, and rollback of an attempted write from a stale form.

**Verification.** In the procedure test, close then reopen a group, repeat a state request, and verify that missing/invalid input never invokes the write. In `api.test.ts`, test each blocked create, update and delete with transaction mocks and assert zero expense and activity writes. Test that a closed group's due recurrence is skipped, reopening permits generation, and an open group ID cannot update or delete an expense from another group. Cover participant-removal rejection as a separate regression. Run the complete Jest suite and type check. Use real PostgreSQL with two connections to verify both close/write lock orderings, rollback and persisted state across fresh queries. Use a browser to verify refresh, read-only details and balances, the reimbursement action, stale-form feedback and successful edits after reopening.

**Test results**

Student-provided baseline evidence for `npm test` before feature changes: **42 test suites passed, 510 tests passed**.

| Requirement | Planned check | Result |
| --- | --- | --- |
| FR-01 | Procedure, persistence and browser refresh | Not run — feature not implemented. |
| FR-02 | Procedure and reopened expense mutations | Not run — feature not implemented. |
| FR-03 | Mutation, recurrence and PostgreSQL concurrency tests | Not run — feature not implemented. |
| FR-04 | Browser checks for banner, controls and reads | Not run — feature not implemented. |
| FR-05 | Procedure validation and unknown group checks | Not run — feature not implemented. |
| NFR-01 | Existing Jest suite, focused regressions and type check | Not run — feature not implemented. |

**Demo setup.** Define `seed:demo` as `tsx --env-file=.env src/scripts/seed-demo.ts`. In one transaction create `final-demo` with three participants and two non-recurring sample expenses with valid categories, different payers and split rows. Use an atomic create-if-absent strategy keyed by the group ID so reruns preserve sample edits and closure state. The Codespace post-create hook already runs the script after migrations when it exists. Visit `/groups/final-demo/expenses`, open an expense editor in another tab, and close the group in Settings. Attempt to save in the stale tab if it still shows Save, or open the editor directly to see the read-only notice. Verify the expenses and balances, reopen from Settings and save an edit successfully. Use the API integration test to demonstrate the server rejection if the stale tab refetches before submission.

**Review and handoff.** The three diagrams and this plan were checked against the schema, request paths and writing paths listed above. PlantUML rendering was unavailable in the workspace. Review recurring catch-up and the group-deletion lifecycle decisions before implementation.
