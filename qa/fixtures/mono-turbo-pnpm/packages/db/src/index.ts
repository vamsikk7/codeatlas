export interface Invoice { id: string; email: string; total: number }

const invoices: Invoice[] = [];

export async function listInvoices(): Promise<Invoice[]> {
  return invoices;
}

export async function findInvoice(id: string): Promise<Invoice | undefined> {
  return invoices.find((i) => i.id === id);
}
