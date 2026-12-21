"use client";

import { useState, useEffect, useCallback } from 'react';
import { motion } from 'framer-motion';
import { Eye, Zap, Bot, CheckCircle2, AlertCircle, Loader2, Save, Activity } from 'lucide-react';
import { useLanguage } from '@/components/common/LanguageContext';
import { toEnglishDigits } from '@/lib/telegramLinking';
import {
  type AutonomyLevel,
  type PendingActionRecord,
  describePendingAction,
  formatEnglishDateTimeCompact,
  getActionStatusBadgeMeta,
  normalizeAutonomyLevel,
} from '@/lib/zahiAgentTypes';

export default function AIAutonomyControl() {
  const { t } = useLanguage();
  const [level, setLevel] = useState<AutonomyLevel>('semi_auto');
  const [maxAmountInput, setMaxAmountInput] = useState<string>('1000');
  const [maxQtyInput, setMaxQtyInput] = useState<string>('50');
  const [latestAction, setLatestAction] = useState<PendingActionRecord | null>(null);
  const [isReadOnlyMode, setIsReadOnlyMode] = useState<boolean>(true);

  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [statusNotice, setStatusNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const autonomyConfig: Record<
    AutonomyLevel,
    { label: string; desc: string; icon: typeof Eye }
  > = {
    copilot: {
      label: t('dashboard.copilotLabel'),
      desc: t('dashboard.copilotDesc'),
      icon: Eye,
    },
    semi_auto: {
      label: t('dashboard.semiAutoLabel'),
      desc: t('dashboard.semiAutoDesc'),
      icon: Zap,
    },
    full_auto: {
      label: t('dashboard.fullAutoLabel'),
      desc: t('dashboard.fullAutoDesc'),
      icon: Bot,
    },
  };

  const fetchSettingsAndTicker = useCallback(async (silent = false) => {
    try {
      const res = await fetch('/api/zahi-agent/settings', { cache: 'no-store' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) return;

      if (typeof json.readOnly === 'boolean') {
        setIsReadOnlyMode(json.readOnly);
      }
      if (json.settings) {
        setLevel(normalizeAutonomyLevel(json.settings.autonomy_level));
        setMaxAmountInput(toEnglishDigits(String(json.settings.auto_approve_max_amount ?? 1000)));
        setMaxQtyInput(toEnglishDigits(String(json.settings.auto_approve_max_qty ?? 50)));
      }
      setLatestAction(json.latestAction ?? null);
    } catch {
      if (!silent) {
        setStatusNotice({ type: 'error', text: 'تعذر مزامنة إعدادات الوكيل' });
      }
    } finally {
      if (!silent) setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchSettingsAndTicker(false);

    const intervalId = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        void fetchSettingsAndTicker(true);
      }
    }, 8000);

    const handleExternalUpdate = () => {
      void fetchSettingsAndTicker(true);
    };
    window.addEventListener('zahi-agent-activity-updated', handleExternalUpdate);

    return () => {
      clearInterval(intervalId);
      window.removeEventListener('zahi-agent-activity-updated', handleExternalUpdate);
    };
  }, [fetchSettingsAndTicker]);

  const showTimedNotice = (type: 'success' | 'error', text: string) => {
    setStatusNotice({ type, text });
    setTimeout(() => {
      setStatusNotice((prev) => (prev?.text === text ? null : prev));
    }, 3000);
  };

  const persistSettings = async (payload: {
    autonomy_level?: AutonomyLevel;
    auto_approve_max_amount?: number;
    auto_approve_max_qty?: number;
  }) => {
    if (isSaving) return;
    setIsSaving(true);
    const prevLevel = level;
    if (payload.autonomy_level) {
      setLevel(payload.autonomy_level);
    }

    try {
      const res = await fetch('/api/zahi-agent/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || 'تعذر حفظ مستوى التحكم');
      }

      if (typeof json.readOnly === 'boolean') {
        setIsReadOnlyMode(json.readOnly);
      }
      if (json.settings) {
        setLevel(normalizeAutonomyLevel(json.settings.autonomy_level));
        setMaxAmountInput(toEnglishDigits(String(json.settings.auto_approve_max_amount ?? 1000)));
        setMaxQtyInput(toEnglishDigits(String(json.settings.auto_approve_max_qty ?? 50)));
      }
      if (json.latestAction !== undefined) {
        setLatestAction(json.latestAction ?? null);
      }
      showTimedNotice('success', 'تم الحفظ والمزامنة مع Zahi Agent');
    } catch (err: unknown) {
      setLevel(prevLevel);
      showTimedNotice('error', err instanceof Error ? err.message : 'فشل حفظ الإعدادات');
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveThresholds = () => {
    const cleanAmount = Number(toEnglishDigits(maxAmountInput).replace(/[^0-9.]/g, '') || '0');
    const cleanQty = Math.round(Number(toEnglishDigits(maxQtyInput).replace(/[^0-9]/g, '') || '0'));
    void persistSettings({
      autonomy_level: 'semi_auto',
      auto_approve_max_amount: Number.isFinite(cleanAmount) ? cleanAmount : 1000,
      auto_approve_max_qty: Number.isFinite(cleanQty) ? cleanQty : 50,
    });
  };

  const currentConfig = autonomyConfig[level];
  const latestStatusMeta = latestAction ? getActionStatusBadgeMeta(latestAction.status) : null;

  return (
    <div
      className="bg-white/[0.06] backdrop-blur-[2px] backdrop-saturate-[1.1] border border-white/[0.24] shadow-[0_6px_20px_rgba(0,0,0,0.10),inset_0_1px_0_rgba(255,255,255,0.20)] rounded-2xl text-white p-5 md:p-7 space-y-4"
      dir="rtl"
    >
      <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h2 className="text-xl md:text-2xl font-extrabold text-white flex items-center gap-2 drop-shadow-sm">
              <span className="text-xl">🧠</span> {t('dashboard.autonomyHeading')}
            </h2>
            {isLoading && <Loader2 className="w-4 h-4 animate-spin text-white/60" />}
            {isSaving && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-sky-500/15 border border-sky-400/30 text-[11px] font-bold text-sky-200">
                <Loader2 className="w-3 h-3 animate-spin" />
                <span>جاري الحفظ...</span>
              </span>
            )}
            {statusNotice && !isSaving && (
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[11px] font-bold ${
                  statusNotice.type === 'success'
                    ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-200'
                    : 'bg-rose-500/15 border-rose-400/35 text-rose-200'
                }`}
              >
                {statusNotice.type === 'success' ? (
                  <CheckCircle2 className="w-3 h-3 text-emerald-300" />
                ) : (
                  <AlertCircle className="w-3 h-3 text-rose-300" />
                )}
                <span>{statusNotice.text}</span>
              </span>
            )}
          </div>
          <p className="font-semibold text-slate-100 text-sm drop-shadow-sm">
            {isReadOnlyMode
              ? 'الوضع الحالي: وضع القراءة والتحليل فقط (Read-Only) — تنفيذ الإجراءات معطّل مؤقتاً.'
              : `${t('dashboard.currentMode')} ${currentConfig.desc}`}
          </p>
        </div>

        {/* Animated Segmented Control Capsule or Read-Only Lock Pill */}
        {isReadOnlyMode ? (
          <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-amber-500/15 border border-amber-400/40 text-amber-200 text-xs md:text-sm font-extrabold">
            <Eye className="w-4 h-4 text-amber-300" />
            <span>وضع القراءة والتحليل فقط (Read-Only)</span>
          </div>
        ) : (
        <div className="bg-white/[0.05] border border-white/[0.20] rounded-full p-1.5 flex relative flex-wrap sm:flex-nowrap gap-1">
          {(Object.keys(autonomyConfig) as AutonomyLevel[]).map((key) => {
            const isActive = level === key;
            const Icon = autonomyConfig[key].icon;

            return (
              <button
                key={key}
                type="button"
                disabled={isSaving}
                onClick={() => void persistSettings({ autonomy_level: key })}
                aria-pressed={isActive}
                className={`relative z-10 flex items-center justify-center gap-2 px-4 py-2 text-xs md:text-sm font-bold rounded-full transition-colors duration-200 cursor-pointer disabled:opacity-70 ${
                  isActive ? 'text-white font-extrabold' : 'text-white/80 hover:text-white hover:bg-white/10'
                }`}
              >
                {isActive && (
                  <motion.div
                    layoutId="activeAutonomyTab"
                    className="absolute inset-0 bg-white/20 border border-white/30 rounded-full -z-10 shadow-sm"
                    transition={{ type: 'spring', stiffness: 300, damping: 25 }}
                  />
                )}
                <div className="relative flex items-center gap-1.5">
                  <Icon className={`w-4 h-4 ${isActive ? 'text-white' : 'text-white/65'}`} />
                  {isActive && (
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-300 shrink-0" />
                  )}
                </div>
                <span>{autonomyConfig[key].label}</span>
              </button>
            );
          })}
        </div>
        )}
      </div>

      {/* Inline Semi-Auto Threshold Control */}
      {!isReadOnlyMode && level === 'semi_auto' && (
        <div className="rounded-xl bg-white/[0.04] border border-white/15 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-2 text-white/90 font-bold">
            <span>الحد التلقائي:</span>
            <div className="inline-flex items-center gap-1.5">
              <input
                type="text"
                inputMode="decimal"
                dir="ltr"
                lang="en"
                value={maxAmountInput}
                onChange={(e) =>
                  setMaxAmountInput(toEnglishDigits(e.target.value).replace(/[^0-9.]/g, ''))
                }
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleSaveThresholds();
                  }
                }}
                aria-label="الحد التلقائي بالريال"
                className="w-20 bg-white/10 border border-white/25 rounded-lg px-2 py-1 text-center font-mono font-bold text-white text-xs focus:outline-none focus:border-teal-400"
              />
              <span className="text-white/75">ر.س</span>
            </div>
            <span className="text-white/40">/</span>
            <div className="inline-flex items-center gap-1.5">
              <input
                type="text"
                inputMode="numeric"
                dir="ltr"
                lang="en"
                value={maxQtyInput}
                onChange={(e) =>
                  setMaxQtyInput(toEnglishDigits(e.target.value).replace(/[^0-9]/g, ''))
                }
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleSaveThresholds();
                  }
                }}
                aria-label="الحد التلقائي بالوحدة"
                className="w-16 bg-white/10 border border-white/25 rounded-lg px-2 py-1 text-center font-mono font-bold text-white text-xs focus:outline-none focus:border-teal-400"
              />
              <span className="text-white/75">وحدة</span>
            </div>
          </div>

          <button
            type="button"
            disabled={isSaving}
            onClick={handleSaveThresholds}
            className="px-3 py-1.5 rounded-lg bg-teal-500/20 hover:bg-teal-500/30 border border-teal-400/35 text-teal-100 text-xs font-extrabold transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {isSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            <span>حفظ الحد</span>
          </button>
        </div>
      )}

      {/* Live Compact "آخر نشاط للوكيل" Ticker */}
      <div className="rounded-xl bg-black/25 border border-white/10 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5 text-xs">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <span className="inline-flex items-center gap-1.5 text-teal-200 font-extrabold shrink-0">
            <Activity className="w-3.5 h-3.5 text-teal-300" />
            <span>آخر نشاط للوكيل:</span>
          </span>
          {latestAction ? (
            <span className="text-white/90 font-semibold truncate">
              {describePendingAction(latestAction)}
              {latestAction.executor_name ? (
                <span className="text-white/55 font-normal"> — بواسطة {latestAction.executor_name}</span>
              ) : null}
            </span>
          ) : (
            <span className="text-white/55 font-medium">
              لا توجد عمليات مسجلة للوكيل حتى الآن.
            </span>
          )}
        </div>

        {latestAction && latestStatusMeta && (
          <div className="flex items-center gap-2 shrink-0">
            <span
              className="text-[11px] font-mono text-white/55"
              dir="ltr"
              lang="en"
            >
              {formatEnglishDateTimeCompact(latestAction.created_at)}
            </span>
            <span
              className={`px-2.5 py-0.5 rounded-full border text-[10px] font-extrabold ${latestStatusMeta.classes}`}
            >
              {latestStatusMeta.label}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
