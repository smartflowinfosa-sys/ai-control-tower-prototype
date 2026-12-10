"use client";

import React, { useState, type CSSProperties } from "react";
import { ChevronLeft, Clock } from "lucide-react";
import { ALL_MODULE_PERMISSIONS, isAdminRole } from "@/lib/permissions";
import {
  formatRiyadhDateTimeEn,
  isUserCurrentlyOnline,
} from "@/components/common/UserAuditLogModal";
import { getEmployeeAvatarSrc, type Office360User } from "@/lib/office360";

const englishNumericStyle: CSSProperties = {
  fontFamily:
    'var(--font-inter), system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif',
  fontFeatureSettings: '"locl" 0, "lnum" 1, "tnum" 1',
  fontVariantNumeric: "lining-nums tabular-nums",
  direction: "ltr",
};

interface EmployeeIdentityCardProps {
  user: Office360User;
  roleBadgeClasses: string;
  onSelect: (user: Office360User) => void;
}

/**
 * Clean identity-only employee card used across both `عرض البطاقات`
 * and `مخطط Zahi workplace` views. All KPIs, tasks, and task controls
 * live inside the Slide-Over Employee Drawer opened on click.
 */
export default function EmployeeIdentityCard({
  user,
  roleBadgeClasses,
  onSelect,
}: EmployeeIdentityCardProps) {
  const [avatarFailed, setAvatarFailed] = useState(false);

  const online = isUserCurrentlyOnline(user.last_seen_at);
  const lastLoginLabel = formatRiyadhDateTimeEn(user.last_login_at);
  const displayName = user.name_ar || user.name_en || user.username;
  const isTargetAdmin = isAdminRole(user.role);
  const permissionBadges = ALL_MODULE_PERMISSIONS.filter((m) =>
    user.permissions.includes(m.key)
  );

  return (
    <button
      type="button"
      onClick={() => onSelect(user)}
      className="group w-full h-full text-right rounded-2xl bg-[#071119]/85 hover:bg-[#0b1924]/95 border border-white/15 hover:border-emerald-500/40 p-4 transition-all duration-200 cursor-pointer shadow-[0_8px_24px_rgba(0,0,0,0.32)] hover:shadow-[0_12px_32px_rgba(0,0,0,0.5)] flex flex-col justify-between gap-3.5"
    >
      {/* Top Row + Status & Role Metadata */}
      <div className="flex items-start justify-between gap-3 w-full">
        <div className="flex items-start gap-3 min-w-0 flex-1">
          {/* Circular Character Portrait with Presence Dot on Bottom-Left Corner */}
          <div className="relative shrink-0">
            <div
              className={`relative w-[52px] h-[52px] rounded-full overflow-hidden bg-slate-900/90 flex items-center justify-center ${
                online
                  ? "ring-2 ring-emerald-400/75 shadow-[0_0_16px_rgba(52,211,153,0.35)]"
                  : "ring-2 ring-white/20"
              }`}
            >
              {!avatarFailed ? (
                <>
                  <img
                    src={getEmployeeAvatarSrc(user)}
                    alt={displayName}
                    onError={() => setAvatarFailed(true)}
                    className="w-full h-full object-cover object-top brightness-95 contrast-105"
                  />
                  <span className="pointer-events-none absolute inset-0 rounded-full shadow-[inset_0_0_14px_rgba(5,14,20,0.72)] ring-1 ring-inset ring-white/15" />
                </>
              ) : (
                <span className="text-xs font-extrabold text-white">
                  {displayName.slice(0, 2).toUpperCase()}
                </span>
              )}
            </div>
            <span
              className={`absolute -bottom-0.5 -left-0.5 w-3.5 h-3.5 rounded-full border-2 border-[#071119] ${
                online
                  ? "bg-emerald-400 animate-pulse shadow-[0_0_10px_rgba(52,211,153,0.95)]"
                  : "bg-slate-500"
              }`}
            />
          </div>

          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <h4 className="text-sm sm:text-base font-extrabold text-white truncate">
                {displayName}
              </h4>
              {online ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/35 text-emerald-200 text-[10px] font-bold shrink-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  متصل الآن
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/[0.04] border border-white/15 text-slate-400 text-[10px] font-bold shrink-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-slate-500" />
                  غير متصل
                </span>
              )}
            </div>

            <div className="text-[11px] text-slate-400 font-medium flex items-center gap-1.5 flex-wrap">
              <span className="truncate">{user.job_title || user.role}</span>
              <span>•</span>
              <span
                className="font-mono text-slate-300 truncate"
                dir="ltr"
                style={englishNumericStyle}
              >
                @{user.username}
              </span>
            </div>

            <div className="text-[11px] text-white/55 flex items-center gap-1.5 flex-wrap">
              <Clock size={11} className="text-white/45 shrink-0" />
              <span>آخر دخول:</span>
              {lastLoginLabel ? (
                <span
                  className="font-mono text-slate-200 font-semibold"
                  dir="ltr"
                  style={englishNumericStyle}
                >
                  {lastLoginLabel}
                </span>
              ) : (
                <span className="text-slate-500">لم يسجل دخول بعد</span>
              )}
            </div>
          </div>
        </div>

        <ChevronLeft
          size={16}
          className="text-white/40 group-hover:text-emerald-300 group-hover:-translate-x-0.5 transition-all shrink-0 mt-1"
        />
      </div>

      {/* Bottom Badges Row: Role & Permission Pills ONLY */}
      <div className="flex items-center gap-1.5 flex-wrap pt-1">
        <span
          className={`px-2 py-0.5 rounded-md border text-[10px] font-mono font-bold ${roleBadgeClasses}`}
        >
          {user.role}
        </span>

        {isTargetAdmin ? (
          <span className="px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-400/25 text-emerald-200 text-[10px] font-bold">
            صلاحية كاملة
          </span>
        ) : (
          permissionBadges.map((m) => (
            <span
              key={`${user.id}-${m.key}`}
              className="px-2 py-0.5 rounded-md bg-white/[0.05] border border-white/10 text-[10px] font-semibold text-slate-300"
            >
              {m.labelAr}
            </span>
          ))
        )}
      </div>
    </button>
  );
}
