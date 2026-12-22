import https from 'https';
import { User } from '../models/User';

interface ExpoPushMessage {
  to: string;
  sound: string;
  title: string;
  body: string;
  priority: 'high';
  channelId: string;
  data: Record<string, string>;
}

type ElectionPushType =
  | 'election_registration'
  | 'election_campaign'
  | 'election_voting'
  | 'election_lecturer'
  | 'election_lecturer_reminder'
  | 'election_admin_review'
  | 'election_result'
  | 'election_winner_congratulations'
  | 'election_leader_announcement';

function sendExpoRequest(message: ExpoPushMessage): Promise<void> {
  return new Promise((resolve) => {
    const body = JSON.stringify(message);
    const request = https.request(
      {
        hostname: 'exp.host',
        path: '/--/api/v2/push/send',
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
        },
        timeout: 10000,
      },
      (response) => {
        let responseBody = '';
        response.setEncoding('utf8');

        response.on('data', (chunk) => {
          responseBody += chunk;
        });

        response.on('end', async () => {
          try {
            const result = JSON.parse(responseBody);
            const ticket = Array.isArray(result.data)
              ? result.data[0]
              : result.data;

            if ((response.statusCode || 500) >= 300) {
              console.error('[Push] Expo HTTP error:', response.statusCode);
            } else if (ticket?.status === 'error') {
              const errorCode = ticket.details?.error;
              console.warn(
                '[Push] Expo delivery error:',
                errorCode || ticket.message
              );

              if (errorCode === 'DeviceNotRegistered') {
                await User.updateMany(
                  { pushTokens: message.to },
                  { $pull: { pushTokens: message.to } }
                );
              }
            }
          } catch {
            console.warn('[Push] Could not interpret Expo delivery response.');
          }

          resolve();
        });
      }
    );

    request.on('error', (error) => {
      console.error('[Push] Expo request error:', error.message);
      resolve();
    });

    request.on('timeout', () => {
      request.destroy(new Error('Expo push request timed out'));
    });

    request.write(body);
    request.end();
  });
}

async function sendPushToUser(
  recipientId: string,
  title: string,
  body: string,
  data: Record<string, string>,
  channelId: string = 'messages',
  sound: string = 'default'
): Promise<void> {
  try {
    const recipient = await User.findById(recipientId).select('pushTokens');

    if (!recipient?.pushTokens?.length) return;

    await Promise.all(
      recipient.pushTokens.map((token) =>
        sendExpoRequest({
          to: token,
          sound,
          title: title.slice(0, 100),
          body: body.slice(0, 200),
          priority: 'high',
          channelId,
          data,
        })
      )
    );
  } catch (error) {
    console.error('[Push] Could not send notification push:', error);
  }
}

export async function sendExpoPushToUser(
  recipientId: string,
  senderId: string,
  content: string,
  conversationId?: string
): Promise<void> {
  try {
    const recipient = await User.findById(recipientId)
      .select('pushTokens mutedUsers');

    if (!recipient || !recipient.pushTokens?.length) return;

    const isMuted = (recipient.mutedUsers || []).some(
      (id) => id.toString() === senderId
    );
    if (isMuted) return;

    const sender = await User.findById(senderId).select('displayName');
    const title = sender?.displayName?.trim() || 'New message';
    const firstLine = content?.split(/\r?\n/)[0]?.trim();
    const body = firstLine
      ? firstLine.slice(0, 140)
      : 'Sent you an attachment';

    await Promise.all(
      recipient.pushTokens.map((token) =>
        sendExpoRequest({
          to: token,
          sound: 'default',
          title,
          body,
          priority: 'high',
          channelId: 'messages',
          data: {
            type: 'message',
            senderId,
            ...(conversationId ? { conversationId } : {}),
          },
        })
      )
    );
  } catch (error) {
    console.error('[Push] Could not send message push:', error);
  }
}

export async function sendExpoDiscussionPushToUser(
  recipientId: string,
  senderId: string,
  content: string,
  postId: string,
  discussionId: string,
  discussionKind: 'comment' | 'challenge',
  parentDiscussionId?: string
): Promise<void> {
  try {
    const recipient = await User.findById(recipientId).select('mutedUsers');
    if (!recipient) return;

    const isMuted = (recipient.mutedUsers || []).some(
      (id) => id.toString() === senderId
    );
    if (isMuted) return;

    await sendPushToUser(
      recipientId,
      'Student Centre',
      content,
      {
        type: 'discussion',
        senderId,
        postId,
        discussionId,
        discussionKind,
        ...(parentDiscussionId ? { parentDiscussionId } : {}),
      },
      'discussions'
    );
  } catch (error) {
    console.error('[Push] Could not send discussion push:', error);
  }
}

export async function sendExpoElectionPush(
  recipientId: string,
  title: string,
  body: string,
  electionId: string,
  type: ElectionPushType
): Promise<void> {
  await sendPushToUser(recipientId, title, body, {
    type,
    electionId,
  });
}

