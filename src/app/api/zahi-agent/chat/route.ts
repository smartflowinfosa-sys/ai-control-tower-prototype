import { NextRequest, NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import {
  buildRbacLiveContext,
  canUserExecuteActionType,
  executePendingActionViaRpc,
  fetchUnifiedConversation,
  generateZahiAgentResponse,
  getAuthenticatedAgentUser,
  loadZahiAgentSettings,
  saveAgentMessageRow,
} from '@/lib/zahiAgentServer';
import { toEnglishDigits } from '@/lib/telegramLinking';
import type { PendingActionRecord } from '@/lib/zahiAgentTypes';

export async function GET() {
  try {
    const user = await getAuthenticatedAgentUser();
    if (!user) {
      return NextResponse.json({ success: false, error: 'غير مصرح بالدخول' }, { status: 401 });
    }

    const supabaseAdmin = getSupabaseAdmin();
    const [messages, settings] = await Promise.all([
      fetchUnifiedConversation(supabaseAdmin, user, 60),
      loadZahiAgentSettings(supabaseAdmin),
    ]);

    return NextResponse.json({
      success: true,
      messages,
      settings,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'تعذر تحميل سجل المحادثة';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getAuthenticatedAgentUser();
    if (!user) {
      return NextResponse.json({ success: false, error: 'غير مصرح بالدخول' }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const rawPrompt = String(body?.prompt || '').trim();
    const attachment = body?.attachment as
      | { base64?: string; mimeType?: string; name?: string; url?: string }
      | undefined
      | null;

    if (!rawPrompt && !attachment?.base64 && !attachment?.url) {
      return NextResponse.json(
        { success: false, error: 'يرجى كتابة رسالة أو إرفاق ملف' },
        { status: 400 }
      );
    }

    const supabaseAdmin = getSupabaseAdmin();
    const userDisplayText =
      rawPrompt || (attachment?.name ? `مرفق للتحليل: ${attachment.name}` : 'مرفق للتحليل');

    // 1. Save user's message to unified zahi_agent_messages (channel = 'web')
    await saveAgentMessageRow(supabaseAdmin, {
      userId: user.id,
      chatId: user.telegramChatId,
      sender: 'user',
      channel: 'web',
      content: userDisplayText,
      attachmentUrl: attachment?.url || null,
      actionStatus: 'none',
    });

    // 2. Load RBAC live Supabase context, settings, and recent unified conversation
    const [liveContext, settings, recentMessages] = await Promise.all([
      buildRbacLiveContext(supabaseAdmin, user),
      loadZahiAgentSettings(supabaseAdmin),
      fetchUnifiedConversation(supabaseAdmin, user, 16),
    ]);

    // 3. Generate Saudi operational Arabic response (Gemini 2.5 Flash primary + resilient live fallbacks)
    const llmResult = await generateZahiAgentResponse({
      prompt: rawPrompt,
      user,
      liveContext,
      settings,
      recentMessages,
      attachment:
        attachment?.base64 && attachment?.mimeType
          ? {
              base64: attachment.base64,
              mimeType: attachment.mimeType,
              name: attachment.name,
            }
          : null,
    });

    let finalReply = toEnglishDigits(llmResult.reply);
    let pendingActionId: string | null = null;
    let actionStatus: string = 'none';
    let createdActionRecord: PendingActionRecord | null = null;

    // 4. Handle proposed operational action according to autonomy_level & RBAC
    if (llmResult.proposed_action) {
      const proposed = llmResult.proposed_action;

      if (!canUserExecuteActionType(user, proposed.action_type)) {
        finalReply =
          'حياك الله، بس صلاحيات حسابك الحالية ما تسمح بتنفيذ هذا الإجراء. إذا تبي نرفعه للمدير خبرني.';
      } else {
        const estAmount = Number(proposed.estimated_amount_sar || 0);
        const estQty = Number(proposed.quantity || 0);

        const withinSemiAutoThreshold =
          estAmount <= settings.auto_approve_max_amount &&
          estQty <= settings.auto_approve_max_qty;

        const shouldAutoExecute =
          settings.autonomy_level === 'full_auto' ||
          (settings.autonomy_level === 'semi_auto' && withinSemiAutoThreshold);

        const enrichedPayload: Record<string, unknown> = {
          ...(proposed.payload || {}),
          summary_ar: proposed.summary_ar || proposed.payload?.summary_ar,
          estimated_amount_sar: estAmount,
          quantity: estQty,
          source_channel: 'web',
        };

        const { data: pendingRow, error: insertActErr } = await supabaseAdmin
          .from('telegram_pending_actions')
          .insert({
            chat_id: user.telegramChatId ?? 0,
            executor_name: user.displayName,
            executor_role: user.role,
            action_type: proposed.action_type,
            payload: enrichedPayload,
            status: 'pending',
          })
          .select('*')
          .single();

        if (insertActErr || !pendingRow) {
          finalReply += `\n\n⚠️ تعذر تسجيل العملية المعلقة: ${insertActErr?.message || 'خطأ غير متوقع'}`;
        } else {
          createdActionRecord = pendingRow as PendingActionRecord;
          pendingActionId = createdActionRecord.id;

          if (shouldAutoExecute) {
            const execRes = await executePendingActionViaRpc(
              supabaseAdmin,
              createdActionRecord,
              user
            );
            actionStatus = execRes.status;
            createdActionRecord = { ...createdActionRecord, status: execRes.status };
            finalReply = execRes.success
              ? toEnglishDigits(
                  `${finalReply}\n\n⚡ **تم التنفيذ التلقائي (${settings.autonomy_level === 'full_auto' ? 'مستقل بالكامل' : 'ضمن الحد التلقائي'})**: ${execRes.message}`
                )
              : toEnglishDigits(`${finalReply}\n\n⚠️ ${execRes.message}`);

            revalidatePath('/');
            revalidatePath('/inventory');
            revalidatePath('/suppliers');
          } else {
            actionStatus = 'pending';
            finalReply = toEnglishDigits(
              `${finalReply}\n\n⏳ العملية جاهزة بانتظار اعتمادك المباشر (متزامنة مع تيليجرام).`
            );
          }
        }
      }
    }

    // 5. Save AI response to unified zahi_agent_messages (channel = 'web')
    const savedAgentMsg = await saveAgentMessageRow(supabaseAdmin, {
      userId: user.id,
      chatId: user.telegramChatId,
      sender: 'agent',
      channel: 'web',
      content: finalReply,
      pendingActionId,
      actionStatus,
    });

    const refreshedMessages = await fetchUnifiedConversation(supabaseAdmin, user, 60);

    return NextResponse.json({
      success: true,
      provider: llmResult.provider,
      reply: finalReply,
      message: savedAgentMsg,
      pendingAction: createdActionRecord,
      messages: refreshedMessages,
      settings,
    });
  } catch (err: unknown) {
    console.error('[POST /api/zahi-agent/chat] Error:', err);
    return NextResponse.json(
      {
        success: false,
        error: 'تعذر معالجة الرسالة حالياً، جرب مرة ثانية بعد لحظات.',
      },
      { status: 500 }
    );
  }
}
