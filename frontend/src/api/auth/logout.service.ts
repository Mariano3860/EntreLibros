import { apiClient } from '@src/api/axios'
import { RELATIVE_API_ROUTES } from '@src/api/routes'

// Solicita cerrar la sesión activa en el servidor.
export const logout = async (): Promise<void> => {
  await apiClient.post(RELATIVE_API_ROUTES.AUTH.LOGOUT)
}
