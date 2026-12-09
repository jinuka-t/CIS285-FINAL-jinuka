import {
  ActivityType,
  Expense,
  Prisma,
  RecurrenceRule,
  RecurringExpenseLink,
} from '@/generated/prisma/client'
import { prisma } from '@/lib/prisma'
import { randomId } from '@/lib/random'
import { nextRecurringDate, usesAnchorDay } from '@/lib/recurrence'
import { ExpenseFormValues, GroupFormValues } from '@/lib/schemas'
import { TRPCError } from '@trpc/server'

// Re-exported for backwards compatibility with existing server-side importers.
export { randomId }

export async function createGroup(groupFormValues: GroupFormValues) {
  return prisma.group.create({
    data: {
      id: randomId(),
      name: groupFormValues.name,
      information: groupFormValues.information,
      currency: groupFormValues.currency,
      currencyCode: groupFormValues.currencyCode,
      participants: {
        createMany: {
          data: groupFormValues.participants.map(({ name }) => ({
            id: randomId(),
            name,
          })),
        },
      },
    },
    include: { participants: true },
  })
}

export async function setGroupClosed(groupId: string, closed: boolean) {
  const { count } = await prisma.group.updateMany({
    where: { id: groupId },
    data: { isClosed: closed },
  })
  if (count === 0)
    throw new TRPCError({ code: 'NOT_FOUND', message: 'Group not found.' })
  return { isClosed: closed }
}

// The status update and every expense writer serialize on this same row.
async function lockGroup(tx: Prisma.TransactionClient, groupId: string) {
  const [group] = await tx.$queryRaw<{ isClosed: boolean }[]>`
    SELECT "isClosed" FROM "Group" WHERE "id" = ${groupId} FOR UPDATE
  `
  return group
}

function requireOpenGroup(group: { isClosed: boolean } | undefined) {
  if (!group)
    throw new TRPCError({ code: 'NOT_FOUND', message: 'Group not found.' })
  if (group.isClosed) {
    throw new TRPCError({
      code: 'PRECONDITION_FAILED',
      message: 'This group is closed. Reopen it to change expenses.',
    })
  }
}

export async function createExpense(
  expenseFormValues: ExpenseFormValues,
  groupId: string,
  participantId?: string,
  // The expense form mints the id up front so the split it previews is the
  // one the saved expense gets (the id seeds who takes the leftover minor
  // unit, see `getExpenseShares`).
  expenseId: string = randomId(),
): Promise<Expense> {
  return prisma.$transaction(async (tx) => {
    requireOpenGroup(await lockGroup(tx, groupId))
    const group = await getGroup(groupId, tx)

    for (const participant of [
      expenseFormValues.paidBy,
      ...expenseFormValues.paidFor.map((p) => p.participant),
    ]) {
      if (!group?.participants.some((p) => p.id === participant))
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: `Invalid participant ID: ${participant}`,
        })
    }

    await logActivity(
      groupId,
      ActivityType.CREATE_EXPENSE,
      {
        participantId,
        expenseId,
        data: expenseFormValues.title,
      },
      tx,
    )

    const isCreateRecurrence =
      expenseFormValues.recurrenceRule !== RecurrenceRule.NONE
    const recurringExpenseLinkPayload = createPayloadForNewRecurringExpenseLink(
      expenseFormValues.recurrenceRule as RecurrenceRule,
      expenseFormValues.expenseDate,
      groupId,
    )

    return tx.expense.create({
      data: {
        id: expenseId,
        groupId,
        expenseDate: expenseFormValues.expenseDate,
        categoryId: expenseFormValues.category,
        amount: expenseFormValues.amount,
        originalAmount: expenseFormValues.originalAmount,
        originalCurrency: expenseFormValues.originalCurrency,
        conversionRate: expenseFormValues.conversionRate,
        title: expenseFormValues.title,
        paidById: expenseFormValues.paidBy,
        splitMode: expenseFormValues.splitMode,
        recurrenceRule: expenseFormValues.recurrenceRule,
        recurringExpenseLink: {
          ...(isCreateRecurrence
            ? {
                create: recurringExpenseLinkPayload,
              }
            : {}),
        },
        paidFor: {
          createMany: {
            data: expenseFormValues.paidFor.map((paidFor) => ({
              participantId: paidFor.participant,
              shares: paidFor.shares,
            })),
          },
        },
        isReimbursement: expenseFormValues.isReimbursement,
        documents: {
          createMany: {
            data: expenseFormValues.documents.map((doc) => ({
              id: randomId(),
              url: doc.url,
              width: doc.width,
              height: doc.height,
            })),
          },
        },
        notes: expenseFormValues.notes,
      },
    })
  })
}

