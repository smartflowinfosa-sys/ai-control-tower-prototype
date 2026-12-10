"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  X,
  History,
  Search,
  Loader2,
  AlertCircle,
  RefreshCw,
  Clock,
  Globe,
  Send,
  Calendar,
} from "lucide-react";
import { isAdminRole, type ModulePermissionKey } from "@/lib/permissions";
import { toEnglishDigits } from "@/lib/telegramLinking";

export interface AuditModalUserTarget {
  id: string;
  username: string;
  role: string;
  name_ar: string | null;
  name_en: string | null;
  job_title: string | null;
  permissions: ModulePermissionKey[];
  telegram_chat_id: string | null;
  last_login_at?: string | null;
  last_seen_at?: string | null;
}

export interface AuditLogRow {
  id: string;
  user_id?: string | null;
  username: string;
  employee_name: string | null;
  module: string;
  action_type: string;
  entity_ref: string | null;
  summary_ar: string;
  details: Record<string, unknown> | null;
  source: string;
  created_at: string;
  is_historical?: boolean;
}

export function isUserCurrentlyOnline(lastSeenAt: string | null | undefined): boolean {
  if (!lastSeenAt) return false;
  const ts = Date.parse(lastSeenAt);
  if (!Number.isFinite(ts)) return false;
  return Date.now() - ts <= 3 * 60 * 1000;
}

export function formatRiyadhDateTimeEn(iso: string | null | undefined): string {
  if (!iso) return "";
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";

  try {
    const dtf = new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Riyadh",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    });
    const parts = dtf.formatToParts(new Date(ts));
    const map: Record<string, string> = {};
    for (const p of parts) {
      map[p.type] = p.value;
    }
    const day = map.day || "01";
    const month = map.month || "01";
    const year = map.year || "2026";
    const hour = map.hour || "12";
    const minute = map.minute || "00";
    const period = (map.dayPeriod || "").toUpperCase();
    return toEnglishDigits(`${day}/${month}/${year} - ${hour}:${minute}${period ? ` ${period}` : ""}`);
  } catch {
    const d = new Date(ts);
    const dd = String(d.getDate()).padStart(2, "0");
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const yyyy = d.getFullYear();
    const hh = String(d.getHours()).padStart(2, "0");
    const min = String(d.getMinutes()).padStart(2, "0");
    return toEnglishDigits(`${dd}/${mm}/${yyyy} - ${hh}:${min}`);
  }
}

const MODULE_LABELS: Record<string, { label: string; badgeClass: string }> = {
  inventory: {
    label: "المخزون",
    badgeClass: "bg-emerald-500/15 border-emerald-400/35 text-emerald-200",
  },
  transfers: {
    label: "التحويلات",
    badgeClass: "bg-cyan-500/15 border-cyan-400/35 text-cyan-200",
  },
  suppliers: {
    label: "الموردين وأوامر الشراء",
    badgeClass: "bg-amber-500/15 border-amber-400/35 text-amber-200",
  },
  tickets: {
    label: "التذاكر",
    badgeClass: "bg-violet-500/15 border-violet-400/35 text-violet-200",
  },
  agent: {
    label: "الوكيل الذكي",
    badgeClass: "bg-sky-500/15 border-sky-400/35 text-sky-200",
  },
  auth: {
    label: "الدخول والحساب",
    badgeClass: "bg-white/[0.08] border-white/20 text-slate-200",
  },
  users: {
    label: "إدارة المستخدمين",
    badgeClass: "bg-rose-500/15 border-rose-400/35 text-rose-200",
  },
  office_360: {
    label: "Zahi workplace",
    badgeClass: "bg-teal-500/15 border-teal-400/35 text-teal-200",
  },
};

function renderInlineDetailBadges(details: Record<string, unknown> | null): Array<{ label: string; value: string }> {
  if (!details || typeof details !== "object") return [];
  const items: Array<{ label: string; value: string }> = [];

  if (details.before_stock !== undefined && details.before_stock !== null && details.after_stock !== undefined && details.after_stock !== null) {
    items.push({
      label: "الرصيد",
      value: toEnglishDigits(`${details.before_stock} -> ${details.after_stock}`),
    });
  }
  if (details.main_stock_before !== undefined && details.main_stock_after !== undefined) {
    items.push({
      label: "الرئيسي",
      value: toEnglishDigits(`${details.main_stock_before} -> ${details.main_stock_after}`),
    });
  }
  if (details.production_stock_before !== undefined && details.production_stock_after !== undefined) {
    items.push({
      label: "الإنتاج",
      value: toEnglishDigits(`${details.production_stock_before} -> ${details.production_stock_after}`),
    });
  }
  if (details.cartons !== undefined && details.cartons !== null) {
    items.push({ label: "كراتين", value: toEnglishDigits(String(details.cartons)) });
  }
  if (details.pieces !== undefined && details.pieces !== null) {
    items.push({ label: "وحدات", value: toEnglishDigits(String(details.pieces)) });
  } else if (details.qty !== undefined && details.qty !== null) {
    items.push({ label: "الكمية", value: toEnglishDigits(String(details.qty)) });
  } else if (details.quantity !== undefined && details.quantity !== null) {
    items.push({ label: "الكمية", value: toEnglishDigits(String(details.quantity)) });
  }
  if (details.amount !== undefined && details.amount !== null) {
    items.push({ label: "المبلغ", value: toEnglishDigits(`${details.amount} ر.س`) });
  }
  if (typeof details.reason === "string" && details.reason.trim()) {
    items.push({ label: "السبب", value: details.reason.trim() });
  }
  if (typeof details.notes === "string" && details.notes.trim()) {
    items.push({ label: "ملاحظات", value: toEnglishDigits(details.notes.trim()) });
  }

  return items.slice(0, 5);
}

