"use client";

import React, { useState, type CSSProperties } from "react";
import {
  X,
  Bot,
  Sparkles,
  Activity,
  MessageSquare,
  CheckCircle2,
  Clock,
  ShieldCheck,
} from "lucide-react";
import { toEnglishDigits } from "@/lib/telegramLinking";
import { formatRiyadhDateTimeEn } from "@/components/common/UserAuditLogModal";
import type { Office360ZahiAgentSummary } from "@/lib/office360";

const englishNumericStyle: CSSProperties = {
  fontFamily:
    'var(--font-inter), system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif',
  fontFeatureSettings: '"locl" 0, "lnum" 1, "tnum" 1',
  fontVariantNumeric: "lining-nums tabular-nums",
  direction: "ltr",
};

const AUTONOMY_META: Record<
  Office360ZahiAgentSummary["autonomy_level"],
  { label: string; desc: string; badgeClass: string }
> = {
  copilot: {
    label: "وضع مساعد (Copilot)",
    desc: "يقترح الإجراءات وينتظر اعتمادك قبل أي تنفيذ",
    badgeClass: "bg-sky-500/15 border-sky-400/35 text-sky-200",
  },
  semi_auto: {
    label: "وضع شبه مستقل (Semi-Auto)",
    desc: "ينفذ العمليات البسيطة تلقائياً ضمن الحدود المعتمدة ويطلب موافقة للأعلى",
    badgeClass: "bg-teal-500/15 border-teal-400/40 text-teal-200",
  },
  full_auto: {
    label: "وضع مستقل بالكامل (Full-Auto)",
    desc: "ينفذ القرارات التشغيلية المعتمدة مباشرة على مدار الساعة",
    badgeClass: "bg-emerald-500/15 border-emerald-400/40 text-emerald-200",
  },
};

