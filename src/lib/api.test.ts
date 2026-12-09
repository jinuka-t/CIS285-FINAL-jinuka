import {
  createExpense,
  deleteExpense,
  getExpense,
  getGroupExpenses,
  updateExpense,
  updateGroup,
} from './api'
import { prisma } from './prisma'
import { ExpenseFormValues } from './schemas'

jest.mock('./prisma', () => ({
  prisma: {
    $transaction: jest.fn(),
    $queryRaw: jest.fn(),
    activity: { create: jest.fn() },
    expense: {
      create: jest.fn(),
      delete: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    group: { findUnique: jest.fn(), update: jest.fn() },
    recurringExpenseLink: { findMany: jest.fn() },
  },
}))

let mockIdCount = 0
jest.mock('./random', () => ({
  randomId: () => `random-id-${++mockIdCount}`,
}))

function mockTransaction(transaction: unknown) {
  jest
    .mocked(prisma.$transaction)
    .mockImplementation((async (callback: (tx: unknown) => unknown) =>
      callback(transaction)) as never)
}

describe('createRecurringExpenses', () => {
  const day = (date: Date) => date.toISOString().slice(0, 10)

  function setUp({
    recurrenceRule,
    expenseDate,
    nextExpenseDate,
    anchorDay,
    documents = [],
  }: {
    recurrenceRule: string | null
    expenseDate: Date
    nextExpenseDate: Date
    anchorDay: number | null
    documents?: {
      id: string
      url: string
      width: number
      height: number
      expenseId: string
    }[]
  }) {
    const currentFrameExpense = {
      id: 'expense-1',
      groupId: 'group-1',
      title: 'Rent',
      amount: 1000,
      categoryId: 0,
      paidById: 'participant-1',
      recurrenceRule,
      expenseDate,
      createdAt: new Date(),
      paidFor: [],
      documents,
    }
    const links = new Map<string, unknown>([
      [
        'link-1',
        {
          id: 'link-1',
          nextExpenseDate,
          anchorDay,
          currentFrameExpense,
        },
      ],
    ])
    const createExpense = jest.fn(async ({ data }) => {
      const { recurringExpenseLink, ...expense } = data
      const created = {
        ...currentFrameExpense,
        ...expense,
        paidFor: [],
        documents: [],
      }
      links.set(recurringExpenseLink.create.id, {
        ...recurringExpenseLink.create,
        currentFrameExpense: created,
      })
      return created
    })
    const updateLink = jest.fn()
    const readLink = jest.fn(({ where }) => links.get(where.id))
    const lock = jest.fn().mockResolvedValue([{ isClosed: false }])
    const transaction = {
      $queryRaw: lock,
      expense: { create: createExpense },
      recurringExpenseLink: { findUnique: readLink, update: updateLink },
    }
    jest
      .mocked(prisma.recurringExpenseLink.findMany)
      .mockResolvedValue([
        { id: 'link-1', currentFrameExpense: { groupId: 'group-1' } },
      ] as never)
    mockTransaction(transaction)
    jest.mocked(prisma.expense.findMany).mockResolvedValue([])
    return { createExpense, updateLink, lock, readLink }
  }

  beforeEach(() => jest.clearAllMocks())

  it('copies documents to the successor instead of moving existing ones', async () => {
    const document = {
      id: 'document-1',
      url: 'https://example.com/receipt.jpg',
      width: 800,
      height: 600,
      expenseId: 'expense-1',
    }
    const { createExpense } = setUp({
      recurrenceRule: 'DAILY',
      expenseDate: new Date(Date.now() - 25 * 3_600_000),
      nextExpenseDate: new Date(Date.now() - 3_600_000),
      anchorDay: null,
      documents: [document],
    })
    await getGroupExpenses('group-1')
    expect(createExpense).toHaveBeenCalledTimes(1)
    expect(
      createExpense.mock.calls[0][0].data.documents.createMany.data,
    ).toEqual([
      {
        id: expect.not.stringMatching(/^document-1$/),
        url: document.url,
        width: 800,
        height: 600,
      },
    ])
  })

  it('leaves a due link pending while closed and resumes after reopening', async () => {
    const { lock, createExpense, updateLink, readLink } = setUp({
      recurrenceRule: 'DAILY',
      expenseDate: new Date(Date.now() - 25 * 3_600_000),
      nextExpenseDate: new Date(Date.now() - 3_600_000),
      anchorDay: null,
    })
    lock.mockResolvedValueOnce([{ isClosed: true }])
    await getGroupExpenses('group-1')
    expect(readLink).not.toHaveBeenCalled()
    expect(createExpense).not.toHaveBeenCalled()
    expect(updateLink).not.toHaveBeenCalled()
    await getGroupExpenses('group-1')
    expect(createExpense).toHaveBeenCalledTimes(1)
    expect(updateLink).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'link-1', nextExpenseCreatedAt: null },
      }),
    )
  })

  it('skips a scanned candidate that is no longer pending and due after locking', async () => {
    const { lock, readLink, createExpense } = setUp({
      recurrenceRule: 'DAILY',
      expenseDate: new Date(Date.now() - 25 * 3_600_000),
      nextExpenseDate: new Date(Date.now() - 3_600_000),
      anchorDay: null,
    })
    readLink.mockReturnValueOnce(null)
    await getGroupExpenses('group-1')
    expect(lock.mock.invocationCallOrder[0]).toBeLessThan(
      readLink.mock.invocationCallOrder[0],
    )
    expect(createExpense).not.toHaveBeenCalled()
  })

  it.each([null, 'NONE'])(
    'creates nothing and returns when the rule is %p',
    async (recurrenceRule) => {
      const { createExpense } = setUp({
        recurrenceRule,
        expenseDate: new Date(Date.UTC(2025, 0, 31)),
        nextExpenseDate: new Date(Date.UTC(2025, 1, 28)),
        anchorDay: null,
      })

      await getGroupExpenses('group-1')

      expect(createExpense).not.toHaveBeenCalled()
    },
  )

  it('keeps the stored anchor day across a short month', async () => {
    const { createExpense } = setUp({
      recurrenceRule: 'MONTHLY',
      expenseDate: new Date(Date.UTC(2025, 0, 31)),
      nextExpenseDate: new Date(Date.UTC(2025, 1, 28)),
      anchorDay: 31,
    })

    await getGroupExpenses('group-1')

    const created = createExpense.mock.calls.map(([{ data }]) => data)
    expect(day(created[0].expenseDate)).toBe('2025-02-28')
    expect(day(created[1].expenseDate)).toBe('2025-03-31')
    expect(created[0].recurringExpenseLink.create.anchorDay).toBe(31)
  })

  it('derives the anchor day of a link created before the column existed', async () => {
    const { createExpense, updateLink } = setUp({
      recurrenceRule: 'MONTHLY',
      expenseDate: new Date(Date.UTC(2025, 0, 31)),
      nextExpenseDate: new Date(Date.UTC(2025, 1, 28)),
      anchorDay: null,
    })

    await getGroupExpenses('group-1')

    const created = createExpense.mock.calls.map(([{ data }]) => data)
    expect(day(created[1].expenseDate)).toBe('2025-03-31')
    expect(created[0].recurringExpenseLink.create.anchorDay).toBe(31)
    expect(updateLink.mock.calls[0][0].data.anchorDay).toBe(31)
  })

  it('repeats a yearly expense on 29 February in common years', async () => {
    const { createExpense } = setUp({
      recurrenceRule: 'YEARLY',
      expenseDate: new Date(Date.UTC(2024, 1, 29)),
      nextExpenseDate: new Date(Date.UTC(2025, 1, 28)),
      anchorDay: null,
    })

    await getGroupExpenses('group-1')

    const created = createExpense.mock.calls.map(([{ data }]) => data)
    expect(day(created[0].expenseDate)).toBe('2025-02-28')
    expect(day(created[1].expenseDate)).toBe('2026-02-28')
    expect(created[0].recurringExpenseLink.create.anchorDay).toBe(29)
  })
})

