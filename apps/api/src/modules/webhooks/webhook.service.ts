import crypto from 'crypto';
import prisma from '../../config/database';
import logger from '../../utils/logger';

/**
 * Dispatch an event to all configured webhook endpoints for a tenant.
 * Uses HMAC SHA-256 to sign the payload.
 */
export const dispatchWebhook = async (tenantId: string, event: string, payload: Record<string, unknown>) => {
  try {
    const endpoints = await prisma.webhookEndpoint.findMany({
      where: {
        tenantId,
        isActive: true,
        events: { has: event },
      },
    });

    if (!endpoints.length) return;

    const payloadString = JSON.stringify({
      event,
      timestamp: new Date().toISOString(),
      data: payload,
    });

    for (const endpoint of endpoints) {
      // Create HMAC signature
      const signature = crypto
        .createHmac('sha256', endpoint.secret)
        .update(payloadString)
        .digest('hex');

      // Dispatch async without awaiting (fire and forget)
      fetch(endpoint.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-claims-switch-signature': signature,
          'x-claims-switch-event': event,
        },
        body: payloadString,
      })
      .then(async res => {
        logger.info(`Webhook ${event} sent to ${endpoint.url} - Status: ${res.status}`);
        await prisma.webhookDeliveryLog.create({
          data: {
            endpointId: endpoint.id,
            event,
            payload: JSON.parse(payloadString),
            statusCode: res.status,
            isSuccess: res.ok,
            response: res.statusText,
          }
        });
      })
      .catch(async err => {
        logger.error(`Webhook delivery failed for ${endpoint.url}: ${err.message}`);
        await prisma.webhookDeliveryLog.create({
          data: {
            endpointId: endpoint.id,
            event,
            payload: JSON.parse(payloadString),
            isSuccess: false,
            response: err.message,
          }
        });
      });
    }
  } catch (err) {
    logger.error(`Error processing webhooks for event ${event}: ${err}`);
  }
};
