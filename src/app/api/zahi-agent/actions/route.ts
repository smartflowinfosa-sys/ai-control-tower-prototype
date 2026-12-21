import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import {
  getAuthenticatedAgentUser,
  handlePendingActionDecision,
} from '@/lib/zahiAgentServer';
import {
  isZahiAgentReadOnly,
  ZAHI_AGENT_READ_ONLY_MESSAGE,
} from '@/lib/zahiAgentTypes';

export async function POST(req: Request) {
  try {
    const user = await getAuthenticatedAgentUser();
    if (!user) {
      return NextResponse.json({ success: false, error: 'غير مصرح بالدخول' }, { status: 401 });
    }

    if (isZahiAgentReadOnly()) {
      return NextResponse.json(
        {
          success: false,
          status: 'read_only',
          error: ZAHI_AGENT_READ_ONLY_MESSAGE,
          message: ZAHI_AGENT_READ_ONLY_MESSAGE,
        },
        { status: 403 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const actionId = String(body?.actionId || '').trim();
    const decision = String(body?.decision || '').trim().toLowerCase();

    if (!actionId || (decision !== 'approve' && decision !== 'cancel')) {
      return NextResponse.json(
        { success: false, error: 'بيانات اعتماد أو إلغاء العملية غير صالحة' },
        { status: 400 }
      );
    }

    const supabaseAdmin = getSupabaseAdmin();
    const outcome = await handlePendingActionDecision({
      supabaseAdmin,
      actionId,
      decision,
      executor: user,
      channel: 'web',
    });

    return NextResponse.json(
      {
        success: outcome.success,
        status: outcome.status,
        message: outcome.message,
        ...(outcome.httpStatus >= 400 ? { error: outcome.message } : {}),
      },
      { status: outcome.httpStatus }
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'حدث خطأ أثناء معالجة القرار';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