describe('updateExpense', () => {
  const existingExpense = {
    id: 'expense-1',
    groupId: 'group-1',
    title: 'Rent',
    expenseDate: new Date(Date.UTC(2025, 0, 15)),
    recurrenceRule: 'MONTHLY',
    paidFor: [{ expenseId: 'expense-1', participantId: 'participant-1' }],
    documents: [],
    recurringExpenseLink: {
      id: 'link-1',
      nextExpenseCreatedAt: null,
      nextExpenseDate: new Date(Date.UTC(2025, 1, 15)),
      anchorDay: 15,
    },
  }

  const formValues = (
    overrides: Partial<ExpenseFormValues>,
  ): ExpenseFormValues =>
    ({
      expenseDate: existingExpense.expenseDate,
      title: 'Rent',
      category: 0,
      amount: 1000,
      paidBy: 'participant-1',
      paidFor: [{ participant: 'participant-1', shares: 1 }],
      splitMode: 'EVENLY',
      isReimbursement: false,
      documents: [],
      recurrenceRule: 'MONTHLY',
      ...overrides,
    }) as ExpenseFormValues

  async function linkUpdate(values: ExpenseFormValues) {
    jest.mocked(prisma.group.findUnique).mockResolvedValue({
      id: 'group-1',
      participants: [{ id: 'participant-1' }],
    } as never)
    jest
      .mocked(prisma.expense.findUnique)
      .mockResolvedValue(existingExpense as never)
    await updateExpense('group-1', 'expense-1', values)
    return jest.mocked(prisma.expense.update).mock.calls[0][0].data
      .recurringExpenseLink
  }

  beforeEach(() => {
    jest.clearAllMocks()
    mockTransaction(prisma)
    jest.mocked(prisma.$queryRaw).mockResolvedValue([{ isClosed: false }])
  })

  it('reschedules the next occurrence from the new expense date', async () => {
    const link = await linkUpdate(
      formValues({ expenseDate: new Date(Date.UTC(2025, 0, 31)) }),
    )

    expect(link).toEqual({
      update: {
        nextExpenseDate: new Date(Date.UTC(2025, 1, 28)),
        anchorDay: 31,
      },
      delete: false,
    })
  })

  it('leaves the link alone when neither the date nor the rule changes', async () => {
    const link = await linkUpdate(formValues({ title: 'New rent' }))

    expect(link).toEqual({ delete: false })
  })

  it('only deletes the link when the rule is switched to NONE', async () => {
    const link = await linkUpdate(
      formValues({
        recurrenceRule: 'NONE',
        expenseDate: new Date(Date.UTC(2025, 0, 31)),
      }),
    )

    expect(link).toEqual({ delete: true })
  })

  it('schedules the next occurrence a year later when switching to yearly', async () => {
    const link = await linkUpdate(formValues({ recurrenceRule: 'YEARLY' }))

    expect(link?.update).toEqual({
      nextExpenseDate: new Date(Date.UTC(2026, 0, 15)),
      anchorDay: 15,
    })
  })

  it('clears the anchor day when switching to weekly', async () => {
    const link = await linkUpdate(formValues({ recurrenceRule: 'WEEKLY' }))

    expect(link?.update).toEqual({
      nextExpenseDate: new Date(Date.UTC(2025, 0, 22)),
      anchorDay: null,
    })
  })
})

