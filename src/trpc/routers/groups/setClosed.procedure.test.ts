import { prisma } from '@/lib/prisma'
import { createTRPCRouter } from '@/trpc/init'
import { setGroupClosedProcedure } from './setClosed.procedure'

jest.mock('../../../lib/prisma', () => ({
  prisma: { group: { updateMany: jest.fn() } },
}))

jest.mock('superjson', () => ({ registerCustom: jest.fn() }))
jest.mock('../../../lib/random', () => ({ randomId: jest.fn() }))

const caller = createTRPCRouter({
  setClosed: setGroupClosedProcedure,
}).createCaller({})
const updateMany = jest.mocked(prisma.group.updateMany)

beforeEach(() => updateMany.mockReset())

it('closes, reopens and safely repeats an explicit state request', async () => {
  updateMany.mockResolvedValue({ count: 1 })
  for (const closed of [true, true, false, false]) {
    await expect(
      caller.setClosed({ groupId: 'final-demo', closed }),
    ).resolves.toEqual({
      isClosed: closed,
    })
    expect(updateMany).toHaveBeenLastCalledWith({
      where: { id: 'final-demo' },
      data: { isClosed: closed },
    })
  }
})

it.each([
  { groupId: '', closed: true },
  { groupId: 'final-demo', closed: 'true' },
  { groupId: 'final-demo' },
  { groupId: 'final-demo', closed: false, extra: true },
])('rejects invalid input %j without querying the database', async (input) => {
  await expect(
    caller.setClosed(input as { groupId: string; closed: boolean }),
  ).rejects.toMatchObject({
    code: 'BAD_REQUEST',
  })
  expect(updateMany).not.toHaveBeenCalled()
})

it('rejects an unknown group', async () => {
  updateMany.mockResolvedValue({ count: 0 })
  await expect(
    caller.setClosed({ groupId: 'missing', closed: true }),
  ).rejects.toMatchObject({
    code: 'NOT_FOUND',
  })
})
