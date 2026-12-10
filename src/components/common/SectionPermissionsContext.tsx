"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { usePathname, useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import {
  ShieldCheck,
  X,
  Check,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Save,
  Users,
  Pencil,
  Send,
  History,
  Clock,
} from "lucide-react";
import {
  ALL_MODULE_PERMISSIONS,
  ALL_MODULE_PERMISSION_KEYS,
  ModulePermissionKey,
  normalizePermissions,
  getPermissionKeyForPath,
  getHrefForPermissionKey,
  isAdminRole,
  getFirstAllowedHref,
} from "@/lib/permissions";
import TelegramLinkSection, { TelegramStatusBadge } from "@/components/common/TelegramLinkSection";
import { TelegramUserLinkFields, normalizeTelegramFields } from "@/lib/telegramLinking";
import UserAuditLogModal, {
  formatRiyadhDateTimeEn,
  isUserCurrentlyOnline,
} from "@/components/common/UserAuditLogModal";

export type SectionKey = ModulePermissionKey;

export interface SystemSectionDef {
  key: SectionKey;
  labelAr: string;
  href: string;
}

export const ALL_SYSTEM_SECTIONS: SystemSectionDef[] = ALL_MODULE_PERMISSIONS.map((m) => ({
  key: m.key,
  labelAr: m.labelAr,
  href: m.href,
}));

export function normalizeAllowedSections(raw: unknown): SectionKey[] {
  return normalizePermissions(raw, null);
}

export function getSectionKeyForPath(pathname: string | null | undefined): SectionKey | null {
  return getPermissionKeyForPath(pathname);
}

export function getHrefForSectionKey(key: SectionKey): string {
  return getHrefForPermissionKey(key);
}

interface StaffPermissionUser {
  id: string;
  username: string;
  role: string;
  name_ar: string | null;
  name_en: string | null;
  job_title: string | null;
  permissions: SectionKey[];
  telegram_chat_id: string | null;
  telegram_username: string | null;
  telegram_link_code: string | null;
  telegram_link_expires_at: string | null;
  last_login_at: string | null;
  last_seen_at: string | null;
}

interface SectionPermissionsContextValue {
  isAdminOrSuperAdmin: boolean;
  permissionsLoaded: boolean;
  allowedSections: SectionKey[];
  canAccessSection: (key: SectionKey) => boolean;
  firstAllowedHref: string;
  openPermissionsModal: () => void;
}

const ALL_KEYS: SectionKey[] = ALL_MODULE_PERMISSION_KEYS;

const SectionPermissionsContext = createContext<SectionPermissionsContextValue>({
  isAdminOrSuperAdmin: false,
  permissionsLoaded: false,
  allowedSections: [],
  canAccessSection: () => false,
  firstAllowedHref: "/inventory",
  openPermissionsModal: () => {},
});

export function useSectionPermissions() {
  return useContext(SectionPermissionsContext);
}

