"use client";

import React, { useEffect, useState } from "react";
import {
  Send,
  Copy,
  Check,
  KeyRound,
  Save,
  Trash2,
  Loader2,
  AlertCircle,
  CheckCircle2,
} from "lucide-react";
import {
  TelegramUserLinkFields,
  formatTelegramChatIdDisplay,
  isTelegramCodeActive,
  normalizeTelegramFields,
  sanitizeTelegramChatIdInput,
} from "@/lib/telegramLinking";

export interface TelegramLinkTarget {
  id?: string;
  username?: string;
  telegram_chat_id?: string | number | null;
  telegram_username?: string | null;
  telegram_link_code?: string | null;
  telegram_link_expires_at?: string | null;
}

interface TelegramLinkSectionProps {
  target: TelegramLinkTarget;
  mode: "admin" | "self";
  title: string;
  subtitle?: string;
  onUpdated: (updated: TelegramUserLinkFields) => void;
  onNotify?: (message: string) => void;
}

export function TelegramStatusBadge({
  chatId,
  telegramUsername,
  compact = false,
}: {
  chatId?: string | number | null;
  telegramUsername?: string | null;
  compact?: boolean;
}) {
  const cleanChatId = formatTelegramChatIdDisplay(chatId);
  const cleanUsername =
    typeof telegramUsername === "string"
      ? telegramUsername.trim().replace(/^@+/, "")
      : "";

  if (cleanChatId) {
    return (
      <span
        className={`inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 border border-emerald-400/35 text-emerald-200 font-bold ${
          compact ? "px-2 py-0.5 text-[10px]" : "px-2.5 py-1 text-[11px]"
        }`}
      >
        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
        <span>مربوط بتيليجرام</span>
        <span className="font-mono text-emerald-100/95" dir="ltr" lang="en">
          ({cleanChatId}
          {cleanUsername ? ` • @${cleanUsername}` : ""})
        </span>
      </span>
    );
  }

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] border border-white/15 text-slate-300 font-semibold ${
        compact ? "px-2 py-0.5 text-[10px]" : "px-2.5 py-1 text-[11px]"
      }`}
    >
      <span className="w-1.5 h-1.5 rounded-full bg-slate-400/70 shrink-0" />
      <span>غير مربوط</span>
    </span>
  );
}

export default function TelegramLinkSection({
  target,
  mode,
  title,
  subtitle,
  onUpdated,
  onNotify,
}: TelegramLinkSectionProps) {
  const normalizedTarget = normalizeTelegramFields(target as Record<string, unknown>);
  const [chatIdInput, setChatIdInput] = useState<string>(
    normalizedTarget.telegram_chat_id || ""
  );
  const [busyAction, setBusyAction] = useState<
    "generate_code" | "save_chat_id" | "unlink" | null
  >(null);
  const [copied, setCopied] = useState(false);
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [inlineSuccess, setInlineSuccess] = useState<string | null>(null);

  useEffect(() => {
    setChatIdInput(formatTelegramChatIdDisplay(target.telegram_chat_id));
    setInlineError(null);
  }, [target.id, target.username, target.telegram_chat_id]);

  const activeCode = isTelegramCodeActive(
    normalizedTarget.telegram_link_code,
    normalizedTarget.telegram_link_expires_at
  )
    ? normalizedTarget.telegram_link_code
    : null;

  const hasExpiredCode =
    Boolean(normalizedTarget.telegram_link_code) &&
    !activeCode &&
    !normalizedTarget.telegram_chat_id;

  const isLinked = Boolean(normalizedTarget.telegram_chat_id);
  const canUnlink = isLinked || Boolean(normalizedTarget.telegram_link_code);

  const runAction = async (action: "generate_code" | "save_chat_id" | "unlink") => {
    if (busyAction) return;
    setInlineError(null);
    setInlineSuccess(null);

    const cleanedChatId = sanitizeTelegramChatIdInput(chatIdInput);
    if (action === "save_chat_id" && (!cleanedChatId || !/^-?\d+$/.test(cleanedChatId))) {
      setInlineError(
        "يرجى إدخال معرّف Telegram Chat ID رقمي صحيح باستخدام الأرقام الإنجليزية (0-9)"
      );
      return;
    }

    setBusyAction(action);
    try {
      const payload: Record<string, unknown> = { action };
      if (mode === "admin") {
        if (target.id) payload.targetUserId = target.id;
        else if (target.username) payload.targetUsername = target.username;
      }
      if (action === "save_chat_id") {
        payload.telegram_chat_id = cleanedChatId;
      }

      const res = await fetch("/api/users/telegram", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));

      if (!res.ok || !json?.success) {
        throw new Error(json?.error || "تعذر تنفيذ عملية ربط تيليجرام");
      }

      const nextFields = normalizeTelegramFields(json.user);
      onUpdated(nextFields);

      if (action === "save_chat_id") {
        setChatIdInput(nextFields.telegram_chat_id || "");
      } else if (action === "unlink") {
        setChatIdInput("");
      }

      const successText =
        action === "generate_code"
          ? "تم توليد كود الربط السريع بنجاح (صالح لمدة 15 دقيقة)."
          : action === "save_chat_id"
            ? "تم حفظ وربط معرّف تيليجرام (Chat ID) بنجاح."
            : "تم إلغاء ربط حساب تيليجرام بنجاح.";

      setInlineSuccess(successText);
      onNotify?.(successText);
    } catch (err: unknown) {
      setInlineError(
        err instanceof Error ? err.message : "حدث خطأ غير متوقع أثناء التحديث"
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleCopyCommand = async () => {
    if (!activeCode) return;
    const cmd = `/link ${activeCode}`;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(cmd);
      } else {
        const ta = document.createElement("textarea");
        ta.value = cmd;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setInlineError("تعذر نسخ الأمر تلقائياً — يمكنك تحديده ونسخه يدوياً");
    }
  };

  const generateButtonLabel =
    mode === "admin"
      ? "توليد كود ربط سريع (6 أرقام)"
      : "توليد كود ربط سريع";

  return (
    <div
      className="rounded-2xl bg-white/[0.04] backdrop-blur-xl border border-white/15 p-4 sm:p-5 space-y-4 shadow-inner"
      dir="rtl"
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-sky-500/15 border border-sky-400/30 flex items-center justify-center text-sky-300 shrink-0 mt-0.5">
            <Send size={16} />
          </div>
          <div>
            <h4 className="text-xs sm:text-sm font-extrabold text-white">
              {title}
            </h4>
            <p className="text-[11px] text-white/60 font-medium mt-0.5">
              {subtitle ||
                "ربط فوري ببوت تيليجرام عبر كود مؤقت (15 دقيقة) أو إدخال معرّف Chat ID مباشرة بدون كلمات مرور."}
            </p>
          </div>
        </div>

        <TelegramStatusBadge
          chatId={normalizedTarget.telegram_chat_id}
          telegramUsername={normalizedTarget.telegram_username}
        />
      </div>

      {/* Inline Feedback */}
      {inlineError && (
        <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-rose-500/15 border border-rose-400/35 text-rose-200 text-xs font-bold">
          <AlertCircle size={15} className="text-rose-300 shrink-0" />
          <span>{inlineError}</span>
        </div>
      )}
      {inlineSuccess && (
        <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-emerald-500/15 border border-emerald-400/35 text-emerald-100 text-xs font-bold">
          <CheckCircle2 size={15} className="text-emerald-300 shrink-0" />
          <span>{inlineSuccess}</span>
        </div>
      )}

      {/* Direct Chat ID Input + Quick Actions */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-end">
        <div className="lg:col-span-7 space-y-1.5">
          <label className="text-[11px] font-bold text-white/80 flex items-center justify-between">
            <span>معرّف تيليجرام المباشر (Telegram Chat ID)</span>
            <span className="text-[10px] font-mono text-white/50" dir="ltr" lang="en">
              0-9
            </span>
          </label>
          <div className="flex items-center gap-2">
            <input
              type="text"
              inputMode="numeric"
              dir="ltr"
              lang="en"
              value={chatIdInput}
              onChange={(e) => {
                setChatIdInput(sanitizeTelegramChatIdInput(e.target.value));
                if (inlineError) setInlineError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void runAction("save_chat_id");
                }
              }}
              placeholder="مثال: 6543219870"
              className="flex-1 min-w-0 bg-white/10 backdrop-blur-md border border-white/20 rounded-xl px-3.5 py-2 text-xs sm:text-sm text-white font-mono placeholder:text-white/35 focus:outline-none focus:ring-2 focus:ring-sky-400/40 focus:border-sky-400/50 transition-all"
            />
            <button
              type="button"
              onClick={() => void runAction("save_chat_id")}
              disabled={busyAction !== null}
              className="px-3.5 py-2 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/35 text-emerald-100 text-xs font-extrabold transition-all flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-50"
            >
              {busyAction === "save_chat_id" ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Save size={14} />
              )}
              <span>حفظ</span>
            </button>
          </div>
        </div>

        <div className="lg:col-span-5 flex flex-wrap items-center gap-2 lg:justify-end">
          <button
            type="button"
            onClick={() => void runAction("generate_code")}
            disabled={busyAction !== null}
            className="flex-1 sm:flex-none px-3.5 py-2 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/40 text-sky-100 text-xs font-extrabold transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {busyAction === "generate_code" ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <KeyRound size={14} />
            )}
            <span>{generateButtonLabel}</span>
          </button>

          <button
            type="button"
            onClick={() => void runAction("unlink")}
            disabled={busyAction !== null || !canUnlink}
            title={!canUnlink ? "لا يوجد ربط نشط حالياً لإلغائه" : "إلغاء ربط حساب تيليجرام"}
            className="px-3.5 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/35 text-rose-200 text-xs font-extrabold transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            {busyAction === "unlink" ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <Trash2 size={14} />
            )}
            <span>إلغاء ربط تيليجرام</span>
          </button>
        </div>
      </div>

      {/* Active 6-digit Link Command Box */}
      {activeCode && (
        <div className="rounded-xl bg-sky-500/10 border border-sky-400/30 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="text-[11px] font-bold text-sky-200">
              أرسل هذا الأمر إلى بوت تيليجرام لإتمام الربط تلقائياً (صالح لمدة 15 دقيقة):
            </div>
            <div
              className="text-sm sm:text-base font-mono font-black text-white tracking-wide"
              dir="ltr"
              lang="en"
            >
              /link {activeCode}
            </div>
          </div>

          <button
            type="button"
            onClick={() => void handleCopyCommand()}
            className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 text-white text-xs font-extrabold transition-all flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            {copied ? (
              <>
                <Check size={14} className="text-emerald-300" />
                <span className="text-emerald-200">تم النسخ</span>
              </>
            ) : (
              <>
                <Copy size={14} />
                <span>نسخ الأمر</span>
              </>
            )}
          </button>
        </div>
      )}

      {hasExpiredCode && (
        <div className="text-[11px] text-white/55 font-medium">
          انتهت صلاحية كود الربط السابق — اضغط &quot;{generateButtonLabel}&quot; لإنشاء كود جديد.
        </div>
      )}
    </div>
  );
}
