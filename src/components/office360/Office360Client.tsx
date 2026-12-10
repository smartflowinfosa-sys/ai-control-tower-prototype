"use client";

import React, { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import {
  Building2,
  Briefcase,
  Wallet,
  Package,
  ChefHat,
  Users,
  Plus,
  RefreshCw,
  Clock,
  CheckCircle2,
  Play,
  RotateCcw,
  Trash2,
  X,
  Calendar,
  AlertCircle,
  Loader2,
  Lock,
  Sparkles,
  ChevronLeft,
  Compass,
  LayoutGrid,
  UsersRound,
  Bot,
} from "lucide-react";
import { ALL_MODULE_PERMISSIONS, isAdminRole } from "@/lib/permissions";
import { toEnglishDigits } from "@/lib/telegramLinking";
import {
  formatRiyadhDateTimeEn,
  isUserCurrentlyOnline,
} from "@/components/common/UserAuditLogModal";
import {
  OFFICE_360_DEPARTMENTS,
  OFFICE_360_TASK_PRIORITY_META,
  OFFICE_360_TASK_STATUS_META,
  buildDepartmentTargetUsername,
  getDepartmentFromTargetUsername,
  getDepartmentLabelAr,
  getEmployeeAvatarSrc,
  isDepartmentTargetUsername,
  type Office360ActiveMeeting,
  type Office360DepartmentKey,
  type Office360DepartmentMeta,
  type Office360Kpis,
  type Office360PrimaryDepartmentKey,
  type Office360Task,
  type Office360TaskPriority,
  type Office360TaskStatus,
  type Office360User,
  type Office360ZahiAgentSummary,
} from "@/lib/office360";
import SpatialFloorplan360, {
  type FloorplanSpotlightKey,
} from "@/components/office360/SpatialFloorplan360";
import { ZahiAgentOfficeDrawer } from "@/components/office360/MeetingAndAgentDrawers";
import CleanDeadlineInput from "@/components/office360/CleanDeadlineInput";
import DepartmentTasksBanner from "@/components/office360/DepartmentTasksBanner";

const englishNumericStyle: CSSProperties = {
  fontFamily:
    'var(--font-inter), system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif',
  fontFeatureSettings: '"locl" 0, "lnum" 1, "tnum" 1',
  fontVariantNumeric: "lining-nums tabular-nums",
  direction: "ltr",
};

interface CurrentUserContext {
  id: string | null;
  username: string;
  displayName: string;
  role: string;
  isAdmin: boolean;
  department: Office360DepartmentKey;
  permissions: string[];
}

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

function DepartmentIcon({ deptKey, size = 20 }: { deptKey: Office360DepartmentKey; size?: number }) {
  switch (deptKey) {
    case "projects":
      return <Briefcase size={size} />;
    case "finance":
      return <Wallet size={size} />;
    case "warehouse":
      return <Package size={size} />;
    case "kitchen":
      return <ChefHat size={size} />;
    default:
      return <Users size={size} />;
  }
}

function getDeptKpiSnippets(
  deptKey: Office360DepartmentKey,
  kpis: Office360Kpis | null
): Array<{ label: string; value: string | null; accent?: string }> {
  if (!kpis) return [];
  if (deptKey === "projects") {
    return [
      {
        label: "أوامر شراء نشطة",
        value: kpis.activePosCount !== null ? fmtNum(kpis.activePosCount) : null,
        accent: "text-cyan-200",
      },
      {
        label: "تنبيهات نواقص المخزون",
        value: kpis.criticalInventoryCount !== null ? fmtNum(kpis.criticalInventoryCount) : null,
        accent:
          kpis.criticalInventoryCount && kpis.criticalInventoryCount > 0
            ? "text-rose-200"
            : "text-emerald-200",
      },
    ];
  }
  if (deptKey === "finance") {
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
        label: "دفعات / فواتير معلقة",
        value: kpis.pendingInvoicesCount !== null ? fmtNum(kpis.pendingInvoicesCount) : null,
        accent: "text-amber-100",
      },
    ];
  }
  if (deptKey === "warehouse") {
    return [
      {
        label: "نواقص تحت حد الطلب",
        value: kpis.criticalInventoryCount !== null ? fmtNum(kpis.criticalInventoryCount) : null,
        accent:
          kpis.criticalInventoryCount && kpis.criticalInventoryCount > 0
            ? "text-rose-200"
            : "text-emerald-200",
      },
      {
        label: "جاهزية المستودع",
        value:
          kpis.warehouseReadinessPct !== null
            ? `${fmtNum(kpis.warehouseReadinessPct)}%`
            : null,
        accent: "text-blue-200",
      },
    ];
  }
  if (deptKey === "kitchen") {
    return [
      {
        label: kpis.boqReportDate
          ? `وجبات BOQ (${toEnglishDigits(kpis.boqReportDate)})`
          : "وجبات BOQ اليوم",
        value: kpis.todayBoqMeals !== null ? fmtNum(kpis.todayBoqMeals) : null,
        accent: "text-orange-200",
      },
      {
        label: "تنبيهات رصيد الإنتاج",
        value: kpis.productionAlertsCount !== null ? fmtNum(kpis.productionAlertsCount) : null,
        accent:
          kpis.productionAlertsCount && kpis.productionAlertsCount > 0
            ? "text-rose-200"
            : "text-emerald-200",
      },
    ];
  }
  return [
    {
      label: "أوامر نشطة",
      value: kpis.activePosCount !== null ? fmtNum(kpis.activePosCount) : null,
      accent: "text-slate-200",
    },
  ];
}

