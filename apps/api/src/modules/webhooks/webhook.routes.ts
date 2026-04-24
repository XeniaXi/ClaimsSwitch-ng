import { Router, Request, Response } from 'express';
import prisma from '../../config/database';
import { requireHmoAuth } from '../../middleware/auth.middleware';
import { sendSuccess, sendError } from '../../utils/response';
import { z } from 'zod';
import crypto from 'crypto';

const router = Router();

const WebhookSchema = z.object({
  url: z.string().url(),
  events: z.array(z.string()).min(1),
});

// List webhooks
router.get('/', requireHmoAuth, async (req: Request, res: Response): Promise<void> => {
  try {
    const webhooks = await prisma.webhookEndpoint.findMany({
      where: { tenantId: req.user!.tenantId },
      orderBy: { createdAt: 'desc' },
    });
    sendSuccess(res, 'Webhooks retrieved', webhooks);
  } catch (err) {
    sendError(res, String(err), 500);
  }
});

// Create webhook
router.post('/', requireHmoAuth, async (req: Request, res: Response): Promise<void> => {
  try {
    const data = WebhookSchema.parse(req.body);
    const secret = crypto.randomBytes(32).toString('hex'); // Generate secure random secret

    const webhook = await prisma.webhookEndpoint.create({
      data: {
        tenantId: req.user!.tenantId,
        url: data.url,
        events: data.events,
        secret,
      },
    });
    sendSuccess(res, 'Webhook created successfully', webhook);
  } catch (err) {
    sendError(res, String(err), 500);
  }
});

// Delete webhook
router.delete('/:id', requireHmoAuth, async (req: Request, res: Response): Promise<void> => {
  try {
    await prisma.webhookEndpoint.delete({
      where: { id: req.params.id, tenantId: req.user!.tenantId },
    });
    sendSuccess(res, 'Webhook deleted');
  } catch (err) {
    sendError(res, 'Webhook not found or could not be deleted', 404);
  }
});

export default router;
