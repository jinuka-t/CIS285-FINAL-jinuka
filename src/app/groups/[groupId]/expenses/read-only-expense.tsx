import { DocumentThumbnail } from '@/components/expense-documents-input'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { getCurrency } from '@/lib/currency'
import { getExpenseShares } from '@/lib/shares'
import { formatCurrency, getCurrencyFromGroup } from '@/lib/utils'
import { AppRouterOutput } from '@/trpc/routers/_app'
import { useFormatter, useLocale, useTranslations } from 'next-intl'

export function ReadOnlyExpense({
  group,
  expense,
}: {
  group: NonNullable<AppRouterOutput['groups']['get']['group']>
  expense: AppRouterOutput['groups']['expenses']['get']['expense']
}) {
  const t = useTranslations('ExpenseForm')
  const closure = useTranslations('GroupClosure')
  const locale = useLocale()
  const format = useFormatter()
  const currency = getCurrencyFromGroup(group)
  const shares = getExpenseShares(expense)
  const kind = expense.amount < 0 ? 'Income' : 'Expense'

  return (
    <Card>
      <CardHeader>
        <CardTitle>{expense.title}</CardTitle>
        {expense.isReimbursement && <p>{t('reimbursement')}</p>}
      </CardHeader>
      <CardContent className="space-y-4">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
          <dt>{t(`${kind}.DateField.label`)}</dt>
          <dd>
            {format.dateTime(expense.expenseDate, {
              dateStyle: 'medium',
              timeZone: 'UTC',
            })}
          </dd>
          <dt>{t('amountField.label')}</dt>
          <dd>{formatCurrency(currency, expense.amount, locale)}</dd>
          {expense.originalCurrency && expense.originalAmount !== null && (
            <>
              <dt>{t('originalAmountField.label')}</dt>
              <dd>
                {formatCurrency(
                  getCurrency(expense.originalCurrency),
                  expense.originalAmount,
                  locale,
                )}
              </dd>
            </>
          )}
          <dt>{t(`${kind}.paidByField.label`)}</dt>
          <dd>{expense.paidBy.name}</dd>
          {expense.category && (
            <>
              <dt>{t('categoryField.label')}</dt>
              <dd>{expense.category.name}</dd>
            </>
          )}
          <dt>{t(`${kind}.paidFor.title`)}</dt>
          <dd>
            <ul>
              {group.participants
                .filter(({ id }) => shares.has(id))
                .map(({ id, name }) => (
                  <li key={id}>
                    {name} (
                    {formatCurrency(currency, shares.get(id) ?? 0, locale)})
                  </li>
                ))}
            </ul>
          </dd>
          <dt>{t('Expense.recurrenceRule.label')}</dt>
          <dd>
            {t(
              `Expense.recurrenceRule.${(expense.recurrenceRule ?? 'NONE').toLowerCase()}`,
            )}
          </dd>
          {expense.notes && (
            <>
              <dt>{t('notesField.label')}</dt>
              <dd className="whitespace-pre-wrap break-words">
                {expense.notes}
              </dd>
            </>
          )}
        </dl>
        {expense.documents.length > 0 && (
          <>
            <h3>{closure('documents')}</h3>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
              {expense.documents.map((document) => (
                <DocumentThumbnail
                  key={document.id}
                  document={document}
                  documents={expense.documents}
                />
              ))}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  )
}
