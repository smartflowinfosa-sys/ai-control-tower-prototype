import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '@/lib/auth';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import { isAdminRole } from '@/lib/permissions';
import {
  isZahiAgentReadOnly,
  normalizeAutonomyLevel,
  sanitizePendingActionForClient,
  type PendingActionRecord,
  type ZahiAgentSettingsRecord,
} from '@/lib/zahiAgentTypes';
import { toEnglishDigits } from '@/lib/telegramLinking';

const DEFAULT_SETTINGS: ZahiAgentSettingsRecord = {
  id: 1,
  autonomy_level: 'semi_auto',
  auto_approve_max_amount: 1000,
  auto_approve_max_qty: 50,
  updated_by: null,
  updated_at: new Date().toISOString(),
};

function sanitizeSettingsRow(row: Record<string, unknown> | null | undefined): ZahiAgentSettingsRecord {
  if (!row) return DEFAULT_SETTINGS;
  const maxAmt = Number(row.auto_approve_max_amount);
  const maxQty = Number(row.auto_approve_max_qty);
  return {
    id: 1,
    autonomy_level: normalizeAutonomyLevel(row.autonomy_level),
    auto_approve_max_amount: Number.isFinite(maxAmt) && maxAmt >= 0 ? maxAmt : 1000,
    auto_approve_max_qty: Number.isFinite(maxQty) && maxQty >= 0 ? Math.round(maxQty) : 50,
    updated_by: typeof row.updated_by === 'string' ? row.updated_by : null,
    updated_at: typeof row.updated_at === 'string' ? row.updated_at : new Date().toISOString(),
  };
}

