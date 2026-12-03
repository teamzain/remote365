import { prisma } from '@remotelink/shared';

/**
 * In-app feedback lives in its own table (AppFeedback), apart from support
 * tickets. The published mobile apps still send feedback to
 * POST /api/support/tickets with category "feedback"; that route hands it here
 * instead of opening a case.
 */

export const isFeedbackCategory = (category: unknown) =>
  String(category || '').trim().toLowerCase() === 'feedback';

/** "App feedback (4/5)" -> 4; "App feedback (no rating)" -> 0. */
export const ratingFromSubject = (subject: unknown) => {
  const m = String(subject || '').match(/\((\d)\s*\/\s*5\)/);
  const n = m ? Number(m[1]) : 0;
  return n >= 1 && n <= 5 ? n : 0;
};

/** The mobile app sends "Rated the mobile app 4/5." when there is no comment. */
export const commentFromDescription = (description: unknown) => {
  const text = String(description || '').trim();
  return /^Rated the mobile app (\d\/5|no rating)\.$/i.test(text) ? '' : text;
};

export async function saveFeedback(data: {
  userId?: string | null; userEmail?: string | null; rating: number; comment: string;
  source: 'desktop' | 'mobile'; page?: string | null; appVersion?: string | null;
}) {
  return (prisma as any).appFeedback.create({
    data: {
      userId: data.userId || null,
      userEmail: data.userEmail || null,
      rating: Math.max(0, Math.min(5, Math.round(Number(data.rating) || 0))),
      comment: String(data.comment || '').slice(0, 10000),
      source: data.source,
      page: data.page ? String(data.page).slice(0, 500) : null,
      appVersion: data.appVersion ? String(data.appVersion).slice(0, 100) : null,
    },
  });
}

/**
 * One-time copy, safe to run on every start: feedback that the mobile app
 * saved as support tickets before this change is copied to AppFeedback with
 * the same id (so it is never copied twice). The old ticket rows stay where
 * they are and are left out of every ticket list and count.
 */
export async function copyFeedbackTickets() {
  try {
    const rows = await (prisma as any).supportTicket.findMany({
      where: { category: { equals: 'feedback', mode: 'insensitive' } },
      include: { user: { select: { email: true } } },
    });
    if (!rows.length) return 0;
    const res = await (prisma as any).appFeedback.createMany({
      data: rows.map((t: any) => ({
        id: t.id,
        userId: t.userId,
        userEmail: t.user?.email || null,
        rating: ratingFromSubject(t.subject),
        comment: commentFromDescription(t.description),
        source: 'mobile',
        status: t.status === 'Open' ? 'New' : 'Seen',
        createdAt: t.createdAt,
      })),
      skipDuplicates: true,
    });
    if (res.count) console.log(`[Feedback] Copied ${res.count} feedback item(s) out of support tickets`);
    return res.count;
  } catch (err: any) {
    console.error('[Feedback] Copy from support tickets failed:', err?.message || err);
    return 0;
  }
}

/** Ticket lists and counts leave out the old feedback rows. */
export const NOT_FEEDBACK = { NOT: { category: { equals: 'feedback', mode: 'insensitive' } } };

const isUniqueClash = (err: any) => err?.code === 'P2002';

/**
 * Create a ticket with a unique case number. The old code picked one random
 * 4-digit number; when it was taken the create failed and the user was shown
 * a made-up case that was never saved. Now a taken number is retried, and a
 * real failure is reported as a failure.
 */
export async function createTicketWithNumber(data: Record<string, unknown>) {
  for (let attempt = 0; attempt < 12; attempt++) {
    // 4 digits while they are free; wider after repeated clashes.
    const digits = attempt < 6 ? 4 : attempt < 9 ? 5 : 6;
    const low = 10 ** (digits - 1);
    const displayId = `TIC-${low + Math.floor(Math.random() * 9 * low)}`;
    try {
      return await (prisma as any).supportTicket.create({ data: { ...data, displayId } });
    } catch (err: any) {
      if (isUniqueClash(err)) continue;
      throw err;
    }
  }
  throw new Error('Could not find a free case number');
}
