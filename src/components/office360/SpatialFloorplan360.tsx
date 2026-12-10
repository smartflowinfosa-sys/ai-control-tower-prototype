"use client";

import React, { useEffect, useMemo, useState, type CSSProperties } from "react";
import {
  Briefcase,
  Wallet,
  Package,
  ChefHat,
  Users,
  Bot,
  Clock,
  Sparkles,
  CheckCircle2,
  Lock,
  Monitor,
  ChevronLeft,
  Plus,
} from "lucide-react";
import { toEnglishDigits } from "@/lib/telegramLinking";
import {
  formatRiyadhDateTimeEn,
  isUserCurrentlyOnline,
} from "@/components/common/UserAuditLogModal";
import {
  getEmployeeAvatarSrc,
  type Office360ActiveMeeting,
  type Office360DepartmentKey,
  type Office360Kpis,
  type Office360PrimaryDepartmentKey,
  type Office360Task,
  type Office360TaskStatus,
  type Office360User,
  type Office360ZahiAgentSummary,
} from "@/lib/office360";
import DepartmentTasksBanner from "@/components/office360/DepartmentTasksBanner";

export type FloorplanSpotlightKey =
  | "all"
  | Office360PrimaryDepartmentKey
  | "meeting"
  | "agent";

const englishNumericStyle: CSSProperties = {
  fontFamily:
    'var(--font-inter), system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif',
  fontFeatureSettings: '"locl" 0, "lnum" 1, "tnum" 1',
  fontVariantNumeric: "lining-nums tabular-nums",
  direction: "ltr",
};

function fmtNum(n: number): string {
  return toEnglishDigits(Number(n).toLocaleString("en-US"));
}

function fmtSar(n: number): string {
  return toEnglishDigits(
    Number(n).toLocaleString("en-US", {
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    })
  );
}

function getLiveKsaClockString(): { date: string; time: string } {
  try {
    const now = new Date();
    const dtf = new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Riyadh",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    });
    const parts = dtf.formatToParts(now);
    const map: Record<string, string> = {};
    for (const p of parts) map[p.type] = p.value;
    return {
      date: toEnglishDigits(`${map.day || "10"}/${map.month || "12"}/${map.year || "2026"}`),
      time: toEnglishDigits(
        `${map.hour || "12"}:${map.minute || "00"} ${(map.dayPeriod || "PM").toUpperCase()} KSA`
      ),
    };
  } catch {
    return { date: "10/12/2026", time: "12:00 PM KSA" };
  }
}

const AUTONOMY_SHORT_LABELS: Record<Office360ZahiAgentSummary["autonomy_level"], string> = {
  copilot: "وضع مساعد",
  semi_auto: "وضع شبه مستقل",
  full_auto: "وضع مستقل بالكامل",
};

interface WingTheme {
  key: Office360PrimaryDepartmentKey;
  titleAr: string;
  subtitleEn: string;
  wingCode: string;
  borderClass: string;
  spotlightRingClass: string;
  headerBgClass: string;
  badgeClass: string;
  iconBoxClass: string;
  monitorGlowClass: string;
  monitorIdleClass: string;
  dotColor: string;
  icon: React.ReactNode;
}

const WING_THEMES: Record<Office360PrimaryDepartmentKey, WingTheme> = {
  projects: {
    key: "projects",
    titleAr: "قسم إدارة المشاريع",
    subtitleEn: "Projects Management Wing",
    wingCode: "WING A1",
    borderClass: "border-emerald-400/30 hover:border-emerald-300/50",
    spotlightRingClass: "ring-2 ring-emerald-400/60 shadow-[0_0_36px_rgba(16,185,129,0.22)]",
    headerBgClass: "from-emerald-500/[0.11] via-teal-500/[0.04] to-transparent",
    badgeClass: "bg-emerald-500/15 border-emerald-400/35 text-emerald-200",
    iconBoxClass: "bg-emerald-500/15 border-emerald-400/35 text-emerald-300",
    monitorGlowClass: "from-emerald-400/80 via-teal-300/70 to-emerald-400/80 shadow-[0_0_12px_rgba(52,211,153,0.65)]",
    monitorIdleClass: "from-slate-600/40 via-slate-500/30 to-slate-600/40",
    dotColor: "#34d399",
    icon: <Briefcase size={18} />,
  },
  finance: {
    key: "finance",
    titleAr: "قسم المالية",
    subtitleEn: "Finance & Suppliers Wing",
    wingCode: "WING A2",
    borderClass: "border-amber-400/30 hover:border-amber-300/50",
    spotlightRingClass: "ring-2 ring-amber-400/60 shadow-[0_0_36px_rgba(245,158,11,0.22)]",
    headerBgClass: "from-amber-500/[0.11] via-yellow-500/[0.03] to-transparent",
    badgeClass: "bg-amber-500/15 border-amber-400/35 text-amber-200",
    iconBoxClass: "bg-amber-500/15 border-amber-400/35 text-amber-300",
    monitorGlowClass: "from-amber-400/80 via-yellow-300/70 to-amber-400/80 shadow-[0_0_12px_rgba(251,191,36,0.6)]",
    monitorIdleClass: "from-slate-600/40 via-slate-500/30 to-slate-600/40",
    dotColor: "#fbbf24",
    icon: <Wallet size={18} />,
  },
  warehouse: {
    key: "warehouse",
    titleAr: "قسم المستودع",
    subtitleEn: "Warehouse & Inventory Wing",
    wingCode: "WING B1",
    borderClass: "border-cyan-400/30 hover:border-blue-300/50",
    spotlightRingClass: "ring-2 ring-cyan-400/60 shadow-[0_0_36px_rgba(34,211,238,0.22)]",
    headerBgClass: "from-cyan-500/[0.11] via-blue-500/[0.04] to-transparent",
    badgeClass: "bg-cyan-500/15 border-blue-400/35 text-cyan-200",
    iconBoxClass: "bg-cyan-500/15 border-blue-400/35 text-cyan-300",
    monitorGlowClass: "from-cyan-400/80 via-blue-300/70 to-cyan-400/80 shadow-[0_0_12px_rgba(34,211,238,0.6)]",
    monitorIdleClass: "from-slate-600/40 via-slate-500/30 to-slate-600/40",
    dotColor: "#22d3ee",
    icon: <Package size={18} />,
  },
  kitchen: {
    key: "kitchen",
    titleAr: "قسم المطبخ والإنتاج",
    subtitleEn: "Kitchen & Production Wing",
    wingCode: "WING B2",
    borderClass: "border-rose-400/30 hover:border-orange-300/50",
    spotlightRingClass: "ring-2 ring-rose-400/60 shadow-[0_0_36px_rgba(244,63,94,0.22)]",
    headerBgClass: "from-rose-500/[0.11] via-orange-500/[0.04] to-transparent",
    badgeClass: "bg-rose-500/15 border-orange-400/35 text-rose-200",
    iconBoxClass: "bg-rose-500/15 border-orange-400/35 text-rose-300",
    monitorGlowClass: "from-rose-400/80 via-orange-300/70 to-rose-400/80 shadow-[0_0_12px_rgba(251,113,133,0.6)]",
    monitorIdleClass: "from-slate-600/40 via-slate-500/30 to-slate-600/40",
    dotColor: "#fb7185",
    icon: <ChefHat size={18} />,
  },
};