export function ZahiAgentOfficeDrawer({
  zahiAgent,
  onOpenChat,
  onClose,
}: {
  zahiAgent: Office360ZahiAgentSummary;
  onOpenChat: () => void;
  onClose: () => void;
}) {
  const [logoFailed, setLogoFailed] = useState(false);
  const isReadOnly = zahiAgent.read_only !== false;
  const modeMeta = isReadOnly
    ? {
        label: "وضع القراءة والتحليل فقط (Read-Only)",
        desc: "يقرأ البيانات الحية ويقدم التحليلات والتوصيات فقط دون تنفيذ أي تعديلات تلقائية",
        badgeClass: "bg-amber-500/15 border-amber-400/40 text-amber-200",
      }
    : AUTONOMY_META[zahiAgent.autonomy_level] || AUTONOMY_META.semi_auto;

  return (
    <div
      className="fixed inset-0 z-[135] flex justify-end bg-black/70 backdrop-blur-sm"
      dir="rtl"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside className="w-full max-w-xl h-full flex flex-col bg-[#05151d]/95 backdrop-blur-2xl border-r border-teal-400/30 shadow-[0_0_64px_rgba(20,184,166,0.22)] text-white overflow-hidden">
        {/* Futuristic AI Office Header */}
        <div className="p-5 sm:p-6 border-b border-teal-400/20 bg-gradient-to-l from-teal-500/15 via-cyan-500/10 to-transparent flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3.5">
            <div className="relative w-14 h-14 rounded-2xl bg-[#041b22] border-2 border-teal-400/60 shadow-[0_0_24px_rgba(20,184,166,0.45)] flex items-center justify-center overflow-hidden shrink-0">
              {!logoFailed ? (
                <img
                  src="/office-360/zahi-logo.png"
                  alt="Zahi agent"
                  onError={() => setLogoFailed(true)}
                  className="w-11 h-11 object-contain"
                />
              ) : (
                <Bot size={26} className="text-teal-300" />
              )}
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-lg font-extrabold text-white" dir="ltr">
                  Zahi agent
                </h3>
                <span
                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-teal-500/20 border border-teal-400/45 text-teal-200 text-[11px] font-extrabold"
                  dir="ltr"
                  style={englishNumericStyle}
                >
                  <span className="w-2 h-2 rounded-full bg-teal-300 animate-pulse" />
                  نشط 24/7
                </span>
              </div>
              <p className="text-xs text-slate-300 mt-0.5">
                مراقبة العمليات والتنفيذ الذكي الموحد (الموقع + تيليجرام)
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="p-2 rounded-xl text-white/65 hover:text-white hover:bg-white/10 cursor-pointer"
          >
            <X size={20} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-6">
          {/* Open Live Chat CTA */}
          <button
            type="button"
            onClick={onOpenChat}
            className="w-full py-3.5 px-5 rounded-2xl bg-gradient-to-r from-teal-600 via-cyan-600 to-emerald-600 hover:from-teal-500 hover:to-emerald-500 border border-teal-300/45 text-sm font-extrabold text-white shadow-[0_0_26px_rgba(20,184,166,0.35)] flex items-center justify-center gap-2.5 cursor-pointer transition-all"
          >
            <MessageSquare size={18} />
            <span>فتح محادثة الوكيل الذكي</span>
            <Sparkles size={15} />
          </button>

          {/* Autonomy Mode & Executed Actions KPIs */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="rounded-2xl bg-white/[0.04] border border-white/15 p-4 space-y-2">
              <div className="text-[11px] text-slate-400 font-bold flex items-center gap-1.5">
                <ShieldCheck size={13} className="text-teal-300" />
                <span>مستوى استقلالية الوكيل</span>
              </div>
              <span
                className={`inline-flex items-center px-2.5 py-1 rounded-xl border text-xs font-extrabold ${modeMeta.badgeClass}`}
              >
                {modeMeta.label}
              </span>
              <p className="text-[11px] text-slate-400 leading-relaxed">{modeMeta.desc}</p>
            </div>

            <div className="rounded-2xl bg-white/[0.04] border border-white/15 p-4 flex flex-col justify-between space-y-2">
              <div className="text-[11px] text-slate-400 font-bold flex items-center gap-1.5">
                <Activity size={13} className="text-cyan-300" />
                <span>العمليات المنفذة عبر الوكيل</span>
              </div>
              <div
                className="text-3xl font-mono font-black text-teal-200"
                dir="ltr"
                style={englishNumericStyle}
              >
                {toEnglishDigits(Number(zahiAgent.executedCount).toLocaleString("en-US"))}
              </div>
              <div className="text-[11px] text-slate-400">
                الحد التلقائي:{" "}
                <span className="font-mono text-slate-200 font-bold" dir="ltr" style={englishNumericStyle}>
                  {toEnglishDigits(String(zahiAgent.auto_approve_max_amount))} SAR /{" "}
                  {toEnglishDigits(String(zahiAgent.auto_approve_max_qty))} units
                </span>
              </div>
            </div>
          </div>

          {/* Latest 5 Executed Actions */}
          <div className="space-y-3">
            <h4 className="text-sm font-extrabold text-white flex items-center gap-2">
              <Sparkles size={15} className="text-teal-300" />
              <span>آخر 5 عمليات ونشاطات منفذة</span>
            </h4>

            {zahiAgent.recentActions.length === 0 ? (
              <div className="rounded-2xl bg-white/[0.03] border border-white/10 p-6 text-center text-xs text-slate-400">
                لا توجد عمليات منفذة مسجلة للوكيل حتى الآن.
              </div>
            ) : (
              <div className="space-y-2.5">
                {zahiAgent.recentActions.slice(0, 5).map((act) => (
                  <div
                    key={act.id}
                    className="rounded-2xl bg-white/[0.04] border border-teal-400/20 p-3.5 space-y-1.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="text-xs font-extrabold text-white leading-relaxed">
                        {toEnglishDigits(act.summary_ar)}
                      </div>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/35 text-emerald-200 text-[10px] font-bold shrink-0">
                        <CheckCircle2 size={10} />
                        منفذ
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-slate-400">
                      <span>بواسطة: {act.executor_name}</span>
                      <span
                        className="font-mono text-slate-300 flex items-center gap-1"
                        dir="ltr"
                        style={englishNumericStyle}
                      >
                        <Clock size={10} />
                        {formatRiyadhDateTimeEn(act.created_at) || "—"}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
}