export async function GET() {
  try {
    const session = await getServerSession(authOptions).catch(() => null);
    if (!session?.user) {
      return NextResponse.json({ success: false, error: 'غير مصرح بالدخول' }, { status: 401 });
    }

    const callerRole = String(session.user.role || '').trim();
    const isAdmin = isAdminRole(callerRole);
    const callerId = String(session.user.id || '').trim();
    const callerUsername = String(session.user.username || '').trim().toLowerCase();
    const callerDisplayNames = new Set(
      [session.user.name_ar, session.user.name_en, session.user.name, session.user.username]
        .map((v) => String(v || '').trim().toLowerCase())
        .filter(Boolean)
    );

    const supabaseAdmin = getSupabaseAdmin();

    const [{ data: settingsRow, error: settingsErr }, { data: latestActions, error: actionErr }] =
      await Promise.all([
        supabaseAdmin
          .from('zahi_agent_settings')
          .select('*')
          .eq('id', 1)
          .maybeSingle(),
        supabaseAdmin
          .from('telegram_pending_actions')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(isAdmin ? 1 : 25),
      ]);

    if (settingsErr) {
      console.warn('[GET /api/zahi-agent/settings] settings warning:', settingsErr.message);
    }
    if (actionErr) {
      console.warn('[GET /api/zahi-agent/settings] action warning:', actionErr.message);
    }

    let scopedLatestAction: PendingActionRecord | null = null;
    if (Array.isArray(latestActions) && latestActions.length > 0) {
      if (isAdmin) {
        scopedLatestAction = latestActions[0] as PendingActionRecord;
      } else {
        const matched = (latestActions as PendingActionRecord[]).find((row) => {
          const payload = (row.payload || {}) as Record<string, unknown>;
          const payloadUserId = String(payload.user_id || '').trim();
          const payloadUsername = String(
            payload.requested_by_username || payload.username || ''
          ).trim().toLowerCase();
          if (payloadUserId && callerId && payloadUserId === callerId) return true;
          if (payloadUsername && callerUsername && payloadUsername === callerUsername) return true;
          const execName = String(row.executor_name || '').trim().toLowerCase();
          if (execName && callerDisplayNames.has(execName)) return true;
          return false;
        });
        scopedLatestAction = matched || null;
      }
    }

    let resolvedSettings = settingsRow;
    if (!resolvedSettings && !settingsErr) {
      const { data: inserted } = await supabaseAdmin
        .from('zahi_agent_settings')
        .upsert(
          {
            id: 1,
            autonomy_level: 'semi_auto',
            auto_approve_max_amount: 1000,
            auto_approve_max_qty: 50,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'id' }
        )
        .select('*')
        .maybeSingle();
      resolvedSettings = inserted;
    }

    return NextResponse.json({
      success: true,
      readOnly: isZahiAgentReadOnly(),
      settings: sanitizeSettingsRow(resolvedSettings as Record<string, unknown> | null),
      latestAction: scopedLatestAction
        ? sanitizePendingActionForClient(scopedLatestAction)
        : null,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'تعذر تحميل إعدادات الوكيل';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}

export async function PATCH(req: Request) {
  try {
    const session = await getServerSession(authOptions).catch(() => null);
    if (!session?.user) {
      return NextResponse.json({ success: false, error: 'غير مصرح بالدخول' }, { status: 401 });
    }

    const callerRole = String(session.user.role || '').trim();

    if (!isAdminRole(callerRole)) {
      return NextResponse.json(
        { success: false, error: 'تعديل مستوى تحكم الوكيل مقتصر على مسؤولي النظام (ADMIN / SUPERADMIN) فقط' },
        { status: 403 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const supabaseAdmin = getSupabaseAdmin();

    const { data: existingRow } = await supabaseAdmin
      .from('zahi_agent_settings')
      .select('*')
      .eq('id', 1)
      .maybeSingle();

    const current = sanitizeSettingsRow(existingRow as Record<string, unknown> | null);

    let nextLevel = current.autonomy_level;
    if (body?.autonomy_level !== undefined) {
      const candidate = String(body.autonomy_level).trim().toLowerCase();
      if (!['copilot', 'semi_auto', 'full_auto'].includes(candidate)) {
        return NextResponse.json(
          { success: false, error: 'مستوى التحكم غير صالح' },
          { status: 400 }
        );
      }
      nextLevel = candidate as ZahiAgentSettingsRecord['autonomy_level'];
    }

    let nextMaxAmount = current.auto_approve_max_amount;
    if (body?.auto_approve_max_amount !== undefined) {
      const cleaned = toEnglishDigits(String(body.auto_approve_max_amount)).replace(/[^0-9.]/g, '');
      const parsed = Number(cleaned);
      if (!Number.isFinite(parsed) || parsed < 0) {
        return NextResponse.json(
          { success: false, error: 'الحد التلقائي للمبلغ يجب أن يكون رقماً موجباً (0-9)' },
          { status: 400 }
        );
      }
      nextMaxAmount = Number(parsed.toFixed(2));
    }

    let nextMaxQty = current.auto_approve_max_qty;
    if (body?.auto_approve_max_qty !== undefined) {
      const cleaned = toEnglishDigits(String(body.auto_approve_max_qty)).replace(/[^0-9]/g, '');
      const parsed = Number(cleaned);
      if (!Number.isFinite(parsed) || parsed < 0) {
        return NextResponse.json(
          { success: false, error: 'الحد التلقائي للكمية يجب أن يكون رقماً صحيحاً (0-9)' },
          { status: 400 }
        );
      }
      nextMaxQty = Math.round(parsed);
    }

    const updatedBy =
      String(session.user.name_ar || session.user.name_en || session.user.username || 'Admin').trim();

    const { data: savedRow, error: saveErr } = await supabaseAdmin
      .from('zahi_agent_settings')
      .upsert(
        {
          id: 1,
          autonomy_level: nextLevel,
          auto_approve_max_amount: nextMaxAmount,
          auto_approve_max_qty: nextMaxQty,
          updated_by: updatedBy,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'id' }
      )
      .select('*')
      .single();

    if (saveErr) {
      return NextResponse.json(
        { success: false, error: `تعذر حفظ الإعدادات: ${saveErr.message}` },
        { status: 500 }
      );
    }

    const { data: latestActions } = await supabaseAdmin
      .from('telegram_pending_actions')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(1);

    return NextResponse.json({
      success: true,
      settings: sanitizeSettingsRow(savedRow as Record<string, unknown>),
      latestAction:
        Array.isArray(latestActions) && latestActions.length > 0
          ? sanitizePendingActionForClient(latestActions[0] as PendingActionRecord)
          : null,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'تعذر تحديث إعدادات الوكيل';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
