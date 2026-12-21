import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import {
  isZahiAgentReadOnly,
  ZAHI_AGENT_READ_ONLY_MESSAGE,
  type AgentImageAttachment,
} from '@/lib/zahiAgentTypes';
import {
  MAX_IMAGE_UPLOAD_BYTES,
  MAX_PDF_UPLOAD_BYTES,
  validateUploadedFileBuffer,
} from '@/lib/fileUploadValidation';
import {
  isTelegramCodeActive,
  toEnglishDigits,
} from '@/lib/telegramLinking';
import {
  getAgentUserByTelegramChatId,
  handlePendingActionDecision,
  runZahiAgentTurn,
} from '@/lib/zahiAgentServer';

const MAX_AUDIO_BYTES = 10 * 1024 * 1024;
const TELEGRAM_MESSAGE_LIMIT = 4000;

const MSG_VOICE_FAILED =
  '🎤 لم أتمكن من سماع الرسالة الصوتية بوضوح أو تعذرت معالجتها حالياً؛ فضلاً أعد إرسالها بصوت أوضح أو اكتب سؤالك نصياً.';
const MSG_PERMISSION_DENIED =
  '⛔ عذراً، لا تملك صلاحية تنفيذ هذا الطلب أو الاطلاع على هذه البيانات حسب دورك في النظام.';
const MSG_AMBIGUOUS =
  '❓ لم يتضح لي المطلوب بدقة؛ هل تقصد الاستعلام عن استهلاك تاريخ محدد أم تنفيذ إجراء في المخزون؟';
const MSG_SERVER_ERROR =
  '⚠️ حدث عطل مؤقت أثناء جلب البيانات من الخادم، يرجى المحاولة مرة أخرى بعد قليل.';

interface TelegramPhotoSize {
  file_id: string;
  file_unique_id?: string;
  width?: number;
  height?: number;
  file_size?: number;
}

interface TelegramDocument {
  file_id: string;
  file_name?: string;
  mime_type?: string;
  file_size?: number;
}

interface TelegramAudioMedia {
  file_id: string;
  duration?: number;
  mime_type?: string;
  file_name?: string;
  file_size?: number;
}

interface TelegramUser {
  id: number;
  username?: string;
  first_name?: string;
  last_name?: string;
}

interface TelegramChat {
  id: number;
  type?: string;
}

interface TelegramMessage {
  message_id: number;
  from?: TelegramUser;
  chat: TelegramChat;
  text?: string;
  caption?: string;
  photo?: TelegramPhotoSize[];
  document?: TelegramDocument;
  voice?: TelegramAudioMedia;
  audio?: TelegramAudioMedia;
}

interface TelegramCallbackQuery {
  id: string;
  from: TelegramUser;
  data?: string;
  message?: TelegramMessage;
}

interface TelegramUpdate {
  update_id?: number;
  message?: TelegramMessage;
  edited_message?: TelegramMessage;
  callback_query?: TelegramCallbackQuery;
}

interface TelegramInlineKeyboardButton {
  text: string;
  callback_data: string;
}

function getTelegramBotToken(): string {
  return String(process.env.TELEGRAM_BOT_TOKEN || '').trim();
}

