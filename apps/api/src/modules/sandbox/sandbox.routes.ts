import { Router, Request, Response } from 'express';
import { sendSuccess } from '../../utils/response';

const router = Router();

// In-memory store for received webhooks
const receivedWebhooks: any[] = [];

router.post('/webhook-receiver', (req: Request, res: Response) => {
  const signature = req.headers['x-claims-switch-signature'];
  const event = req.headers['x-claims-switch-event'];

  receivedWebhooks.push({
    id: Date.now(),
    event,
    signature,
    payload: req.body,
    receivedAt: new Date().toISOString(),
  });

  // Keep only the last 50 hooks
  if (receivedWebhooks.length > 50) receivedWebhooks.shift();

  res.status(200).json({ success: true, message: 'Webhook received' });
});

router.get('/webhooks', (req: Request, res: Response) => {
  sendSuccess(res, 'Sandbox webhooks retrieved', receivedWebhooks.reverse());
  receivedWebhooks.reverse(); // Restore original order
});

router.delete('/webhooks', (req: Request, res: Response) => {
  receivedWebhooks.length = 0;
  sendSuccess(res, 'Sandbox webhooks cleared');
});

export default router;