function getWingKpiBadges(
  dept: Office360PrimaryDepartmentKey,
  kpis: Office360Kpis | null
): Array<{ label: string; value: string | null; accent: string }> {
  if (!kpis) return [];
  if (dept === "projects") {
    return [
      {
        label: "أوامر نشطة",
        value: kpis.activePosCount !== null ? fmtNum(kpis.activePosCount) : null,
        accent: "text-emerald-200",
      },
      {
        label: "نواقص حرجة",
        value: kpis.criticalInventoryCount !== null ? fmtNum(kpis.criticalInventoryCount) : null,
        accent:
          kpis.criticalInventoryCount && kpis.criticalInventoryCount > 0
            ? "text-rose-200"
            : "text-emerald-200",
      },
    ];
  }
  if (dept === "finance") {
    return [
      {
        label: "مستحقات الموردين",
        value:
          kpis.remainingSupplierDuesSar !== null
            ? `${fmtSar(kpis.remainingSupplierDuesSar)} ر.س`
            : null,
        accent: "text-amber-200",
      },
      {
        label: "فواتير معلقة",
        value: kpis.pendingInvoicesCount !== null ? fmtNum(kpis.pendingInvoicesCount) : null,
        accent: "text-amber-100",
      },
    ];
  }
  if (dept === "warehouse") {
    return [
      {
        label: "نواقص المخزون",
        value: kpis.criticalInventoryCount !== null ? fmtNum(kpis.criticalInventoryCount) : null,
        accent:
          kpis.criticalInventoryCount && kpis.criticalInventoryCount > 0
            ? "text-rose-200"
            : "text-cyan-200",
      },
      {
        label: "الجاهزية",
        value:
          kpis.warehouseReadinessPct !== null
            ? `${fmtNum(kpis.warehouseReadinessPct)}%`
            : null,
        accent: "text-blue-200",
      },
    ];
  }
  return [
    {
      label: "وجبات BOQ",
      value: kpis.todayBoqMeals !== null ? fmtNum(kpis.todayBoqMeals) : null,
      accent: "text-orange-200",
    },
    {
      label: "تنبيهات الإنتاج",
      value: kpis.productionAlertsCount !== null ? fmtNum(kpis.productionAlertsCount) : null,
      accent:
        kpis.productionAlertsCount && kpis.productionAlertsCount > 0
          ? "text-rose-200"
          : "text-emerald-200",
    },
  ];
}

interface SpatialFloorplan360Props {
  users: Office360User[];
  usersByDepartment: Record<Office360DepartmentKey, Office360User[]>;
  tasksByUsername: Map<string, Office360Task[]>;
  departmentTasks: Record<Office360PrimaryDepartmentKey, Office360Task[]>;
  kpis: Office360Kpis | null;
  zahiAgent: Office360ZahiAgentSummary;
  activeMeeting: Office360ActiveMeeting | null;
  onlineCount: number;
  spotlight: FloorplanSpotlightKey;
  canAssignToDepartment: (deptKey: Office360PrimaryDepartmentKey) => boolean;
  canUpdateTaskStatus: (task: Office360Task) => boolean;
  updatingTaskId: string | null;
  onSelectUser: (user: Office360User) => void;
  onAssignDepartmentTask: (deptKey: Office360PrimaryDepartmentKey) => void;
  onUpdateTaskStatus: (taskId: string, nextStatus: Office360TaskStatus) => void;
  onOpenZahiAgent: () => void;
}