function isWebhookAuthorized(req: Request): boolean {
  const secret = String(process.env.TELEGRAM_WEBHOOK_SECRET || '').trim();
  const isProd = process.env.NODE_ENV === 'production';
  if (!secret) {
    if (isProd) {
      console.error('[telegram] TELEGRAM_WEBHOOK_SECRET is missing in production — rejecting request (fail-closed)');
      return false;
    }
    return true;
  }
  const headerToken = req.headers.get('x-telegram-bot-api-secret-token')?.trim() || '';
  if (!headerToken) return false;
  const expectedBuf = Buffer.from(secret, 'utf8');
  const providedBuf = Buffer.from(headerToken, 'utf8');
  if (expectedBuf.length !== providedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

function normalizeImageMimeType(rawMime?: string | null, filePath?: string | null): string | null {
  const lowerMime = String(rawMime || '').trim().toLowerCase();
  if (lowerMime === 'image/jpg') return 'image/jpeg';
  if (lowerMime === 'image/jpeg' || lowerMime === 'image/png' || lowerMime === 'image/webp') {
    return lowerMime;
  }

  const lowerPath = String(filePath || '').trim().toLowerCase();
  if (lowerPath.endsWith('.png')) return 'image/png';
  if (lowerPath.endsWith('.webp')) return 'image/webp';
  if (lowerPath.endsWith('.jpg') || lowerPath.endsWith('.jpeg')) return 'image/jpeg';
  return null;
}

function normalizeAudioMimeType(rawMime?: string | null, filePath?: string | null): string {
  const lowerMime = String(rawMime || '').trim().toLowerCase();
  if (lowerMime.startsWith('audio/')) {
    return lowerMime === 'audio/oga' ? 'audio/ogg' : lowerMime;
  }

  const lowerPath = String(filePath || '').trim().toLowerCase();
  if (lowerPath.endsWith('.mp3')) return 'audio/mpeg';
  if (lowerPath.endsWith('.m4a') || lowerPath.endsWith('.mp4')) return 'audio/mp4';
  if (lowerPath.endsWith('.wav')) return 'audio/wav';
  if (lowerPath.endsWith('.webm')) return 'audio/webm';
  return 'audio/ogg';
}

function splitTelegramText(text: string): string[] {
  const normalized = toEnglishDigits(String(text || '').trim()) || MSG_AMBIGUOUS;
  if (normalized.length <= TELEGRAM_MESSAGE_LIMIT) {
    return [normalized];
  }

  const chunks: string[] = [];
  let remaining = normalized;
  while (remaining.length > TELEGRAM_MESSAGE_LIMIT) {
    let sliceIndex = remaining.lastIndexOf('\n', TELEGRAM_MESSAGE_LIMIT);
    if (sliceIndex < TELEGRAM_MESSAGE_LIMIT * 0.5) {
      sliceIndex = remaining.lastIndexOf(' ', TELEGRAM_MESSAGE_LIMIT);
    }
    if (sliceIndex <= 0) {
      sliceIndex = TELEGRAM_MESSAGE_LIMIT;
    }
    chunks.push(remaining.slice(0, sliceIndex).trim());
    remaining = remaining.slice(sliceIndex).trim();
  }
  if (remaining) {
    chunks.push(remaining);
  }
  return chunks;
}

async function callTelegramApi(
  botToken: string,
  method: string,
  payload: Record<string, unknown>
): Promise<{ ok: boolean; result?: unknown; description?: string; error_code?: number }> {
  try {
    const res = await fetch(`https://api.telegram.org/bot${botToken}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => ({ ok: false }))) as {
      ok: boolean;
      result?: unknown;
      description?: string;
      error_code?: number;
    };
    if (!res.ok || !data?.ok) {
      console.warn('[ZahiAgent Telegram]', {
        method,
        status: res.status,
        error_code: data?.error_code ?? null,
        description: String(data?.description || res.statusText || 'Telegram API error').slice(0, 180),
      });
    }
    return data;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn('[ZahiAgent Telegram]', {
      method,
      status: 'ERR',
      error: msg.replace(/bot[^/\s]+/gi, 'bot***').slice(0, 180),
    });
    return { ok: false, description: msg };
  }
}

async function sendTelegramChatAction(botToken: string, chatId: number, action: 'typing') {
  await callTelegramApi(botToken, 'sendChatAction', {
    chat_id: chatId,
    action,
  });
}

function formatTelegramHtml(rawText: string): string {
  const escaped = rawText
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return escaped
    .replace(/\*\*([^*\n]+?)\*\*/g, '<b>$1</b>')
    .replace(/`([^`\n]+?)`/g, '<code>$1</code>');
}

function stripRawMarkdownForPlainText(rawText: string): string {
  return rawText
    .replace(/\*\*([^*\n]+?)\*\*/g, '$1')
    .replace(/`([^`\n]+?)`/g, '$1');
}

async function sendTelegramMessage(
  botToken: string,
  chatId: number,
  text: string,
  inlineKeyboard?: TelegramInlineKeyboardButton[][]
) {
  const chunks = splitTelegramText(text);
  for (let i = 0; i < chunks.length; i += 1) {
    const isLast = i === chunks.length - 1;
    const htmlPayload: Record<string, unknown> = {
      chat_id: chatId,
      text: formatTelegramHtml(chunks[i]),
      parse_mode: 'HTML',
    };
    if (isLast && inlineKeyboard && inlineKeyboard.length > 0) {
      htmlPayload.reply_markup = { inline_keyboard: inlineKeyboard };
    }
    const res = await callTelegramApi(botToken, 'sendMessage', htmlPayload);
    if (!res.ok) {
      // Automatic fallback to clean plain text if Telegram rejects HTML formatting
      const plainPayload: Record<string, unknown> = {
        chat_id: chatId,
        text: stripRawMarkdownForPlainText(chunks[i]),
      };
      if (isLast && inlineKeyboard && inlineKeyboard.length > 0) {
        plainPayload.reply_markup = { inline_keyboard: inlineKeyboard };
      }
      await callTelegramApi(botToken, 'sendMessage', plainPayload);
    }
  }
}

async function downloadTelegramFileById(params: {
  botToken: string;
  fileId: string;
  maxBytes: number;
  declaredFileSize?: number;
}): Promise<{ buffer?: Buffer; filePath?: string; error?: string }> {
  const { botToken, fileId, maxBytes, declaredFileSize } = params;
  if (typeof declaredFileSize === 'number' && declaredFileSize > maxBytes) {
    return { error: 'SIZE_LIMIT' };
  }

  const fileMeta = await callTelegramApi(botToken, 'getFile', { file_id: fileId });
  const filePath =
    fileMeta.ok && fileMeta.result && typeof fileMeta.result === 'object'
      ? String((fileMeta.result as { file_path?: unknown }).file_path || '').trim()
      : '';

  if (!filePath) {
    return { error: 'NO_FILE_PATH' };
  }

  const fileRes = await fetch(`https://api.telegram.org/file/bot${botToken}/${filePath}`);
  if (!fileRes.ok) {
    console.warn('[ZahiAgent Telegram]', {
      method: 'downloadFile',
      status: fileRes.status,
      description: String(fileRes.statusText || 'File download failed').slice(0, 140),
    });
    return { error: 'DOWNLOAD_FAILED' };
  }

  const arrayBuffer = await fileRes.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);
  if (buffer.byteLength === 0) {
    return { error: 'EMPTY_FILE' };
  }
  if (buffer.byteLength > maxBytes) {
    return { error: 'SIZE_LIMIT' };
  }

  return { buffer, filePath };
}

async function downloadTelegramMediaAttachment(params: {
  botToken: string;
  fileId: string;
  declaredMimeType?: string | null;
  declaredFileSize?: number;
  fallbackFileName?: string;
}): Promise<{ attachment?: AgentImageAttachment; buffer?: Buffer; error?: string }> {
  const { botToken, fileId, declaredMimeType, declaredFileSize, fallbackFileName } = params;
  const isPdfDeclared =
    String(declaredMimeType || '').trim().toLowerCase() === 'application/pdf' ||
    String(fallbackFileName || '').trim().toLowerCase().endsWith('.pdf');
  const maxBytes = isPdfDeclared ? MAX_PDF_UPLOAD_BYTES : MAX_IMAGE_UPLOAD_BYTES;

  const dl = await downloadTelegramFileById({
    botToken,
    fileId,
    maxBytes,
    declaredFileSize,
  });

  if (dl.error === 'SIZE_LIMIT') {
    return {
      error: isPdfDeclared
        ? 'حجم ملف PDF يتجاوز الحد الأقصى المسموح (10MB).'
        : 'حجم الصورة يتجاوز الحد الأقصى المسموح (5MB).',
    };
  }
  if (dl.error || !dl.buffer || !dl.filePath) {
    return { error: 'تعذر تحميل الملف من خوادم تيليجرام. يرجى إعادة إرساله.' };
  }

  const candidateMime =
    isPdfDeclared
      ? 'application/pdf'
      : normalizeImageMimeType(declaredMimeType, dl.filePath) ||
        (declaredMimeType ? String(declaredMimeType).trim().toLowerCase() : 'image/jpeg');

  const baseName =
    fallbackFileName ||
    dl.filePath.split('/').pop() ||
    `telegram-${Date.now()}.${isPdfDeclared ? 'pdf' : 'jpg'}`;

  const validation = validateUploadedFileBuffer(dl.buffer, candidateMime, baseName);
  if (!validation.ok) {
    return { error: validation.error };
  }

  return {
    buffer: dl.buffer,
    attachment: {
      mimeType: validation.mimeType,
      base64Data: dl.buffer.toString('base64'),
      name: baseName,
    },
  };
}

async function transcribeTelegramAudio(params: {
  botToken: string;
  media: TelegramAudioMedia;
}): Promise<string | null> {
  const apiKey = String(process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    console.warn('[telegram/voice] GEMINI_API_KEY is not configured');
    return null;
  }

  const dl = await downloadTelegramFileById({
    botToken: params.botToken,
    fileId: params.media.file_id,
    maxBytes: MAX_AUDIO_BYTES,
    declaredFileSize: params.media.file_size,
  });

  if (dl.error || !dl.buffer || !dl.filePath) {
    return null;
  }

  const audioMime = normalizeAudioMimeType(params.media.mime_type, dl.filePath);
  const base64Audio = dl.buffer.toString('base64');
  const geminiModels: Array<{ model: string; timeoutMs: number }> = [
    { model: 'gemini-flash-lite-latest', timeoutMs: 12000 },
    { model: 'gemini-3.5-flash', timeoutMs: 12000 },
  ];

  for (const { model, timeoutMs } of geminiModels) {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(
        apiKey
      )}`;
      const controller = new AbortController();
      timeout = setTimeout(() => controller.abort(), timeoutMs);
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [
                {
                  inlineData: {
                    mimeType: audioMime,
                    data: base64Audio,
                  },
                },
                {
                  text: 'أنت مفرّغ صوتي دقيق باللغة العربية السعودية والإنجليزية لنظام مطاعم زاهي. اكتب الكلام المنطوق في هذا التسجيل الصوتي حرفياً بنص واضح وأرقام إنجليزية 0-9 فقط دون أي شرح إضافي. إذا كان التسجيل صامتاً أو ضجيجاً أو غير مفهوم تماماً أعد الكلمة EMPTY فقط.',
                },
              ],
            },
          ],
          generationConfig: {
            temperature: 0.1,
          },
        }),
      });
      clearTimeout(timeout);

      if (res.ok) {
        const json = await res.json().catch(() => null);
        const rawText = String(
          json?.candidates?.[0]?.content?.parts
            ?.map((p: { text?: string }) => p?.text || '')
            .join(' ') || ''
        )
          .replace(/\s+/g, ' ')
          .trim();

        if (!rawText || /^empty$/i.test(rawText) || rawText.length < 2) {
          return null;
        }
        return toEnglishDigits(rawText);
      }
    } catch (err) {
      if (timeout) clearTimeout(timeout);
      console.warn(`[telegram/voice] ${model} failed:`, err instanceof Error ? err.message : err);
    }
  }

  return null;
}

async function uploadTelegramImageBestEffort(
  supabaseAdmin: ReturnType<typeof getSupabaseAdmin>,
  buffer: Buffer,
  attachment: AgentImageAttachment
): Promise<string | null> {
  try {
    const ext =
      attachment.mimeType === 'application/pdf'
        ? 'pdf'
        : attachment.mimeType === 'image/png'
          ? 'png'
          : attachment.mimeType === 'image/webp'
            ? 'webp'
            : 'jpg';
    const rawName = String(attachment.name || `telegram.${ext}`)
      .replace(/[^a-zA-Z0-9._-]/g, '_')
      .slice(0, 60);
    const storagePath = `telegram-uploads/${Date.now()}-${Math.random()
      .toString(36)
      .slice(2, 8)}-${rawName}`;

    const { error: uploadError } = await supabaseAdmin.storage
      .from('invoices')
      .upload(storagePath, buffer, {
        contentType: attachment.mimeType,
        upsert: false,
      });

    if (uploadError) {
      return null;
    }

    const { data: publicUrlData } = supabaseAdmin.storage
      .from('invoices')
      .getPublicUrl(storagePath);

    return publicUrlData?.publicUrl || null;
  } catch {
    return null;
  }
}

async function handleLinkCommand(params: {
  supabaseAdmin: ReturnType<typeof getSupabaseAdmin>;
  chatId: number;
  telegramUsername?: string;
  code: string;
}): Promise<string> {
  const { supabaseAdmin, chatId, telegramUsername, code } = params;
  const cleanCode = toEnglishDigits(code).trim();

  if (!/^\d{6}$/.test(cleanCode)) {
    return 'صيغة كود الربط غير صحيحة. أرسل الأمر بهذا الشكل: /link 123456';
  }

  const { data: users, error } = await supabaseAdmin
    .from('app_users')
    .select('id, username, name_ar, role, permissions, telegram_link_code, telegram_link_expires_at')
    .eq('telegram_link_code', cleanCode)
    .limit(2);

  if (error || !users || users.length === 0) {
    return 'كود الربط غير صحيح أو منتهي الصلاحية. يرجى توليد كود جديد من لوحة تحكم زاهي (الملف الشخصي -> ربط Zahi agent).';
  }

  const matchedUser = users[0] as {
    id: string;
    username: string;
    name_ar?: string | null;
    role?: string | null;
    permissions?: string[] | null;
    telegram_link_code?: string | null;
    telegram_link_expires_at?: string | null;
  };

  if (!isTelegramCodeActive(matchedUser.telegram_link_code, matchedUser.telegram_link_expires_at)) {
    return 'انتهت صلاحية كود الربط (مدته 15 دقيقة). يرجى توليد كود جديد من لوحة تحكم زاهي.';
  }

  const roleUpper = String(matchedUser.role || '').trim().toUpperCase();
  const perms = Array.isArray(matchedUser.permissions) ? matchedUser.permissions : [];
  const hasBotAccess =
    roleUpper === 'ADMIN' || roleUpper === 'SUPERADMIN' || perms.includes('telegram_bot');

  if (!hasBotAccess) {
    return MSG_PERMISSION_DENIED;
  }

  // Detach any other account currently pointing to this chat_id so 1 chat = 1 employee
  await supabaseAdmin
    .from('app_users')
    .update({
      telegram_chat_id: null,
      telegram_username: null,
    })
    .eq('telegram_chat_id', String(chatId))
    .neq('id', matchedUser.id);

  const { error: updateErr } = await supabaseAdmin
    .from('app_users')
    .update({
      telegram_chat_id: String(chatId),
      telegram_username: telegramUsername ? telegramUsername.replace(/^@+/, '').trim() : null,
      telegram_link_code: null,
      telegram_link_expires_at: null,
    })
    .eq('id', matchedUser.id);

  if (updateErr) {
    return '⚠️ تعذر حفظ الربط في النظام حالياً. يرجى المحاولة مرة أخرى بعد قليل.';
  }

  const displayName = String(matchedUser.name_ar || matchedUser.username).trim();
  return `حياك الله يا ${displayName} 👋\nتم ربط حسابك في تيليجرام بنجاح مع Zahi agent، ومحادثاتك هنا متزامنة مباشرة مع الشات داخل لوحة التحكم.\nتقدر الآن تسأل عن المخزون والموردين والاستهلاك أو ترفع صور الفواتير وإيصالات التحويل أو ترسل رسالة صوتية مباشرة.`;
}

async function handleCallbackQuery(params: {
  supabaseAdmin: ReturnType<typeof getSupabaseAdmin>;
  botToken: string;
  callbackQuery: TelegramCallbackQuery;
  isN8nDelivery: boolean;
}): Promise<{ chatId: number | null; reply: string | null }> {
  const { supabaseAdmin, botToken, callbackQuery, isN8nDelivery } = params;
  const chatId = callbackQuery.message?.chat?.id ?? callbackQuery.from?.id ?? null;

  if (isZahiAgentReadOnly()) {
    if (!isN8nDelivery && botToken) {
      await callTelegramApi(botToken, 'answerCallbackQuery', {
        callback_query_id: callbackQuery.id,
        text: 'وضع القراءة والتحليل فقط (Read-Only) مفعّل حالياً.',
        show_alert: true,
      });
      if (chatId && callbackQuery.message?.message_id) {
        await callTelegramApi(botToken, 'editMessageReplyMarkup', {
          chat_id: chatId,
          message_id: callbackQuery.message.message_id,
          reply_markup: { inline_keyboard: [] },
        });
      }
    }
    return { chatId, reply: chatId ? ZAHI_AGENT_READ_ONLY_MESSAGE : null };
  }

  if (!isN8nDelivery && botToken) {
    await callTelegramApi(botToken, 'answerCallbackQuery', {
      callback_query_id: callbackQuery.id,
      text: 'جاري المعالجة...',
    });
  }

  if (!chatId) return { chatId: null, reply: null };

  const user = await getAgentUserByTelegramChatId(
    supabaseAdmin,
    chatId,
    callbackQuery.from?.username
  );
  if (!user || (!user.isAdmin && !user.permissions.includes('telegram_bot'))) {
    return { chatId, reply: MSG_PERMISSION_DENIED };
  }

  const rawData = String(callbackQuery.data || '').trim();
  const sepIdx = rawData.indexOf(':');
  if (sepIdx <= 0) {
    return { chatId, reply: MSG_AMBIGUOUS };
  }

  const decisionRaw = rawData.slice(0, sepIdx).trim().toLowerCase();
  const actionId = rawData.slice(sepIdx + 1).trim();
  if ((decisionRaw !== 'approve' && decisionRaw !== 'cancel') || !actionId) {
    return { chatId, reply: MSG_AMBIGUOUS };
  }

  const outcome = await handlePendingActionDecision({
    supabaseAdmin,
    actionId,
    decision: decisionRaw,
    executor: user,
    channel: 'telegram',
  });

  if (!isN8nDelivery && botToken && callbackQuery.message?.message_id) {
    await callTelegramApi(botToken, 'editMessageReplyMarkup', {
      chat_id: chatId,
      message_id: callbackQuery.message.message_id,
      reply_markup: { inline_keyboard: [] },
    });
  }

  return { chatId, reply: outcome.message || MSG_SERVER_ERROR };
}

export async function GET() {
  return NextResponse.json({
    ok: true,
    service: 'zahi-agent-telegram-webhook',
    configured: Boolean(getTelegramBotToken()),
  });
}

export async function POST(req: Request) {
  if (!isWebhookAuthorized(req)) {
    return NextResponse.json({ ok: false, error: 'Unauthorized webhook secret' }, { status: 401 });
  }

  const isN8nDelivery =
    String(req.headers.get('x-zahi-delivery') || '').trim().toLowerCase() === 'n8n';
  const botToken = getTelegramBotToken();

  if (!botToken && !isN8nDelivery) {
    return NextResponse.json(
      { ok: false, error: 'TELEGRAM_BOT_TOKEN is not configured' },
      { status: 503 }
    );
  }

  const deliverReply = async (
    chatId: number,
    rawText: string,
    options?: {
      inlineKeyboard?: TelegramInlineKeyboardButton[][];
      provider?: string;
    }
  ) => {
    const normalizedText = toEnglishDigits(String(rawText || '').trim()) || MSG_AMBIGUOUS;
    if (isN8nDelivery) {
      return NextResponse.json({
        ok: true,
        shouldReply: true,
        chatId: String(chatId),
        reply: stripRawMarkdownForPlainText(normalizedText),
        replyHtml: formatTelegramHtml(normalizedText),
        ...(options?.provider ? { provider: options.provider } : {}),
      });
    }
    await sendTelegramMessage(botToken, chatId, normalizedText, options?.inlineKeyboard);
    return NextResponse.json({ ok: true });
  };

  const ignoredResponse = () =>
    isN8nDelivery
      ? NextResponse.json({ ok: true, shouldReply: false, chatId: null, reply: '' })
      : NextResponse.json({ ok: true, ignored: true });

  let resolvedChatId: number | null = null;

  try {
    const update = (await req.json().catch(() => null)) as TelegramUpdate | null;
    if (!update || typeof update !== 'object') {
      return ignoredResponse();
    }

    resolvedChatId =
      update.message?.chat?.id ??
      update.edited_message?.chat?.id ??
      update.callback_query?.message?.chat?.id ??
      update.callback_query?.from?.id ??
      null;

    const supabaseAdmin = getSupabaseAdmin();

    if (update.callback_query) {
      const cbRes = await handleCallbackQuery({
        supabaseAdmin,
        botToken,
        callbackQuery: update.callback_query,
        isN8nDelivery,
      });
      if (cbRes.chatId !== null && cbRes.reply) {
        return await deliverReply(cbRes.chatId, cbRes.reply);
      }
      return ignoredResponse();
    }

    const message = update.message || update.edited_message;
    if (!message || !message.chat?.id) {
      return ignoredResponse();
    }

    const chatId = message.chat.id;
    resolvedChatId = chatId;
    // Immediately show "typing..." indicator in direct Telegram mode (skipped in n8n delivery mode)
    if (!isN8nDelivery && botToken) {
      void sendTelegramChatAction(botToken, chatId, 'typing');
    }
    const rawText = String(message.text || '').trim();
    const rawCaption = String(message.caption || '').trim();
    const normalizedCommandText = toEnglishDigits(rawText).trim();

    // Handle /link <6-digit-code> or /start <6-digit-code>
    const linkMatch = normalizedCommandText.match(/^\/(?:link|start)\s+(\d{6})$/i);
    if (linkMatch) {
      const linkReply = await handleLinkCommand({
        supabaseAdmin,
        chatId,
        telegramUsername: message.from?.username,
        code: linkMatch[1],
      });
      return await deliverReply(chatId, linkReply);
    }

    // Handle bare /start or /link help
    if (/^\/start$/i.test(normalizedCommandText)) {
      const existingUser = await getAgentUserByTelegramChatId(
        supabaseAdmin,
        chatId,
        message.from?.username
      );
      if (
        existingUser &&
        (existingUser.isAdmin || existingUser.permissions.includes('telegram_bot'))
      ) {
        return await deliverReply(
          chatId,
          `أهلاً بك يا ${existingUser.displayName} 👋\nحسابك مربوط حالياً بـ Zahi agent.\nتفضل بسؤالك نصياً أو صوتياً أو ارفع صورة فاتورة أو إيصال تحويل مباشرة.`
        );
      }
      return await deliverReply(
        chatId,
        'مرحباً بك في Zahi agent 👋\nلربط حسابك بالنظام:\n1. افتح لوحة تحكم زاهي -> الملف الشخصي -> ربط Zahi agent (تيليجرام).\n2. اضغط "توليد كود ربط سريع".\n3. أرسل هنا الأمر: /link متبوعاً بالكود المكون من 6 أرقام.'
      );
    }

    if (/^\/link$/i.test(normalizedCommandText)) {
      return await deliverReply(chatId, 'يرجى كتابة الكود بعد الأمر بهذا الشكل:\n/link 123456');
    }

    const user = await getAgentUserByTelegramChatId(
      supabaseAdmin,
      chatId,
      message.from?.username
    );
    if (!user) {
      return await deliverReply(
        chatId,
        'حساب تيليجرام هذا غير مربوط بأي موظف في زاهي.\nافتح ملفك الشخصي في لوحة تحكم زاهي، ولّد كود ربط سريع من قسم "ربط Zahi agent (تيليجرام)"، ثم أرسل هنا:\n/link الكود'
      );
    }

    if (!user.isAdmin && !user.permissions.includes('telegram_bot')) {
      return await deliverReply(chatId, MSG_PERMISSION_DENIED);
    }

    // Handle Telegram Voice / Audio messages via Gemini Speech Transcription
    let voiceTranscript = '';
    const audioMedia = message.voice || message.audio;
    if (audioMedia) {
      if (!botToken) {
        return await deliverReply(chatId, MSG_VOICE_FAILED);
      }
      if (!isN8nDelivery) {
        await sendTelegramChatAction(botToken, chatId, 'typing');
      }
      const transcribed = await transcribeTelegramAudio({
        botToken,
        media: audioMedia,
      });
      if (!transcribed) {
        return await deliverReply(chatId, MSG_VOICE_FAILED);
      }
      voiceTranscript = transcribed;
    }

    const images: AgentImageAttachment[] = [];
    let attachmentUrl: string | null = null;

    if (Array.isArray(message.photo) && message.photo.length > 0) {
      if (!botToken) {
        return await deliverReply(chatId, 'تعذر تحميل الصورة لأن TELEGRAM_BOT_TOKEN غير مضبوط.');
      }
      const bestPhoto = message.photo[message.photo.length - 1];
      const downloaded = await downloadTelegramMediaAttachment({
        botToken,
        fileId: bestPhoto.file_id,
        declaredFileSize: bestPhoto.file_size,
      });
      if (downloaded.error || !downloaded.attachment || !downloaded.buffer) {
        return await deliverReply(
          chatId,
          downloaded.error || 'تعذر قراءة الصورة المرفقة. يرجى إعادة إرسالها.'
        );
      }
      attachmentUrl = await uploadTelegramImageBestEffort(
        supabaseAdmin,
        downloaded.buffer,
        downloaded.attachment
      );
      if (attachmentUrl) {
        downloaded.attachment.url = attachmentUrl;
      }
      images.push(downloaded.attachment);
    } else if (message.document) {
      const docMime = String(message.document.mime_type || '').trim().toLowerCase();
      const docNameLower = String(message.document.file_name || '').trim().toLowerCase();
      const isDocPdf = docMime === 'application/pdf' || docNameLower.endsWith('.pdf');
      const isDocImage = docMime.startsWith('image/');
      if (docMime.startsWith('audio/')) {
        if (!botToken) {
          return await deliverReply(chatId, MSG_VOICE_FAILED);
        }
        if (!isN8nDelivery) {
          await sendTelegramChatAction(botToken, chatId, 'typing');
        }
        const transcribed = await transcribeTelegramAudio({
          botToken,
          media: message.document,
        });
        if (!transcribed) {
          return await deliverReply(chatId, MSG_VOICE_FAILED);
        }
        voiceTranscript = transcribed;
      } else if (!isDocImage && !isDocPdf) {
        return await deliverReply(
          chatId,
          'يدعم البوت حالياً الرسائل النصية والصوتية والصور (JPG / PNG / WEBP بحد أقصى 5MB) وملفات PDF (بحد أقصى 10MB).'
        );
      } else {
        if (!botToken) {
          return await deliverReply(chatId, 'تعذر تحميل الملف لأن TELEGRAM_BOT_TOKEN غير مضبوط.');
        }
        const downloaded = await downloadTelegramMediaAttachment({
          botToken,
          fileId: message.document.file_id,
          declaredMimeType: isDocPdf ? 'application/pdf' : docMime,
          declaredFileSize: message.document.file_size,
          fallbackFileName: message.document.file_name,
        });
        if (downloaded.error || !downloaded.attachment || !downloaded.buffer) {
          return await deliverReply(chatId, downloaded.error || 'تعذر قراءة الملف المرفق.');
        }
        attachmentUrl = await uploadTelegramImageBestEffort(
          supabaseAdmin,
          downloaded.buffer,
          downloaded.attachment
        );
        if (attachmentUrl) {
          downloaded.attachment.url = attachmentUrl;
        }
        images.push(downloaded.attachment);
      }
    }

    const effectivePrompt =
      [rawText, voiceTranscript, rawCaption].filter(Boolean).join('\n').trim() ||
      (images.length > 0 ? 'اقرأ البيانات الموجودة في هذه الصورة بالتفصيل' : '');

    if (!effectivePrompt && images.length === 0) {
      return await deliverReply(chatId, MSG_AMBIGUOUS);
    }

    if (!isN8nDelivery && botToken) {
      await sendTelegramChatAction(botToken, chatId, 'typing');
    }

    const turnResult = await runZahiAgentTurn({
      supabaseAdmin,
      user,
      prompt: effectivePrompt,
      channel: 'telegram',
      images,
      attachment:
        images[0]
          ? {
              base64: images[0].base64Data,
              mimeType: images[0].mimeType,
              name: images[0].name,
              url: attachmentUrl || undefined,
            }
          : null,
      attachmentUrl,
    });

    const inlineKeyboard: TelegramInlineKeyboardButton[][] | undefined =
      !isZahiAgentReadOnly() && turnResult.pendingAction
        ? [
            [
              {
                text: '✅ اعتماد وتنفيذ',
                callback_data: `approve:${turnResult.pendingAction.id}`,
              },
              {
                text: '❌ إلغاء',
                callback_data: `cancel:${turnResult.pendingAction.id}`,
              },
            ],
          ]
        : undefined;

    const finalTelegramReply = String(turnResult.reply || '').trim() || MSG_AMBIGUOUS;
    return await deliverReply(chatId, finalTelegramReply, {
      inlineKeyboard,
      provider: turnResult.provider,
    });
  } catch (err) {
    console.error('[api/zahi-agent/telegram] webhook error:', err);
    if (resolvedChatId !== null) {
      try {
        return await deliverReply(resolvedChatId, MSG_SERVER_ERROR);
      } catch (notifyErr) {
        console.error('[api/zahi-agent/telegram] fallback sendMessage failed:', notifyErr);
      }
    }
    return ignoredResponse();
  }
}