export async function deleteExpense(
  groupId: string,
  expenseId: string,
  participantId?: string,
) {
  return prisma.$transaction(async (tx) => {
    requireOpenGroup(await lockGroup(tx, groupId))
    const existingExpense = await getExpense(groupId, expenseId, tx)
    if (!existingExpense)
      throw new TRPCError({ code: 'NOT_FOUND', message: 'Expense not found.' })
    await logActivity(
      groupId,
      ActivityType.DELETE_EXPENSE,
      {
        participantId,
        expenseId,
        data: existingExpense.title,
      },
      tx,
    )

    await tx.expense.delete({
      where: { id: expenseId, groupId },
      include: { paidFor: true, paidBy: true },
    })
  })
}

// Instead of deleting a group and all its data right away, it is scheduled for
// deletion, and can be restored during this grace period. Once it is over, the
// group is purged by src/lib/group-deletion.ts.
const GROUP_DELETION_GRACE_PERIOD_MS = 30 * 24 * 60 * 60 * 1000

export async function scheduleGroupDeletion(
  groupId: string,
  groupName: string,
  participantId?: string,
) {
  // A single conditional update, so that two concurrent requests cannot both
  // succeed, nor push the deletion date back.
  const { count } = await prisma.group.updateMany({
    where: { id: groupId, name: groupName, deleteAt: null },
    data: { deleteAt: new Date(Date.now() + GROUP_DELETION_GRACE_PERIOD_MS) },
  })
  if (count === 0) {
    const group = await getGroup(groupId)
    if (!group) throw new Error('Invalid group ID')
    if (group.deleteAt)
      throw new Error('Group is already scheduled for deletion')
    throw new Error('Group name does not match')
  }

  await logActivity(groupId, ActivityType.SCHEDULE_GROUP_DELETION, {
    participantId,
  })
}

export async function restoreGroup(groupId: string, participantId?: string) {
  // Once its deletion date has passed, the group may be being purged: it can
  // no longer be restored.
  const { count } = await prisma.group.updateMany({
    where: { id: groupId, deleteAt: { gt: new Date() } },
    data: { deleteAt: null },
  })
  if (count === 0)
    throw new Error(
      'Group is not scheduled for deletion, or can no longer be restored',
    )

  await logActivity(groupId, ActivityType.RESTORE_GROUP, { participantId })
}

export async function getGroupExpensesParticipants(groupId: string) {
  const [payers, paidFor] = await Promise.all([
    prisma.expense.findMany({
      where: { groupId },
      distinct: ['paidById'],
      select: { paidById: true },
    }),
    prisma.expensePaidFor.findMany({
      where: { expense: { groupId } },
      distinct: ['participantId'],
      select: { participantId: true },
    }),
  ])

  return Array.from(
    new Set([
      ...payers.map((expense) => expense.paidById),
      ...paidFor.map((row) => row.participantId),
    ]),
  )
}

export async function getGroups(groupIds: string[]) {
  return (
    await prisma.group.findMany({
      where: { id: { in: groupIds } },
      include: { _count: { select: { participants: true } } },
    })
  ).map((group) => ({
    ...group,
    createdAt: group.createdAt.toISOString(),
  }))
}