describe('closed group writes', () => {
  const values: ExpenseFormValues = {
    expenseDate: new Date('2026-01-01'),
    title: 'Reimbursement',
    saveDefaultSplittingOptions: false,
    category: 0,
    amount: 1000,
    paidBy: 'p1',
    paidFor: [{ participant: 'p1', shares: 1 }],
    splitMode: 'EVENLY',
    isReimbursement: true,
    documents: [],
    recurrenceRule: 'NONE',
  }
  const writes = {
    create: () => createExpense(values, 'group-1'),
    edit: () => updateExpense('group-1', 'expense-1', values),
    delete: () => deleteExpense('group-1', 'expense-1'),
  }
  const calls = {
    create: prisma.expense.create,
    edit: prisma.expense.update,
    delete: prisma.expense.delete,
  }
  const participant = { id: 'p1', name: 'Pat', groupId: 'group-1' }

  beforeEach(() => {
    jest.resetAllMocks()
    mockTransaction(prisma)
    jest
      .mocked(prisma.group.findUnique)
      .mockResolvedValue({
        id: 'group-1',
        participants: [participant],
      } as never)
    jest.mocked(prisma.expense.findUnique).mockResolvedValue({
      id: 'expense-1',
      groupId: 'group-1',
      expenseDate: values.expenseDate,
      title: values.title,
      paidFor: [],
      documents: [],
      recurrenceRule: 'NONE',
      recurringExpenseLink: null,
    } as never)
  })

  it.each(Object.entries(writes))(
    'rejects %s without writing an expense or activity',
    async (_name, write) => {
      jest.mocked(prisma.$queryRaw).mockResolvedValue([{ isClosed: true }])
      await expect(write()).rejects.toMatchObject({
        code: 'PRECONDITION_FAILED',
      })
      for (const call of Object.values(calls))
        expect(call).not.toHaveBeenCalled()
      expect(prisma.activity.create).not.toHaveBeenCalled()
    },
  )

  it.each(Object.keys(writes) as (keyof typeof writes)[])(
    'allows %s when open',
    async (name) => {
      jest.mocked(prisma.$queryRaw).mockResolvedValue([{ isClosed: false }])
      await writes[name]()
      expect(calls[name]).toHaveBeenCalledTimes(1)
      expect(prisma.activity.create).toHaveBeenCalledTimes(1)
      if (name !== 'create') {
        expect(calls[name]).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { id: 'expense-1', groupId: 'group-1' },
          }),
        )
      }
    },
  )

  it('does not use an unrelated open group to read, edit or delete an expense', async () => {
    jest.mocked(prisma.$queryRaw).mockResolvedValue([{ isClosed: false }])
    jest.mocked(prisma.expense.findUnique).mockResolvedValue(null)
    await expect(getExpense('group-1', 'foreign-expense')).resolves.toBeNull()
    await expect(
      updateExpense('group-1', 'foreign-expense', values),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(
      deleteExpense('group-1', 'foreign-expense'),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(prisma.expense.findUnique).toHaveBeenCalledTimes(3)
    for (const [args] of jest.mocked(prisma.expense.findUnique).mock.calls) {
      expect(args.where).toEqual({ id: 'foreign-expense', groupId: 'group-1' })
    }
    expect(prisma.expense.update).not.toHaveBeenCalled()
    expect(prisma.expense.delete).not.toHaveBeenCalled()
    expect(prisma.activity.create).not.toHaveBeenCalled()
  })

  it('rejects participant removal before logging or updating a closed group', async () => {
    jest.mocked(prisma.$queryRaw).mockResolvedValue([{ isClosed: true }])
    await expect(
      updateGroup('group-1', {
        name: 'Group',
        currency: '$',
        information: '',
        currencyCode: 'USD',
        participants: [{ name: 'New participant' }],
      }),
    ).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' })
    expect(prisma.group.update).not.toHaveBeenCalled()
    expect(prisma.activity.create).not.toHaveBeenCalled()
  })
})