/**
 * Sends an incoming-call push. The app must retrieve the invitation
 * from the authenticated API; push data is never authorization.
 */
export async function sendExpoEventPushToUser(
  recipientId: string,
  eventId: string,
  eventTitle: string,
  eventAction: 'invitation' | 'updated' | 'reminder',
  body: string
): Promise<void> {
  await sendPushToUser(
    recipientId,
    eventAction === 'invitation'
      ? 'Event invitation'
      : eventAction === 'reminder'
        ? 'Event reminder'
        : 'Event updated',
    body,
    { type: 'event', eventId, eventAction },
    'events'
  );
}

/**
 * Sends an event-ended push to registered devices, including devices
 * whose owners are currently online. The authenticated API remains
 * responsible for validating access when the event is opened.
 */

/**
 * Strict sender for scheduled Event reminders.
 * Resolves true only when at least one registered token receives
 * an accepted Expo ticket. Resolves false when no tokens exist.
 * Unlike the general notification helpers, failures are propagated
 * so the reminder worker can retry them.
 */
export async function sendExpoEventReminderPushToUser(
  recipientId: string,
  eventId: string,
  body: string,
  title = 'Event reminder'
): Promise<boolean> {
  const recipient = await User.findById(recipientId).select('pushTokens');
  const tokens = [...new Set(recipient?.pushTokens || [])];

  if (!tokens.length) return false;

  // One accepted device completes this recipient-level push.
  // This prevents retrying devices that already accepted the reminder.
  const results = await Promise.allSettled(
    tokens.map((token) => new Promise<void>((resolve, reject) => {
      const message: ExpoPushMessage = {
        to: token,
        sound: 'default',
        title,
        body: body.slice(0, 200),
        priority: 'high',
        channelId: 'events',
        data: {
          type: 'event',
          eventId,
          eventAction: 'reminder',
        },
      };

      const payload = JSON.stringify(message);
      const request = https.request(
        {
          hostname: 'exp.host',
          path: '/--/api/v2/push/send',
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(payload),
          },
          timeout: 10000,
        },
        (response) => {
          let responseBody = '';
          response.setEncoding('utf8');

          response.on('data', (chunk) => {
            responseBody += chunk;
          });

          response.on('end', async () => {
            try {
              if ((response.statusCode || 500) >= 300) {
                throw new Error(`Expo HTTP error: ${response.statusCode}`);
              }

              const result = JSON.parse(responseBody);
              const ticket = Array.isArray(result.data)
                ? result.data[0]
                : result.data;

              if (!ticket || ticket.status !== 'ok') {
                const errorCode = ticket?.details?.error;

                if (errorCode === 'DeviceNotRegistered') {
                  await User.updateMany(
                    { pushTokens: token },
                    { $pull: { pushTokens: token } }
                  );
                }

                throw new Error(
                  `Expo rejected reminder push: ${
                    errorCode || ticket?.message || 'Invalid Expo ticket'
                  }`
                );
              }

              resolve();
            } catch (error) {
              reject(error);
            }
          });
        }
      );

      request.on('error', reject);
      request.on('timeout', () => {
        request.destroy(new Error('Expo reminder push timed out'));
      });

      request.write(payload);
      request.end();
    }))
  );

  const acceptedCount = results.filter(
    (result) => result.status === 'fulfilled'
  ).length;
  const failures = results.filter(
    (result): result is PromiseRejectedResult => result.status === 'rejected'
  );

  if (failures.length) {
    console.error(
      `[Push] ${failures.length} of ${tokens.length} reminder device push(es) failed.`,
      failures.map((result) => String(result.reason?.message || result.reason))
    );
  }

  if (acceptedCount === 0) {
    throw new Error(
      String(failures[0]?.reason?.message || 'No reminder push was accepted by Expo.')
    );
  }

  return true;
}

/**
 * Strict sender for academic-calendar notifications.
 * At least one accepted Expo ticket completes recipient-level delivery.
 */