export async function updateExpense(
  groupId: string,
  expenseId: string,
  expenseFormValues: ExpenseFormValues,
  participantId?: string,
) {
  return prisma.$transaction(async (tx) => {
    requireOpenGroup(await lockGroup(tx, groupId))
    const group = await getGroup(groupId, tx)

    const existingExpense = await getExpense(groupId, expenseId, tx)
    if (!existingExpense)
      throw new TRPCError({ code: 'NOT_FOUND', message: 'Expense not found.' })

    for (const participant of [
      expenseFormValues.paidBy,
      ...expenseFormValues.paidFor.map((p) => p.participant),
    ]) {
      if (!group?.participants.some((p) => p.id === participant))
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: `Invalid participant ID: ${participant}`,
        })
    }

    await logActivity(
      groupId,
      ActivityType.UPDATE_EXPENSE,
      {
        participantId,
        expenseId,
        data: expenseFormValues.title,
      },
      tx,
    )

    const isDeleteRecurrenceExpenseLink =
      existingExpense.recurrenceRule !== RecurrenceRule.NONE &&
      expenseFormValues.recurrenceRule === RecurrenceRule.NONE &&
      // Delete the existing RecurrenceExpenseLink only if it has not been acted upon yet
      existingExpense.recurringExpenseLink?.nextExpenseCreatedAt === null

    const expenseDateChanged =
      existingExpense.expenseDate.getUTCFullYear() !==
        expenseFormValues.expenseDate.getUTCFullYear() ||
      existingExpense.expenseDate.getUTCMonth() !==
        expenseFormValues.expenseDate.getUTCMonth() ||
      existingExpense.expenseDate.getUTCDate() !==
        expenseFormValues.expenseDate.getUTCDate()
    const isUpdateRecurrenceExpenseLink =
      existingExpense.recurringExpenseLink?.nextExpenseCreatedAt === null &&
      expenseFormValues.recurrenceRule !== RecurrenceRule.NONE &&
      (existingExpense.recurrenceRule !== expenseFormValues.recurrenceRule ||
        expenseDateChanged)
    const isCreateRecurrenceExpenseLink =
      existingExpense.recurrenceRule === RecurrenceRule.NONE &&
      expenseFormValues.recurrenceRule !== RecurrenceRule.NONE &&
      // Create a new RecurrenceExpenseLink only if one does not already exist for the expense
      existingExpense.recurringExpenseLink === null

    const newRecurringExpenseLink = createPayloadForNewRecurringExpenseLink(
      expenseFormValues.recurrenceRule as RecurrenceRule,
      expenseFormValues.expenseDate,
      groupId,
    )

    const updatedAnchorDay = usesAnchorDay(expenseFormValues.recurrenceRule)
      ? expenseFormValues.expenseDate.getUTCDate()
      : null
    const updatedRecurrenceExpenseLinkNextExpenseDate = nextRecurringDate(
      expenseFormValues.recurrenceRule,
      expenseFormValues.expenseDate,
      updatedAnchorDay,
    )

    return tx.expense.update({
      where: { id: expenseId, groupId },
      data: {
        expenseDate: expenseFormValues.expenseDate,
        amount: expenseFormValues.amount,
        originalAmount: expenseFormValues.originalAmount,
        originalCurrency: expenseFormValues.originalCurrency,
        conversionRate: expenseFormValues.conversionRate,
        title: expenseFormValues.title,
        categoryId: expenseFormValues.category,
        paidById: expenseFormValues.paidBy,
        splitMode: expenseFormValues.splitMode,
        recurrenceRule: expenseFormValues.recurrenceRule,
        paidFor: {
          create: expenseFormValues.paidFor
            .filter(
              (p) =>
                !existingExpense.paidFor.some(
                  (pp) => pp.participantId === p.participant,
                ),
            )
            .map((paidFor) => ({
              participantId: paidFor.participant,
              shares: paidFor.shares,
            })),
          update: expenseFormValues.paidFor.map((paidFor) => ({
            where: {
              expenseId_participantId: {
                expenseId,
                participantId: paidFor.participant,
              },
            },
            data: {
              shares: paidFor.shares,
            },
          })),
          deleteMany: existingExpense.paidFor.filter(
            (paidFor) =>
              !expenseFormValues.paidFor.some(
                (pf) => pf.participant === paidFor.participantId,
              ),
          ),
        },
        recurringExpenseLink: {
          ...(isCreateRecurrenceExpenseLink
            ? {
                create: newRecurringExpenseLink,
              }
            : {}),
          ...(isUpdateRecurrenceExpenseLink
            ? {
                update: {
                  nextExpenseDate: updatedRecurrenceExpenseLinkNextExpenseDate,
                  anchorDay: updatedAnchorDay,
                },
              }
            : {}),
          delete: isDeleteRecurrenceExpenseLink,
        },
        isReimbursement: expenseFormValues.isReimbursement,
        documents: {
          create: expenseFormValues.documents.filter(
            (doc) =>
              !existingExpense.documents.some(
                (existing) => existing.id === doc.id,
              ),
          ),
          deleteMany: existingExpense.documents
            .filter(
              (existingDoc) =>
                !expenseFormValues.documents.some(
                  (doc) => doc.id === existingDoc.id,
                ),
            )
            .map((doc) => ({
              id: doc.id,
            })),
        },
        notes: expenseFormValues.notes,
      },
    })
  })
}

