import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import nodemailer from 'nodemailer';
import { hasPermission, prisma, verifyToken } from '@remotelink/shared';
import { emailCard, escapeHtml, multiline } from '../utils/emailCard';
import { smtpConfigured } from '../utils/emailTemplates';
import { getPublicWebUrl } from '../utils/publicUrls';
import { NOT_FEEDBACK } from '../utils/feedback';

/**
 * Super Admin -> Support Tickets. Every customer's tickets in one list, with
 * status changes and replies. A reply is stored on the ticket (the customer
 * sees it under Help) and emailed to the customer when SMTP is set up.
 *
 * Customer OWNER/ADMIN roles also hold support:viewAll (for their own
 * team), so this is gated on platform-only permissions.
 */

const STATUSES = ['Open', 'In Review', 'Closed'];
const FEEDBACK_STATUSES = ['New', 'Seen'];

const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: parseInt(process.env.SMTP_PORT || '587', 10),
  secure: process.env.SMTP_SECURE === 'true',
  auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
});

const userSelect = {
  id: true, name: true, email: true,
  organization: { select: { id: true, name: true } },
};

export default async function adminSupportRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', async (request, reply) => {
    const authHeader = request.headers.authorization;
    if (!authHeader) return reply.code(401).send({ error: 'Unauthorized' });
    const decoded = verifyToken(authHeader.split(' ')[1]);
    if (!decoded) return reply.code(401).send({ error: 'Invalid token' });
    if (!hasPermission(decoded.role, 'support:escalate') && !hasPermission(decoded.role, 'platform:manage')) {
      return reply.code(403).send({ error: 'Platform support access required' });
    }
    (request as any).user = decoded;
  });

  // GET /api/admin/support/tickets?status=Open
  fastify.get('/tickets', async (request: FastifyRequest, reply: FastifyReply) => {
    const { status } = (request.query || {}) as any;
    const where: any = { ...NOT_FEEDBACK };
    if (status && STATUSES.includes(String(status))) where.status = String(status);
    const tickets = await (prisma as any).supportTicket.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 1000,
      include: {
        user: { select: userSelect },
        _count: { select: { messages: true } },
        messages: { orderBy: { createdAt: 'desc' }, take: 1, select: { createdAt: true, fromAdmin: true } },
      },
    });
    const counts = await (prisma as any).supportTicket.groupBy({ by: ['status'], where: NOT_FEEDBACK, _count: { _all: true } });
    const byStatus: Record<string, number> = { Open: 0, 'In Review': 0, Closed: 0 };
    for (const c of counts) byStatus[c.status] = c._count._all;
    return reply.send({
      tickets: tickets.map((t: any) => ({
        id: t.id,
        displayId: t.displayId,
        subject: t.subject,
        category: t.category,
        status: t.status,
        createdAt: t.createdAt,
        updatedAt: t.updatedAt,
        user: t.user ? { id: t.user.id, name: t.user.name, email: t.user.email } : null,
        customer: t.user?.organization ? { id: t.user.organization.id, name: t.user.organization.name } : null,
        replies: t._count?.messages ?? 0,
        lastReplyAt: t.messages?.[0]?.createdAt ?? null,
        lastReplyFromAdmin: t.messages?.[0]?.fromAdmin ?? null,
      })),
      byStatus,
    });
  });

  // GET /api/admin/support/tickets/:id
  fastify.get('/tickets/:id', async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as any;
    const t = await (prisma as any).supportTicket.findUnique({
      where: { id },
      include: { user: { select: userSelect }, messages: { orderBy: { createdAt: 'asc' } } },
    });
    if (!t) return reply.code(404).send({ error: 'Ticket not found' });
    return reply.send({
      ...t,
      customer: t.user?.organization ? { id: t.user.organization.id, name: t.user.organization.name } : null,
    });
  });

  // PATCH /api/admin/support/tickets/:id  { status }
  fastify.patch('/tickets/:id', async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as any;
    const { status } = (request.body || {}) as any;
    if (!STATUSES.includes(String(status))) return reply.code(400).send({ error: 'Status must be Open, In Review or Closed' });
    const exists = await (prisma as any).supportTicket.findUnique({ where: { id }, select: { id: true } });
    if (!exists) return reply.code(404).send({ error: 'Ticket not found' });
    const t = await (prisma as any).supportTicket.update({ where: { id }, data: { status: String(status) } });
    return reply.send(t);
  });

  // GET /api/admin/support/feedback?status=New&rating=1
  // In-app feedback from the desktop and mobile apps, newest first.
  fastify.get('/feedback', async (request: FastifyRequest, reply: FastifyReply) => {
    const { status, rating } = (request.query || {}) as any;
    const where: any = {};
    if (FEEDBACK_STATUSES.includes(String(status))) where.status = String(status);
    const r = Number(rating);
    if (Number.isInteger(r) && r >= 0 && r <= 5 && rating !== undefined && rating !== '') where.rating = r;
    const items = await (prisma as any).appFeedback.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 2000,
      include: { user: { select: userSelect } },
    });
    const all = await (prisma as any).appFeedback.findMany({ select: { status: true, rating: true } });
    const byStatus: Record<string, number> = { New: 0, Seen: 0 };
    const byRating: Record<string, number> = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    let sum = 0; let rated = 0;
    for (const f of all) {
      byStatus[f.status] = (byStatus[f.status] || 0) + 1;
      byRating[f.rating] = (byRating[f.rating] || 0) + 1;
      if (f.rating > 0) { sum += f.rating; rated++; }
    }
    return reply.send({
      feedback: items.map((f: any) => ({
        id: f.id,
        rating: f.rating,
        comment: f.comment,
        source: f.source,
        page: f.page,
        appVersion: f.appVersion,
        status: f.status,
        createdAt: f.createdAt,
        user: f.user ? { id: f.user.id, name: f.user.name, email: f.user.email } : (f.userEmail ? { id: null, name: null, email: f.userEmail } : null),
        customer: f.user?.organization ? { id: f.user.organization.id, name: f.user.organization.name } : null,
      })),
      total: all.length,
      byStatus,
      byRating,
      average: rated ? Math.round((sum / rated) * 10) / 10 : null,
    });
  });

  // PATCH /api/admin/support/feedback/:id  { status: 'New' | 'Seen' }
  fastify.patch('/feedback/:id', async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as any;
    const { status } = (request.body || {}) as any;
    if (!FEEDBACK_STATUSES.includes(String(status))) return reply.code(400).send({ error: 'Status must be New or Seen' });
    const exists = await (prisma as any).appFeedback.findUnique({ where: { id }, select: { id: true } });
    if (!exists) return reply.code(404).send({ error: 'Feedback not found' });
    const f = await (prisma as any).appFeedback.update({ where: { id }, data: { status: String(status) } });
    return reply.send(f);
  });

  // POST /api/admin/support/feedback/seen  -> marks every New item Seen
  fastify.post('/feedback/seen', async (_request: FastifyRequest, reply: FastifyReply) => {
    const res = await (prisma as any).appFeedback.updateMany({ where: { status: 'New' }, data: { status: 'Seen' } });
    return reply.send({ updated: res.count });
  });

  // POST /api/admin/support/tickets/:id/replies  { body, status? }
  fastify.post('/tickets/:id/replies', async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as any;
    const { body, status } = (request.body || {}) as any;
    const text = String(body || '').trim();
    if (!text) return reply.code(400).send({ error: 'Write a reply first' });
    if (text.length > 10000) return reply.code(400).send({ error: 'Reply is too long (10,000 characters at most)' });
    if (status !== undefined && !STATUSES.includes(String(status))) return reply.code(400).send({ error: 'Status must be Open, In Review or Closed' });

    const ticket = await (prisma as any).supportTicket.findUnique({ where: { id }, include: { user: { select: { name: true, email: true } } } });
    if (!ticket) return reply.code(404).send({ error: 'Ticket not found' });

    const me = (request as any).user;
    const admin = await prisma.user.findUnique({ where: { id: me.userId }, select: { id: true, name: true } }).catch(() => null);
    const message = await (prisma as any).supportTicketMessage.create({
      data: { ticketId: id, authorId: admin?.id ?? me.userId ?? null, authorName: admin?.name || 'Remote365 Support', fromAdmin: true, body: text },
    });
    // A reply moves an Open ticket to In Review unless a status was chosen.
    const nextStatus = status ? String(status) : ticket.status === 'Open' ? 'In Review' : ticket.status;
    await (prisma as any).supportTicket.update({ where: { id }, data: { status: nextStatus } });

    let emailed = false;
    if (ticket.user?.email && smtpConfigured()) {
      try {
        await transporter.sendMail({
          from: `"Remote365 Support" <${process.env.SMTP_USER}>`,
          to: ticket.user.email,
          subject: `Re: ${ticket.displayId} ${ticket.subject}`,
          text: `Hi ${ticket.user.name || ''},\n\n${text}\n\nCase ${ticket.displayId}, status: ${nextStatus}.\n\nRemote365 Support`,
          html: emailCard({
            hello: ticket.user.name || ticket.user.email,
            title: `Reply on case ${ticket.displayId}`,
            body: `<strong>${escapeHtml(ticket.subject)}</strong><br/><br/>${multiline(text)}<br/><br/>Status: ${escapeHtml(nextStatus)}`,
            action: { label: 'Open Remote365', href: getPublicWebUrl() },
          }),
        });
        emailed = true;
      } catch (err: any) {
        console.error(`[Support] Reply on ${ticket.displayId} saved but email failed: ${err?.message || err}`);
      }
    }
    return reply.send({ message, status: nextStatus, emailed });
  });
}
