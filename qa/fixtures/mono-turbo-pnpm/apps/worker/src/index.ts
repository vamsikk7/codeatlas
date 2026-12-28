import { Worker } from 'bullmq';
import { findInvoice } from '@acme/db';

export async function sendInvoiceEmail(id: string) {
  const invoice = await findInvoice(id);
  return { sentTo: invoice?.email };
}

new Worker('invoice-email', async (job) => sendInvoiceEmail(job.data.id));
