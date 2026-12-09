import { NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import {
  canUserExecuteActionType,
  executePendingActionViaRpc,
  getAuthenticatedAgentUser,
  saveAgentMessageRow,
} from '@/lib/zahiAgentServer';
import type { PendingActionRecord } from '@/lib/zahiAgentTypes';

export async function POST(req: Request) {
  try {
    const user = await getAuthenticatedAgentUser();
    if (!user) {
      return NextResponse.json({ success: false, error: 'غير مصرح بالدخول' }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const actionId = String(body?.actionId || '').trim();
    const decision = String(body?.decision || '').trim().toLowerCase();

    if (!actionId || !['approve', 'cancel'].includes(decision)) {
      return NextResponse.json(
        { success: false, error: 'بيانات اعتماد أو إلغاء العملية غير صالحة' },
        { status: 400 }
      );
    }

    const supabaseAdmin = getSupabaseAdmin();
    const { data: actionRow, error: fetchErr } = await supabaseAdmin
      .from('telegram_pending_actions')
      .select('*')
      .eq('id', actionId)
      .maybeSingle();

    if (fetchErr || !actionRow) {
      return NextResponse.json(
        { success: false, error: 'تعذر العثور على العملية المعلقة المطلوبة' },
        { status: 404 }
      );
    }

    const pendingAction = actionRow as PendingActionRecord;

    if (!user.isAdmin && !canUserExecuteActionType(user, pendingAction.action_type)) {
      return NextResponse.json(
        { success: false, error: 'غير مصرح لك باعتماد أو إلغاء هذا النوع من العمليات' },
        { status: 403 }
      );
    }

    if (String(pendingAction.status || '').toLowerCase() !== 'pending') {
      await supabaseAdmin
        .from('zahi_agent_messages')
        .update({ action_status: pendingAction.status })
        .eq('pending_action_id', actionId);

      return NextResponse.json({
        success: true,
        status: pendingAction.status,
        message: 'تمت معالجة هذه العملية مسبقاً.',
      });
    }

    if (decision === 'cancel') {
      await supabaseAdmin
        .from('telegram_pending_actions')
        .update({ status: 'cancelled' })
        .eq('id', actionId);

      await supabaseAdmin
        .from('zahi_agent_messages')
        .update({ action_status: 'cancelled' })
        .eq('pending_action_id', actionId);

      await saveAgentMessageRow(supabaseAdmin, {
        userId: user.id,
        chatId: user.telegramChatId,
        sender: 'agent',
        channel: 'web',
        content: `تم إلغاء العملية بناءً على طلب ${user.displayName}.`,
        actionStatus: 'none',
      });

      revalidatePath('/');
      return NextResponse.json({
        success: true,
        status: 'cancelled',
        message: 'تم إلغاء العملية ومزامنة الحالة.',
      });
    }

    const result = await executePendingActionViaRpc(supabaseAdmin, pendingAction, user);

    await saveAgentMessageRow(supabaseAdmin, {
      userId: user.id,
      chatId: user.telegramChatId,
      sender: 'agent',
      channel: 'web',
      content: result.success
        ? `✅ تم الاعتماد والتنفيذ: ${result.message}`
        : `⚠️ تعذر التنفيذ: ${result.message}`,
      actionStatus: 'none',
    });

    revalidatePath('/');
    revalidatePath('/inventory');
    revalidatePath('/suppliers');

    return NextResponse.json({
      success: result.success,
      status: result.status,
      message: result.message,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'حدث خطأ أثناء معالجة القرار';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