export async function updateGroup(
  groupId: string,
  groupFormValues: GroupFormValues,
  participantId?: string,
) {
  return prisma.$transaction(async (tx) => {
    const locked = await lockGroup(tx, groupId)
    const existingGroup = await getGroup(groupId, tx)
    if (!locked || !existingGroup)
      throw new TRPCError({ code: 'NOT_FOUND', message: 'Group not found.' })
    const removed = existingGroup.participants.filter(
      (p) =>
        !groupFormValues.participants.some(
          (participant) => participant.id === p.id,
        ),
    )
    if (removed.length > 0) requireOpenGroup(locked)

    await logActivity(groupId, ActivityType.UPDATE_GROUP, { participantId }, tx)

    return tx.group.update({
      where: { id: groupId },
      data: {
        name: groupFormValues.name,
        information: groupFormValues.information,
        currency: groupFormValues.currency,
        currencyCode: groupFormValues.currencyCode,
        participants: {
          deleteMany: removed,
          updateMany: groupFormValues.participants
            .filter((participant) => participant.id !== undefined)
            .map((participant) => ({
              where: { id: participant.id },
              data: {
                name: participant.name,
              },
            })),
          createMany: {
            data: groupFormValues.participants
              .filter((participant) => participant.id === undefined)
              .map((participant) => ({
                id: randomId(),
                name: participant.name,
              })),
          },
        },
      },
    })
  })
}

export async function getGroup(
  groupId: string,
  db: Prisma.TransactionClient = prisma,
) {
  return db.group.findUnique({
    where: { id: groupId },
    include: { participants: true },
  })
}

export async function getCategories() {
  return prisma.category.findMany()
}

export async function getGroupExpenses(
  groupId: string,
  options?: { offset?: number; length?: number; filter?: string },
) {
  await createRecurringExpenses()

  return prisma.expense.findMany({
    select: {
      amount: true,
      category: true,
      createdAt: true,
      expenseDate: true,
      id: true,
      isReimbursement: true,
      originalAmount: true,
      originalCurrency: true,
      paidBy: { select: { id: true, name: true } },
      paidFor: {
        select: {
          participant: { select: { id: true, name: true } },
          shares: true,
        },
      },
      splitMode: true,
      recurrenceRule: true,
      title: true,
      _count: { select: { documents: true } },
    },
    where: {
      groupId,
      // Search matches the title or the notes (#601).
      OR: options?.filter
        ? [
            { title: { contains: options.filter, mode: 'insensitive' } },
            { notes: { contains: options.filter, mode: 'insensitive' } },
          ]
        : undefined,
    },
    orderBy: [{ expenseDate: 'desc' }, { createdAt: 'desc' }],
    skip: options && options.offset,
    take: options && options.length,
  })
}

export async function getGroupExpenseCount(groupId: string) {
  return prisma.expense.count({ where: { groupId } })
}

/**
 * Returns the currently active recurring expenses of a group: the latest frame
 * of every ongoing recurring series. Each materialized frame keeps its own
 * `recurringExpenseLink`, but only the current frame's link is still "open"
 * (`nextExpenseCreatedAt` is null) — past frames have it set once their
 * successor is created (see `createRecurringExpenses`). Filtering on the open
 * link ensures a single subscription is counted only once. Used for recurring
 * stats (#508).
 */
export async function getActiveRecurringExpenses(groupId: string) {
  await createRecurringExpenses()

  return prisma.expense.findMany({
    select: {
      id: true,
      title: true,
      amount: true,
      category: true,
      recurrenceRule: true,
      isReimbursement: true,
    },
    where: {
      groupId,
      isReimbursement: false,
      recurrenceRule: { not: RecurrenceRule.NONE },
      recurringExpenseLink: { is: { nextExpenseCreatedAt: null } },
    },
    orderBy: { amount: 'desc' },
  })
}

export async function getExpense(
  groupId: string,
  expenseId: string,
  db: Prisma.TransactionClient = prisma,
) {
  return db.expense.findUnique({
    where: { id: expenseId, groupId },
    include: {
      paidBy: true,
      paidFor: true,
      category: true,
      documents: true,
      recurringExpenseLink: true,
    },
  })
}

export async function getActivities(
  groupId: string,
  options?: { offset?: number; length?: number },
) {
  const activities = await prisma.activity.findMany({
    where: { groupId },
    orderBy: [{ time: 'desc' }],
    skip: options?.offset,
    take: options?.length,
  })

  const expenseIds = activities
    .map((activity) => activity.expenseId)
    .filter(Boolean)
  const expenses = await prisma.expense.findMany({
    where: {
      groupId,
      id: { in: expenseIds },
    },
  })

  return activities.map((activity) => ({
    ...activity,
    expense:
      activity.expenseId !== null
        ? expenses.find((expense) => expense.id === activity.expenseId)
        : undefined,
  }))
}

