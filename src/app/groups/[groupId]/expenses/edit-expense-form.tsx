'use client'

import { RuntimeFeatureFlags } from '@/lib/featureFlags'
import { trpc } from '@/trpc/client'
import { useTranslations } from 'next-intl'
import { useRouter } from 'next/navigation'
import { ExpenseForm } from './expense-form'
import { ReadOnlyExpense } from './read-only-expense'
import { useExpenseWriteFeedback } from './use-expense-write-feedback'

export function EditExpenseForm({
  groupId,
  expenseId,
  runtimeFeatureFlags,
}: {
  groupId: string
  expenseId: string
  runtimeFeatureFlags: RuntimeFeatureFlags
}) {
  const t = useTranslations('GroupClosure')
  const reportWriteError = useExpenseWriteFeedback(groupId)
  const { data: groupData, isLoading: groupLoading } = trpc.groups.get.useQuery(
    { groupId },
  )
  const group = groupData?.group

  const { data: categoriesData, isLoading: categoriesLoading } =
    trpc.categories.list.useQuery()
  const categories = categoriesData?.categories

  const { data: expenseData, isLoading: expenseLoading } =
    trpc.groups.expenses.get.useQuery({
      groupId,
      expenseId,
    })
  const expense = expenseData?.expense

  const { mutateAsync: updateExpenseMutateAsync } =
    trpc.groups.expenses.update.useMutation()
  const { mutateAsync: deleteExpenseMutateAsync } =
    trpc.groups.expenses.delete.useMutation()

  const utils = trpc.useUtils()
  const router = useRouter()

  if (groupLoading || expenseLoading) return <p role="status">{t('loading')}</p>
  if (!group || !expense) return <p role="alert">{t('expenseUnavailable')}</p>
  if (group.isClosed) return <ReadOnlyExpense group={group} expense={expense} />
  if (categoriesLoading) return <p role="status">{t('loading')}</p>
  if (!categories) return <p role="alert">{t('loadError')}</p>

  return (
    <ExpenseForm
      group={group}
      expense={expense}
      categories={categories}
      onSubmit={async (expenseFormValues, participantId) => {
        try {
          await updateExpenseMutateAsync({
            expenseId,
            groupId,
            expenseFormValues,
            participantId,
          })
        } catch (error) {
          await reportWriteError(error)
          return
        }
        utils.groups.expenses.invalidate()
        utils.groups.stats.invalidate()
        utils.groups.balances.invalidate()
        router.push(`/groups/${group.id}`)
      }}
      onDelete={async (participantId) => {
        try {
          await deleteExpenseMutateAsync({
            expenseId,
            groupId,
            participantId,
          })
        } catch (error) {
          await reportWriteError(error)
          return
        }
        utils.groups.expenses.invalidate()
        utils.groups.stats.invalidate()
        utils.groups.balances.invalidate()
        router.push(`/groups/${group.id}`)
      }}
      runtimeFeatureFlags={runtimeFeatureFlags}
    />
  )
}
