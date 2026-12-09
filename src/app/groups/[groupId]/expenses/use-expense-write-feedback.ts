import { useToast } from '@/components/ui/use-toast'
import { trpc } from '@/trpc/client'
import { TRPCClientError } from '@trpc/client'
import { useTranslations } from 'next-intl'

export function useExpenseWriteFeedback(groupId: string) {
  const { toast } = useToast()
  const t = useTranslations('GroupClosure')
  const utils = trpc.useUtils()

  return async (error: unknown) => {
    const code = error instanceof TRPCClientError ? error.data?.code : undefined
    toast({
      variant: 'destructive',
      description: t(
        code === 'PRECONDITION_FAILED'
          ? 'expenseBlocked'
          : code === 'BAD_REQUEST'
            ? 'invalidExpense'
            : code === 'NOT_FOUND'
              ? 'expenseUnavailable'
              : 'expenseError',
      ),
    })
    if (code === 'PRECONDITION_FAILED' || code === 'NOT_FOUND') {
      await Promise.all([
        utils.groups.get.invalidate({ groupId }),
        utils.groups.getDetails.invalidate({ groupId }),
      ])
    }
  }
}
