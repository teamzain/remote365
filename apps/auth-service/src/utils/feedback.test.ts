import assert from 'assert';
import { prisma } from '@remotelink/shared';
import { commentFromDescription, createTicketWithNumber, isFeedbackCategory, ratingFromSubject } from './feedback';

(async () => {
  assert.strictEqual(ratingFromSubject('App feedback (4/5)'), 4);
  assert.strictEqual(ratingFromSubject('App feedback (no rating)'), 0);
  assert.strictEqual(ratingFromSubject('App feedback (9/5)'), 0);
  assert.strictEqual(commentFromDescription('Rated the mobile app 5/5.'), '');
  assert.strictEqual(commentFromDescription('Rated the mobile app no rating.'), '');
  assert.strictEqual(commentFromDescription('  Works well  '), 'Works well');
  assert.ok(isFeedbackCategory('feedback') && isFeedbackCategory(' Feedback '));
  assert.ok(!isFeedbackCategory('Billing') && !isFeedbackCategory(undefined));

  // Case number taken twice, then free: retried, never a fake case.
  const tried: string[] = [];
  let calls = 0;
  const fake = {
    create: async ({ data }: any) => {
      tried.push(data.displayId);
      calls++;
      if (calls <= 2) { const e: any = new Error('Unique constraint'); e.code = 'P2002'; throw e; }
      return { id: 't1', ...data };
    },
  };
  Object.defineProperty(prisma, 'supportTicket', { value: fake, configurable: true });
  const t = await createTicketWithNumber({ subject: 's' });
  assert.strictEqual(calls, 3);
  assert.match(t.displayId, /^TIC-\d{4}$/);
  assert.ok(tried.every((d) => /^TIC-\d{4}$/.test(d)));

  // Always taken: wider numbers, then a real error (route answers 500).
  calls = 0; tried.length = 0;
  fake.create = async ({ data }: any) => { tried.push(data.displayId); calls++; const e: any = new Error('dup'); e.code = 'P2002'; throw e; };
  await assert.rejects(createTicketWithNumber({ subject: 's' }), /free case number/);
  assert.strictEqual(calls, 12);
  assert.ok(/^TIC-\d{6}$/.test(tried[11]));

  // Any other failure is passed on, not retried.
  calls = 0;
  fake.create = async () => { calls++; throw new Error('db down'); };
  await assert.rejects(createTicketWithNumber({ subject: 's' }), /db down/);
  assert.strictEqual(calls, 1);

  console.log('feedback tests: all passed');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
