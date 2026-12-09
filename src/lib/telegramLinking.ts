export interface TelegramUserLinkFields {
  telegram_chat_id: string | null;
  telegram_username: string | null;
  telegram_link_code: string | null;
  telegram_link_expires_at: string | null;
}

export function toEnglishDigits(value: string): string {
  return value
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

export function sanitizeTelegramChatIdInput(raw: unknown): string {
  const ascii = toEnglishDigits(String(raw ?? '')).replace(/\s+/g, '');
  return ascii.replace(/[^\d-]/g, '').replace(/(?!^)-/g, '');
}

export function formatTelegramChatIdDisplay(chatId: string | number | null | undefined): string {
  if (chatId === null || chatId === undefined) return '';
  return toEnglishDigits(String(chatId)).trim();
}

export function normalizeTelegramFields(
  row: Record<string, unknown> | null | undefined
): TelegramUserLinkFields {
  const rawChatId = row?.telegram_chat_id;
  const formattedChatId =
    rawChatId !== null && rawChatId !== undefined && String(rawChatId).trim() !== ''
      ? formatTelegramChatIdDisplay(String(rawChatId))
      : null;

  const rawUsername =
    typeof row?.telegram_username === 'string'
      ? row.telegram_username.trim().replace(/^@+/, '')
      : '';

  const rawCode =
    row?.telegram_link_code !== null &&
    row?.telegram_link_code !== undefined &&
    String(row.telegram_link_code).trim() !== ''
      ? toEnglishDigits(String(row.telegram_link_code)).trim()
      : null;

  const rawExpires =
    typeof row?.telegram_link_expires_at === 'string' && row.telegram_link_expires_at.trim() !== ''
      ? row.telegram_link_expires_at.trim()
      : null;

  return {
    telegram_chat_id: formattedChatId,
    telegram_username: rawUsername || null,
    telegram_link_code: rawCode,
    telegram_link_expires_at: rawExpires,
  };
}

export function isTelegramCodeActive(
  code: string | null | undefined,
  expiresAt: string | null | undefined
): boolean {
  if (!code || !String(code).trim()) return false;
  if (!expiresAt) return true;
  const ts = Date.parse(expiresAt);
  return Number.isFinite(ts) ? ts > Date.now() : true;
}

export function isMissingColumnSupabaseError(
  err: { code?: string | null; message?: string | null } | null | undefined
): boolean {
  if (!err) return false;
  const code = String(err.code || '').trim();
  const msg = String(err.message || '');
  return (
    code === '42703' ||
    code === 'PGRST204' ||
    /column .* does not exist/i.test(msg) ||
    /could not find the .* column/i.test(msg)
  );
}
