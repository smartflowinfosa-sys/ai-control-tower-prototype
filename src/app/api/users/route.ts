import { NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '@/lib/auth';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import {
  ALL_MODULE_PERMISSION_KEYS,
  normalizePermissions,
  toLegacyAllowedSections,
  isAdminRole,
  type ModulePermissionKey,
} from '@/lib/permissions';

import {
  isMissingColumnSupabaseError,
  normalizeTelegramFields,
} from '@/lib/telegramLinking';
import { logSessionAuditAction } from '@/lib/auditLog';

function isMissingColumnError(err: { code?: string; message?: string } | null): boolean {
  return isMissingColumnSupabaseError(err);
}

function extractMissingCol(message: string): string | null {
  const m1 = message.match(/column\s+(?:\w+\.)?(\w+)\s+does not exist/i);
  if (m1?.[1]) return m1[1];
  const m2 = message.match(/Could not find the '(\w+)' column/i);
  if (m2?.[1]) return m2[1];
  return null;
}

const VALID_SECTION_KEYS = new Set<string>([
  ...ALL_MODULE_PERMISSION_KEYS,
  'reports_quantity',
  'reports_packaging',
  'production',
  'communications',
]);

function sanitizeAllowedSections(raw: unknown): ModulePermissionKey[] {
  if (!Array.isArray(raw)) return [];
  const filtered = raw.map((item) => String(item || '').trim()).filter((k) => VALID_SECTION_KEYS.has(k));
  return normalizePermissions(filtered, null);
}

async function revokeTelegramAccess(
  supabaseAdmin: ReturnType<typeof getSupabaseAdmin>,
  userId: string
): Promise<boolean> {
  const clearPayload: Record<string, null> = {
    telegram_chat_id: null,
    telegram_username: null,
    telegram_link_code: null,
    telegram_link_expires_at: null,
  };

  for (let attempt = 0; attempt < 4; attempt++) {
    if (Object.keys(clearPayload).length === 0) return false;
    const res = await supabaseAdmin
      .from('app_users')
      .update(clearPayload)
      .eq('id', userId);

    if (!res.error) return true;
    if (isMissingColumnError(res.error)) {
      const missingCol = extractMissingCol(res.error.message || '');
      if (missingCol && missingCol in clearPayload) {
        delete clearPayload[missingCol];
        continue;
      }
      return false;
    }
    console.warn('[PATCH /api/users] Failed clearing Telegram columns:', res.error.message);
    return false;
  }
  return false;
}

async function updateUserPermissionsColumns(
  supabaseAdmin: ReturnType<typeof getSupabaseAdmin>,
  userId: string,
  cleanPermissions: ModulePermissionKey[]
) {
  const legacySections = toLegacyAllowedSections(cleanPermissions);
  // Try updating both `permissions` and `allowed_sections`; fall back cleanly if either column is absent
  let { data, error } = await supabaseAdmin
    .from('app_users')
    .update({ permissions: cleanPermissions, allowed_sections: legacySections })
    .eq('id', userId)
    .select(
      'id, username, role, name_ar, name_en, job_title, email, personal_meet_url, can_use_ai_minutes, permissions, allowed_sections'
    )
    .maybeSingle();

  if (error && isMissingColumnError(error)) {
    const tryPermsOnly = await supabaseAdmin
      .from('app_users')
      .update({ permissions: cleanPermissions })
      .eq('id', userId)
      .select(
        'id, username, role, name_ar, name_en, job_title, email, personal_meet_url, can_use_ai_minutes, permissions'
      )
      .maybeSingle();

    if (!tryPermsOnly.error) {
      data = tryPermsOnly.data
        ? ({ ...tryPermsOnly.data, allowed_sections: legacySections } as unknown as typeof data)
        : null;
      error = null;
    } else if (isMissingColumnError(tryPermsOnly.error)) {
      const tryLegacyOnly = await supabaseAdmin
        .from('app_users')
        .update({ allowed_sections: legacySections })
        .eq('id', userId)
        .select(
          'id, username, role, name_ar, name_en, job_title, email, personal_meet_url, can_use_ai_minutes, allowed_sections'
        )
        .maybeSingle();

      data = tryLegacyOnly.data
        ? ({ ...tryLegacyOnly.data, permissions: cleanPermissions } as unknown as typeof data)
        : null;
      error = tryLegacyOnly.error;
    } else {
      error = tryPermsOnly.error;
    }
  }

  let telegramRevoked = false;
  if (!error && !cleanPermissions.includes('telegram_bot')) {
    const targetRole = (data as { role?: string } | null)?.role;
    if (!isAdminRole(targetRole)) {
      telegramRevoked = await revokeTelegramAccess(supabaseAdmin, userId);
    }
  }

  return { data, error, telegramRevoked };
}

/**
 * GET /api/users
 * Fetches user accounts from `app_users` including safe communication metadata,
 * `permissions`, and `allowed_sections`, excluding password hashes.
 */
export async function GET() {
  try {
    const supabaseAdmin = getSupabaseAdmin();

    const baseCols = ['id', 'username', 'role', 'name_ar', 'name_en', 'job_title'];
    let optionalCols = [
      'email',
      'personal_meet_url',
      'can_use_ai_minutes',
      'permissions',
      'allowed_sections',
      'telegram_chat_id',
      'telegram_username',
      'telegram_link_code',
      'telegram_link_expires_at',
      'last_login_at',
      'last_seen_at',
    ];

    let data: any[] | null = null;
    let error: { code?: string; message?: string } | null = null;

    for (let attempt = 0; attempt <= 6; attempt++) {
      const cols = [...baseCols, ...optionalCols].join(', ');
      const res = await supabaseAdmin
        .from('app_users')
        .select(cols)
        .order('username', { ascending: true });

      data = res.data as any[] | null;
      error = res.error;

      if (!error) break;

      if (isMissingColumnError(error)) {
        const missingCol = extractMissingCol(error.message || '');
        if (missingCol && optionalCols.includes(missingCol)) {
          optionalCols = optionalCols.filter((c) => c !== missingCol);
          continue;
        }
        // Generic fallback: drop telegram cols first, then permissions
        if (optionalCols.some((c) => c.startsWith('telegram_'))) {
          optionalCols = optionalCols.filter((c) => !c.startsWith('telegram_'));
          continue;
        }
        if (optionalCols.includes('permissions')) {
          optionalCols = optionalCols.filter((c) => c !== 'permissions');
          continue;
        }
        if (optionalCols.includes('allowed_sections')) {
          optionalCols = optionalCols.filter((c) => c !== 'allowed_sections');
          continue;
        }
        optionalCols = [];
        continue;
      }
      break;
    }

    if (error) {
      console.error('[GET /api/users] Supabase error:', error.message);
      return NextResponse.json(
        {
          success: false,
          error: 'Database Error',
          message: error.message,
        },
        { status: 500 }
      );
    }

    const enrichedUsers = (data || []).map((u: any) => {
      const effectivePerms = normalizePermissions(u.permissions, u.allowed_sections);
      const telegramFields = normalizeTelegramFields(u);
      return {
        ...u,
        email: u.email ?? null,
        personal_meet_url: u.personal_meet_url ?? null,
        can_use_ai_minutes: Boolean(u.can_use_ai_minutes),
        permissions: effectivePerms,
        allowed_sections: effectivePerms,
        last_login_at: u.last_login_at ?? null,
        last_seen_at: u.last_seen_at ?? null,
        ...telegramFields,
      };
    });

    return NextResponse.json(
      {
        success: true,
        users: enrichedUsers,
      },
      { status: 200 }
    );
  } catch (err: unknown) {
    if (
      typeof err === 'object' &&
      err !== null &&
      'digest' in err &&
      typeof (err as { digest?: string }).digest === 'string' &&
      (err as { digest: string }).digest.startsWith('NEXT_')
    ) {
      throw err;
    }

    const message = err instanceof Error ? err.message : 'Unexpected server error';
    console.error('[GET /api/users] Exception:', message);
    return NextResponse.json(
      {
        success: false,
        error: 'Internal Server Error',
        message,
      },
      { status: 500 }
    );
  }
}

/**
 * PATCH /api/users
 * Allows any authenticated user to update their own `email` and `personal_meet_url`,
 * and allows ADMIN / SUPERADMIN to update any user's `email`, `personal_meet_url`,
 * and `can_use_ai_minutes` permission.
 */
export async function PATCH(req: Request) {
  try {
    const session = await getServerSession(authOptions).catch(() => null);
    if (!session?.user) {
      return NextResponse.json(
        { success: false, error: 'غير مصرح بالتعديل بدون جلسة مستخدم موثقة' },
        { status: 401 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const callerRole = String(session.user.role || '').trim();
    const callerPermissions = normalizePermissions(
      session.user.permissions,
      session.user.allowed_sections
    );
    const isAdmin = isAdminRole(callerRole) || callerPermissions.includes('users');

    // Batch update of per-user `permissions` (strictly ADMIN / SUPERADMIN or users-manager)
    if (Array.isArray(body?.permissions_updates)) {
      if (!isAdmin) {
        return NextResponse.json(
          { success: false, error: 'فقط المدير (Admin) يمكنه تعديل صلاحيات الأقسام للمستخدمين' },
          { status: 403 }
        );
      }

      const supabaseAdmin = getSupabaseAdmin();
      const results: Array<{
        id: string;
        permissions: ModulePermissionKey[];
        allowed_sections: ModulePermissionKey[];
        telegram_revoked: boolean;
      }> = [];

      for (const entry of body.permissions_updates) {
        const uid = String(entry?.id || '').trim();
        if (!uid) continue;
        const cleanPermissions = sanitizeAllowedSections(entry?.permissions ?? entry?.allowed_sections);
        const { error: updErr, telegramRevoked } = await updateUserPermissionsColumns(
          supabaseAdmin,
          uid,
          cleanPermissions
        );

        if (updErr) {
          return NextResponse.json(
            { success: false, error: `تعذر تحديث صلاحيات المستخدم: ${updErr.message}` },
            { status: 500 }
          );
        }
        results.push({
          id: uid,
          permissions: cleanPermissions,
          allowed_sections: cleanPermissions,
          telegram_revoked: telegramRevoked,
        });
      }

      await logSessionAuditAction(session, {
        module: 'users',
        action_type: 'update',
        entity_ref: results.map((r) => r.id).slice(0, 3).join(', ') || 'permissions_batch',
        summary_ar: `تحديث صلاحيات الأقسام لعدد (${results.length}) مستخدم`,
        details: {
          updated_count: results.length,
          updates: results.map((r) => ({
            user_id: r.id,
            permissions: r.permissions,
            telegram_revoked: r.telegram_revoked,
          })),
        },
      });

      revalidatePath('/');
      revalidatePath('/inventory');
      revalidatePath('/suppliers');
      revalidatePath('/communications');
      return NextResponse.json({ success: true, updated: results });
    }

    const targetUserId = String(body?.id || '').trim();
    const targetUsername = String(body?.username || '').trim();

    if (!targetUserId && !targetUsername) {
      return NextResponse.json(
        { success: false, error: 'معرف المستخدم مطلوب للتحديث' },
        { status: 400 }
      );
    }

    const callerId = String(session.user.id || '').trim();
    const callerUsername = String(session.user.username || '').trim().toLowerCase();

    const isSelf =
      (callerId && targetUserId && callerId === targetUserId) ||
      (callerUsername && targetUsername && callerUsername === targetUsername.toLowerCase());

    if (!isAdmin && !isSelf) {
      return NextResponse.json(
        { success: false, error: 'غير مصرح لك بتعديل بيانات مستخدم آخر' },
        { status: 403 }
      );
    }

    const updatePayload: Record<string, unknown> = {};

    if (body.email !== undefined) {
      updatePayload.email = typeof body.email === 'string' ? body.email.trim() || null : null;
    }

    if (body.personal_meet_url !== undefined) {
      const rawUrl = typeof body.personal_meet_url === 'string' ? body.personal_meet_url.trim() : '';
      if (rawUrl && !/^https?:\/\/.+/i.test(rawUrl)) {
        return NextResponse.json(
          { success: false, error: 'يرجى إدخال رابط Google Meet صحيح يبدأ بـ https://' },
          { status: 400 }
        );
      }
      updatePayload.personal_meet_url = rawUrl || null;
    }

    if (body.can_use_ai_minutes !== undefined) {
      if (!isAdmin) {
        return NextResponse.json(
          { success: false, error: 'فقط المدير (Admin) يمكنه تعديل صلاحية محضر الاجتماع الذكي' },
          { status: 403 }
        );
      }
      updatePayload.can_use_ai_minutes = Boolean(body.can_use_ai_minutes);
    }

    if (body.permissions !== undefined || body.allowed_sections !== undefined) {
      if (!isAdmin) {
        return NextResponse.json(
          { success: false, error: 'فقط المدير (Admin) يمكنه تعديل صلاحيات الأقسام للمستخدمين' },
          { status: 403 }
        );
      }
      const cleanPermissions = sanitizeAllowedSections(body.permissions ?? body.allowed_sections);
      if (Object.keys(updatePayload).length === 0 && targetUserId) {
        const supabaseAdmin = getSupabaseAdmin();
        const { data: permUser, error: permErr, telegramRevoked } = await updateUserPermissionsColumns(
          supabaseAdmin,
          targetUserId,
          cleanPermissions
        );
        if (permErr) {
          return NextResponse.json(
            { success: false, error: `تعذر تحديث صلاحيات المستخدم: ${permErr.message}` },
            { status: 500 }
          );
        }
        revalidatePath('/');
        revalidatePath('/inventory');
        revalidatePath('/suppliers');
        revalidatePath('/communications');
        return NextResponse.json({
          success: true,
          user: {
            ...(permUser || { id: targetUserId }),
            permissions: cleanPermissions,
            allowed_sections: cleanPermissions,
            telegram_revoked: telegramRevoked,
            ...(telegramRevoked
              ? {
                  telegram_chat_id: null,
                  telegram_username: null,
                  telegram_link_code: null,
                  telegram_link_expires_at: null,
                }
              : {}),
          },
        });
      }
      updatePayload.permissions = cleanPermissions;
      updatePayload.allowed_sections = toLegacyAllowedSections(cleanPermissions);
    }

    if (Object.keys(updatePayload).length === 0) {
      return NextResponse.json(
        { success: false, error: 'لا توجد بيانات لتحديثها' },
        { status: 400 }
      );
    }

    const supabaseAdmin = getSupabaseAdmin();
    let query = supabaseAdmin.from('app_users').update(updatePayload);
    if (targetUserId) {
      query = query.eq('id', targetUserId);
    } else {
      query = query.ilike('username', targetUsername.replace(/[%_\\]/g, '\\$&'));
    }

    const { data, error } = await query
      .select(
        'id, username, role, name_ar, name_en, job_title, email, personal_meet_url, can_use_ai_minutes, allowed_sections'
      )
      .maybeSingle();

    if (error && isMissingColumnError(error)) {
      const cleanPayload = { ...updatePayload };
      delete cleanPayload.permissions;
      delete cleanPayload.allowed_sections;
      let retryQuery = supabaseAdmin.from('app_users').update(cleanPayload);
      if (targetUserId) {
        retryQuery = retryQuery.eq('id', targetUserId);
      } else {
        retryQuery = retryQuery.ilike('username', targetUsername.replace(/[%_\\]/g, '\\$&'));
      }
      const retryRes = await retryQuery
        .select('id, username, role, name_ar, name_en, job_title, email, personal_meet_url, can_use_ai_minutes')
        .maybeSingle();
      if (!retryRes.error) {
        const retriedUser =
          retryRes.data || { id: targetUserId || targetUsername, username: targetUsername, ...cleanPayload };
        await logSessionAuditAction(session, {
          module: 'users',
          action_type: 'update',
          entity_ref: String((retriedUser as { username?: string })?.username || targetUsername || targetUserId),
          summary_ar: `تحديث بيانات المستخدم (${String((retriedUser as { username?: string })?.username || targetUsername || targetUserId)})`,
          details: {
            target_user_id: targetUserId || null,
            target_username: targetUsername || null,
            updated_fields: Object.keys(cleanPayload),
          },
        });
        return NextResponse.json({
          success: true,
          user: retriedUser,
        });
      }
    }

    if (error) {
      if (isMissingColumnError(error)) {
        return NextResponse.json({
          success: true,
          schema_migration_pending: true,
          user: {
            id: targetUserId || targetUsername,
            username: targetUsername,
            ...updatePayload,
          },
        });
      }
      return NextResponse.json(
        { success: false, error: `تعذر تحديث بيانات المستخدم: ${error.message}` },
        { status: 500 }
      );
    }

    let telegramRevokedInPatch = false;
    if (
      !error &&
      (body.permissions !== undefined || body.allowed_sections !== undefined)
    ) {
      const updatedRole = (data as { role?: string } | null)?.role;
      const savedPerms = sanitizeAllowedSections(body.permissions ?? body.allowed_sections);
      if (!isAdminRole(updatedRole) && !savedPerms.includes('telegram_bot')) {
        const uid = String((data as { id?: string } | null)?.id || targetUserId || '').trim();
        if (uid) {
          telegramRevokedInPatch = await revokeTelegramAccess(supabaseAdmin, uid);
        }
      }
    }

    await logSessionAuditAction(session, {
      module: 'users',
      action_type: 'update',
      entity_ref: String((data as { username?: string } | null)?.username || targetUsername || targetUserId),
      summary_ar:
        body.permissions !== undefined || body.allowed_sections !== undefined
          ? `تحديث صلاحيات وبيانات المستخدم (${String((data as { username?: string } | null)?.username || targetUsername || targetUserId)})`
          : `تحديث بيانات المستخدم (${String((data as { username?: string } | null)?.username || targetUsername || targetUserId)})`,
      details: {
        target_user_id: (data as { id?: string } | null)?.id || targetUserId || null,
        target_username: (data as { username?: string } | null)?.username || targetUsername || null,
        updated_fields: Object.keys(updatePayload),
        telegram_revoked: telegramRevokedInPatch,
      },
    });

    return NextResponse.json({
      success: true,
      user: {
        ...data,
        telegram_revoked: telegramRevokedInPatch,
        ...(telegramRevokedInPatch
          ? {
              telegram_chat_id: null,
              telegram_username: null,
              telegram_link_code: null,
              telegram_link_expires_at: null,
            }
          : {}),
      },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'تعذر تحديث بيانات المستخدم';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