export default function UserAuditLogModal({
  user,
  onClose,
}: {
  user: AuditModalUserTarget;
  onClose: () => void;
}) {
  const [logs, setLogs] = useState<AuditLogRow[]>([]);
  const [liveUserMeta, setLiveUserMeta] = useState<{
    last_login_at?: string | null;
    last_seen_at?: string | null;
  }>({
    last_login_at: user.last_login_at ?? null,
    last_seen_at: user.last_seen_at ?? null,
  });
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeModule, setActiveModule] = useState<string>("all");
  const [searchTerm, setSearchTerm] = useState<string>("");
  const [fromDate, setFromDate] = useState<string>("");
  const [toDate, setToDate] = useState<string>("");

  const displayName = user.name_ar || user.name_en || user.username;
  const isTargetAdmin = isAdminRole(user.role);

  const fetchLogs = useCallback(async () => {
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const params = new URLSearchParams();
      params.set("userId", user.id);
      if (user.username) params.set("username", user.username);
      if (user.name_ar) params.set("nameAr", user.name_ar);
      if (activeModule && activeModule !== "all") params.set("module", activeModule);
      if (fromDate) params.set("from", fromDate);
      if (toDate) params.set("to", toDate);

      const res = await fetch(`/api/users/audit-logs?${params.toString()}`, {
        cache: "no-store",
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || "تعذر تحميل سجل إجراءات الموظف");
      }

      setLogs(Array.isArray(json.logs) ? json.logs : []);
      if (json.user) {
        setLiveUserMeta({
          last_login_at: json.user.last_login_at ?? user.last_login_at ?? null,
          last_seen_at: json.user.last_seen_at ?? user.last_seen_at ?? null,
        });
      }
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : "حدث خطأ غير متوقع");
    } finally {
      setIsLoading(false);
    }
  }, [user.id, user.username, user.name_ar, user.last_login_at, user.last_seen_at, activeModule, fromDate, toDate]);

  useEffect(() => {
    fetchLogs();
  }, [fetchLogs]);

  // Build permission-aware tabs for this user
  const moduleTabs = useMemo(() => {
    const perms = new Set<string>(user.permissions || []);
    const logModules = new Set<string>(logs.map((l) => l.module));

    const tabs: Array<{ key: string; label: string }> = [{ key: "all", label: "الكل" }];

    if (isTargetAdmin || perms.has("inventory") || perms.has("operations") || logModules.has("inventory")) {
      tabs.push({ key: "inventory", label: "المخزون" });
    }
    if (isTargetAdmin || perms.has("inventory") || perms.has("operations") || logModules.has("transfers")) {
      tabs.push({ key: "transfers", label: "التحويلات" });
    }
    if (isTargetAdmin || perms.has("suppliers") || logModules.has("suppliers")) {
      tabs.push({ key: "suppliers", label: "الموردين وأوامر الشراء" });
    }
    if (isTargetAdmin || perms.has("tickets") || logModules.has("tickets")) {
      tabs.push({ key: "tickets", label: "التذاكر" });
    }
    if (
      isTargetAdmin ||
      perms.has("telegram_bot") ||
      Boolean(user.telegram_chat_id) ||
      logModules.has("agent")
    ) {
      tabs.push({ key: "agent", label: "الوكيل الذكي" });
    }
    if (isTargetAdmin || perms.has("users") || logModules.has("users")) {
      tabs.push({ key: "users", label: "المستخدمين" });
    }
    tabs.push({ key: "auth", label: "الدخول والحساب" });

    return tabs;
  }, [isTargetAdmin, user.permissions, user.telegram_chat_id, logs]);

  const filteredLogs = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return logs;
    const qNorm = toEnglishDigits(q);
    return logs.filter((item) => {
      const summary = toEnglishDigits(item.summary_ar || "").toLowerCase();
      const ref = toEnglishDigits(item.entity_ref || "").toLowerCase();
      const modLabel = (MODULE_LABELS[item.module]?.label || item.module).toLowerCase();
      const detailsStr = item.details ? toEnglishDigits(JSON.stringify(item.details)).toLowerCase() : "";
      return (
        summary.includes(qNorm) ||
        ref.includes(qNorm) ||
        modLabel.includes(qNorm) ||
        detailsStr.includes(qNorm)
      );
    });
  }, [logs, searchTerm]);

  const online = isUserCurrentlyOnline(liveUserMeta.last_seen_at);
  const formattedLastLogin = formatRiyadhDateTimeEn(liveUserMeta.last_login_at);

  return (
    <div
      className="fixed inset-0 z-[150] flex items-center justify-center p-4 bg-black/75 backdrop-blur-md"
      dir="rtl"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-5xl max-h-[88vh] flex flex-col rounded-3xl bg-[#0b111b]/95 backdrop-blur-2xl border border-white/20 shadow-[0_24px_64px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.2)] text-white overflow-hidden">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 px-6 py-5 border-b border-white/15 bg-white/[0.04] shrink-0">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-2xl bg-cyan-500/15 border border-cyan-400/35 flex items-center justify-center shrink-0">
              <History size={22} className="text-cyan-300" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-lg font-extrabold text-white">
                  سجل العمليات: {displayName}
                </h3>
                {user.username && (
                  <span
                    className="text-xs font-mono text-white/65 px-2 py-0.5 rounded-lg bg-white/[0.06] border border-white/15"
                    dir="ltr"
                    lang="en"
                  >
                    @{user.username}
                  </span>
                )}
                <span className="text-[11px] font-mono font-bold px-2.5 py-0.5 rounded-full bg-sky-500/15 border border-sky-400/30 text-sky-200">
                  {user.role}
                </span>
                {online ? (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/35 text-emerald-200 text-[11px] font-bold">
                    <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse shadow-[0_0_8px_rgba(52,211,153,0.9)]" />
                    متصل الآن
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white/[0.04] border border-white/15 text-slate-400 text-[11px] font-bold">
                    <span className="w-2 h-2 rounded-full bg-slate-500" />
                    غير متصل
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 text-xs text-white/65 mt-1">
                <Clock size={12} className="text-white/50 shrink-0" />
                <span>آخر دخول:</span>
                {formattedLastLogin ? (
                  <span className="font-mono text-slate-200 font-semibold" dir="ltr" lang="en">
                    {formattedLastLogin}
                  </span>
                ) : (
                  <span className="text-slate-400">لم يسجل دخول بعد</span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={fetchLogs}
              disabled={isLoading}
              title="تحديث السجل"
              className="px-3 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/15 text-xs font-bold text-slate-200 flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw size={14} className={isLoading ? "animate-spin" : ""} />
              <span>تحديث</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق"
              className="p-2 rounded-xl text-white/70 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            >
              <X size={20} />
            </button>
          </div>
        </div>

        {/* Permission-Aware Module Tabs + Filters */}
        <div className="px-6 py-4 border-b border-white/10 bg-white/[0.02] space-y-3 shrink-0">
          <div className="flex items-center gap-2 flex-wrap">
            {moduleTabs.map((tab) => {
              const isActive = activeModule === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setActiveModule(tab.key)}
                  className={`px-3.5 py-1.5 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                    isActive
                      ? "bg-cyan-500/20 border-cyan-400/50 text-cyan-100 shadow-[0_0_12px_rgba(34,211,238,0.18)]"
                      : "bg-white/[0.04] hover:bg-white/[0.09] border-white/10 text-white/75"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
            <div className="md:col-span-6 relative">
              <Search
                size={15}
                className="absolute right-3.5 top-1/2 -translate-y-1/2 text-white/45 pointer-events-none"
              />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="بحث برقم المرجع، كود الصنف، أمر الشراء، أو تفاصيل الإجراء..."
                className="w-full pr-10 pl-3.5 py-2 rounded-xl bg-white/[0.05] border border-white/15 text-xs text-white placeholder:text-white/40 focus:outline-none focus:border-cyan-400/50"
              />
            </div>

            <div className="md:col-span-3 flex items-center gap-2">
              <span className="text-[11px] text-white/60 shrink-0 flex items-center gap-1">
                <Calendar size={12} />
                من:
              </span>
              <input
                type="date"
                lang="en"
                dir="ltr"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-white/[0.05] border border-white/15 text-xs font-mono text-white focus:outline-none focus:border-cyan-400/50"
              />
            </div>

            <div className="md:col-span-3 flex items-center gap-2">
              <span className="text-[11px] text-white/60 shrink-0 flex items-center gap-1">
                <Calendar size={12} />
                إلى:
              </span>
              <input
                type="date"
                lang="en"
                dir="ltr"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-white/[0.05] border border-white/15 text-xs font-mono text-white focus:outline-none focus:border-cyan-400/50"
              />
            </div>
          </div>
        </div>

        {/* Body / Audit Table */}
        <div className="flex-1 overflow-y-auto p-6">
          {errorMsg ? (
            <div className="flex items-center gap-2.5 px-4 py-3.5 rounded-2xl bg-rose-500/15 border border-rose-400/35 text-rose-200 text-xs font-bold">
              <AlertCircle size={16} className="shrink-0" />
              <span>{errorMsg}</span>
            </div>
          ) : isLoading ? (
            <div className="py-16 flex flex-col items-center justify-center gap-3 text-white/70">
              <Loader2 size={28} className="animate-spin text-cyan-300" />
              <span className="text-sm font-bold">جاري تحميل سجل عمليات الموظف...</span>
            </div>
          ) : filteredLogs.length === 0 ? (
            <div className="py-16 text-center rounded-2xl bg-white/[0.03] border border-white/10">
              <History size={32} className="mx-auto text-white/35 mb-2.5" />
              <p className="text-sm font-bold text-white/80">
                لا توجد عمليات مسجلة مطابقة للفلاتر الحالية
              </p>
              <p className="text-xs text-white/50 mt-1">
                تظهر هنا جميع الإجراءات التاريخية والجديدة عبر الموقع ومساعد تيليجرام.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-white/15 bg-white/[0.02]">
              <table className="w-full text-right border-collapse">
                <thead>
                  <tr className="border-b border-white/15 bg-white/[0.04] text-[11px] font-extrabold text-white/70">
                    <th className="py-3 px-4 whitespace-nowrap">التاريخ والوقت</th>
                    <th className="py-3 px-4 whitespace-nowrap">القسم</th>
                    <th className="py-3 px-4 whitespace-nowrap">المصدر</th>
                    <th className="py-3 px-4 whitespace-nowrap">المرجع</th>
                    <th className="py-3 px-4">تفاصيل الإجراء</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/10 text-xs">
                  {filteredLogs.map((log) => {
                    const modMeta = MODULE_LABELS[log.module] || {
                      label: log.module,
                      badgeClass: "bg-white/[0.06] border-white/15 text-slate-200",
                    };
                    const isTelegram =
                      log.source === "telegram_agent" || log.source === "telegram";
                    const formattedTime = formatRiyadhDateTimeEn(log.created_at);
                    const detailBadges = renderInlineDetailBadges(log.details);

                    return (
                      <tr
                        key={log.id}
                        className="hover:bg-white/[0.04] transition-colors align-top"
                      >
                        <td
                          className="py-3.5 px-4 whitespace-nowrap font-mono text-[11px] text-slate-200"
                          dir="ltr"
                          lang="en"
                        >
                          {formattedTime || "—"}
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2.5 py-0.5 rounded-lg border text-[11px] font-bold ${modMeta.badgeClass}`}
                          >
                            {modMeta.label}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          {isTelegram ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-sky-500/15 border border-sky-400/35 text-sky-200 text-[11px] font-bold">
                              <Send size={11} />
                              <span>تيليجرام</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-white/[0.06] border border-white/15 text-slate-200 text-[11px] font-bold">
                              <Globe size={11} />
                              <span>الموقع</span>
                            </span>
                          )}
                        </td>
                        <td
                          className="py-3.5 px-4 whitespace-nowrap font-mono text-[11px] text-cyan-200 font-bold"
                          dir="ltr"
                          lang="en"
                        >
                          {log.entity_ref ? toEnglishDigits(log.entity_ref) : "—"}
                        </td>
                        <td className="py-3.5 px-4 min-w-[260px]">
                          <div className="font-bold text-white leading-relaxed">
                            {toEnglishDigits(log.summary_ar)}
                          </div>
                          {detailBadges.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1.5 mt-2">
                              {detailBadges.map((b, idx) => (
                                <span
                                  key={`${log.id}-det-${idx}`}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/[0.05] border border-white/10 text-[10px] text-slate-300"
                                >
                                  <span className="text-white/55">{b.label}:</span>
                                  <span className="font-mono font-semibold text-white/90" dir="ltr" lang="en">
                                    {b.value}
                                  </span>
                                </span>
                              ))}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 px-6 py-3.5 border-t border-white/15 bg-white/[0.03] shrink-0 text-[11px] text-white/60">
          <span>
            إجمالي السجلات المعروضة:{" "}
            <strong className="font-mono text-white" dir="ltr" lang="en">
              {filteredLogs.length}
            </strong>
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/20 text-xs font-bold text-white/85 transition-colors cursor-pointer"
          >
            إغلاق
          </button>
        </div>
      </div>
    </div>
  );
}
