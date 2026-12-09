import { setGroupClosed } from '@/lib/api'
import { baseProcedure } from '@/trpc/init'
import { z } from 'zod'

export const setGroupClosedProcedure = baseProcedure
  .input(z.strictObject({ groupId: z.string().min(1), closed: z.boolean() }))
  .mutation(({ input }) => setGroupClosed(input.groupId, input.closed))