export function SectionPermissionsProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { data: session, status: sessionStatus, update: updateSession } = useSession();

  const rawRole = String(session?.user?.role || "").trim();
  const isAdminOrSuperAdmin = isAdminRole(rawRole);

  const [userAllowedSections, setUserAllowedSections] = useState<SectionKey[]>(["inventory", "meet"]);
  const [permissionsLoaded, setPermissionsLoaded] = useState<boolean>(false);

  // Admin Permissions Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [staffUsers, setStaffUsers] = useState<StaffPermissionUser[]>([]);
  const [draftPermissions, setDraftPermissions] = useState<Record<string, SectionKey[]>>({});
  const [editingRowId, setEditingRowId] = useState<string | null>(null);
  const editingRowIdRef = useRef<string | null>(null);
  const [auditModalUser, setAuditModalUser] = useState<StaffPermissionUser | null>(null);
  const [savingRowId, setSavingRowId] = useState<string | null>(null);
  const [isLoadingUsers, setIsLoadingUsers] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [modalFeedback, setModalFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  useEffect(() => {
    editingRowIdRef.current = editingRowId;
  }, [editingRowId]);

  // Global toast shown briefly after saving permissions
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Load current logged-in user's permissions from /api/users (live from Supabase)
  useEffect(() => {
    if (sessionStatus === "loading") return;
    if (sessionStatus !== "authenticated" || !session?.user) {
      setPermissionsLoaded(true);
      return;
    }

    if (isAdminOrSuperAdmin) {
      setUserAllowedSections(ALL_KEYS);
      setPermissionsLoaded(true);
      return;
    }

    // Seed from JWT immediately if present, then refresh live from Supabase
    const initialFromSession = normalizePermissions(
      session.user.permissions,
      session.user.allowed_sections
    );
    if (initialFromSession.length > 0) {
      setUserAllowedSections(initialFromSession);
    }

    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/users", { cache: "no-store" });
        const json = await res.json().catch(() => ({}));
        if (!cancelled && res.ok && Array.isArray(json?.users)) {
          const sId = String(session.user.id || "").trim();
          const sUsername = String(session.user.username || "").trim().toLowerCase();
          const match = json.users.find(
            (u: { id?: string; username?: string }) =>
              (sId && u.id === sId) ||
              (sUsername && String(u.username || "").trim().toLowerCase() === sUsername)
          );
          if (match) {
            setUserAllowedSections(normalizePermissions(match.permissions, match.allowed_sections));
          }
        }
      } catch {
        // keep JWT/default fallback
      } finally {
        if (!cancelled) {
          setPermissionsLoaded(true);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [sessionStatus, session, isAdminOrSuperAdmin]);

  const allowedSections = useMemo<SectionKey[]>(() => {
    if (isAdminOrSuperAdmin) return ALL_KEYS;
    return userAllowedSections;
  }, [isAdminOrSuperAdmin, userAllowedSections]);

  const canAccessSection = useCallback(
    (key: SectionKey): boolean => {
      if (isAdminOrSuperAdmin) return true;
      return allowedSections.includes(key);
    },
    [isAdminOrSuperAdmin, allowedSections]
  );

  const firstAllowedHref = useMemo(() => {
    return getFirstAllowedHref(rawRole, allowedSections);
  }, [rawRole, allowedSections]);

  // Direct URL route protection for non-admin users
  const currentSectionKey = getSectionKeyForPath(pathname);
  const isRouteRestricted =
    sessionStatus === "authenticated" &&
    permissionsLoaded &&
    !isAdminOrSuperAdmin &&
    pathname !== "/login" &&
    Boolean(currentSectionKey && !allowedSections.includes(currentSectionKey));

  useEffect(() => {
    if (isRouteRestricted && firstAllowedHref && pathname !== firstAllowedHref) {
      router.replace(firstAllowedHref);
    }
  }, [isRouteRestricted, firstAllowedHref, pathname, router]);

  const canOpenAdminModal = isAdminOrSuperAdmin || allowedSections.includes("users");

  const fetchStaffUsersList = useCallback(async (opts?: { silent?: boolean }) => {
    const silent = Boolean(opts?.silent);
    if (!silent) {
      setIsLoadingUsers(true);
    }
    try {
      const res = await fetch("/api/users", { cache: "no-store" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !Array.isArray(json?.users)) {
        throw new Error(json?.error || "تعذر تحميل قائمة المستخدمين");
      }

      const parsedUsers: StaffPermissionUser[] = json.users.map(
        (u: {
          id: string;
          username: string;
          role?: string;
          name_ar?: string | null;
          name_en?: string | null;
          job_title?: string | null;
          permissions?: unknown;
          allowed_sections?: unknown;
          telegram_chat_id?: string | number | null;
          telegram_username?: string | null;
          telegram_link_code?: string | null;
          telegram_link_expires_at?: string | null;
          last_login_at?: string | null;
          last_seen_at?: string | null;
        }) => {
          const isAdminUser = isAdminRole(u.role);
          const telegramFields = normalizeTelegramFields(u as Record<string, unknown>);
          return {
            id: u.id,
            username: u.username,
            role: String(u.role || "STAFF"),
            name_ar: u.name_ar ?? null,
            name_en: u.name_en ?? null,
            job_title: u.job_title ?? null,
            permissions: isAdminUser
              ? [...ALL_KEYS]
              : normalizePermissions(u.permissions, u.allowed_sections),
            ...telegramFields,
            last_login_at: typeof u.last_login_at === "string" ? u.last_login_at : null,
            last_seen_at: typeof u.last_seen_at === "string" ? u.last_seen_at : null,
          };
        }
      );

      setStaffUsers(parsedUsers);
      if (!silent) {
        const initialDraft: Record<string, SectionKey[]> = {};
        for (const u of parsedUsers) {
          initialDraft[u.id] = [...u.permissions];
        }
        setDraftPermissions(initialDraft);
      } else {
        setDraftPermissions((prev) => {
          const next = { ...prev };
          for (const u of parsedUsers) {
            if (editingRowIdRef.current !== u.id && !(u.id in next)) {
              next[u.id] = [...u.permissions];
            }
          }
          return next;
        });
      }
    } catch (err: unknown) {
      if (!silent) {
        setModalFeedback({
          type: "error",
          text: err instanceof Error ? err.message : "تعذر تحميل قائمة المستخدمين",
        });
      }
    } finally {
      if (!silent) {
        setIsLoadingUsers(false);
      }
    }
  }, []);

  // Open Admin Permissions Modal and fetch all staff users from Supabase
  const openPermissionsModal = useCallback(async () => {
    if (!canOpenAdminModal) return;
    setIsModalOpen(true);
    setModalFeedback(null);
    setEditingRowId(null);
    await fetchStaffUsersList({ silent: false });
  }, [canOpenAdminModal, fetchStaffUsersList]);

  // Auto-refresh users list silently every 60 seconds while the Admin modal is open so online dots stay live
  useEffect(() => {
    if (!isModalOpen || !canOpenAdminModal) return;
    const intervalId = setInterval(() => {
      void fetchStaffUsersList({ silent: true });
    }, 60_000);
    return () => clearInterval(intervalId);
  }, [isModalOpen, canOpenAdminModal, fetchStaffUsersList]);

  const toggleUserSection = (userId: string, key: SectionKey) => {
    setDraftPermissions((prev) => {
      const current = prev[userId] || [];
      const exists = current.includes(key);
      const next = exists ? current.filter((k) => k !== key) : [...current, key];
      return { ...prev, [userId]: next };
    });
    if (modalFeedback) setModalFeedback(null);
  };

  const toggleAllForUser = (userId: string) => {
    setDraftPermissions((prev) => {
      const current = prev[userId] || [];
      const allSelected = current.length === ALL_KEYS.length;
      return {
        ...prev,
        [userId]: allSelected ? [] : [...ALL_KEYS],
      };
    });
    if (modalFeedback) setModalFeedback(null);
  };

  const handleTelegramUpdated = (userId: string, fields: TelegramUserLinkFields) => {
    setStaffUsers((prev) =>
      prev.map((u) => (u.id === userId ? { ...u, ...fields } : u))
    );
  };

  const handleOpenTelegramForRow = (userId: string) => {
    setEditingRowId(userId);
    setTimeout(() => {
      document
        .getElementById(`telegram-link-panel-${userId}`)
        ?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }, 60);
  };

  const handleSaveSingleUserPermissions = async (targetUser: StaffPermissionUser) => {
    if (savingRowId || isSaving) return;
    setSavingRowId(targetUser.id);
    setModalFeedback(null);
    try {
      const nextPerms = draftPermissions[targetUser.id] || [];
      const res = await fetch("/api/users", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: targetUser.id,
          permissions: nextPerms,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || "تعذر حفظ الصلاحيات في قاعدة البيانات");
      }

      const telegramRevoked =
        Boolean(json?.user?.telegram_revoked) ||
        (!isAdminRole(targetUser.role) && !nextPerms.includes("telegram_bot"));

      setStaffUsers((prev) =>
        prev.map((u) =>
          u.id === targetUser.id
            ? {
                ...u,
                permissions: nextPerms,
                ...(telegramRevoked
                  ? {
                      telegram_chat_id: null,
                      telegram_username: null,
                      telegram_link_code: null,
                      telegram_link_expires_at: null,
                    }
                  : {}),
              }
            : u
        )
      );

      if (session?.user?.id === targetUser.id) {
        setUserAllowedSections(nextPerms);
        if (updateSession) {
          await updateSession({ permissions: nextPerms, allowed_sections: nextPerms });
        }
      }

      const display = targetUser.name_ar || targetUser.name_en || targetUser.username;
      setModalFeedback({
        type: "success",
        text: `تم حفظ صلاحيات (${display}) بنجاح.`,
      });
      setToastMsg(`تم تحديث صلاحيات (${display}) بنجاح.`);
      setTimeout(() => setToastMsg(null), 3500);
      setEditingRowId(null);
    } catch (err: unknown) {
      setModalFeedback({
        type: "error",
        text: err instanceof Error ? err.message : "تعذر حفظ صلاحيات المستخدم",
      });
    } finally {
      setSavingRowId(null);
    }
  };

  const handleSavePermissions = async () => {
    const editableUsers = staffUsers.filter((u) => !isAdminRole(u.role));
    if (isSaving || editableUsers.length === 0) return;
    setIsSaving(true);
    setModalFeedback(null);
    try {
      const updates = editableUsers.map((u) => ({
        id: u.id,
        permissions: draftPermissions[u.id] || [],
        allowed_sections: draftPermissions[u.id] || [],
      }));

      const res = await fetch("/api/users", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ permissions_updates: updates }),
      });

      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || "تعذر حفظ الصلاحيات في قاعدة البيانات");
      }

      const updatedMap = new Map<string, boolean>();
      if (Array.isArray(json?.updated)) {
        for (const item of json.updated) {
          if (item?.id) updatedMap.set(item.id, Boolean(item.telegram_revoked));
        }
      }

      setStaffUsers((prev) =>
        prev.map((u) => {
          if (isAdminRole(u.role)) return u;
          const nextPerms = draftPermissions[u.id] || [];
          const telegramRevoked =
            updatedMap.get(u.id) || !nextPerms.includes("telegram_bot");
          return {
            ...u,
            permissions: nextPerms,
            ...(telegramRevoked
              ? {
                  telegram_chat_id: null,
                  telegram_username: null,
                  telegram_link_code: null,
                  telegram_link_expires_at: null,
                }
              : {}),
          };
        })
      );

      if (session?.user?.id) {
        const selfUpdate = updates.find((item) => item.id === session.user.id);
        if (selfUpdate) {
          setUserAllowedSections(selfUpdate.permissions);
          if (updateSession) {
            await updateSession({
              permissions: selfUpdate.permissions,
              allowed_sections: selfUpdate.permissions,
            });
          }
        }
      }

      setModalFeedback({
        type: "success",
        text: "تم حفظ صلاحيات جميع المستخدمين في قاعدة البيانات بنجاح.",
      });
      setToastMsg("تم حفظ صلاحيات المستخدمين بنجاح.");
      setTimeout(() => setToastMsg(null), 4000);
      setEditingRowId(null);
    } catch (err: unknown) {
      setModalFeedback({
        type: "error",
        text: err instanceof Error ? err.message : "تعذر حفظ الصلاحيات",
      });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <SectionPermissionsContext.Provider
      value={{
        isAdminOrSuperAdmin,
        permissionsLoaded,
        allowedSections,
        canAccessSection,
        firstAllowedHref,
        openPermissionsModal,
      }}
    >
      {isRouteRestricted ? (
        <div className="flex-1 min-h-screen flex items-center justify-center p-6" dir="rtl">
          <div className="rounded-2xl bg-white/[0.06] backdrop-blur-md border border-white/20 px-6 py-5 flex items-center gap-3 text-white text-sm font-bold">
            <Loader2 size={18} className="animate-spin text-sky-300" />
            <span>جاري التحويل إلى القسم المصرح به...</span>
          </div>
        </div>
      ) : (
        children
      )}

      {/* Confirmation Toast */}
      {toastMsg && (
        <div
          className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[150] flex items-center gap-2.5 px-5 py-3 rounded-2xl bg-emerald-950/90 border border-emerald-400/40 text-emerald-100 text-xs font-extrabold shadow-2xl backdrop-blur-xl"
          dir="rtl"
        >
          <CheckCircle2 size={16} className="text-emerald-300 shrink-0" />
          <span>{toastMsg}</span>
        </div>
      )}

      {/* Admin Users & Permissions Management Modal */}
      {isModalOpen && canOpenAdminModal && (
        <div
          className="fixed inset-0 z-[140] flex items-center justify-center p-4 bg-black/70 backdrop-blur-md"
          dir="rtl"
          onClick={(e) => {
            if (e.target === e.currentTarget) setIsModalOpen(false);
          }}
        >
          <div className="w-full max-w-4xl max-h-[88vh] flex flex-col rounded-3xl bg-[#0b111b]/90 backdrop-blur-2xl border border-white/20 shadow-[0_24px_64px_rgba(0,0,0,0.75),inset_0_1px_0_rgba(255,255,255,0.2)] text-white overflow-hidden">
            {/* Modal Header */}
            <div className="flex items-center justify-between gap-4 px-6 py-5 border-b border-white/15 bg-white/[0.04] shrink-0">
              <div className="flex items-center gap-3.5">
                <div className="w-11 h-11 rounded-2xl bg-sky-500/20 border border-sky-300/35 flex items-center justify-center shrink-0">
                  <ShieldCheck size={22} className="text-sky-300" />
                </div>
                <div>
                  <h2 className="text-lg font-extrabold text-white">
                    إدارة المستخدمين وصلاحيات الأقسام
                  </h2>
                  <p className="text-xs text-white/65 font-medium mt-0.5">
                    اضغط &quot;تعديل الصلاحيات&quot; أو &quot;ربط تيليجرام&quot; بجانب أي مستخدم لتحديث وصوله للأقسام أو ربط حسابه ببوت تيليجرام مباشرة.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                aria-label="إغلاق"
                className="p-2 rounded-xl text-white/70 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
              >
                <X size={20} />
              </button>
            </div>

            {/* Modal Body */}
            <div className="flex-1 overflow-y-auto p-6 space-y-4">
              {modalFeedback && (
                <div
                  className={`flex items-center gap-2.5 px-4 py-3 rounded-2xl border text-xs font-bold ${
                    modalFeedback.type === "success"
                      ? "bg-emerald-500/15 border-emerald-400/35 text-emerald-100"
                      : "bg-rose-500/15 border-rose-400/35 text-rose-200"
                  }`}
                >
                  {modalFeedback.type === "success" ? (
                    <CheckCircle2 size={16} className="text-emerald-300 shrink-0" />
                  ) : (
                    <AlertCircle size={16} className="text-rose-300 shrink-0" />
                  )}
                  <span>{modalFeedback.text}</span>
                </div>
              )}

              {isLoadingUsers ? (
                <div className="py-16 flex flex-col items-center justify-center gap-3 text-white/70">
                  <Loader2 size={28} className="animate-spin text-sky-300" />
                  <span className="text-sm font-bold">جاري تحميل المستخدمين وصلاحياتهم...</span>
                </div>
              ) : staffUsers.length === 0 ? (
                <div className="py-14 text-center rounded-2xl bg-white/[0.03] border border-white/10">
                  <Users size={30} className="mx-auto text-white/40 mb-2" />
                  <p className="text-sm font-bold text-white/75">لا يوجد مستخدمون مسجلون حالياً.</p>
                </div>
              ) : (
                <div className="space-y-3.5">
                  {staffUsers.map((user) => {
                    const isUserAdmin = isAdminRole(user.role);
                    const displayName = user.name_ar || user.name_en || user.username;
                    const selected = isUserAdmin ? ALL_KEYS : draftPermissions[user.id] || [];
                    const allSelected = selected.length === ALL_KEYS.length;
                    const isRowEditing = editingRowId === user.id;
                    const isOnline = isUserCurrentlyOnline(user.last_seen_at);
                    const lastLoginLabel = formatRiyadhDateTimeEn(user.last_login_at);

                    return (
                      <div
                        key={user.id}
                        className="rounded-2xl bg-white/[0.04] border border-white/15 p-4 md:p-5 space-y-4 transition-all"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-center gap-3">
                            <div className="relative w-10 h-10 rounded-full bg-white/10 border border-white/20 flex items-center justify-center font-extrabold text-xs text-white shrink-0">
                              {displayName.slice(0, 2).toUpperCase()}
                              <span
                                className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-[#0b111b] ${
                                  isOnline
                                    ? "bg-emerald-400 animate-pulse shadow-[0_0_8px_rgba(52,211,153,0.9)]"
                                    : "bg-slate-500"
                                }`}
                                title={isOnline ? "متصل الآن" : "غير متصل"}
                              />
                            </div>
                            <div>
                              <div className="text-sm font-extrabold text-white flex items-center gap-2 flex-wrap">
                                <span>{displayName}</span>
                                <span
                                  className="text-[11px] font-mono font-bold px-2 py-0.5 rounded-full bg-white/10 border border-white/15 text-white/80"
                                  dir="ltr"
                                  lang="en"
                                >
                                  {selected.length}/{ALL_KEYS.length}
                                </span>
                                {user.role && (
                                  <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-sky-500/15 border border-sky-400/30 text-sky-200">
                                    {user.role}
                                  </span>
                                )}
                                {isOnline ? (
                                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/35 text-emerald-200 text-[10px] font-bold">
                                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                                    متصل الآن
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-white/[0.04] border border-white/15 text-slate-400 text-[10px] font-bold">
                                    <span className="w-1.5 h-1.5 rounded-full bg-slate-500" />
                                    غير متصل
                                  </span>
                                )}
                                <TelegramStatusBadge
                                  chatId={user.telegram_chat_id}
                                  telegramUsername={user.telegram_username}
                                  compact
                                />
                              </div>
                              <div className="text-xs text-white/60 font-medium mt-0.5">
                                {user.job_title || user.role}
                                {user.username ? ` • @${user.username}` : ""}
                              </div>
                              <div className="flex items-center gap-1.5 text-[11px] text-white/55 font-medium mt-1">
                                <Clock size={11} className="text-white/45 shrink-0" />
                                <span>آخر دخول:</span>
                                {lastLoginLabel ? (
                                  <span
                                    className="font-mono text-slate-200 font-semibold"
                                    dir="ltr"
                                    lang="en"
                                  >
                                    {lastLoginLabel}
                                  </span>
                                ) : (
                                  <span className="text-slate-400">لم يسجل دخول بعد</span>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 flex-wrap">
                            {isUserAdmin ? (
                              <>
                                <span className="px-3 py-1.5 rounded-xl bg-emerald-500/15 border border-emerald-400/30 text-emerald-200 text-xs font-bold">
                                  صلاحيات كاملة تلقائياً (Admin)
                                </span>
                                {isAdminOrSuperAdmin && (
                                  <button
                                    type="button"
                                    onClick={() => setAuditModalUser(user)}
                                    className="px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-cyan-500/20 border border-white/15 hover:border-cyan-400/40 text-slate-100 hover:text-cyan-100 text-xs font-extrabold transition-all flex items-center gap-1.5 cursor-pointer"
                                  >
                                    <History size={13} />
                                    <span>سجل العمليات</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() =>
                                    setEditingRowId((prev) => (prev === user.id ? null : user.id))
                                  }
                                  className={`px-3.5 py-1.5 rounded-xl border text-xs font-extrabold transition-all flex items-center gap-1.5 cursor-pointer ${
                                    isRowEditing
                                      ? "bg-white/15 border-white/30 text-white"
                                      : "bg-sky-500/15 hover:bg-sky-500/25 border-sky-400/35 text-sky-100"
                                  }`}
                                >
                                  <Pencil size={13} />
                                  <span>{isRowEditing ? "إخفاء" : "ربط تيليجرام"}</span>
                                </button>
                              </>
                            ) : (
                              <>
                                {!isRowEditing && (
                                  <div className="hidden sm:flex items-center gap-1 flex-wrap max-w-[300px]">
                                    {ALL_MODULE_PERMISSIONS.filter((m) => selected.includes(m.key)).map(
                                      (m) => (
                                        <span
                                          key={m.key}
                                          className="px-2 py-0.5 rounded-lg bg-white/[0.06] border border-white/15 text-[11px] text-slate-200 font-semibold"
                                        >
                                          {m.labelAr}
                                        </span>
                                      )
                                    )}
                                  </div>
                                )}
                                {isAdminOrSuperAdmin && (
                                  <button
                                    type="button"
                                    onClick={() => setAuditModalUser(user)}
                                    className="px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-cyan-500/20 border border-white/15 hover:border-cyan-400/40 text-slate-100 hover:text-cyan-100 text-xs font-extrabold transition-all flex items-center gap-1.5 cursor-pointer"
                                  >
                                    <History size={13} />
                                    <span>سجل العمليات</span>
                                  </button>
                                )}
                                {user.permissions.includes("telegram_bot") && (
                                  <button
                                    type="button"
                                    onClick={() => handleOpenTelegramForRow(user.id)}
                                    className={`px-3 py-1.5 rounded-xl border text-xs font-extrabold transition-all flex items-center gap-1.5 cursor-pointer ${
                                      user.telegram_chat_id
                                        ? "bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-400/35 text-emerald-100"
                                        : "bg-sky-500/15 hover:bg-sky-500/25 border-sky-400/35 text-sky-100"
                                    }`}
                                  >
                                    <Send size={13} />
                                    <span>ربط تيليجرام</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() =>
                                    setEditingRowId((prev) => (prev === user.id ? null : user.id))
                                  }
                                  className={`px-3.5 py-1.5 rounded-xl border text-xs font-extrabold transition-all flex items-center gap-1.5 cursor-pointer ${
                                    isRowEditing
                                      ? "bg-white/15 border-white/30 text-white"
                                      : "bg-sky-500/15 hover:bg-sky-500/25 border-sky-400/35 text-sky-100"
                                  }`}
                                >
                                  <Pencil size={13} />
                                  <span>{isRowEditing ? "إخفاء" : "تعديل الصلاحيات"}</span>
                                </button>
                              </>
                            )}
                          </div>
                        </div>

                        {isRowEditing && (
                          <div className="pt-3 border-t border-white/10 space-y-4">
                            {!isUserAdmin && (
                              <div className="space-y-3">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-xs font-bold text-white/75">
                                    الأقسام المصرح بها لـ ({displayName}):
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => toggleAllForUser(user.id)}
                                    className="px-3 py-1 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-[11px] font-bold text-white/85 transition-colors cursor-pointer"
                                  >
                                    {allSelected ? "إلغاء تحديد الكل" : "تحديد جميع الأقسام"}
                                  </button>
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                                  {ALL_MODULE_PERMISSIONS.map((sec) => {
                                    const checked = selected.includes(sec.key);
                                    return (
                                      <label
                                        key={sec.key}
                                        className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl border transition-all cursor-pointer select-none ${
                                          checked
                                            ? "bg-sky-500/20 border-sky-300/45 text-white shadow-sm"
                                            : "bg-black/25 border-white/10 text-white/65 hover:bg-white/[0.06] hover:text-white/90"
                                        }`}
                                      >
                                        <input
                                          type="checkbox"
                                          checked={checked}
                                          onChange={() => toggleUserSection(user.id, sec.key)}
                                          className="sr-only"
                                        />
                                        <span
                                          className={`w-4 h-4 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                                            checked
                                              ? "bg-sky-400 border-sky-300 text-slate-950"
                                              : "bg-transparent border-white/30"
                                          }`}
                                        >
                                          {checked && <Check size={12} strokeWidth={3} />}
                                        </span>
                                        <span className="text-xs font-bold leading-snug">
                                          {sec.labelAr}
                                        </span>
                                      </label>
                                    );
                                  })}
                                </div>

                                <div className="flex justify-end pt-1">
                                  <button
                                    type="button"
                                    onClick={() => void handleSaveSingleUserPermissions(user)}
                                    disabled={savingRowId === user.id || isSaving}
                                    className="px-4 py-2 rounded-xl bg-emerald-500/25 hover:bg-emerald-500/35 border border-emerald-300/45 text-emerald-100 text-xs font-extrabold transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                                  >
                                    {savingRowId === user.id ? (
                                      <Loader2 size={14} className="animate-spin" />
                                    ) : (
                                      <Save size={14} />
                                    )}
                                    <span>حفظ صلاحيات {displayName}</span>
                                  </button>
                                </div>
                              </div>
                            )}

                            {!isUserAdmin &&
                              !selected.includes("telegram_bot") &&
                              (user.telegram_chat_id || user.telegram_link_code) && (
                                <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-rose-500/15 border border-rose-400/35 text-rose-200 text-xs font-bold">
                                  <AlertCircle size={15} className="text-rose-300 shrink-0" />
                                  <span>
                                    تنبيه: تم إلغاء تحديد صلاحية Zahi agent — عند الحفظ سيتم إلغاء ربط تيليجرام وحذف كود الربط تلقائياً لهذا المستخدم.
                                  </span>
                                </div>
                              )}

                            {(isUserAdmin ||
                              selected.includes("telegram_bot") ||
                              user.permissions.includes("telegram_bot")) && (
                              <div id={`telegram-link-panel-${user.id}`}>
                                <TelegramLinkSection
                                  target={user}
                                  mode="admin"
                                  title="ربط Zahi agent (تيليجرام)"
                                  onUpdated={(fields) => handleTelegramUpdated(user.id, fields)}
                                  onNotify={(msg) => {
                                    setModalFeedback({ type: "success", text: msg });
                                    setToastMsg(msg);
                                    setTimeout(() => setToastMsg(null), 3500);
                                  }}
                                />
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="flex items-center justify-between gap-3 px-6 py-4 border-t border-white/15 bg-white/[0.04] shrink-0">
              <span className="text-[11px] text-white/55 font-medium">
                حسابات المديرين (ADMIN / SUPERADMIN) تملك صلاحية الوصول الكامل لجميع الأقسام تلقائياً.
              </span>
              <div className="flex items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/20 text-xs font-bold text-white/85 transition-colors cursor-pointer"
                >
                  إغلاق
                </button>
                <button
                  type="button"
                  onClick={handleSavePermissions}
                  disabled={isSaving || isLoadingUsers || staffUsers.filter((u) => !isAdminRole(u.role)).length === 0}
                  className="px-5 py-2.5 rounded-xl bg-emerald-500/25 hover:bg-emerald-500/35 border border-emerald-300/45 text-emerald-100 text-xs font-extrabold transition-all flex items-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {isSaving ? (
                    <Loader2 size={15} className="animate-spin" />
                  ) : (
                    <Save size={15} />
                  )}
                  <span>حفظ الكل</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Admin Per-User Audit Log Modal */}
      {auditModalUser && isAdminOrSuperAdmin && (
        <UserAuditLogModal
          user={auditModalUser}
          onClose={() => setAuditModalUser(null)}
        />
      )}
    </SectionPermissionsContext.Provider>
  );
}
