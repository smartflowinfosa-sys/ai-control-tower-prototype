import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import { toEnglishDigits } from '@/lib/telegramLinking';

export interface LogSystemActionParams {
  user_id?: string | null;
  username: string;
  employee_name?: string | null;
  module: 'auth' | 'inventory' | 'transfers' | 'suppliers' | 'tickets' | 'users' | 'agent' | string;
  action_type: 'login' | 'logout' | 'create' | 'update' | 'delete' | 'adjust' | 'transfer' | string;
  entity_ref?: string | null;
  summary_ar: string;
  details?: Record<string, unknown> | null;
  source?: string | null;
}

export interface AuditSessionActor {
  user_id: string | null;
  username: string;
  employee_name: string;
}

export function extractAuditActorFromSession(
  session: { user?: Record<string, unknown> | null } | null | undefined
): AuditSessionActor {
  const u = session?.user;
  if (!u) {
    return {
      user_id: null,
      username: 'system',
      employee_name: 'النظام',
    };
  }

  const userId = typeof u.id === 'string' && u.id.trim() ? u.id.trim() : null;
  const username = String(u.username || u.name || u.email || 'user').trim() || 'user';
  const employeeName =
    String(u.name_ar || u.name_en || u.username || u.name || username).trim() || username;

  return {
    user_id: userId,
    username,
    employee_name: employeeName,
  };
}

/**
 * Lightweight, fail-safe system audit logger.
 * Inserts a record into `public.system_audit_logs` via Service Role.
 * Never throws so auditing issues cannot interrupt primary business operations.
 */
export async function logSystemAction(params: LogSystemActionParams): Promise<void> {
  try {
    const supabaseAdmin = getSupabaseAdmin();
    const cleanUserId =
      typeof params.user_id === 'string' &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        params.user_id.trim()
      )
        ? params.user_id.trim()
        : null;

    const cleanUsername = String(params.username || 'system').trim() || 'system';
    const cleanEmployee =
      typeof params.employee_name === 'string' && params.employee_name.trim()
        ? params.employee_name.trim()
        : cleanUsername;

    const { error } = await supabaseAdmin.from('system_audit_logs').insert({
      user_id: cleanUserId,
      username: cleanUsername,
      employee_name: cleanEmployee,
      module: String(params.module || 'system').trim(),
      action_type: String(params.action_type || 'update').trim(),
      entity_ref: params.entity_ref ? toEnglishDigits(String(params.entity_ref).trim()) : null,
      summary_ar: toEnglishDigits(String(params.summary_ar || '').trim()),
      details: params.details ?? null,
      source: String(params.source || 'web').trim() || 'web',
    });

    if (error) {
      console.warn('[auditLog] Failed to insert system_audit_logs:', error.message);
    }
  } catch (err) {
    console.warn('[auditLog] Exception while logging action:', err);
  }
}

export async function logSessionAuditAction(
  session: { user?: Record<string, unknown> | null } | null | undefined,
  params: Omit<LogSystemActionParams, 'user_id' | 'username' | 'employee_name'> & {
    user_id?: string | null;
    username?: string;
    employee_name?: string | null;
    fallbackUsername?: string;
    fallbackEmployeeName?: string | null;
  }
): Promise<void> {
  const hasSessionUser = Boolean(session?.user);
  const actor = extractAuditActorFromSession(session);
  const resolvedUsername =
    params.username ||
    (hasSessionUser ? actor.username : params.fallbackUsername || actor.username);
  const resolvedEmployee =
    params.employee_name !== undefined
      ? params.employee_name
      : hasSessionUser
      ? actor.employee_name
      : params.fallbackEmployeeName || resolvedUsername;

  await logSystemAction({
    user_id: params.user_id !== undefined ? params.user_id : actor.user_id,
    username: resolvedUsername,
    employee_name: resolvedEmployee,
    module: params.module,
    action_type: params.action_type,
    entity_ref: params.entity_ref,
    summary_ar: params.summary_ar,
    details: params.details,
    source: params.source || 'web',
  });
}