export async function sendExpoAcademicCalendarPushToUser(
  recipientId: string,
  body: string,
  title = 'Academic calendar update',
  data: Record<string, string> = { type: 'academic_calendar' }
): Promise<boolean> {
  const recipient = await User.findById(recipientId).select('pushTokens');
  const tokens = [...new Set(recipient?.pushTokens || [])];

  if (!tokens.length) return false;

  const results = await Promise.allSettled(
    tokens.map((token) => new Promise<void>((resolve, reject) => {
      const message: ExpoPushMessage = {
        to: token,
        sound: 'default',
        title,
        body: body.slice(0, 200),
        priority: 'high',
        channelId: 'events',
        data,
      };

      const payload = JSON.stringify(message);
      const request = https.request(
        {
          hostname: 'exp.host',
          path: '/--/api/v2/push/send',
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(payload),
          },
          timeout: 10000,
        },
        (response) => {
          let responseBody = '';
          response.setEncoding('utf8');
          response.on('data', (chunk) => {
            responseBody += chunk;
          });
          response.on('end', async () => {
            try {
              if ((response.statusCode || 500) >= 300) {
                throw new Error(`Expo HTTP error: ${response.statusCode}`);
              }

              const result = JSON.parse(responseBody);
              const ticket = Array.isArray(result.data)
                ? result.data[0]
                : result.data;

              if (!ticket || ticket.status !== 'ok') {
                const errorCode = ticket?.details?.error;
                if (errorCode === 'DeviceNotRegistered') {
                  await User.updateMany(
                    { pushTokens: token },
                    { $pull: { pushTokens: token } }
                  );
                }
                throw new Error(
                  `Expo rejected academic-calendar push: ${
                    errorCode || ticket?.message || 'Invalid Expo ticket'
                  }`
                );
              }

              resolve();
            } catch (error) {
              reject(error);
            }
          });
        }
      );

      request.on('error', reject);
      request.on('timeout', () => {
        request.destroy(new Error('Expo academic-calendar push timed out'));
      });
      request.write(payload);
      request.end();
    }))
  );

  const acceptedCount = results.filter(
    (result) => result.status === 'fulfilled'
  ).length;
  const failures = results.filter(
    (result): result is PromiseRejectedResult => result.status === 'rejected'
  );

  if (failures.length) {
    console.error(
      `[Push] ${failures.length} of ${tokens.length} academic-calendar device push(es) failed.`,
      failures.map((result) => String(result.reason?.message || result.reason))
    );
  }

  if (acceptedCount === 0) {
    throw new Error(
      String(failures[0]?.reason?.message || 'No academic-calendar push was accepted by Expo.')
    );
  }

  return true;
}

export async function sendExpoEventEndedPushToUser(
  recipientId: string,
  eventId: string,
  eventTitle: string
): Promise<boolean> {
  const recipient = await User.findById(recipientId).select('pushTokens');
  const tokens = [...new Set(recipient?.pushTokens || [])];

  if (!tokens.length) return false;

  const results = await Promise.allSettled(
    tokens.map((token) => new Promise<void>((resolve, reject) => {
      const message: ExpoPushMessage = {
        to: token,
        sound: 'default',
        title: 'Event ended',
        body: ` "${eventTitle}" has ended.`.trim().slice(0, 200),
        priority: 'high',
        channelId: 'events',
        data: {
          type: 'event',
          eventId,
          eventAction: 'ended',
        },
      };

      const payload = JSON.stringify(message);
      const request = https.request(
        {
          hostname: 'exp.host',
          path: '/--/api/v2/push/send',
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(payload),
          },
          timeout: 10000,
        },
        (response) => {
          let responseBody = '';
          response.setEncoding('utf8');

          response.on('data', (chunk) => {
            responseBody += chunk;
          });

          response.on('end', async () => {
            try {
              if ((response.statusCode || 500) >= 300) {
                throw new Error(`Expo HTTP error: ${response.statusCode}`);
              }

              const result = JSON.parse(responseBody);
              const ticket = Array.isArray(result.data)
                ? result.data[0]
                : result.data;

              if (!ticket || ticket.status !== 'ok') {
                const errorCode = ticket?.details?.error;

                if (errorCode === 'DeviceNotRegistered') {
                  await User.updateMany(
                    { pushTokens: token },
                    { $pull: { pushTokens: token } }
                  );
                }

                throw new Error(
                  `Expo rejected event-ended push: ${
                    errorCode || ticket?.message || 'Invalid Expo ticket'
                  }`
                );
              }

              resolve();
            } catch (error) {
              reject(error);
            }
          });
        }
      );

      request.on('error', reject);
      request.on('timeout', () => {
        request.destroy(new Error('Expo event-ended push timed out'));
      });

      request.write(payload);
      request.end();
    }))
  );

  const acceptedCount = results.filter(
    (result) => result.status === 'fulfilled'
  ).length;
  const failures = results.filter(
    (result): result is PromiseRejectedResult => result.status === 'rejected'
  );

  if (failures.length) {
    console.error(
      `[Push] ${failures.length} of ${tokens.length} event-ended device push(es) failed.`,
      failures.map((result) => String(result.reason?.message || result.reason))
    );
  }

  if (acceptedCount === 0) {
    throw new Error(
      String(failures[0]?.reason?.message || 'No event-ended push was accepted by Expo.')
    );
  }

  return true;
}

export async function sendExpoIncomingCallPush(
  recipientId: string,
  callId: string,
  callerName: string,
  callType: 'audio' | 'video'
): Promise<void> {
  await sendPushToUser(
    recipientId,
    callType === 'video' ? 'Incoming video call' : 'Incoming audio call',
    `${callerName} is calling you`,
    {
      type: 'incoming_call',
      callId,
      callType,
    },
    'incoming_calls_v2',
    'incoming-call.wav'
  );
}
