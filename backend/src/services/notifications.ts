import {
  agreementEvents,
  type AgreementSnapshot,
} from '../repositories/agreementRepository.js';
import { createNotification } from '../repositories/notificationRepository.js';
import { recordAnalyticsEvent } from '../repositories/analyticsRepository.js';
import { query } from '../db.js';

// Crea las notificaciones correspondientes a un mensaje ya guardado.
export async function notifyMessageRecipients(input: {
  messageId: number;
  conversationId: number;
  senderId: number;
}): Promise<void> {
  const { rows } = await query<{ user_id: number; sender_name: string }>(
    `SELECT recipient.user_id, sender.name AS sender_name
     FROM conversation_participants recipient
     JOIN users sender ON sender.id = $2
     WHERE recipient.conversation_id = $1 AND recipient.user_id <> $2`,
    [input.conversationId, input.senderId]
  );
  await Promise.all(
    rows.map((row) =>
      createNotification({
        recipientId: row.user_id,
        kind: 'message',
        entityId: String(input.conversationId),
        titleKey: 'notifications.message.title',
        bodyKey: 'notifications.message.body',
        data: {
          conversationId: input.conversationId,
          senderName: row.sender_name,
        },
        idempotencyKey: `message:${input.messageId}:${row.user_id}`,
      })
    )
  );
}

// Traduce un cambio de acuerdo en notificaciones para sus participantes.
async function notifyAgreement(agreement: AgreementSnapshot): Promise<void> {
  const participantIds = [agreement.proposerId, agreement.participantId];
  const { rows } = await query<{ id: number; display_name: string }>(
    `SELECT id, COALESCE(NULLIF(alias, ''), name) AS display_name
     FROM users WHERE id = ANY($1::integer[])`,
    [participantIds]
  );
  const names = new Map(rows.map((row) => [row.id, row.display_name]));
  await Promise.all(
    participantIds.map((recipientId) => {
      const otherParticipantId = participantIds.find(
        (participantId) => participantId !== recipientId
      );
      return createNotification({
        recipientId,
        kind: 'agreement',
        entityId: String(agreement.id),
        titleKey: 'notifications.agreement.title',
        bodyKey: 'notifications.agreement.body',
        data: {
          agreementId: agreement.id,
          conversationId: agreement.conversationId,
          participantName:
            names.get(otherParticipantId ?? recipientId) ?? 'un usuario',
          state: agreement.state,
          date: agreement.details.date,
          time: agreement.details.time,
        },
        idempotencyKey: `agreement:${agreement.id}:version:${agreement.currentVersion}:user:${recipientId}`,
      });
    })
  );
}

type ReminderRow = {
  id: number;
  conversation_id: number;
  current_version: number;
  proposer_id: number;
  participant_id: number;
  date: string;
  time: string;
  proposer_name: string;
  participant_name: string;
};

// Genera recordatorios de acuerdos que requieren atención de sus participantes.
export async function createAgreementReminderNotifications(
  now = new Date()
): Promise<void> {
  const { rows } = await query<ReminderRow>(
    `SELECT a.id, a.conversation_id, a.current_version,
            a.proposer_id, a.participant_id,
            v.details->>'date' AS date,
            v.details->>'time' AS time,
            COALESCE(NULLIF(proposer.alias, ''), proposer.name) AS proposer_name,
            COALESCE(NULLIF(participant.alias, ''), participant.name) AS participant_name
     FROM exchange_agreements a
     JOIN exchange_agreement_versions v
       ON v.agreement_id = a.id AND v.version = a.current_version
     JOIN users proposer ON proposer.id = a.proposer_id
     JOIN users participant ON participant.id = a.participant_id
     WHERE a.state = 'confirmed'`
  );
  const windowStart = now.getTime() + 23 * 60 * 60 * 1000;
  const windowEnd = now.getTime() + 25 * 60 * 60 * 1000;

  await Promise.all(
    rows.flatMap((row) => {
      const scheduledAt = new Date(`${row.date}T${row.time}:00Z`);
      const scheduledTime = scheduledAt.getTime();
      if (
        !Number.isFinite(scheduledTime) ||
        scheduledTime < windowStart ||
        scheduledTime > windowEnd
      ) {
        return [];
      }
      const recipients: Array<[number, string]> = [
        [row.proposer_id, row.participant_name],
        [row.participant_id, row.proposer_name],
      ];
      return [
        recordAnalyticsEvent({
          eventType: 'agreement_reminder',
          entityType: 'agreement',
          entityId: String(row.id),
          metadata: { version: row.current_version },
          idempotencyKey: `agreement-reminder-event:${row.id}:${row.current_version}`,
        }),
        ...recipients.map(([recipientId, participantName]) =>
          createNotification({
            recipientId,
            kind: 'agreement',
            entityId: String(row.id),
            titleKey: 'notifications.agreement.reminderTitle',
            bodyKey: 'notifications.agreement.reminderBody',
            data: {
              agreementId: row.id,
              conversationId: row.conversation_id,
              participantName,
              reminder: 'true',
              date: row.date,
              time: row.time,
            },
            idempotencyKey: `agreement-reminder:${row.id}:version:${row.current_version}:user:${recipientId}`,
          })
        ),
      ];
    })
  );
}

// Conecta los eventos de acuerdos con la creación de notificaciones.
export function registerNotificationEvents(): void {
  agreementEvents.on('committed', (agreement: AgreementSnapshot) => {
    void notifyAgreement(agreement).catch(() => undefined);
  });
}
