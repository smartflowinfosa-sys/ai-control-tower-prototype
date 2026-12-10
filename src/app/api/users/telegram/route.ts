import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth/next';
import { revalidatePath } from 'next/cache';
import { authOptions } from '@/lib/auth';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import { isAdminRole, normalizePermissions } from '@/lib/permissions';
import {
  isMissingColumnSupabaseError,
  normalizeTelegramFields,
  sanitizeTelegramChatIdInput,
} from '@/lib/telegramLinking';
import { logSessionAuditAction } from '@/lib/auditLog';

type TelegramAction = 'generate_code' | 'save_chat_id' | 'unlink';

const TELEGRAM_SELECT_COLS =
  'id, username, telegram_chat_id, telegram_username, telegram_link_code, telegram_link_expires_at';

function extractMissingColumnName(message: string): string | null {
  const m1 = message.match(/column\s+(?:\w+\.)?(\w+)\s+does not exist/i);
  if (m1?.[1]) return m1[1];
  const m2 = message.match(/Could not find the '(\w+)' column/i);
  if (m2?.[1]) return m2[1];
  return null;
}

export async function POST(req: Request) {
  try {
    const session = await getServerSession(authOptions).catch(() => null);
    if (!session?.user || (!session.user.id && !session.user.username)) {
      return NextResponse.json(
        { success: false, error: 'غير مصرح بدون تسجيل الدخول' },
        { status: 401 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const action = String(body?.action || '').trim() as TelegramAction;

    if (!['generate_code', 'save_chat_id', 'unlink'].includes(action)) {
      return NextResponse.json(
        { success: false, error: 'إجراء ربط تيليجرام غير صالح' },
        { status: 400 }
      );
    }

    const callerId = String(session.user.id || '').trim();
    const callerUsername = String(session.user.username || '').trim().toLowerCase();
    const callerRole = String(session.user.role || '').trim();
    const callerPerms = normalizePermissions(
      session.user.permissions,
      session.user.allowed_sections
    );
    const isAdmin = isAdminRole(callerRole) || callerPerms.includes('users');

    const requestedUserId = String(body?.targetUserId || '').trim();
    const requestedUsername = String(body?.targetUsername || '').trim();

    const effectiveTargetId = requestedUserId || (requestedUsername ? '' : callerId);
    const effectiveTargetUsername = requestedUsername || (!effectiveTargetId ? callerUsername : '');

    if (!effectiveTargetId && !effectiveTargetUsername) {
      return NextResponse.json(
        { success: false, error: 'معرف المستخدم غير متوفر' },
        { status: 400 }
      );
    }

    const isSelf =
      (!requestedUserId && !requestedUsername) ||
      (callerId && effectiveTargetId && callerId === effectiveTargetId) ||
      (callerUsername &&
        effectiveTargetUsername &&
        callerUsername === effectiveTargetUsername.toLowerCase());

    if (!isAdmin && !isSelf) {
      return NextResponse.json(
        { success: false, error: 'غير مصرح لك بتعديل ربط تيليجرام لمستخدم آخر' },
        { status: 403 }
      );
    }

    const supabaseAdmin = getSupabaseAdmin();

    // Load current user row to confirm existence, permissions, and compare previous chat_id
    const optionalLookupCols = [
      'role',
      'permissions',
      'allowed_sections',
      'telegram_chat_id',
      'telegram_username',
    ];
    let activeLookupCols = ['id', 'username', ...optionalLookupCols];
    let existingUser: Record<string, unknown> | null = null;
    let lookupError: { code?: string; message?: string } | null = null;

    for (let attempt = 0; attempt <= 6; attempt++) {
      let q = supabaseAdmin.from('app_users').select(activeLookupCols.join(', '));
      if (effectiveTargetId) {
        q = q.eq('id', effectiveTargetId);
      } else {
        q = q.ilike('username', effectiveTargetUsername.replace(/[%_\\]/g, '\\$&'));
      }
      const res = await q.maybeSingle();
      existingUser = (res.data as Record<string, unknown> | null) ?? null;
      lookupError = res.error;
      if (!lookupError) break;

      if (isMissingColumnSupabaseError(lookupError)) {
        const missingCol = extractMissingColumnName(lookupError.message || '');
        if (missingCol && optionalLookupCols.includes(missingCol)) {
          activeLookupCols = activeLookupCols.filter((c) => c !== missingCol);
          continue;
        }
        activeLookupCols = ['id', 'username', 'role'];
        continue;
      }
      break;
    }

    if (lookupError) {
      return NextResponse.json(
        { success: false, error: `تعذر قراءة بيانات المستخدم: ${lookupError.message}` },
        { status: 500 }
      );
    }

    if (!existingUser) {
      return NextResponse.json(
        { success: false, error: 'تعذر العثور على المستخدم المطلوب' },
        { status: 404 }
      );
    }

    const targetIsAdmin = isAdminRole(
      typeof existingUser.role === 'string' ? existingUser.role : callerRole
    );
    const targetPermissions = normalizePermissions(
      existingUser.permissions,
      existingUser.allowed_sections
    );
    if (!isAdmin && !targetIsAdmin && !targetPermissions.includes('telegram_bot')) {
      return NextResponse.json(
        {
          success: false,
          error:
            'غير مصرح لك باستخدام ربط Zahi agent — يجب تفعيل صلاحية Zahi agent لحسابك من المدير.',
        },
        { status: 403 }
      );
    }

    const updatePayload: Record<string, unknown> = {};
    let generatedCommand: string | null = null;

    if (action === 'generate_code') {
      const code = crypto.randomInt(100000, 1000000).toString();
      const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
      updatePayload.telegram_link_code = code;
      updatePayload.telegram_link_expires_at = expiresAt;
      generatedCommand = `/link ${code}`;
    } else if (action === 'save_chat_id') {
      const cleanChatId = sanitizeTelegramChatIdInput(body?.telegram_chat_id);
      if (!cleanChatId || !/^-?\d+$/.test(cleanChatId)) {
        return NextResponse.json(
          {
            success: false,
            error: 'يرجى إدخال رقم Telegram Chat ID صحيح باستخدام الأرقام الإنجليزية (0-9)',
          },
          { status: 400 }
        );
      }
      updatePayload.telegram_chat_id = cleanChatId;
      updatePayload.telegram_link_code = null;
      updatePayload.telegram_link_expires_at = null;
      if (
        existingUser.telegram_chat_id &&
        String(existingUser.telegram_chat_id).trim() !== cleanChatId
      ) {
        updatePayload.telegram_username = null;
      }
    } else if (action === 'unlink') {
      updatePayload.telegram_chat_id = null;
      updatePayload.telegram_username = null;
      updatePayload.telegram_link_code = null;
      updatePayload.telegram_link_expires_at = null;
    }

    // Attempt update; gracefully strip optional missing column (`telegram_username`) if absent in older schema
    const workingPayload: Record<string, unknown> = { ...updatePayload };
    let selectCols = TELEGRAM_SELECT_COLS.split(',').map((s) => s.trim());
    let updatedRow: Record<string, unknown> | null = null;
    let updateError: { code?: string; message?: string } | null = null;

    for (let attempt = 0; attempt < 4; attempt++) {
      const res = await supabaseAdmin
        .from('app_users')
        .update(workingPayload)
        .eq('id', String(existingUser.id))
        .select(selectCols.join(', '))
        .maybeSingle();

      updatedRow = (res.data as Record<string, unknown> | null) ?? null;
      updateError = res.error;

      if (!updateError) break;

      if (isMissingColumnSupabaseError(updateError)) {
        const missingCol = extractMissingColumnName(updateError.message || '');
        if (missingCol === 'telegram_username') {
          delete workingPayload.telegram_username;
          selectCols = selectCols.filter((c) => c !== 'telegram_username');
          continue;
        }
      }
      break;
    }

    if (updateError) {
      if (updateError.code === '23505') {
        return NextResponse.json(
          {
            success: false,
            error: 'رقم Telegram Chat ID هذا مرتبط مسبقاً بمستخدم آخر.',
          },
          { status: 409 }
        );
      }
      if (isMissingColumnSupabaseError(updateError)) {
        return NextResponse.json(
          {
            success: false,
            error:
              'أعمدة ربط تيليجرام غير مضافة بعد في جدول app_users. يرجى تنفيذ ملف الترحيل supabase/migrations/add_telegram_linking_to_app_users.sql في Supabase.',
          },
          { status: 500 }
        );
      }
      return NextResponse.json(
        { success: false, error: `تعذر تحديث ربط تيليجرام: ${updateError.message}` },
        { status: 500 }
      );
    }

    const normalized = normalizeTelegramFields(updatedRow || workingPayload);

    await logSessionAuditAction(session, {
      module: 'users',
      action_type: 'update',
      entity_ref: String(existingUser.username || existingUser.id),
      summary_ar:
        action === 'generate_code'
          ? `توليد كود ربط تيليجرام للمستخدم (${String(existingUser.username)})`
          : action === 'save_chat_id'
          ? `ربط حساب تيليجرام للمستخدم (${String(existingUser.username)})`
          : `إلغاء ربط تيليجرام للمستخدم (${String(existingUser.username)})`,
      details: {
        action,
        target_user_id: existingUser.id,
        target_username: existingUser.username,
        telegram_linked: Boolean(normalized.telegram_chat_id),
      },
    });

    revalidatePath('/');
    revalidatePath('/communications');

    return NextResponse.json({
      success: true,
      action,
      command: generatedCommand,
      user: {
        id: existingUser.id,
        username: existingUser.username,
        ...normalized,
      },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'حدث خطأ غير متوقع أثناء ربط تيليجرام';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
