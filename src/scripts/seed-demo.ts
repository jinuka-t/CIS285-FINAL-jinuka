import { prisma } from '@/lib/prisma'

async function seedDemo() {
  const groupId = 'final-demo'
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.group.createMany({
      data: { id: groupId, name: 'Final Project Demo', currencyCode: 'USD' },
      skipDuplicates: true,
    })
    if (count === 0) return

    const participants = ['Jinuka', 'Alex', 'Morgan'].map((name, index) => ({
      id: `${groupId}-participant-${index + 1}`,
      name,
      groupId,
    }))
    await tx.participant.createMany({ data: participants })

    const expenses = [
      { title: 'Groceries', amount: 4800 },
      { title: 'Dinner', amount: 6300 },
      { title: 'Parking', amount: 1200 },
    ]
    for (const [index, expense] of expenses.entries()) {
      await tx.expense.create({
        data: {
          ...expense,
          id: `${groupId}-expense-${index + 1}`,
          groupId,
          categoryId: 0,
          paidById: participants[index].id,
          paidFor: {
            createMany: {
              data: participants.map(({ id }) => ({ participantId: id })),
            },
          },
        },
      })
    }
  })
  console.log('Demo group available at /groups/final-demo')
}

seedDemo()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
