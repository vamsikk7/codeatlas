import Fastify from 'fastify';
import { invoiceRoutes } from './routes/invoices';

const app = Fastify();
app.register(invoiceRoutes, { prefix: '/invoices' });
app.get('/health', async () => ({ ok: true }));

app.listen({ port: 4000 });
