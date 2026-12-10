import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '@/lib/auth';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import { logSystemAction } from '@/lib/auditLog';

export async function POST(req: Request) {
  try {
    const session = await getServerSession(authOptions).catch(() => null);
    if (!session?.user || (!session.user.id && !session.user.username)) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const isOffline = Boolean(body?.offline);

    const supabaseAdmin = getSupabaseAdmin();
    const nextLastSeen = isOffline ? null : new Date().toISOString();

    let query = supabaseAdmin
      .from('app_users')
      .update({ last_seen_at: nextLastSeen });

    if (session.user.id) {
      query = query.eq('id', session.user.id);
    } else {
      query = query.ilike(
        'username',
        String(session.user.username || '')
          .trim()
          .replace(/[%_\\]/g, '\\$&')
      );
    }

    const { error } = await query;
    if (error) {
      console.warn('[POST /api/user/heartbeat] Update warning:', error.message);
    }

    if (isOffline) {
      await logSystemAction({
        user_id: session.user.id || null,
        username: String(session.user.username || session.user.name || 'user'),
        employee_name: String(
          session.user.name_ar || session.user.name_en || session.user.username || 'مستخدم'
        ),
        module: 'auth',
        action_type: 'logout',
        summary_ar: 'تسجيل خروج من النظام',
        source: 'web',
      });
    }

    return NextResponse.json({
      success: true,
      offline: isOffline,
      last_seen_at: nextLastSeen,
    });
  } catch (err) {
    console.warn('[POST /api/user/heartbeat] Error:', err);
    return NextResponse.json({ success: false }, { status: 500 });
  }
}
