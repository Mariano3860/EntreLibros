import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { toast } from 'react-toastify'

import { logout } from '@src/api/auth/logout.service'
import { AuthQueryKeys, HOME_URLS } from '@src/constants/constants'
import { translateApiError } from '@src/utils/apiError'

export const useLogout = () => {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const { t } = useTranslation()

  return useMutation({
    mutationFn: logout,
    onSuccess: async () => {
      await queryClient.cancelQueries()
      queryClient.removeQueries({
        predicate: (query) => query.queryKey[0] !== AuthQueryKeys.AUTH,
      })
      queryClient.setQueryData([AuthQueryKeys.AUTH], null)
      navigate(`/${HOME_URLS.LOGIN}`, { replace: true })
    },
    onError: (error: Error) => {
      toast.error(translateApiError(t, error, 'auth.errors.unknown'))
    },
    retry: false,
  })
}
