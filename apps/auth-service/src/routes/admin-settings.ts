import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { hasPermission, prisma, verifyToken } from '@remotelink/shared';
import { normalizeBlockedDomains } from '../utils/disposableEmail';

export default async function adminSettingsRoutes(fastify: FastifyInstance) {
  // Middleware to ensure the request is authenticated.
  fastify.addHook('preHandler', async (request, reply) => {
    const authHeader = request.headers.authorization;
    if (!authHeader) return reply.code(401).send({ error: 'Unauthorized' });

    const token = authHeader.split(' ')[1];
    const decoded = verifyToken(token);
    if (!decoded) {
      return reply.code(401).send({ error: 'Invalid token' });
    }
    if (!hasPermission(decoded.role, 'platform:manage')) {
      return reply.code(403).send({ error: 'Platform settings access required' });
    }
    (request as any).user = decoded;
  });

  // GET /api/admin/settings
  fastify.get('/', async (request: FastifyRequest, reply: FastifyReply) => {
    let settings = await prisma.platformSettings.findFirst();
    if (!settings) {
      // Initialize with defaults if not exists
      settings = await prisma.platformSettings.create({
        data: {} // Uses schema defaults
      });
    }
    return reply.send(settings);
  });

  // PATCH /api/admin/settings
  fastify.patch('/', async (request: FastifyRequest, reply: FastifyReply) => {
    const data = (request.body || {}) as any;
    
    // Clean data to match schema
    const updateData: any = {};
    const allowedFields = [
      'defaultRelayUrl', 'maxSessionDuration', 'maintenanceMode',
      'maintenanceMessage', 'forceSubAdmin2FA', 'globalTokenLifetime',
      'minPasswordLength', 'maxPasswordLength', 'defaultOrgPlan', 'restrictPlanChanges',
      'recordingAutoRecord', 'recordingQuality', 'recordingStorage', 'recordingRetentionDays',
      'recordingOnlyAdminsDownload', 'recordingOnlyOwnersDelete', 'recordingTechsViewOwn', 'recordingWatermark',
      'signupBlockDisposable', 'signupBlockedDomains'
    ];

    for (const field of allowedFields) {
      if (data[field] !== undefined) {
        updateData[field] = data[field];
      }
    }

    // Recording-policy values are enums the viewers act on — reject junk so a
    // bad payload can't wedge every client's policy fetch.
    const recordingEnums: Record<string, string[]> = {
      recordingAutoRecord: ['always', 'ask', 'never'],
      recordingQuality: ['720p', '1080p', '1440p'],
      recordingStorage: ['local'],
    };
    for (const [field, allowed] of Object.entries(recordingEnums)) {
      if (updateData[field] !== undefined && !allowed.includes(String(updateData[field]))) {
        return reply.code(400).send({ error: `Invalid value for ${field}` });
      }
    }
    if (updateData.recordingRetentionDays !== undefined) {
      const days = Number(updateData.recordingRetentionDays);
      if (!Number.isFinite(days) || days < 0 || days > 3650) {
        return reply.code(400).send({ error: 'Invalid value for recordingRetentionDays' });
      }
      updateData.recordingRetentionDays = Math.round(days);
    }
    for (const boolField of ['recordingOnlyAdminsDownload', 'recordingOnlyOwnersDelete', 'recordingTechsViewOwn', 'recordingWatermark']) {
      if (updateData[boolField] !== undefined) updateData[boolField] = Boolean(updateData[boolField]);
    }

    // Sign-up rule: applies to new email sign-ups only.
    if (updateData.signupBlockDisposable !== undefined) updateData.signupBlockDisposable = Boolean(updateData.signupBlockDisposable);
    if (updateData.signupBlockedDomains !== undefined) updateData.signupBlockedDomains = normalizeBlockedDomains(updateData.signupBlockedDomains);

    const planFields = ['defaultOrgPlan', 'restrictPlanChanges'];
    if (planFields.some((field) => updateData[field] !== undefined) && !hasPermission((request as any).user?.role, 'plan:manage')) {
      return reply.code(403).send({ error: 'Plan management access required' });
    }

    const settings = await prisma.platformSettings.upsert({
      where: { id: 1 },
      update: updateData,
      create: { ...updateData, id: 1 }
    });

    return reply.send(settings);
  });

  // ---------------------------------------------------------------------
  // Recording policy for one customer. Every field is optional: null means
  // "use the platform default" (the Recording tab of Platform Settings).
  // GET/PATCH /api/admin/settings/customers/:orgId/recording
  const ORG_RECORDING_FIELDS = [
    'recordingAutoRecord', 'recordingQuality', 'recordingRetentionDays', 'recordingStorage',
    'recordingStorageQuotaGb', 'recordingWatermark', 'recordingOnlyAdminsDownload',
  ] as const;
  const orgRecordingSelect = Object.fromEntries(ORG_RECORDING_FIELDS.map((f) => [f, true]));

  const platformRecordingDefaults = async () => {
    const p: any = await prisma.platformSettings.findFirst();
    return {
      recordingAutoRecord: p?.recordingAutoRecord ?? 'never',
      recordingQuality: p?.recordingQuality ?? '1080p',
      recordingRetentionDays: p?.recordingRetentionDays ?? 30,
      recordingStorage: p?.recordingStorage ?? 'local',
      recordingStorageQuotaGb: null,
      recordingWatermark: p?.recordingWatermark ?? true,
      recordingOnlyAdminsDownload: p?.recordingOnlyAdminsDownload ?? true,
    };
  };

  fastify.get('/customers/:orgId/recording', async (request: FastifyRequest, reply: FastifyReply) => {
    const { orgId } = request.params as any;
    const org = await (prisma as any).organization.findUnique({ where: { id: orgId }, select: { id: true, name: true, ...orgRecordingSelect } });
    if (!org) return reply.code(404).send({ error: 'Customer not found' });
    const { id, name, ...override } = org;
    return reply.send({ orgId: id, name, override, platform: await platformRecordingDefaults() });
  });

  fastify.patch('/customers/:orgId/recording', async (request: FastifyRequest, reply: FastifyReply) => {
    const { orgId } = request.params as any;
    const body = (request.body || {}) as any;
    const exists = await (prisma as any).organization.findUnique({ where: { id: orgId }, select: { id: true } });
    if (!exists) return reply.code(404).send({ error: 'Customer not found' });

    const data: any = {};
    const enums: Record<string, string[]> = {
      recordingAutoRecord: ['always', 'ask', 'never'],
      recordingQuality: ['720p', '1080p', '1440p'],
      // Cloud storage is planned; until it exists, recordings save on the
      // viewer's own computer only.
      recordingStorage: ['local'],
    };
    for (const f of ORG_RECORDING_FIELDS) {
      if (!(f in body)) continue;
      const v = body[f];
      if (v === null || v === '') { data[f] = null; continue; }
      if (enums[f]) {
        if (!enums[f].includes(String(v))) return reply.code(400).send({ error: `Invalid value for ${f}` });
        data[f] = String(v);
      } else if (f === 'recordingRetentionDays') {
        const n = Number(v);
        if (!Number.isFinite(n) || n < 0 || n > 3650) return reply.code(400).send({ error: 'Retention must be 0 to 3650 days' });
        data[f] = Math.round(n);
      } else if (f === 'recordingStorageQuotaGb') {
        const n = Number(v);
        if (!Number.isFinite(n) || n < 0 || n > 100000) return reply.code(400).send({ error: 'Storage quota must be 0 to 100000 GB' });
        data[f] = Math.round(n);
      } else {
        data[f] = Boolean(v);
      }
    }
    const org = await (prisma as any).organization.update({ where: { id: orgId }, data, select: { id: true, name: true, ...orgRecordingSelect } });
    const { id, name, ...override } = org;
    return reply.send({ orgId: id, name, override, platform: await platformRecordingDefaults() });
  });
}
