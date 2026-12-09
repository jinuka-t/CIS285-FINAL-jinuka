'use client'

import { GroupForm } from '@/components/group-form'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { useToast } from '@/components/ui/use-toast'
import { RuntimeFeatureFlags } from '@/lib/featureFlags'
import { trpc } from '@/trpc/client'
import { TRPCClientError } from '@trpc/client'
import { useTranslations } from 'next-intl'
import { useCurrentGroup } from '../current-group-context'

export const EditGroup = ({
  runtimeFeatureFlags,
}: {
  runtimeFeatureFlags: RuntimeFeatureFlags
}) => {
  const { groupId } = useCurrentGroup()
  const t = useTranslations('GroupClosure')
  const { toast } = useToast()
  const { data, isLoading, refetch } = trpc.groups.getDetails.useQuery({
    groupId,
  })
  const { mutateAsync } = trpc.groups.update.useMutation()
  const utils = trpc.useUtils()
  const closure = trpc.groups.setClosed.useMutation({
    async onSuccess({ isClosed }) {
      await Promise.all([
        utils.groups.get.invalidate({ groupId }),
        utils.groups.getDetails.invalidate({ groupId }),
      ])

      try {
        if (!isClosed) {
          await utils.groups.expenses.list.fetch({ groupId }, { staleTime: 0 })
        }
      } finally {
        await Promise.all([
          utils.groups.expenses.list.invalidate({ groupId }),
          utils.groups.balances.list.invalidate({ groupId }),
          utils.groups.balances.forUser.invalidate(),
          utils.groups.stats.invalidate(),
          // Catch-up may have attached an expense to another participant.
          utils.groups.getDetails.invalidate({ groupId }),
        ])
      }
    },
    async onError() {
      await Promise.all([
        utils.groups.get.invalidate({ groupId }),
        utils.groups.getDetails.invalidate({ groupId }),
      ])
    },
  })

  if (isLoading) return <p role="status">{t('loading')}</p>
  const group = data?.group
  if (!group) {
    return (
      <Alert variant="destructive">
        <p>{t('loadError')}</p>
        <Button type="button" variant="link" onClick={() => void refetch()}>
          {t('retry')}
        </Button>
      </Alert>
    )
  }

  return (
    <>
      <Card className="mb-4">
        <CardContent className="space-y-3 pt-6">
          <Button
            type="button"
            variant="outline"
            disabled={closure.isPending}
            onClick={() => closure.mutate({ groupId, closed: !group.isClosed })}
          >
            {t(
              closure.isPending
                ? 'saving'
                : group.isClosed
                  ? 'reopen'
                  : 'close',
            )}
          </Button>
          {closure.isError && <p role="alert">{t('statusError')}</p>}
        </CardContent>
      </Card>
      <GroupForm
        group={group}
        onSubmit={async (groupFormValues, participantId) => {
          try {
            await mutateAsync({ groupId, participantId, groupFormValues })
            await utils.groups.invalidate()
          } catch (error) {
            const removalBlocked =
              error instanceof TRPCClientError &&
              error.data?.code === 'PRECONDITION_FAILED'
            toast({
              variant: 'destructive',
              description: t(
                removalBlocked ? 'participantRemovalBlocked' : 'settingsError',
              ),
            })
            if (removalBlocked) {
              await Promise.all([
                utils.groups.get.invalidate({ groupId }),
                utils.groups.getDetails.invalidate({ groupId }),
              ])
            }
          }
        }}
        protectedParticipantIds={data.participantsWithExpenses}
        enableGroupDeletion={runtimeFeatureFlags.enableGroupDeletion}
      />
    </>
  )
}