export default function Office360Client() {
  const [currentUser, setCurrentUser] = useState<CurrentUserContext | null>(null);
  const [users, setUsers] = useState<Office360User[]>([]);
  const [tasks, setTasks] = useState<Office360Task[]>([]);
  const [kpis, setKpis] = useState<Office360Kpis | null>(null);
  const [zahiAgent, setZahiAgent] = useState<Office360ZahiAgentSummary>({
    autonomy_level: "semi_auto",
    auto_approve_max_amount: 1000,
    auto_approve_max_qty: 50,
    executedCount: 0,
    recentActions: [],
  });
  const [activeMeeting, setActiveMeeting] = useState<Office360ActiveMeeting | null>(null);

  const [viewMode, setViewMode] = useState<"360" | "cards">("360");
  const [spotlight, setSpotlight] = useState<FloorplanSpotlightKey>("all");

  const [isZahiAgentDrawerOpen, setIsZahiAgentDrawerOpen] = useState<boolean>(false);

  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const [departmentFilter, setDepartmentFilter] = useState<
    "all" | Office360PrimaryDepartmentKey
  >("all");

  // Slide-over Desk Drawer state
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [drawerTaskTab, setDrawerTaskTab] = useState<"active" | "completed">("active");
  const [focusAssignInDrawer, setFocusAssignInDrawer] = useState<boolean>(false);

  // Drawer inline task creation form
  const [drawerTitle, setDrawerTitle] = useState<string>("");
  const [drawerDesc, setDrawerDesc] = useState<string>("");
  const [drawerPriority, setDrawerPriority] = useState<Office360TaskPriority>("medium");
  const [drawerDueDate, setDrawerDueDate] = useState<string>("");
  const [isSubmittingDrawerTask, setIsSubmittingDrawerTask] = useState<boolean>(false);

  // Global "+ مهمة جديدة" modal state
  const [isNewTaskModalOpen, setIsNewTaskModalOpen] = useState<boolean>(false);
  const [modalTargetMode, setModalTargetMode] = useState<"employee" | "department">("employee");
  const [modalTargetDepartment, setModalTargetDepartment] =
    useState<Office360PrimaryDepartmentKey>("projects");
  const [modalAssigneeUsername, setModalAssigneeUsername] = useState<string>("");
  const [modalTitle, setModalTitle] = useState<string>("");
  const [modalDesc, setModalDesc] = useState<string>("");
  const [modalPriority, setModalPriority] = useState<Office360TaskPriority>("medium");
  const [modalDueDate, setModalDueDate] = useState<string>("");
  const [isSubmittingModalTask, setIsSubmittingModalTask] = useState<boolean>(false);

  const [updatingTaskId, setUpdatingTaskId] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 4000);
  }, []);

  const fetchOfficeData = useCallback(async (opts?: { silent?: boolean }) => {
    const silent = Boolean(opts?.silent);
    if (!silent) {
      setIsLoading(true);
    } else {
      setIsRefreshing(true);
    }
    try {
      const res = await fetch("/api/office-360", { cache: "no-store" });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || `HTTP error ${res.status}`);
      }
      setCurrentUser(json.currentUser || null);
      setUsers(Array.isArray(json.users) ? json.users : []);
      setTasks(Array.isArray(json.tasks) ? json.tasks : []);
      setKpis(json.kpis || null);
      if (json.zahiAgent) setZahiAgent(json.zahiAgent);
      setActiveMeeting(json.activeMeeting || null);
      setErrorMsg(null);
    } catch (err: unknown) {
      if (!silent) {
        setErrorMsg(err instanceof Error ? err.message : "تعذر تحميل بيانات Zahi workplace");
      }
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void fetchOfficeData({ silent: false });
  }, [fetchOfficeData]);

  // Auto-refresh presence & tasks silently every 45 seconds
  useEffect(() => {
    const intervalId = setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") {
        void fetchOfficeData({ silent: true });
      }
    }, 45_000);
    return () => clearInterval(intervalId);
  }, [fetchOfficeData]);

  const onlineStaffCount = useMemo(
    () => users.filter((u) => isUserCurrentlyOnline(u.last_seen_at)).length,
    [users]
  );

  const usersByDepartment = useMemo(() => {
    const map: Record<Office360DepartmentKey, Office360User[]> = {
      projects: [],
      finance: [],
      warehouse: [],
      kitchen: [],
      operations: [],
    };
    for (const u of users) {
      const key = u.department in map ? u.department : "operations";
      map[key].push(u);
    }
    return map;
  }, [users]);

  const tasksByUsername = useMemo(() => {
    const map = new Map<string, Office360Task[]>();
    for (const t of tasks) {
      if (isDepartmentTargetUsername(t.assigned_to_username)) continue;
      const key = t.assigned_to_username.trim().toLowerCase();
      const list = map.get(key) || [];
      list.push(t);
      map.set(key, list);
    }
    return map;
  }, [tasks]);

  const departmentTasks = useMemo(() => {
    const map: Record<Office360PrimaryDepartmentKey, Office360Task[]> = {
      projects: [],
      finance: [],
      warehouse: [],
      kitchen: [],
    };
    for (const t of tasks) {
      const deptKey = getDepartmentFromTargetUsername(t.assigned_to_username);
      if (deptKey && deptKey in map) {
        map[deptKey].push(t);
      }
    }
    return map;
  }, [tasks]);

  const canAssignToUser = useCallback(
    (target: Office360User): boolean => {
      if (!currentUser) return false;
      if (currentUser.isAdmin) return true;
      const isSelf =
        target.username.trim().toLowerCase() === currentUser.username.trim().toLowerCase();
      const isSameDept =
        currentUser.department !== "operations" &&
        target.department === currentUser.department;
      return isSelf || isSameDept;
    },
    [currentUser]
  );

  const canAssignToDepartment = useCallback(
    (deptKey: Office360PrimaryDepartmentKey): boolean => {
      if (!currentUser) return false;
      if (currentUser.isAdmin) return true;
      return currentUser.department === deptKey;
    },
    [currentUser]
  );

  const assignableDepartments = useMemo(
    () => OFFICE_360_DEPARTMENTS.filter((d) => canAssignToDepartment(d.key)),
    [canAssignToDepartment]
  );

  const canUpdateTaskStatus = useCallback(
    (task: Office360Task): boolean => {
      if (!currentUser) return false;
      if (currentUser.isAdmin) return true;
      if (isDepartmentTargetUsername(task.assigned_to_username)) {
        const targetDept = getDepartmentFromTargetUsername(task.assigned_to_username);
        return Boolean(targetDept && targetDept === currentUser.department);
      }
      return (
        task.assigned_to_username.trim().toLowerCase() ===
        currentUser.username.trim().toLowerCase()
      );
    },
    [currentUser]
  );

  const assignableUsers = useMemo(
    () => users.filter((u) => canAssignToUser(u)),
    [users, canAssignToUser]
  );

  const selectedUser = useMemo(
    () => users.find((u) => u.id === selectedUserId) || null,
    [users, selectedUserId]
  );

  // Include both personal tasks AND department-wide (`DEPT:...`) tasks in every member's drawer
  const selectedUserTasks = useMemo(() => {
    if (!selectedUser) return [];
    const unameLower = selectedUser.username.trim().toLowerCase();
    const userDept = selectedUser.department;
    return tasks.filter((t) => {
      if (isDepartmentTargetUsername(t.assigned_to_username)) {
        return getDepartmentFromTargetUsername(t.assigned_to_username) === userDept;
      }
      return t.assigned_to_username.trim().toLowerCase() === unameLower;
    });
  }, [selectedUser, tasks]);

  const openDeskDrawer = (user: Office360User, focusAssign = false) => {
    setSelectedUserId(user.id);
    setDrawerTaskTab("active");
    setFocusAssignInDrawer(focusAssign);
    setDrawerTitle("");
    setDrawerDesc("");
    setDrawerPriority("medium");
    setDrawerDueDate("");
  };

  const openGlobalNewTaskModal = (presetDepartment?: Office360PrimaryDepartmentKey) => {
    const defaultAssignee =
      assignableUsers.find(
        (u) =>
          currentUser &&
          u.username.toLowerCase() === currentUser.username.toLowerCase()
      ) || assignableUsers[0];
    setModalAssigneeUsername(defaultAssignee?.username || "");
    if (presetDepartment) {
      setModalTargetMode("department");
      setModalTargetDepartment(presetDepartment);
    } else {
      setModalTargetMode(assignableUsers.length > 0 ? "employee" : "department");
      setModalTargetDepartment(assignableDepartments[0]?.key || "projects");
    }
    setModalTitle("");
    setModalDesc("");
    setModalPriority("medium");
    setModalDueDate("");
    setIsNewTaskModalOpen(true);
  };

  const handleCreateTask = async (
    payload: {
      title: string;
      description: string;
      priority: Office360TaskPriority;
      due_date: string;
      assigneeUsername: string;
    },
    source: "drawer" | "modal"
  ): Promise<boolean> => {
    if (!payload.title.trim()) {
      setErrorMsg("يرجى إدخال عنوان المهمة.");
      return false;
    }

    const rawAssignee = payload.assigneeUsername.trim();
    const isDeptTarget = isDepartmentTargetUsername(rawAssignee);
    const deptTargetKey = isDeptTarget
      ? getDepartmentFromTargetUsername(rawAssignee)
      : null;
    const targetUser = isDeptTarget
      ? null
      : users.find((u) => u.username.toLowerCase() === rawAssignee.toLowerCase()) || null;

    if (!isDeptTarget && !targetUser) {
      setErrorMsg("يرجى اختيار الموظف أو القسم المسندة إليه المهمة.");
      return false;
    }
    if (isDeptTarget && !deptTargetKey) {
      setErrorMsg("يرجى اختيار القسم المستهدف.");
      return false;
    }

    if (source === "drawer") setIsSubmittingDrawerTask(true);
    else if (source === "modal") setIsSubmittingModalTask(true);
    setErrorMsg(null);

    try {
      const res = await fetch("/api/office-360", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: payload.title.trim(),
          description: payload.description.trim() || null,
          department: deptTargetKey ? deptTargetKey : targetUser!.department,
          assigned_to_username: deptTargetKey
            ? buildDepartmentTargetUsername(deptTargetKey)
            : targetUser!.username,
          assigned_to_name: deptTargetKey
            ? getDepartmentLabelAr(deptTargetKey)
            : targetUser!.name_ar || targetUser!.name_en || targetUser!.username,
          priority: payload.priority,
          due_date: payload.due_date || null,
        }),
      });

      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || "تعذر إسناد المهمة");
      }

      if (json.task) {
        setTasks((prev) => [json.task, ...prev]);
      } else {
        void fetchOfficeData({ silent: true });
      }

      if (source === "drawer") {
        setDrawerTitle("");
        setDrawerDesc("");
        setDrawerPriority("medium");
        setDrawerDueDate("");
        setFocusAssignInDrawer(false);
      } else if (source === "modal") {
        setIsNewTaskModalOpen(false);
      }

      showToast(json.message || "تم إسناد المهمة بنجاح ✅");
      return true;
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : "حدث خطأ أثناء إسناد المهمة");
      return false;
    } finally {
      if (source === "drawer") setIsSubmittingDrawerTask(false);
      else if (source === "modal") setIsSubmittingModalTask(false);
    }
  };

  const handleUpdateTaskStatus = async (taskId: string, nextStatus: Office360TaskStatus) => {
    if (updatingTaskId) return;
    setUpdatingTaskId(taskId);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/office-360", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: taskId, status: nextStatus }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || "تعذر تحديث حالة المهمة");
      }
      if (json.task) {
        setTasks((prev) => prev.map((t) => (t.id === taskId ? json.task : t)));
      }
      showToast(json.message || "تم تحديث حالة المهمة.");
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : "حدث خطأ أثناء تحديث المهمة");
    } finally {
      setUpdatingTaskId(null);
    }
  };

  const handleDeleteTask = async (taskId: string) => {
    if (updatingTaskId || !currentUser?.isAdmin) return;
    setUpdatingTaskId(taskId);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/office-360", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: taskId, action: "delete" }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || "تعذر حذف المهمة");
      }
      setTasks((prev) => prev.filter((t) => t.id !== taskId));
      showToast("تم حذف المهمة بنجاح.");
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : "تعذر حذف المهمة");
    } finally {
      setUpdatingTaskId(null);
    }
  };

  const visibleDepartments: Office360DepartmentMeta[] = useMemo(() => {
    if (departmentFilter === "all") return OFFICE_360_DEPARTMENTS;
    return OFFICE_360_DEPARTMENTS.filter((d) => d.key === departmentFilter);
  }, [departmentFilter]);

  const fallbackUsers = usersByDepartment.operations;

  const renderDeskCard = (user: Office360User, deptAccentClasses: string) => {
    const online = isUserCurrentlyOnline(user.last_seen_at);
    const lastLoginLabel = formatRiyadhDateTimeEn(user.last_login_at);
    const displayName = user.name_ar || user.name_en || user.username;
    const isTargetAdmin = isAdminRole(user.role);
    const userTasks = tasksByUsername.get(user.username.trim().toLowerCase()) || [];
    const activeTasks = userTasks.filter((t) => t.status !== "completed");
    const spotlightTask =
      activeTasks.find((t) => t.status === "in_progress") || activeTasks[0] || null;
    const deskKpis = getDeptKpiSnippets(user.department, kpis);
    const allowedAssign = canAssignToUser(user);

    return (
      <div
        key={user.id}
        role="button"
        tabIndex={0}
        onClick={() => openDeskDrawer(user, false)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            openDeskDrawer(user, false);
          }
        }}
        className="group text-right rounded-2xl bg-[#0b131d]/75 hover:bg-[#0e1a28]/90 border border-white/15 hover:border-white/30 p-4 space-y-3.5 transition-all cursor-pointer shadow-[0_8px_24px_rgba(0,0,0,0.32)] hover:shadow-[0_12px_32px_rgba(0,0,0,0.48)]"
      >
        {/* Top Employee Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="relative w-[52px] h-[52px] rounded-full bg-slate-900/90 ring-2 ring-white/20 flex items-center justify-center font-extrabold text-sm text-white shrink-0">
              <img
                src={getEmployeeAvatarSrc(user)}
                alt={displayName}
                className="w-full h-full rounded-full object-cover object-top brightness-95 contrast-105"
              />
              <span className="pointer-events-none absolute inset-0 rounded-full shadow-[inset_0_0_14px_rgba(5,14,20,0.72)] ring-1 ring-inset ring-white/15" />
              <span
                className={`absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full border-2 border-[#0b131d] ${
                  online
                    ? "bg-emerald-400 animate-pulse shadow-[0_0_10px_rgba(52,211,153,0.95)]"
                    : "bg-slate-500"
                }`}
              />
            </div>

            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h4 className="text-sm sm:text-base font-extrabold text-white truncate">
                  {displayName}
                </h4>
                {online ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/35 text-emerald-200 text-[10px] font-bold">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                    متصل الآن
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/[0.04] border border-white/15 text-slate-400 text-[10px] font-bold">
                    <span className="w-1.5 h-1.5 rounded-full bg-slate-500" />
                    غير متصل
                  </span>
                )}
              </div>

              <div className="text-[11px] text-slate-400 font-medium mt-0.5 flex items-center gap-1.5 flex-wrap">
                <span>{user.job_title || user.role}</span>
                <span>•</span>
                <span className="font-mono text-slate-300" dir="ltr" style={englishNumericStyle}>
                  @{user.username}
                </span>
              </div>

              <div className="text-[11px] text-white/55 mt-1 flex items-center gap-1.5">
                <Clock size={11} className="text-white/45 shrink-0" />
                <span>آخر دخول:</span>
                {lastLoginLabel ? (
                  <span className="font-mono text-slate-200 font-semibold" dir="ltr" style={englishNumericStyle}>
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
            className="text-white/40 group-hover:text-white group-hover:-translate-x-0.5 transition-all shrink-0 mt-1"
          />
        </div>

        {/* Role & Permission Pills */}
        <div className="flex items-center gap-1.5 flex-wrap">
          <span
            className={`px-2 py-0.5 rounded-md border text-[10px] font-mono font-bold ${deptAccentClasses}`}
          >
            {user.role}
          </span>
          {isTargetAdmin ? (
            <span className="px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-400/25 text-emerald-200 text-[10px] font-bold">
              صلاحية كاملة
            </span>
          ) : (
            ALL_MODULE_PERMISSIONS.filter((m) => user.permissions.includes(m.key))
              .slice(0, 4)
              .map((m) => (
                <span
                  key={`${user.id}-${m.key}`}
                  className="px-2 py-0.5 rounded-md bg-white/[0.05] border border-white/10 text-[10px] font-semibold text-slate-300"
                >
                  {m.labelAr}
                </span>
              ))
          )}
        </div>

        {/* Permission-Aware Live Department KPI Snippet */}
        {deskKpis.length > 0 && (
          <div className="grid grid-cols-2 gap-2">
            {deskKpis.map((item, idx) => (
              <div
                key={`${user.id}-kpi-${idx}`}
                className="rounded-xl bg-white/[0.03] border border-white/10 px-3 py-2"
              >
                <div className="text-[10px] text-slate-400 font-semibold truncate">
                  {item.label}
                </div>
                {item.value !== null ? (
                  <div
                    className={`text-xs sm:text-sm font-mono font-extrabold mt-0.5 ${
                      item.accent || "text-white"
                    }`}
                    dir="ltr"
                    style={englishNumericStyle}
                  >
                    {item.value}
                  </div>
                ) : (
                  <div className="text-[10px] text-slate-500 font-semibold mt-0.5 flex items-center gap-1">
                    <Lock size={10} />
                    <span>محدود الصلاحية</span>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {/* Active Task on Desk */}
        <div className="rounded-xl bg-black/30 border border-white/10 p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-slate-300">المهمة النشطة على المكتب</span>
            <span
              className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-white/[0.06] border border-white/10 text-slate-200"
              dir="ltr"
              style={englishNumericStyle}
            >
              {fmtNum(activeTasks.length)} نشطة
            </span>
          </div>

          {spotlightTask ? (
            <div className="space-y-1.5">
              <div className="text-xs font-extrabold text-white line-clamp-1">
                {toEnglishDigits(spotlightTask.title)}
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                <span
                  className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${
                    OFFICE_360_TASK_STATUS_META[spotlightTask.status].classes
                  }`}
                >
                  {OFFICE_360_TASK_STATUS_META[spotlightTask.status].label}
                </span>
                <span
                  className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${
                    OFFICE_360_TASK_PRIORITY_META[spotlightTask.priority].classes
                  }`}
                >
                  {OFFICE_360_TASK_PRIORITY_META[spotlightTask.priority].label}
                </span>
                {spotlightTask.due_date && (
                  <span
                    className="text-[10px] font-mono text-slate-300 flex items-center gap-1"
                    dir="ltr"
                    style={englishNumericStyle}
                  >
                    <Calendar size={10} />
                    Deadline: {toEnglishDigits(spotlightTask.due_date)}
                  </span>
                )}
              </div>
            </div>
          ) : (
            <div className="text-[11px] text-slate-500 font-medium">
              لا توجد مهام نشطة حالياً — المكتب جاهز لاستلام مهام جديدة.
            </div>
          )}
        </div>

        {/* Desk Footer Quick Action */}
        <div className="flex items-center justify-between gap-2 pt-1">
          <span className="text-[11px] text-white/50 group-hover:text-white/80 font-semibold transition-colors">
            اضغط لعرض مهام المكتب
          </span>
          {allowedAssign && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                openDeskDrawer(user, true);
              }}
              className="px-3 py-1.5 rounded-xl bg-white/[0.07] hover:bg-cyan-500/20 border border-white/15 hover:border-cyan-400/40 text-white hover:text-cyan-100 text-[11px] font-extrabold flex items-center gap-1 transition-all cursor-pointer"
            >
              <Plus size={12} />
              <span>إسناد مهمة</span>
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div dir="rtl" className="min-h-screen p-4 sm:p-6 lg:p-8 space-y-6 text-white">
      {/* Top Floating HUD Bar */}
      <header className="rounded-3xl bg-[#09141d]/80 backdrop-blur-2xl border border-white/15 p-4 sm:p-5 shadow-[0_14px_42px_rgba(0,0,0,0.45)] space-y-4">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-emerald-500/25 via-cyan-500/20 to-blue-500/25 border border-cyan-400/35 flex items-center justify-center text-cyan-200 shadow-[0_0_24px_rgba(34,211,238,0.2)] shrink-0">
              <Building2 size={24} />
            </div>
            <div>
              <div className="flex items-center gap-2.5 flex-wrap">
                <h1
                  className="text-lg sm:text-2xl font-extrabold text-white tracking-tight"
                  dir="ltr"
                >
                  Zahi workplace
                </h1>
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/15 border border-emerald-400/35 text-emerald-200 text-xs font-extrabold">
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse shadow-[0_0_8px_rgba(52,211,153,0.9)]" />
                  <span>متصل الآن:</span>
                  <span className="font-mono text-white" dir="ltr" style={englishNumericStyle}>
                    {fmtNum(onlineStaffCount)} / {fmtNum(users.length)}
                  </span>
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap">
            {/* View Mode Toggle: Architectural Floorplan 360° (default) vs Cards Grid */}
            <div className="inline-flex items-center gap-1 p-1 rounded-2xl bg-white/[0.04] border border-white/15">
              <button
                type="button"
                onClick={() => setViewMode("360")}
                className={`px-3.5 py-2 rounded-xl text-xs font-extrabold transition-all flex items-center gap-1.5 cursor-pointer ${
                  viewMode === "360"
                    ? "bg-gradient-to-r from-cyan-500/25 to-emerald-500/25 border border-cyan-300/45 text-white shadow-sm"
                    : "text-slate-300 hover:text-white border border-transparent"
                }`}
              >
                <Compass size={14} className="text-cyan-300" />
                <span>مخطط Zahi workplace</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode("cards")}
                className={`px-3.5 py-2 rounded-xl text-xs font-extrabold transition-all flex items-center gap-1.5 cursor-pointer ${
                  viewMode === "cards"
                    ? "bg-white/15 border border-white/30 text-white shadow-sm"
                    : "text-slate-300 hover:text-white border border-transparent"
                }`}
              >
                <LayoutGrid size={14} className="text-slate-200" />
                <span>عرض البطاقات</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => void fetchOfficeData({ silent: true })}
              disabled={isRefreshing || isLoading}
              className="px-3.5 py-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/15 text-xs font-bold text-slate-200 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw
                size={14}
                className={isRefreshing || isLoading ? "animate-spin text-cyan-300" : "text-cyan-300"}
              />
              <span>تحديث حي</span>
            </button>

            {(assignableUsers.length > 0 || assignableDepartments.length > 0) && (
              <button
                type="button"
                onClick={() => openGlobalNewTaskModal()}
                className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-cyan-600 to-emerald-500 hover:from-cyan-500 hover:to-emerald-400 border border-cyan-300/40 text-xs sm:text-sm font-extrabold text-white shadow-[0_0_20px_rgba(34,211,238,0.28)] flex items-center gap-2 cursor-pointer"
              >
                <Plus size={16} />
                <span>مهمة جديدة</span>
              </button>
            )}
          </div>
        </div>

        {/* Spotlight Department Filters (in 360° Architectural Mode) OR Department Filters (in Cards Mode) */}
        {viewMode === "360" ? (
          <div className="flex items-center gap-2 flex-wrap pt-3 border-t border-white/10">
            {(
              [
                { key: "all", label: "الكل", icon: <Compass size={13} />, activeClass: "bg-white/15 border-white/35 text-white" },
                { key: "projects", label: "إدارة المشاريع", icon: <Briefcase size={13} />, activeClass: "bg-emerald-500/20 border-emerald-400/45 text-emerald-100" },
                { key: "finance", label: "المالية", icon: <Wallet size={13} />, activeClass: "bg-amber-500/20 border-amber-400/45 text-amber-100" },
                { key: "warehouse", label: "المستودع", icon: <Package size={13} />, activeClass: "bg-cyan-500/20 border-blue-400/45 text-cyan-100" },
                { key: "kitchen", label: "المطبخ والإنتاج", icon: <ChefHat size={13} />, activeClass: "bg-rose-500/20 border-orange-400/45 text-rose-100" },
                { key: "meeting", label: "Meeting room", icon: <Users size={13} />, activeClass: "bg-cyan-500/20 border-cyan-400/45 text-cyan-100" },
                { key: "agent", label: "Zahi agent", icon: <Bot size={13} />, activeClass: "bg-teal-500/20 border-teal-400/50 text-teal-100" },
              ] as Array<{ key: FloorplanSpotlightKey; label: string; icon: React.ReactNode; activeClass: string }>
            ).map((pill) => {
              const isSelected = spotlight === pill.key;
              return (
                <button
                  key={`spot-${pill.key}`}
                  type="button"
                  onClick={() => setSpotlight(pill.key)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-extrabold border transition-all flex items-center gap-1.5 cursor-pointer ${
                    isSelected
                      ? pill.activeClass
                      : "bg-white/[0.04] hover:bg-white/[0.09] border-white/10 text-slate-300"
                  }`}
                >
                  {pill.icon}
                  <span>{pill.label}</span>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="flex items-center gap-2 flex-wrap pt-3 border-t border-white/10">
            <button
              type="button"
              onClick={() => setDepartmentFilter("all")}
              className={`px-4 py-2 rounded-xl text-xs font-extrabold border transition-all cursor-pointer ${
                departmentFilter === "all"
                  ? "bg-white/15 border-white/35 text-white shadow-sm"
                  : "bg-white/[0.04] hover:bg-white/[0.08] border-white/10 text-slate-300"
              }`}
            >
              الكل ({fmtNum(users.length)})
            </button>

            {OFFICE_360_DEPARTMENTS.map((dept) => {
              const count = usersByDepartment[dept.key].length;
              const isSelected = departmentFilter === dept.key;
              return (
                <button
                  key={dept.key}
                  type="button"
                  onClick={() => setDepartmentFilter(dept.key)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-extrabold border transition-all flex items-center gap-2 cursor-pointer ${
                    isSelected
                      ? dept.badgeClasses
                      : "bg-white/[0.04] hover:bg-white/[0.08] border-white/10 text-slate-300"
                  }`}
                >
                  <DepartmentIcon deptKey={dept.key} size={14} />
                  <span>{dept.shortLabelAr}</span>
                  <span className="font-mono text-[11px] opacity-80" dir="ltr" style={englishNumericStyle}>
                    ({fmtNum(count)})
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </header>

      {/* Error / Toast Banners */}
      {errorMsg && (
        <div className="rounded-2xl bg-rose-500/15 border border-rose-400/35 px-4 py-3.5 flex items-center justify-between gap-3 text-xs sm:text-sm font-bold text-rose-100">
          <div className="flex items-center gap-2.5">
            <AlertCircle size={17} className="text-rose-300 shrink-0" />
            <span>{errorMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="p-1 rounded-lg hover:bg-white/10 cursor-pointer"
          >
            <X size={15} />
          </button>
        </div>
      )}

      {toastMsg && (
        <div
          className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[160] flex items-center gap-2.5 px-5 py-3 rounded-2xl bg-emerald-950/95 border border-emerald-400/45 text-emerald-100 text-xs font-extrabold shadow-2xl backdrop-blur-xl"
          dir="rtl"
        >
          <CheckCircle2 size={16} className="text-emerald-300 shrink-0" />
          <span>{toastMsg}</span>
        </div>
      )}

      {/* Main Content: Glassmorphic Spatial Floorplan 360° OR Structured Cards Grid */}
      {isLoading ? (
        <div className="py-24 flex flex-col items-center justify-center gap-3 text-slate-300 rounded-3xl bg-white/[0.03] border border-white/10">
          <Loader2 size={32} className="animate-spin text-cyan-300" />
          <span className="text-sm font-bold">جاري تحميل Zahi workplace...</span>
        </div>
      ) : viewMode === "360" ? (
        <SpatialFloorplan360
          users={users}
          usersByDepartment={usersByDepartment}
          tasksByUsername={tasksByUsername}
          departmentTasks={departmentTasks}
          kpis={kpis}
          zahiAgent={zahiAgent}
          activeMeeting={activeMeeting}
          onlineCount={onlineStaffCount}
          spotlight={spotlight}
          canAssignToDepartment={canAssignToDepartment}
          canUpdateTaskStatus={canUpdateTaskStatus}
          updatingTaskId={updatingTaskId}
          onSelectUser={(user) => openDeskDrawer(user, false)}
          onAssignDepartmentTask={(deptKey) => openGlobalNewTaskModal(deptKey)}
          onUpdateTaskStatus={handleUpdateTaskStatus}
          onOpenZahiAgent={() => setIsZahiAgentDrawerOpen(true)}
        />
      ) : (
        <>
          <div
            className={`grid gap-6 ${
              departmentFilter === "all" ? "grid-cols-1 xl:grid-cols-2" : "grid-cols-1"
            }`}
          >
            {visibleDepartments.map((dept) => {
              const deptUsers = usersByDepartment[dept.key];
              const deptOnline = deptUsers.filter((u) =>
                isUserCurrentlyOnline(u.last_seen_at)
              ).length;
              const zoneKpis = getDeptKpiSnippets(dept.key, kpis);

              return (
                <section
                  key={dept.key}
                  aria-label={dept.titleAr}
                  className={`rounded-3xl bg-gradient-to-br ${dept.zoneGlowClasses} bg-[#0a131c]/70 backdrop-blur-2xl border ${dept.zoneBorderClasses} p-5 sm:p-6 space-y-5 transition-all shadow-[0_14px_40px_rgba(0,0,0,0.4)]`}
                >
                  {/* Zone Header */}
                  <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-white/10">
                    <div className="flex items-center gap-3">
                      <div
                        className={`w-11 h-11 rounded-2xl border flex items-center justify-center shrink-0 ${dept.iconBgClasses}`}
                      >
                        <DepartmentIcon deptKey={dept.key} size={21} />
                      </div>
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <h2 className="text-base sm:text-lg font-extrabold text-white">
                            {dept.titleAr}
                          </h2>
                          <span
                            className={`px-2.5 py-0.5 rounded-full border text-[10px] font-bold ${dept.badgeClasses}`}
                          >
                            <span className="font-mono" dir="ltr" style={englishNumericStyle}>
                              {fmtNum(deptOnline)}/{fmtNum(deptUsers.length)}
                            </span>{" "}
                            متصل
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-400 font-mono mt-0.5" dir="ltr">
                          {dept.subtitleEn}
                        </p>
                      </div>
                    </div>

                    {/* Zone Live KPI Badges + Assign Department Task */}
                    <div className="flex items-center gap-2 flex-wrap">
                      {zoneKpis.map((kp, i) => (
                        <div
                          key={`${dept.key}-zkpi-${i}`}
                          className="px-3 py-1.5 rounded-xl bg-black/35 border border-white/10 text-[11px]"
                        >
                          <span className="text-slate-400 me-1.5">{kp.label}:</span>
                          {kp.value !== null ? (
                            <strong
                              className={`font-mono font-extrabold ${kp.accent || "text-white"}`}
                              dir="ltr"
                              style={englishNumericStyle}
                            >
                              {kp.value}
                            </strong>
                          ) : (
                            <span className="text-slate-500 font-bold">محدود</span>
                          )}
                        </div>
                      ))}

                      {canAssignToDepartment(dept.key) && (
                        <button
                          type="button"
                          onClick={() => openGlobalNewTaskModal(dept.key)}
                          className="px-3 py-1.5 rounded-xl bg-white/[0.08] hover:bg-cyan-500/20 border border-white/20 hover:border-cyan-400/45 text-[11px] font-extrabold text-white hover:text-cyan-100 flex items-center gap-1 transition-all cursor-pointer"
                        >
                          <Plus size={12} />
                          <span>مهمة للقسم</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Department-Wide Shared Tasks Banner */}
                  <DepartmentTasksBanner
                    tasks={departmentTasks[dept.key] || []}
                    deptBadgeClasses={dept.badgeClasses}
                    canUpdateTaskStatus={canUpdateTaskStatus}
                    onUpdateTaskStatus={handleUpdateTaskStatus}
                    updatingTaskId={updatingTaskId}
                  />

                  {/* Employee Desk Cards */}
                  {deptUsers.length === 0 ? (
                    <div className="py-10 text-center rounded-2xl bg-black/25 border border-white/10 text-xs text-slate-400 font-semibold">
                      لا يوجد موظفون مسجلون حالياً في {dept.titleAr}.
                    </div>
                  ) : (
                    <div
                      className={`grid gap-4 ${
                        deptUsers.length > 1
                          ? "grid-cols-1 md:grid-cols-2"
                          : "grid-cols-1"
                      }`}
                    >
                      {deptUsers.map((u) => renderDeskCard(u, dept.badgeClasses))}
                    </div>
                  )}
                </section>
              );
            })}
          </div>

          {/* Fallback Strip: فريق التشغيل (for any extra system users) */}
          {departmentFilter === "all" && fallbackUsers.length > 0 && (
            <section
              aria-label="فريق التشغيل"
              className="rounded-3xl bg-[#0a131c]/70 backdrop-blur-2xl border border-white/15 p-5 sm:p-6 space-y-4 shadow-[0_12px_36px_rgba(0,0,0,0.35)]"
            >
              <div className="flex items-center gap-3 pb-3 border-b border-white/10">
                <div className="w-10 h-10 rounded-2xl bg-white/10 border border-white/20 flex items-center justify-center text-slate-200">
                  <Users size={19} />
                </div>
                <div>
                  <h2 className="text-base sm:text-lg font-extrabold text-white">فريق التشغيل</h2>
                  <p className="text-xs text-slate-400">أعضاء الفريق الإضافيون في النظام</p>
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {fallbackUsers.map((u) =>
                  renderDeskCard(u, "bg-white/10 border-white/20 text-slate-200")
                )}
              </div>
            </section>
          )}
        </>
      )}

      {/* ================================================================
          SLIDE-OVER DESK DRAWER
         ================================================================ */}
      {selectedUser && (
        <div
          className="fixed inset-0 z-[130] flex justify-end bg-black/70 backdrop-blur-sm"
          dir="rtl"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSelectedUserId(null);
          }}
        >
          <aside className="w-full max-w-xl h-full flex flex-col bg-[#0a121c]/95 backdrop-blur-2xl border-r border-white/20 shadow-[0_0_60px_rgba(0,0,0,0.85)] text-white overflow-hidden">
            {/* Drawer Header */}
            <div className="p-5 sm:p-6 border-b border-white/15 bg-white/[0.04] flex items-start justify-between gap-3 shrink-0">
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="relative w-[52px] h-[52px] rounded-full bg-slate-900/90 ring-2 ring-white/25 flex items-center justify-center font-extrabold text-base text-white shrink-0">
                  <img
                    src={getEmployeeAvatarSrc(selectedUser)}
                    alt={selectedUser.name_ar || selectedUser.name_en || selectedUser.username}
                    className="w-full h-full rounded-full object-cover object-top brightness-95 contrast-105"
                  />
                  <span className="pointer-events-none absolute inset-0 rounded-full shadow-[inset_0_0_14px_rgba(5,14,20,0.72)] ring-1 ring-inset ring-white/15" />
                  <span
                    className={`absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full border-2 border-[#0a121c] ${
                      isUserCurrentlyOnline(selectedUser.last_seen_at)
                        ? "bg-emerald-400 animate-pulse"
                        : "bg-slate-500"
                    }`}
                  />
                </div>

                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-lg font-extrabold text-white truncate">
                      {selectedUser.name_ar || selectedUser.name_en || selectedUser.username}
                    </h3>
                    <span className="text-[11px] font-mono px-2 py-0.5 rounded-lg bg-white/[0.08] border border-white/15 text-slate-200" dir="ltr" style={englishNumericStyle}>
                      @{selectedUser.username}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap mt-1 text-xs text-slate-300">
                    <span>{getDepartmentLabelAr(selectedUser.department)}</span>
                    <span>•</span>
                    {isUserCurrentlyOnline(selectedUser.last_seen_at) ? (
                      <span className="text-emerald-300 font-bold">متصل الآن</span>
                    ) : (
                      <span className="text-slate-400 font-bold">غير متصل</span>
                    )}
                  </div>

                  <div className="text-[11px] text-white/55 mt-1 flex items-center gap-1.5">
                    <Clock size={11} />
                    <span>آخر دخول:</span>
                    <span className="font-mono text-slate-200" dir="ltr" style={englishNumericStyle}>
                      {formatRiyadhDateTimeEn(selectedUser.last_login_at) || "لم يسجل دخول بعد"}
                    </span>
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setSelectedUserId(null)}
                aria-label="إغلاق"
                className="p-2 rounded-xl text-white/65 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
              >
                <X size={20} />
              </button>
            </div>

            {/* Drawer Body */}
            <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-6">
              {/* Department Live KPIs */}
              <div className="grid grid-cols-2 gap-3">
                {getDeptKpiSnippets(selectedUser.department, kpis).map((kp, i) => (
                  <div
                    key={`drawer-kpi-${i}`}
                    className="rounded-2xl bg-white/[0.04] border border-white/15 p-3.5"
                  >
                    <div className="text-[11px] text-slate-400 font-semibold">{kp.label}</div>
                    {kp.value !== null ? (
                      <div
                        className={`text-lg font-mono font-black mt-1 ${kp.accent || "text-white"}`}
                        dir="ltr"
                        style={englishNumericStyle}
                      >
                        {kp.value}
                      </div>
                    ) : (
                      <div className="text-xs text-slate-500 mt-1 flex items-center gap-1">
                        <Lock size={12} />
                        <span>محدود الصلاحية</span>
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {/* Tasks Filter Tabs */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-1.5 p-1 rounded-xl bg-white/[0.04] border border-white/15">
                    <button
                      type="button"
                      onClick={() => setDrawerTaskTab("active")}
                      className={`px-3 py-1.5 rounded-lg text-xs font-extrabold cursor-pointer transition-all ${
                        drawerTaskTab === "active"
                          ? "bg-cyan-500/20 border border-cyan-400/40 text-cyan-100"
                          : "text-slate-400 hover:text-white border border-transparent"
                      }`}
                    >
                      المهام النشطة (
                      {fmtNum(selectedUserTasks.filter((t) => t.status !== "completed").length)})
                    </button>
                    <button
                      type="button"
                      onClick={() => setDrawerTaskTab("completed")}
                      className={`px-3 py-1.5 rounded-lg text-xs font-extrabold cursor-pointer transition-all ${
                        drawerTaskTab === "completed"
                          ? "bg-emerald-500/20 border border-emerald-400/40 text-emerald-100"
                          : "text-slate-400 hover:text-white border border-transparent"
                      }`}
                    >
                      المنجزة (
                      {fmtNum(selectedUserTasks.filter((t) => t.status === "completed").length)})
                    </button>
                  </div>
                </div>

                {(() => {
                  const list = selectedUserTasks.filter((t) =>
                    drawerTaskTab === "active"
                      ? t.status !== "completed"
                      : t.status === "completed"
                  );

                  if (list.length === 0) {
                    return (
                      <div className="py-8 text-center rounded-2xl bg-white/[0.02] border border-white/10 text-xs text-slate-400">
                        {drawerTaskTab === "active"
                          ? "لا توجد مهام نشطة مسندة لهذا المكتب حالياً."
                          : "لا توجد مهام منجزة بعد."}
                      </div>
                    );
                  }

                  return (
                    <div className="space-y-3">
                      {list.map((task) => {
                        const canToggle = canUpdateTaskStatus(task);
                        const isBusy = updatingTaskId === task.id;
                        const isDeptWide = isDepartmentTargetUsername(task.assigned_to_username);
                        const deptWideKey = getDepartmentFromTargetUsername(
                          task.assigned_to_username
                        );

                        return (
                          <div
                            key={task.id}
                            className={`rounded-2xl p-4 space-y-2.5 border ${
                              isDeptWide
                                ? "bg-cyan-500/[0.06] border-cyan-400/25"
                                : "bg-white/[0.04] border-white/15"
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="space-y-1 min-w-0">
                                {isDeptWide && (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-cyan-500/15 border border-cyan-400/35 text-cyan-200 text-[10px] font-extrabold mb-0.5">
                                    <UsersRound size={10} />
                                    <span>
                                      مهمة للقسم بالكامل —{" "}
                                      {getDepartmentLabelAr(deptWideKey || task.department)}
                                    </span>
                                  </span>
                                )}
                                <h4 className="text-sm font-extrabold text-white">
                                  {toEnglishDigits(task.title)}
                                </h4>
                                {task.description && (
                                  <p className="text-xs text-slate-300 leading-relaxed">
                                    {toEnglishDigits(task.description)}
                                  </p>
                                )}
                              </div>
                              {currentUser?.isAdmin && (
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteTask(task.id)}
                                  disabled={isBusy}
                                  title="حذف المهمة"
                                  className="p-1.5 rounded-lg text-rose-300/75 hover:text-rose-200 hover:bg-rose-500/15 transition-colors cursor-pointer disabled:opacity-40"
                                >
                                  <Trash2 size={14} />
                                </button>
                              )}
                            </div>

                            <div className="flex items-center gap-2 flex-wrap text-[11px]">
                              <span
                                className={`px-2 py-0.5 rounded-md border font-bold ${
                                  OFFICE_360_TASK_STATUS_META[task.status].classes
                                }`}
                              >
                                {OFFICE_360_TASK_STATUS_META[task.status].label}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-md border font-bold ${
                                  OFFICE_360_TASK_PRIORITY_META[task.priority].classes
                                }`}
                              >
                                {OFFICE_360_TASK_PRIORITY_META[task.priority].label}
                              </span>
                              {task.due_date && (
                                <span
                                  className="font-mono text-slate-300 flex items-center gap-1"
                                  dir="ltr"
                                  style={englishNumericStyle}
                                >
                                  <Calendar size={11} />
                                  Deadline: {toEnglishDigits(task.due_date)}
                                </span>
                              )}
                              {task.created_by_username && (
                                <span className="text-slate-400">
                                  بواسطة{" "}
                                  <span className="font-mono" dir="ltr" style={englishNumericStyle}>
                                    @{task.created_by_username}
                                  </span>
                                </span>
                              )}
                            </div>

                            {canToggle && (
                              <div className="flex items-center gap-2 pt-2 border-t border-white/10 flex-wrap">
                                {task.status === "pending" && (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() =>
                                      void handleUpdateTaskStatus(task.id, "in_progress")
                                    }
                                    className="px-3 py-1.5 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/35 text-cyan-100 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                                  >
                                    <Play size={12} />
                                    <span>بدء التنفيذ</span>
                                  </button>
                                )}

                                {task.status !== "completed" && (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() =>
                                      void handleUpdateTaskStatus(task.id, "completed")
                                    }
                                    className="px-3 py-1.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-emerald-100 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                                  >
                                    <CheckCircle2 size={13} />
                                    <span>تم الإنجاز</span>
                                  </button>
                                )}

                                {task.status === "completed" && (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() =>
                                      void handleUpdateTaskStatus(task.id, "in_progress")
                                    }
                                    className="px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/15 text-slate-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                                  >
                                    <RotateCcw size={12} />
                                    <span>إعادة فتح</span>
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  );
                })()}
              </div>

              {/* Direct Assign New Task Form inside Drawer */}
              {canAssignToUser(selectedUser) && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleCreateTask(
                      {
                        title: drawerTitle,
                        description: drawerDesc,
                        priority: drawerPriority,
                        due_date: drawerDueDate,
                        assigneeUsername: selectedUser.username,
                      },
                      "drawer"
                    );
                  }}
                  className={`rounded-2xl border p-4 space-y-3.5 transition-all ${
                    focusAssignInDrawer
                      ? "bg-cyan-500/[0.08] border-cyan-400/45 shadow-[0_0_20px_rgba(34,211,238,0.15)]"
                      : "bg-white/[0.03] border-white/15"
                  }`}
                >
                  <div className="flex items-center gap-2 text-xs font-extrabold text-cyan-200">
                    <Sparkles size={14} />
                    <span>
                      إسناد مهمة جديدة إلى{" "}
                      {selectedUser.name_ar || selectedUser.name_en || selectedUser.username}
                    </span>
                  </div>

                  <input
                    type="text"
                    required
                    autoFocus={focusAssignInDrawer}
                    value={drawerTitle}
                    onChange={(e) => setDrawerTitle(e.target.value)}
                    placeholder="عنوان المهمة..."
                    className="w-full px-3.5 py-2.5 rounded-xl bg-black/45 border border-white/15 focus:border-cyan-400/60 text-xs sm:text-sm text-white placeholder:text-slate-400 outline-none"
                  />

                  <textarea
                    rows={2}
                    value={drawerDesc}
                    onChange={(e) => setDrawerDesc(e.target.value)}
                    placeholder="تفاصيل إضافية (اختياري)..."
                    className="w-full px-3.5 py-2 rounded-xl bg-black/45 border border-white/15 focus:border-cyan-400/60 text-xs text-white placeholder:text-slate-400 outline-none resize-none"
                  />

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] text-slate-400 font-bold mb-1">
                        الأولوية
                      </label>
                      <select
                        value={drawerPriority}
                        onChange={(e) =>
                          setDrawerPriority(e.target.value as Office360TaskPriority)
                        }
                        className="w-full px-3 py-2 rounded-xl bg-[#0d1722] border border-white/15 text-xs text-white outline-none"
                      >
                        <option value="urgent">عاجل</option>
                        <option value="high">عالي</option>
                        <option value="medium">متوسط</option>
                        <option value="low">منخفض</option>
                      </select>
                    </div>

                    <div>
                      <label
                        className="block text-[11px] text-slate-400 font-bold mb-1"
                        dir="ltr"
                      >
                        Deadline
                      </label>
                      <CleanDeadlineInput
                        compact
                        value={drawerDueDate}
                        onChange={setDrawerDueDate}
                        disabled={isSubmittingDrawerTask}
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={isSubmittingDrawerTask}
                    className="w-full py-2.5 rounded-xl bg-gradient-to-r from-cyan-600 to-emerald-500 hover:from-cyan-500 hover:to-emerald-400 text-xs font-extrabold text-white border border-cyan-300/35 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    {isSubmittingDrawerTask ? (
                      <>
                        <Loader2 size={14} className="animate-spin" />
                        <span>جاري الإسناد...</span>
                      </>
                    ) : (
                      <>
                        <Plus size={14} />
                        <span>إسناد المهمة للمكتب</span>
                      </>
                    )}
                  </button>
                </form>
              )}
            </div>
          </aside>
        </div>
      )}

      {/* ================================================================
          GLOBAL "+ مهمة جديدة" MODAL
         ================================================================ */}
      {isNewTaskModalOpen && (
        <div
          className="fixed inset-0 z-[140] flex items-center justify-center p-4 bg-black/75 backdrop-blur-md"
          dir="rtl"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isSubmittingModalTask) {
              setIsNewTaskModalOpen(false);
            }
          }}
        >
          <div className="w-full max-w-lg rounded-3xl bg-[#0a131d]/95 backdrop-blur-2xl border border-white/20 p-6 space-y-5 shadow-[0_24px_64px_rgba(0,0,0,0.85)]">
            <div className="flex items-center justify-between gap-3 pb-3 border-b border-white/15">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-cyan-500/15 border border-cyan-400/35 text-cyan-300">
                  <Plus size={18} />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-white">إسناد مهمة جديدة — Zahi workplace</h3>
                  <p className="text-[11px] text-slate-400">
                    {currentUser?.isAdmin
                      ? "يمكنك إسناد المهام لموظف محدد أو لقسم كامل عبر جميع الأقسام الأربعة"
                      : "يمكنك إسناد المهام ضمن مكتبك أو قسمك فقط"}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => !isSubmittingModalTask && setIsNewTaskModalOpen(false)}
                className="p-1.5 rounded-xl text-white/60 hover:text-white hover:bg-white/10 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const targetUsername =
                  modalTargetMode === "department"
                    ? buildDepartmentTargetUsername(modalTargetDepartment)
                    : modalAssigneeUsername;
                void handleCreateTask(
                  {
                    title: modalTitle,
                    description: modalDesc,
                    priority: modalPriority,
                    due_date: modalDueDate,
                    assigneeUsername: targetUsername,
                  },
                  "modal"
                );
              }}
              className="space-y-4"
            >
              {/* Assignment Mode Toggle: Employee vs Entire Department */}
              <div className="space-y-2">
                <label className="block text-xs font-bold text-slate-300">جهة الإسناد</label>
                <div className="grid grid-cols-2 gap-2 p-1 rounded-2xl bg-white/[0.04] border border-white/15">
                  <button
                    type="button"
                    disabled={assignableUsers.length === 0}
                    onClick={() => setModalTargetMode("employee")}
                    className={`py-2 px-3 rounded-xl text-xs font-extrabold transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-45 ${
                      modalTargetMode === "employee"
                        ? "bg-cyan-500/20 border border-cyan-400/45 text-cyan-100 shadow-sm"
                        : "text-slate-300 hover:text-white border border-transparent"
                    }`}
                  >
                    <Users size={13} />
                    <span>موظف محدد</span>
                  </button>
                  <button
                    type="button"
                    disabled={assignableDepartments.length === 0}
                    onClick={() => setModalTargetMode("department")}
                    className={`py-2 px-3 rounded-xl text-xs font-extrabold transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-45 ${
                      modalTargetMode === "department"
                        ? "bg-emerald-500/20 border border-emerald-400/45 text-emerald-100 shadow-sm"
                        : "text-slate-300 hover:text-white border border-transparent"
                    }`}
                  >
                    <UsersRound size={13} />
                    <span>القسم بالكامل</span>
                  </button>
                </div>
              </div>

              {modalTargetMode === "department" ? (
                <div>
                  <label className="block text-xs font-bold text-slate-300 mb-1.5">
                    القسم المستهدف (القسم بالكامل)
                  </label>
                  <select
                    required
                    value={modalTargetDepartment}
                    onChange={(e) =>
                      setModalTargetDepartment(e.target.value as Office360PrimaryDepartmentKey)
                    }
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#0d1722] border border-white/15 text-xs sm:text-sm text-white outline-none"
                  >
                    {assignableDepartments.map((d) => (
                      <option key={`modal-dept-${d.key}`} value={d.key}>
                        {d.titleAr} (القسم بالكامل)
                      </option>
                    ))}
                  </select>
                  <p className="text-[11px] text-cyan-200/80 mt-1.5">
                    ستظهر المهمة في شريط مهام القسم وفي درج كل موظف تابع لهذا القسم مع إشعار بريد إلكتروني لجميع أعضائه.
                  </p>
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-bold text-slate-300 mb-1.5">
                    الموظف المستهدف
                  </label>
                  <select
                    required
                    value={modalAssigneeUsername}
                    onChange={(e) => setModalAssigneeUsername(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#0d1722] border border-white/15 text-xs sm:text-sm text-white outline-none"
                  >
                    {assignableUsers.map((u) => (
                      <option key={u.id} value={u.username}>
                        {u.name_ar || u.name_en || u.username} — {getDepartmentLabelAr(u.department)} (@{u.username})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1.5">
                  عنوان المهمة
                </label>
                <input
                  type="text"
                  required
                  value={modalTitle}
                  onChange={(e) => setModalTitle(e.target.value)}
                  placeholder="مثال: مراجعة فواتير الموردين المستحقة..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-black/45 border border-white/15 focus:border-cyan-400/60 text-xs sm:text-sm text-white placeholder:text-slate-400 outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1.5">
                  تفاصيل المهمة (اختياري)
                </label>
                <textarea
                  rows={3}
                  value={modalDesc}
                  onChange={(e) => setModalDesc(e.target.value)}
                  placeholder="اكتب أي تعليمات أو مراجع مطلوبة..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-black/45 border border-white/15 focus:border-cyan-400/60 text-xs sm:text-sm text-white placeholder:text-slate-400 outline-none resize-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-300 mb-1.5">الأولوية</label>
                  <select
                    value={modalPriority}
                    onChange={(e) =>
                      setModalPriority(e.target.value as Office360TaskPriority)
                    }
                    className="w-full px-3 py-2.5 rounded-xl bg-[#0d1722] border border-white/15 text-xs sm:text-sm text-white outline-none"
                  >
                    <option value="urgent">عاجل</option>
                    <option value="high">عالي</option>
                    <option value="medium">متوسط</option>
                    <option value="low">منخفض</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-300 mb-1.5" dir="ltr">
                    Deadline
                  </label>
                  <CleanDeadlineInput
                    value={modalDueDate}
                    onChange={setModalDueDate}
                    disabled={isSubmittingModalTask}
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-white/10">
                <button
                  type="button"
                  disabled={isSubmittingModalTask}
                  onClick={() => setIsNewTaskModalOpen(false)}
                  className="px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-bold text-slate-200 cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingModalTask}
                  className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-cyan-600 to-emerald-500 hover:from-cyan-500 hover:to-emerald-400 border border-cyan-300/40 text-xs font-extrabold text-white flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {isSubmittingModalTask ? (
                    <>
                      <Loader2 size={14} className="animate-spin" />
                      <span>جاري الحفظ...</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 size={14} />
                      <span>إسناد المهمة</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Zahi agent Control Drawer */}
      {isZahiAgentDrawerOpen && (
        <ZahiAgentOfficeDrawer
          zahiAgent={zahiAgent}
          onOpenChat={() => {
            setIsZahiAgentDrawerOpen(false);
            if (typeof window !== "undefined") {
              window.dispatchEvent(new CustomEvent("zahi:open-agent-chat"));
            }
          }}
          onClose={() => setIsZahiAgentDrawerOpen(false)}
        />
      )}
    </div>
  );
}
