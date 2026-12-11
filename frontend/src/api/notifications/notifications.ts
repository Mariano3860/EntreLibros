import { apiClient } from '../axios'
import { RELATIVE_API_ROUTES } from '../routes'

export type ApiNotification = {
  id: number
  kind: 'message' | 'agreement'
  entityId: string
  titleKey: string
  bodyKey: string
  data: Record<string, string | number>
  readAt: string | null
  createdAt: string
}

export const notificationKeys = { all: ['notifications'] as const }
export const notificationPreferenceKeys = {
  all: ['notification-preference'] as const,
}

// Consulta las notificaciones de la sesión actual.
export async function fetchNotifications(): Promise<ApiNotification[]> {
  const response = await apiClient.get<{ notifications: ApiNotification[] }>(
    RELATIVE_API_ROUTES.NOTIFICATIONS.LIST
  )
  return response.data.notifications
}

// Marca una notificación como leída mediante su identificador.
export async function markNotificationRead(id: number): Promise<void> {
  await apiClient.patch(RELATIVE_API_ROUTES.NOTIFICATIONS.READ(id))
}

// Recupera la preferencia de notificaciones configurada por el usuario.
export async function fetchNotificationPreference(): Promise<boolean> {
  const response = await apiClient.get<{ inAppEnabled: boolean }>(
    RELATIVE_API_ROUTES.NOTIFICATIONS.PREFERENCES
  )
  return response.data.inAppEnabled
}

// Guarda la preferencia de notificaciones de la sesión.
export async function updateNotificationPreference(
  inAppEnabled: boolean
): Promise<boolean> {
  const response = await apiClient.patch<{ inAppEnabled: boolean }>(
    RELATIVE_API_ROUTES.NOTIFICATIONS.PREFERENCES,
    { inAppEnabled }
  )
  return response.data.inAppEnabled
}