export async function logActivity(
  groupId: string,
  activityType: ActivityType,
  extra?: { participantId?: string; expenseId?: string; data?: string },
  db: Prisma.TransactionClient = prisma,
) {
  return db.activity.create({
    data: {
      id: randomId(),
      groupId,
      activityType,
      ...extra,
    },
  })
}

async function createRecurringExpenses() {
  const localDate = new Date() // Current local date
  const utcDateFromLocal = new Date(
    Date.UTC(
      localDate.getUTCFullYear(),
      localDate.getUTCMonth(),
      localDate.getUTCDate(),
      // More precision beyond date is required to ensure that recurring Expenses are created within <most precises unit> of when expected
      localDate.getUTCHours(),
      localDate.getUTCMinutes(),
    ),
  )

  const candidates = await prisma.recurringExpenseLink.findMany({
    where: {
      nextExpenseCreatedAt: null,
      nextExpenseDate: { lt: utcDateFromLocal },
      currentFrameExpense: { group: { isClosed: false } },
    },
    select: { id: true, currentFrameExpense: { select: { groupId: true } } },
  })

  for (const candidate of candidates) {
    const groupId = candidate.currentFrameExpense.groupId
    let linkId: string | null = candidate.id
    while (linkId) {
      const currentLinkId = linkId
      try {
        linkId = await prisma.$transaction(async (tx) => {
          const group = await lockGroup(tx, groupId)
          if (!group || group.isClosed) return null

          const link = await tx.recurringExpenseLink.findUnique({
            where: {
              id: currentLinkId,
              nextExpenseCreatedAt: null,
              nextExpenseDate: { lt: utcDateFromLocal },
              currentFrameExpense: { groupId },
            },
            include: {
              currentFrameExpense: {
                include: { paidFor: true, documents: true },
              },
            },
          })
          if (!link) return null

          const { paidFor, documents, recurrenceRule, ...expense } =
            link.currentFrameExpense
          if (!recurrenceRule || recurrenceRule === RecurrenceRule.NONE)
            return null

          const anchorDay =
            link.anchorDay ??
            (usesAnchorDay(recurrenceRule)
              ? expense.expenseDate.getUTCDate()
              : null)
          const nextDate = nextRecurringDate(
            recurrenceRule,
            link.nextExpenseDate,
            anchorDay,
          )
          const nextLinkId = randomId()
          const successor = await tx.expense.create({
            data: {
              ...expense,
              id: randomId(),
              expenseDate: link.nextExpenseDate,
              recurrenceRule,
              paidFor: {
                createMany: {
                  data: paidFor.map(({ participantId, shares }) => ({
                    participantId,
                    shares,
                  })),
                },
              },
              documents: {
                createMany: {
                  data: documents.map(({ url, width, height }) => ({
                    id: randomId(),
                    url,
                    width,
                    height,
                  })),
                },
              },
              recurringExpenseLink: {
                create: {
                  id: nextLinkId,
                  groupId,
                  nextExpenseDate: nextDate,
                  anchorDay,
                },
              },
            },
          })

          // A lost claim rolls back the successor and its nested writes.
          await tx.recurringExpenseLink.update({
            where: { id: currentLinkId, nextExpenseCreatedAt: null },
            data: { nextExpenseCreatedAt: successor.createdAt, anchorDay },
          })

          return nextDate < utcDateFromLocal ? nextLinkId : null
        })
      } catch (error) {
        console.error(
          'Failed to generate recurring expense for link %s',
          currentLinkId,
          error,
        )
        break
      }
    }
  }
}

function createPayloadForNewRecurringExpenseLink(
  recurrenceRule: RecurrenceRule,
  priorDateToNextRecurrence: Date,
  groupId: String,
): RecurringExpenseLink {
  const anchorDay = usesAnchorDay(recurrenceRule)
    ? priorDateToNextRecurrence.getUTCDate()
    : null
  const nextExpenseDate = nextRecurringDate(
    recurrenceRule,
    priorDateToNextRecurrence,
    anchorDay,
  )

  const recurringExpenseLinkId = randomId()
  const recurringExpenseLinkPayload = {
    id: recurringExpenseLinkId,
    groupId: groupId,
    nextExpenseDate: nextExpenseDate,
    anchorDay,
  }

  return recurringExpenseLinkPayload as RecurringExpenseLink
}