export default function SpatialFloorplan360({
  users,
  usersByDepartment,
  tasksByUsername,
  departmentTasks,
  kpis,
  zahiAgent,
  activeMeeting,
  onlineCount,
  spotlight,
  canAssignToDepartment,
  canUpdateTaskStatus,
  updatingTaskId,
  onSelectUser,
  onAssignDepartmentTask,
  onUpdateTaskStatus,
  onOpenZahiAgent,
}: SpatialFloorplan360Props) {
  const [floorZoom, setFloorZoom] = useState<90 | 100 | 115>(100);
  const [ksaClock, setKsaClock] = useState<{ date: string; time: string }>(() =>
    getLiveKsaClockString()
  );
  const [failedAvatars, setFailedAvatars] = useState<Record<string, boolean>>({});
  const [zahiLogoFailed, setZahiLogoFailed] = useState<boolean>(false);

  useEffect(() => {
    const id = setInterval(() => {
      setKsaClock(getLiveKsaClockString());
    }, 15_000);
    return () => clearInterval(id);
  }, []);

  const getSpotlightClasses = (zoneKey: Exclude<FloorplanSpotlightKey, "all">) => {
    if (spotlight === "all") return "opacity-100 scale-100";
    if (spotlight === zoneKey) return "opacity-100 scale-[1.01] z-20";
    return "opacity-45 scale-[0.985]";
  };

  const fallbackUsers = usersByDepartment.operations;

  const renderWorkstationDesk = (user: Office360User, theme: WingTheme | null) => {
    const online = isUserCurrentlyOnline(user.last_seen_at);
    const displayName = user.name_ar || user.name_en || user.username;
    const avatarSrc = getEmployeeAvatarSrc(user);
    const avatarFailed = Boolean(failedAvatars[user.id]);
    const lastLoginStr = formatRiyadhDateTimeEn(user.last_login_at);
    const userTasks = tasksByUsername.get(user.username.trim().toLowerCase()) || [];
    const activeTasks = userTasks.filter((t) => t.status !== "completed");
    const topTask =
      activeTasks.find((t) => t.status === "in_progress") || activeTasks[0] || null;

    return (
      <button
        key={user.id}
        type="button"
        onClick={() => onSelectUser(user)}
        className="group relative w-full text-right rounded-2xl bg-[#071119]/85 hover:bg-[#0b1924]/95 border border-white/12 hover:border-white/30 p-3.5 transition-all duration-200 cursor-pointer shadow-[0_8px_24px_rgba(0,0,0,0.35)] hover:shadow-[0_12px_32px_rgba(0,0,0,0.55)] flex flex-col justify-between gap-3"
      >
        {/* Architectural Mini-Desk Edge & Monitor Glow Bar */}
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.07]">
          <div className="flex items-center gap-2 flex-1 min-w-0">
            <Monitor
              size={12}
              className={online ? "text-emerald-300 shrink-0" : "text-slate-500 shrink-0"}
            />
            <div
              className={`h-1.5 flex-1 max-w-[92px] rounded-full bg-gradient-to-l ${
                online
                  ? theme?.monitorGlowClass ||
                    "from-emerald-400/80 via-cyan-300/70 to-emerald-400/80"
                  : theme?.monitorIdleClass || "from-slate-600/40 to-slate-700/40"
              }`}
            />
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {online ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/35 text-emerald-200 text-[10px] font-extrabold">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse shadow-[0_0_8px_rgba(52,211,153,0.95)]" />
                متصل الآن
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/[0.04] border border-white/12 text-slate-400 text-[10px] font-bold">
                <span className="w-1.5 h-1.5 rounded-full bg-slate-500" />
                غير متصل
              </span>
            )}
          </div>
        </div>

        {/* Clean 52px Character Portrait + Identity */}
        <div className="flex items-center gap-3 min-w-0">
          <div className="relative shrink-0">
            <div
              className={`relative w-[52px] h-[52px] rounded-full overflow-hidden bg-slate-900/90 flex items-center justify-center ${
                online
                  ? "ring-2 ring-emerald-400 shadow-[0_0_16px_rgba(52,211,153,0.45)]"
                  : "ring-2 ring-white/20"
              }`}
            >
              {!avatarFailed ? (
                <>
                  <img
                    src={avatarSrc}
                    alt={displayName}
                    onError={() =>
                      setFailedAvatars((prev) => ({ ...prev, [user.id]: true }))
                    }
                    className="w-full h-full object-cover object-top brightness-95 contrast-105"
                  />
                  {/* Subtle Dark-Glass Inner Vignette so white portrait backdrops blend cleanly */}
                  <span className="pointer-events-none absolute inset-0 rounded-full shadow-[inset_0_0_14px_rgba(5,14,20,0.72)] ring-1 ring-inset ring-white/15" />
                </>
              ) : (
                <span className="text-xs font-extrabold text-white">
                  {displayName.slice(0, 2).toUpperCase()}
                </span>
              )}
            </div>
            <span
              className={`absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full border-2 border-[#071119] ${
                online
                  ? "bg-emerald-400 animate-pulse shadow-[0_0_8px_rgba(52,211,153,0.95)]"
                  : "bg-slate-500"
              }`}
            />
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-1.5">
              <h4 className="text-sm font-extrabold text-white truncate">{displayName}</h4>
              <ChevronLeft
                size={14}
                className="text-white/35 group-hover:text-white group-hover:-translate-x-0.5 transition-all shrink-0"
              />
            </div>

            <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
              <span
                className={`px-1.5 py-0.5 rounded border text-[10px] font-bold truncate max-w-[140px] ${
                  theme?.badgeClass || "bg-white/10 border-white/20 text-slate-200"
                }`}
              >
                {user.job_title || user.role}
              </span>
              <span
                className="text-[10px] font-mono text-slate-400 truncate"
                dir="ltr"
                style={englishNumericStyle}
              >
                @{user.username}
              </span>
            </div>

            <div className="text-[10px] text-white/50 mt-1 flex items-center gap-1 truncate">
              <Clock size={10} className="shrink-0" />
              <span>آخر دخول:</span>
              <span
                className="font-mono text-slate-300 font-semibold truncate"
                dir="ltr"
                style={englishNumericStyle}
              >
                {lastLoginStr || "لم يسجل بعد"}
              </span>
            </div>
          </div>
        </div>

        {/* Active Task Preview Pill + Count Badge */}
        <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/[0.07]">
          {topTask ? (
            <div className="flex items-center gap-1.5 min-w-0 flex-1">
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  topTask.status === "in_progress" ? "bg-cyan-400 animate-pulse" : "bg-amber-400"
                }`}
              />
              <span className="text-[11px] font-bold text-slate-200 truncate">
                {toEnglishDigits(topTask.title)}
              </span>
            </div>
          ) : (
            <div className="flex items-center gap-1.5 text-[11px] text-slate-500 font-medium">
              <CheckCircle2 size={11} className="text-emerald-400/70 shrink-0" />
              <span>لا توجد مهام نشطة</span>
            </div>
          )}

          <span
            className={`px-2 py-0.5 rounded-full font-mono text-[10px] font-extrabold border shrink-0 ${
              activeTasks.length > 0
                ? "bg-amber-500/15 border-amber-400/35 text-amber-200"
                : "bg-white/[0.05] border-white/10 text-slate-400"
            }`}
            dir="ltr"
            style={englishNumericStyle}
          >
            {fmtNum(activeTasks.length)}
          </span>
        </div>
      </button>
    );
  };

  const renderDepartmentWing = (deptKey: Office360PrimaryDepartmentKey) => {
    const theme = WING_THEMES[deptKey];
    const wingUsers = usersByDepartment[deptKey] || [];
    const wingOnline = wingUsers.filter((u) => isUserCurrentlyOnline(u.last_seen_at)).length;
    const wingKpis = getWingKpiBadges(deptKey, kpis);
    const isSpotlighted = spotlight === deptKey;

    return (
      <section
        aria-label={theme.titleAr}
        className={`relative rounded-3xl bg-gradient-to-br ${theme.headerBgClass} bg-[#08131b]/80 backdrop-blur-xl border ${theme.borderClass} ${
          isSpotlighted ? theme.spotlightRingClass : ""
        } p-4 sm:p-5 space-y-4 transition-all duration-300 shadow-[0_12px_36px_rgba(0,0,0,0.42)] ${getSpotlightClasses(
          deptKey
        )}`}
      >
        {/* Wing Architectural Header */}
        <div className="flex flex-wrap items-start justify-between gap-3 pb-3.5 border-b border-white/10">
          <div className="flex items-center gap-3">
            <div
              className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${theme.iconBoxClass}`}
            >
              {theme.icon}
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-sm sm:text-base font-extrabold text-white">
                  {theme.titleAr}
                </h3>
                <span
                  className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded bg-white/[0.06] border border-white/12 text-slate-300 tracking-wider"
                  dir="ltr"
                  style={englishNumericStyle}
                >
                  {theme.wingCode}
                </span>
                <span
                  className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${theme.badgeClass}`}
                >
                  <span className="font-mono" dir="ltr" style={englishNumericStyle}>
                    {fmtNum(wingOnline)}/{fmtNum(wingUsers.length)}
                  </span>{" "}
                  متصل
                </span>
              </div>
              <div className="text-[10px] font-mono text-slate-400 mt-0.5" dir="ltr">
                {theme.subtitleEn}
              </div>
            </div>
          </div>

          {/* Live Wing KPIs + Assign Department Task Button */}
          <div className="flex items-center gap-1.5 flex-wrap">
            {wingKpis.map((kp, i) => (
              <div
                key={`${deptKey}-wkpi-${i}`}
                className="px-2.5 py-1 rounded-xl bg-black/35 border border-white/10 text-[10px] flex items-center gap-1"
              >
                <span className="text-slate-400">{kp.label}:</span>
                {kp.value !== null ? (
                  <strong
                    className={`font-mono font-extrabold ${kp.accent}`}
                    dir="ltr"
                    style={englishNumericStyle}
                  >
                    {kp.value}
                  </strong>
                ) : (
                  <span className="text-slate-500 flex items-center gap-0.5">
                    <Lock size={9} /> محدود
                  </span>
                )}
              </div>
            ))}

            {canAssignToDepartment(deptKey) && (
              <button
                type="button"
                onClick={() => onAssignDepartmentTask(deptKey)}
                className="px-2.5 py-1 rounded-xl bg-white/[0.08] hover:bg-cyan-500/20 border border-white/20 hover:border-cyan-400/45 text-[10px] font-extrabold text-white hover:text-cyan-100 flex items-center gap-1 transition-all cursor-pointer"
              >
                <Plus size={11} />
                <span>مهمة للقسم</span>
              </button>
            )}
          </div>
        </div>

        {/* Department-Wide Shared Tasks Banner */}
        <DepartmentTasksBanner
          tasks={departmentTasks[deptKey] || []}
          deptBadgeClasses={theme.badgeClass}
          canUpdateTaskStatus={canUpdateTaskStatus}
          onUpdateTaskStatus={onUpdateTaskStatus}
          updatingTaskId={updatingTaskId}
        />

        {/* Workstations Grid */}
        {wingUsers.length === 0 ? (
          <div className="py-8 text-center rounded-2xl bg-black/25 border border-white/10 text-xs text-slate-400">
            لا توجد مكاتب مسجلة في {theme.titleAr} حالياً.
          </div>
        ) : (
          <div
            className={`grid gap-3 ${
              wingUsers.length > 1 ? "grid-cols-1 xl:grid-cols-2" : "grid-cols-1"
            }`}
          >
            {wingUsers.map((u) => renderWorkstationDesk(u, theme))}
          </div>
        )}
      </section>
    );
  };

  // Determine which departments have online activity for subtle corridor pulse highlight
  const deptHasActivity = useMemo(() => {
    const check = (key: Office360PrimaryDepartmentKey) =>
      (usersByDepartment[key] || []).some((u) => isUserCurrentlyOnline(u.last_seen_at));
    return {
      projects: check("projects"),
      finance: check("finance"),
      warehouse: check("warehouse"),
      kitchen: check("kitchen"),
    };
  }, [usersByDepartment]);

  const zoomScale = floorZoom / 100;

  return (
    <div
      dir="rtl"
      className="rounded-3xl bg-[#050d13]/90 backdrop-blur-2xl border border-white/15 shadow-[0_24px_64px_rgba(0,0,0,0.65),inset_0_1px_0_rgba(255,255,255,0.14)] overflow-hidden"
    >
      {/* ================================================================
          1. TOP JEDDAH CORNICHE ARCHITECTURAL HORIZON STRIP
         ================================================================ */}
      <div className="relative overflow-hidden border-b border-teal-400/20 bg-gradient-to-l from-[#062229] via-[#071822] to-[#061e24] px-5 py-4 sm:px-6">
        {/* Minimalist Vector Silhouette of Jeddah Waterfront & King Fahd Fountain */}
        <svg
          aria-hidden="true"
          viewBox="0 0 1200 110"
          preserveAspectRatio="none"
          className="pointer-events-none absolute inset-0 w-full h-full opacity-30"
        >
          <defs>
            <linearGradient id="jeddahHorizonGrad" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#10b981" stopOpacity="0.15" />
              <stop offset="50%" stopColor="#22d3ee" stopOpacity="0.55" />
              <stop offset="100%" stopColor="#14b8a6" stopOpacity="0.2" />
            </linearGradient>
          </defs>
          {/* Red Sea Horizon Line */}
          <line x1="0" y1="92" x2="1200" y2="92" stroke="url(#jeddahHorizonGrad)" strokeWidth="1.2" />
          <line x1="80" y1="99" x2="460" y2="99" stroke="#22d3ee" strokeOpacity="0.25" strokeWidth="1" />
          <line x1="680" y1="101" x2="1120" y2="101" stroke="#34d399" strokeOpacity="0.22" strokeWidth="1" />
          {/* Minimalist Jeddah Corniche Glass Towers Silhouette */}
          <path
            d="M0 92 L0 70 L28 70 L28 48 L52 48 L52 92 M70 92 L70 58 L95 44 L120 58 L120 92 M148 92 L148 34 L172 24 L196 34 L196 92 M224 92 L224 62 L262 62 L262 92 M910 92 L910 54 L942 54 L942 92 M966 92 L966 36 L996 22 L1026 36 L1026 92 M1056 92 L1056 50 L1094 50 L1094 92 M1120 92 L1120 64 L1165 64 L1165 92"
            fill="rgba(20, 184, 166, 0.14)"
            stroke="rgba(45, 212, 191, 0.35)"
            strokeWidth="1"
          />
          {/* King Fahd Fountain Iconic Arc */}
          <path
            d="M600 92 Q600 40 600 14 M600 18 Q585 38 574 62 M600 18 Q615 38 626 62"
            fill="none"
            stroke="#5eead4"
            strokeWidth="1.6"
            strokeOpacity="0.6"
            strokeLinecap="round"
          />
        </svg>

        <div className="relative z-10 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="w-2 h-2 rounded-full bg-teal-400 shadow-[0_0_10px_rgba(45,212,191,0.95)]" />
              <h2 className="text-sm sm:text-base font-extrabold text-white tracking-tight" dir="ltr">
                Zahi workplace
              </h2>
              <span
                className="px-2 py-0.5 rounded-md bg-teal-500/15 border border-teal-400/30 font-mono text-[10px] font-bold text-teal-200"
                dir="ltr"
                style={englishNumericStyle}
              >
                JEDDAH HQ
              </span>
            </div>
            <div className="text-[11px] text-teal-100/70 flex items-center gap-2 flex-wrap">
              <span className="font-mono text-white/90 font-bold" dir="ltr" style={englishNumericStyle}>
                {ksaClock.date} · {ksaClock.time}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap">
            {/* Live Online Counter */}
            <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500/15 border border-emerald-400/35 text-emerald-200 text-xs font-extrabold">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse shadow-[0_0_8px_rgba(52,211,153,0.9)]" />
              <span>متصل الآن:</span>
              <span className="font-mono text-white" dir="ltr" style={englishNumericStyle}>
                {fmtNum(onlineCount)} / {fmtNum(users.length)}
              </span>
            </div>

            {/* Smooth Floorplan Zoom Controls (90% / 100% / 115%) */}
            <div
              className="inline-flex items-center gap-1 p-1 rounded-xl bg-black/40 border border-white/15"
              dir="ltr"
            >
              {([90, 100, 115] as const).map((pct) => (
                <button
                  key={`zoom-${pct}`}
                  type="button"
                  onClick={() => setFloorZoom(pct)}
                  style={englishNumericStyle}
                  className={`px-2.5 py-1 rounded-lg font-mono text-[11px] font-extrabold transition-all cursor-pointer ${
                    floorZoom === pct
                      ? "bg-teal-500/25 border border-teal-300/45 text-teal-100"
                      : "text-slate-400 hover:text-white border border-transparent"
                  }`}
                >
                  {toEnglishDigits(`${pct}%`)}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* ================================================================
          ARCHITECTURAL BLUEPRINT FLOOR CANVAS (GPU-ACCELERATED)
         ================================================================ */}
      <div className="relative overflow-x-auto p-4 sm:p-6">
        {/* Subtle Architectural Blueprint Grid Background */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            backgroundImage:
              "linear-gradient(to right, rgba(45,212,191,0.045) 1px, transparent 1px), linear-gradient(to bottom, rgba(45,212,191,0.045) 1px, transparent 1px)",
            backgroundSize: "32px 32px",
          }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_46%,rgba(20,184,166,0.12),transparent_58%)]"
        />

        <div
          style={{
            transform: `scale(${zoomScale})`,
            transformOrigin: "top center",
            transition: "transform 300ms cubic-bezier(0.22, 1, 0.36, 1)",
            willChange: "transform",
          }}
          className="relative z-10 space-y-6"
        >
          {/* ==============================================================
              2. DEDICATED AI EXECUTIVE SUITE — Zahi agent
             ============================================================== */}
          <div className="flex justify-center">
            <button
              type="button"
              onClick={onOpenZahiAgent}
              className={`group relative w-full max-w-2xl rounded-3xl bg-gradient-to-l from-teal-500/[0.14] via-[#061c24]/90 to-cyan-500/[0.12] backdrop-blur-2xl border border-teal-400/40 hover:border-teal-300/75 px-5 py-4 text-right transition-all duration-300 cursor-pointer shadow-[0_12px_36px_rgba(20,184,166,0.16)] ${
                spotlight === "agent"
                  ? "ring-2 ring-teal-300/75 shadow-[0_0_40px_rgba(45,212,191,0.32)]"
                  : ""
              } ${getSpotlightClasses("agent")}`}
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center gap-4">
                  <div className="relative shrink-0">
                    <span className="absolute -inset-2 rounded-full bg-teal-400/30 blur-md animate-pulse pointer-events-none" />
                    <div className="relative w-14 h-14 rounded-2xl bg-[#041820] border-2 border-teal-300/70 shadow-[0_0_24px_rgba(20,184,166,0.45)] overflow-hidden flex items-center justify-center group-hover:scale-105 transition-transform">
                      {!zahiLogoFailed ? (
                        <img
                          src="/office-360/zahi-logo.png"
                          alt="Zahi agent"
                          onError={() => setZahiLogoFailed(true)}
                          className="w-10 h-10 object-contain"
                        />
                      ) : (
                        <Bot size={26} className="text-teal-300" />
                      )}
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-teal-500/20 border border-teal-400/35 text-teal-200">
                        AI SUITE
                      </span>
                      <h3 className="text-sm sm:text-base font-extrabold text-white flex items-center gap-1.5">
                        <Sparkles size={14} className="text-teal-300" />
                        <span>Zahi agent</span>
                      </h3>
                      <span
                        className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 text-[10px] font-extrabold"
                        dir="ltr"
                        style={englishNumericStyle}
                      >
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-300 animate-pulse" />
                        نشط 24/7
                      </span>
                    </div>

                    <div className="flex items-center gap-2.5 flex-wrap mt-1.5 text-xs text-slate-300">
                      <span className="px-2.5 py-0.5 rounded-lg bg-white/[0.06] border border-white/15 font-bold text-teal-100 text-[11px]">
                        {AUTONOMY_SHORT_LABELS[zahiAgent.autonomy_level]}
                      </span>
                      <span className="text-[11px] text-slate-300">
                        عمليات منفذة:{" "}
                        <strong
                          className="font-mono text-cyan-200"
                          dir="ltr"
                          style={englishNumericStyle}
                        >
                          {fmtNum(zahiAgent.executedCount)}
                        </strong>
                      </span>
                    </div>
                  </div>
                </div>

                <span className="self-start sm:self-center px-3.5 py-2 rounded-xl bg-teal-500/20 group-hover:bg-teal-500/30 border border-teal-300/40 text-xs font-extrabold text-teal-100 flex items-center gap-1.5 shrink-0 transition-colors">
                  <span>فتح لوحة الوكيل</span>
                  <ChevronLeft size={14} />
                </span>
              </div>
            </button>
          </div>

          {/* ==============================================================
              3. SPATIAL FLOORPLAN: 4 GLASS WINGS + CENTRAL CIRCULAR BOARDROOM
                 CONNECTED BY GLOWING ARCHITECTURAL CORRIDORS
             ============================================================== */}
          <div className="relative">
            {/* Glowing Architectural Corridors & Animated Light Pulses (Desktop Layer) */}
            <svg
              aria-hidden="true"
              viewBox="0 0 1000 560"
              preserveAspectRatio="none"
              className="hidden lg:block pointer-events-none absolute inset-0 w-full h-full z-0"
            >
              <defs>
                <linearGradient id="corridorTeal" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#2dd4bf" stopOpacity="0.65" />
                  <stop offset="100%" stopColor="#22d3ee" stopOpacity="0.25" />
                </linearGradient>
              </defs>

              {/* Vertical spine from Top AI Suite to Central Circular Boardroom */}
              <path
                id="path-ai-hub"
                d="M 500 0 L 500 280"
                fill="none"
                stroke="url(#corridorTeal)"
                strokeWidth="2"
                strokeDasharray="6 6"
              />
              {/* 4 Radial Corridors from Central Hub to the 4 Surrounding Glass Wings */}
              <path
                id="path-hub-projects"
                d="M 500 280 L 660 280 L 660 150 L 760 150"
                fill="none"
                stroke="#34d399"
                strokeOpacity={deptHasActivity.projects ? "0.45" : "0.22"}
                strokeWidth="1.8"
              />
              <path
                id="path-hub-finance"
                d="M 500 280 L 340 280 L 340 150 L 240 150"
                fill="none"
                stroke="#fbbf24"
                strokeOpacity={deptHasActivity.finance ? "0.45" : "0.22"}
                strokeWidth="1.8"
              />
              <path
                id="path-hub-warehouse"
                d="M 500 280 L 660 280 L 660 410 L 760 410"
                fill="none"
                stroke="#22d3ee"
                strokeOpacity={deptHasActivity.warehouse ? "0.45" : "0.22"}
                strokeWidth="1.8"
              />
              <path
                id="path-hub-kitchen"
                d="M 500 280 L 340 280 L 340 410 L 240 410"
                fill="none"
                stroke="#fb7185"
                strokeOpacity={deptHasActivity.kitchen ? "0.45" : "0.22"}
                strokeWidth="1.8"
              />

              {/* Subtle Hardware-Accelerated Light Pulses Flowing Along Corridors */}
              <circle r="3.5" fill="#5eead4" opacity="0.9">
                <animateMotion dur="3.4s" repeatCount="indefinite">
                  <mpath href="#path-ai-hub" />
                </animateMotion>
              </circle>
              <circle r="3" fill="#34d399" opacity="0.85">
                <animateMotion dur="4.2s" repeatCount="indefinite">
                  <mpath href="#path-hub-projects" />
                </animateMotion>
              </circle>
              <circle r="3" fill="#fbbf24" opacity="0.85">
                <animateMotion dur="4.6s" repeatCount="indefinite" begin="0.8s">
                  <mpath href="#path-hub-finance" />
                </animateMotion>
              </circle>
              <circle r="3" fill="#22d3ee" opacity="0.85">
                <animateMotion dur="4.4s" repeatCount="indefinite" begin="1.4s">
                  <mpath href="#path-hub-warehouse" />
                </animateMotion>
              </circle>
              <circle r="3" fill="#fb7185" opacity="0.85">
                <animateMotion dur="4.8s" repeatCount="indefinite" begin="2.1s">
                  <mpath href="#path-hub-kitchen" />
                </animateMotion>
              </circle>
            </svg>

            {/* RTL Spatial Grid: Top-Right (Projects) | Center (Meeting room) | Top-Left (Finance)
                                  Bottom-Right (Warehouse) | [Center spans 2 rows] | Bottom-Left (Kitchen) */}
            <div className="relative z-10 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_272px_minmax(0,1fr)] gap-5 items-stretch">
              {/* Wing 1 (Top-Right in RTL): قسم إدارة المشاريع */}
              <div className="lg:col-start-1 lg:row-start-1">{renderDepartmentWing("projects")}</div>

              {/* Central Hub (Spans Both Rows Vertically): Purely Visual Meeting room */}
              <div className="lg:col-start-2 lg:row-start-1 lg:row-span-2 flex items-center justify-center py-3">
                {(() => {
                  const isMeetingLive = Boolean(activeMeeting);
                  const attendees = activeMeeting?.participants || [];
                  const maxSeatAvatars = attendees.length > 8 ? 7 : 8;
                  const visibleSeats = attendees.slice(0, maxSeatAvatars);
                  const extraCount = attendees.length > 8 ? attendees.length - 7 : 0;
                  const seatAngles = [0, 45, 90, 135, 180, 225, 270, 315];

                  return (
                    <div
                      aria-label="Meeting room"
                      className={`relative w-64 h-64 rounded-full bg-gradient-to-b from-[#07242e]/95 via-[#061822]/95 to-[#05121b]/95 backdrop-blur-2xl flex flex-col items-center justify-center p-5 text-center transition-all duration-300 cursor-default select-none ${
                        isMeetingLive
                          ? "border-2 border-emerald-400/80 shadow-[0_0_52px_rgba(16,185,129,0.36),inset_0_0_32px_rgba(34,211,238,0.16)]"
                          : "border-2 border-cyan-400/40 shadow-[0_0_36px_rgba(34,211,238,0.18),inset_0_0_24px_rgba(34,211,238,0.1)]"
                      } ${
                        spotlight === "meeting"
                          ? "ring-4 ring-cyan-300/45 shadow-[0_0_56px_rgba(34,211,238,0.4)]"
                          : ""
                      } ${getSpotlightClasses("meeting")}`}
                    >
                      {/* Architectural Circular Conference Seating Ring SVG */}
                      <svg
                        aria-hidden="true"
                        viewBox="0 0 260 260"
                        className="pointer-events-none absolute inset-0 w-full h-full"
                      >
                        <circle
                          cx="130"
                          cy="130"
                          r="122"
                          fill="none"
                          stroke={isMeetingLive ? "rgba(52,211,153,0.4)" : "rgba(34,211,238,0.26)"}
                          strokeWidth="1.2"
                          strokeDasharray="5 5"
                        />
                        <circle
                          cx="130"
                          cy="130"
                          r="74"
                          fill={isMeetingLive ? "rgba(16,185,129,0.09)" : "rgba(20,184,166,0.05)"}
                          stroke={isMeetingLive ? "rgba(52,211,153,0.55)" : "rgba(45,212,191,0.34)"}
                          strokeWidth="1.4"
                        />
                        {seatAngles.map((deg) => {
                          const rad = (deg * Math.PI) / 180;
                          const cx = 130 + Math.cos(rad) * 100;
                          const cy = 130 + Math.sin(rad) * 100;
                          return (
                            <circle
                              key={`chair-${deg}`}
                              cx={cx}
                              cy={cy}
                              r="9"
                              fill="rgba(12, 28, 40, 0.9)"
                              stroke={isMeetingLive ? "rgba(52, 211, 153, 0.5)" : "rgba(94, 234, 212, 0.35)"}
                              strokeWidth="1.2"
                            />
                          );
                        })}
                      </svg>

                      {/* Participating Employees Gathered Directly Around the Circular Table Seats */}
                      {isMeetingLive &&
                        visibleSeats.map((attendee, idx) => {
                          const deg = seatAngles[idx];
                          const rad = (deg * Math.PI) / 180;
                          const leftPct = 50 + Math.cos(rad) * 38.5;
                          const topPct = 50 + Math.sin(rad) * 38.5;
                          const avatarBroken = Boolean(failedAvatars[`meet-${attendee.id}`]);

                          return (
                            <div
                              key={`seat-attendee-${attendee.id}`}
                              title={attendee.name}
                              style={{ left: `${leftPct}%`, top: `${topPct}%` }}
                              className="group/seat absolute -translate-x-1/2 -translate-y-1/2 z-20"
                            >
                              <div className="w-8 h-8 rounded-full overflow-hidden ring-2 ring-emerald-400 shadow-[0_0_12px_rgba(16,185,129,0.65)] bg-[#061822] flex items-center justify-center transition-transform group-hover/seat:scale-125">
                                {!avatarBroken ? (
                                  <img
                                    src={attendee.avatarSrc}
                                    alt={attendee.name}
                                    onError={() =>
                                      setFailedAvatars((prev) => ({
                                        ...prev,
                                        [`meet-${attendee.id}`]: true,
                                      }))
                                    }
                                    className="w-full h-full object-cover object-top"
                                  />
                                ) : (
                                  <span className="text-[10px] font-extrabold text-white">
                                    {attendee.name.slice(0, 2).toUpperCase()}
                                  </span>
                                )}
                              </div>

                              {/* Miniature hover tooltip */}
                              <div className="pointer-events-none opacity-0 group-hover/seat:opacity-100 transition-opacity absolute -top-7 left-1/2 -translate-x-1/2 px-2 py-0.5 rounded-md bg-slate-950/95 border border-emerald-400/45 text-[10px] font-bold text-white whitespace-nowrap shadow-xl z-30">
                                {attendee.name}
                              </div>
                            </div>
                          );
                        })}

                      {isMeetingLive && extraCount > 0 && (
                        <div
                          title={`+${fmtNum(extraCount)} آخرون`}
                          style={{
                            left: `${50 + Math.cos((seatAngles[7] * Math.PI) / 180) * 38.5}%`,
                            top: `${50 + Math.sin((seatAngles[7] * Math.PI) / 180) * 38.5}%`,
                          }}
                          className="absolute -translate-x-1/2 -translate-y-1/2 z-20 w-8 h-8 rounded-full ring-2 ring-cyan-300 bg-cyan-950/95 flex items-center justify-center font-mono text-[10px] font-extrabold text-cyan-100 shadow-lg"
                          dir="ltr"
                        >
                          +{fmtNum(extraCount)}
                        </div>
                      )}

                      {/* Center Content (No icon badge above title; strictly title + status pill) */}
                      <div className="relative z-10 flex flex-col items-center gap-2 max-w-[136px]">
                        <div
                          className="text-sm sm:text-base font-extrabold text-white leading-tight"
                          dir="ltr"
                        >
                          Meeting room
                        </div>

                        {isMeetingLive && activeMeeting ? (
                          <>
                            <div className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-500/25 border border-emerald-400/50 text-emerald-100 text-[10px] font-extrabold">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-300 animate-pulse" />
                              <span>اجتماع نشط الآن</span>
                            </div>
                            <span className="text-[10px] text-cyan-100 font-bold line-clamp-1">
                              {toEnglishDigits(activeMeeting.title)}
                            </span>
                          </>
                        ) : (
                          <div className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-white/[0.06] border border-white/15 text-slate-300 text-[10px] font-bold">
                            <span className="w-1.5 h-1.5 rounded-full bg-slate-500" />
                            <span>لا يوجد اجتماع نشط</span>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })()}
              </div>

              {/* Wing 2 (Top-Left in RTL): قسم المالية */}
              <div className="lg:col-start-3 lg:row-start-1">{renderDepartmentWing("finance")}</div>

              {/* Wing 3 (Bottom-Right in RTL): قسم المستودع */}
              <div className="lg:col-start-1 lg:row-start-2">{renderDepartmentWing("warehouse")}</div>

              {/* Wing 4 (Bottom-Left in RTL): قسم المطبخ والإنتاج */}
              <div className="lg:col-start-3 lg:row-start-2">{renderDepartmentWing("kitchen")}</div>
            </div>
          </div>

          {/* Fallback Operations Corridor Strip (if any extra users exist) */}
          {fallbackUsers.length > 0 && (
            <section
              aria-label="فريق التشغيل"
              className={`rounded-3xl bg-[#08131b]/80 backdrop-blur-xl border border-white/15 p-4 sm:p-5 space-y-3 transition-all duration-300 ${
                spotlight === "all" ? "opacity-100" : "opacity-45"
              }`}
            >
              <div className="flex items-center gap-2.5 pb-2.5 border-b border-white/10">
                <div className="w-9 h-9 rounded-xl bg-white/10 border border-white/15 flex items-center justify-center text-slate-200">
                  <Users size={17} />
                </div>
                <div>
                  <h3 className="text-sm font-extrabold text-white">فريق التشغيل</h3>
                  <p className="text-[11px] text-slate-400">أعضاء الفريق الإضافيون في المقر</p>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
                {fallbackUsers.map((u) => renderWorkstationDesk(u, null))}
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
