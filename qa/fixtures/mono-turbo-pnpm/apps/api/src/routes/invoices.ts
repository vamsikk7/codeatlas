import type { FastifyInstance } from 'fastify';
import { Queue } from 'bullmq';
import { findInvoice, listInvoices } from '@acme/db';

const emailQueue = new Queue('invoice-email');

export async function invoiceRoutes(app: FastifyInstance) {
  app.get('/', async () => listInvoices());
  app.get('/:id', async (req) => findInvoice((req.params as { id: string }).id));
  app.post('/:id/send', async (req) => {
    await emailQueue.add('send', { id: (req.params as { id: string }).id });
    return { queued: true };
  });
}
