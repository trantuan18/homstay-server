import type { FastifyInstance } from 'fastify';
import { authenticate } from '../middleware/auth.js';
import { supabaseAdmin, createUserSupabaseClient } from '../lib/supabase.js';

async function requireAdmin(request: any, reply: any) {
  const authHeader = request.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    reply.code(401).send({
      success: false,
      message: 'Missing access token',
    });
    return null;
  }
  const token = authHeader.substring(7);
  const userClient = createUserSupabaseClient(token);
  const { data, error } = await userClient.rpc('is_admin');
  if (error || data !== true) {
    reply.code(403).send({
      success: false,
      message: 'ADMIN_REQUIRED',
    });
    return null;
  }
  return { token, actorId: request.user?.id };
}

export async function adminAuditLogsRoute(app: FastifyInstance) {
  app.get(
    '/api/admin/audit-logs',
    { preHandler: authenticate },
    async (request, reply) => {
      const admin = await requireAdmin(request, reply);
      if (!admin) return;

      const query = request.query as {
        action?: string;
        entity_type?: string;
        user_id?: string;
        limit?: string;
        offset?: string;
      };

      const limit = Math.min(Math.max(Number(query.limit ?? 50), 1), 100);
      const offset = Math.max(Number(query.offset ?? 0), 0);

      let dbQuery = supabaseAdmin
        .from('audit_logs')
        .select(
          `
          id,
          user_id,
          action,
          entity_type,
          entity_id,
          old_value,
          new_value,
          created_at
        `,
          { count: 'exact' },
        )
        .order('created_at', { ascending: false })
        .range(offset, offset + limit - 1);

      if (query.action?.trim()) {
        dbQuery = dbQuery.eq('action', query.action.trim());
      }
      if (query.entity_type?.trim()) {
        dbQuery = dbQuery.eq('entity_type', query.entity_type.trim());
      }
      if (query.user_id?.trim()) {
        dbQuery = dbQuery.eq('user_id', query.user_id.trim());
      }

      const { data, error, count } = await dbQuery;

      if (error) {
        return reply.code(400).send({
          success: false,
          message: 'Failed to fetch audit logs',
          error: error.message,
        });
      }

      const logs = data ?? [];
      const ids = [...new Set(logs.map((log) => log.user_id).filter(Boolean))];
      const actors = ids.length ? await supabaseAdmin
        .from('profiles')
        .select('id, full_name, avatar_url')
        .in('id', ids) : null;
      if (actors?.error) request.log.warn({ err: actors.error }, 'Could not resolve audit log actors');
      const profiles = new Map((actors?.data ?? []).map((actor) => [actor.id, actor]));

      return reply.send({
        success: true,
        data: logs.map((log) => ({ ...log, profiles: profiles.get(log.user_id) ?? null })),
        pagination: {
          total: count ?? 0,
          limit,
          offset,
        },
      });
    },
  );
}
