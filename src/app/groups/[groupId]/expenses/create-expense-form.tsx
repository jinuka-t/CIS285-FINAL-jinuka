'use client'

import { RuntimeFeatureFlags } from '@/lib/featureFlags'
import { randomId } from '@/lib/random'
import { trpc } from '@/trpc/client'
import { useTranslations } from 'next-intl'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { ExpenseForm } from './expense-form'
import { useExpenseWriteFeedback } from './use-expense-write-feedback'

export function CreateExpenseForm({
  groupId,
  runtimeFeatureFlags,
}: {
  groupId: string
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

  const { mutateAsync: createExpenseMutateAsync } =
    trpc.groups.expenses.create.useMutation()

  // Minted here rather than on save: the id seeds which participant takes the
  // leftover minor unit of an uneven split (see `getExpenseShares`), so the
  // form needs it to preview the split the expense will actually be saved
  // with. Per mount, so a fresh visit to the page gets a fresh id.
  const [expenseId, setExpenseId] = useState(() => randomId())

  const utils = trpc.useUtils()
  const router = useRouter()

  if (group?.isClosed) return <p role="status">{t('expenseBlocked')}</p>
  if (groupLoading || categoriesLoading)
    return <p role="status">{t('loading')}</p>
  if (!group || !categories) return <p role="alert">{t('loadError')}</p>

  return (
    <ExpenseForm
      group={group}
      categories={categories}
      expenseId={expenseId}
      onSubmit={async (expenseFormValues, participantId) => {
        try {
          await createExpenseMutateAsync({
            groupId,
            expenseFormValues,
            participantId,
            expenseId,
          })
        } catch (error) {
          // The server may have created the expense and only the response
          // been lost; retrying with the same id would then collide with it
          // rather than create anything.
          setExpenseId(randomId())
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
