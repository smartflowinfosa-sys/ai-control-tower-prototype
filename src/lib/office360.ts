import { isAdminRole, type ModulePermissionKey } from '@/lib/permissions';

export type Office360DepartmentKey =
  | 'projects'
  | 'finance'
  | 'warehouse'
  | 'kitchen'
  | 'operations';

export type Office360PrimaryDepartmentKey =
  | 'projects'
  | 'finance'
  | 'warehouse'
  | 'kitchen';

export type Office360TaskPriority = 'high' | 'medium' | 'low';
export type Office360TaskStatus = 'pending' | 'in_progress' | 'completed';

export interface Office360User {
  id: string;
  username: string;
  name_ar: string | null;
  name_en: string | null;
  role: string;
  job_title: string | null;
  email?: string | null;
  permissions: ModulePermissionKey[];
  last_login_at: string | null;
  last_seen_at: string | null;
  personal_meet_url?: string | null;
  department: Office360DepartmentKey;
}

export interface Office360MeetingParticipant {
  id: string;
  username: string;
  name: string;
  department: Office360DepartmentKey;
  avatarSrc: string;
  isOnline: boolean;
}

export interface Office360ActiveMeeting {
  id: string;
  title: string;
  host_name: string;
  scheduled_at: string;
  status: string;
  participants: Office360MeetingParticipant[];
  externalGuests: string[];
}

export interface Office360AgentActionItem {
  id: string;
  action_type: string;
  summary_ar: string;
  executor_name: string;
  status: string;
  source: 'telegram_action' | 'agent_message';
  created_at: string;
}

export interface Office360ZahiAgentSummary {
  autonomy_level: 'copilot' | 'semi_auto' | 'full_auto';
  read_only?: boolean;
  auto_approve_max_amount: number;
  auto_approve_max_qty: number;
  executedCount: number;
  recentActions: Office360AgentActionItem[];
}

export interface Office360Task {
  id: string;
  title: string;
  description: string | null;
  department: string;
  assigned_to_username: string;
  assigned_to_name: string | null;
  created_by_username: string | null;
  priority: Office360TaskPriority;
  status: Office360TaskStatus;
  due_date: string | null;
  completed_at: string | null;
  created_at: string;
}

export interface Office360Kpis {
  activePosCount: number | null;
  criticalInventoryCount: number | null;
  remainingSupplierDuesSar: number | null;
  pendingInvoicesCount: number | null;
  warehouseReadinessPct: number | null;
  todayBoqMeals: number | null;
  boqReportDate: string | null;
  productionAlertsCount: number | null;
}

export interface Office360DepartmentMeta {
  key: Office360PrimaryDepartmentKey;
  titleAr: string;
  subtitleEn: string;
  shortLabelAr: string;
  badgeClasses: string;
  zoneBorderClasses: string;
  zoneGlowClasses: string;
  iconBgClasses: string;
  accentTextClasses: string;
}

export const OFFICE_360_DEPARTMENTS: Office360DepartmentMeta[] = [
  {
    key: 'projects',
    titleAr: 'قسم إدارة المشاريع',
    subtitleEn: 'Projects & Operations Management',
    shortLabelAr: 'إدارة المشاريع',
    badgeClasses: 'bg-emerald-500/15 border-emerald-400/35 text-emerald-200',
    zoneBorderClasses: 'border-emerald-400/25 hover:border-cyan-400/40',
    zoneGlowClasses: 'from-emerald-500/[0.08] via-cyan-500/[0.04] to-transparent',
    iconBgClasses: 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300',
    accentTextClasses: 'text-emerald-300',
  },
  {
    key: 'finance',
    titleAr: 'قسم المالية',
    subtitleEn: 'Finance & Suppliers',
    shortLabelAr: 'المالية',
    badgeClasses: 'bg-amber-500/15 border-amber-400/35 text-amber-200',
    zoneBorderClasses: 'border-amber-400/25 hover:border-amber-300/45',
    zoneGlowClasses: 'from-amber-500/[0.08] via-yellow-500/[0.03] to-transparent',
    iconBgClasses: 'bg-amber-500/15 border-amber-400/30 text-amber-300',
    accentTextClasses: 'text-amber-300',
  },
  {
    key: 'warehouse',
    titleAr: 'قسم المستودع',
    subtitleEn: 'Warehouse & Inventory',
    shortLabelAr: 'المستودع',
    badgeClasses: 'bg-blue-500/15 border-indigo-400/35 text-blue-200',
    zoneBorderClasses: 'border-blue-400/25 hover:border-indigo-400/45',
    zoneGlowClasses: 'from-blue-500/[0.08] via-indigo-500/[0.04] to-transparent',
    iconBgClasses: 'bg-blue-500/15 border-indigo-400/30 text-blue-300',
    accentTextClasses: 'text-blue-300',
  },
  {
    key: 'kitchen',
    titleAr: 'قسم المطبخ والإنتاج',
    subtitleEn: 'Kitchen & Production',
    shortLabelAr: 'المطبخ والإنتاج',
    badgeClasses: 'bg-rose-500/15 border-orange-400/35 text-rose-200',
    zoneBorderClasses: 'border-rose-400/25 hover:border-orange-400/45',
    zoneGlowClasses: 'from-rose-500/[0.08] via-orange-500/[0.04] to-transparent',
    iconBgClasses: 'bg-rose-500/15 border-orange-400/30 text-rose-300',
    accentTextClasses: 'text-rose-300',
  },
];

function normalizeText(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ');
}

function hasExactWord(haystack: string, words: string[]): boolean {
  const tokens = haystack.split(/[\s\-_.,/|]+/).filter(Boolean);
  return words.some((w) => tokens.includes(w));
}

/**
 * Classifies an `app_users` record dynamically into one of the 4 virtual headquarters
 * departments, falling back cleanly by role or to `'operations'` ("فريق التشغيل").
 */
export function resolveUserDepartment(user: {
  username?: unknown;
  name_ar?: unknown;
  name_en?: unknown;
  role?: unknown;
  job_title?: unknown;
}): Office360DepartmentKey {
  const username = normalizeText(user.username);
  const nameAr = normalizeText(user.name_ar);
  const nameEn = normalizeText(user.name_en);
  const role = normalizeText(user.role);
  const jobTitle = normalizeText(user.job_title);
  const combined = `${username} ${nameAr} ${nameEn} ${jobTitle}`.trim();

  // 1. Kitchen & Production: شيف نور / نور / Chef Noor / kitchen (check before generic inventory role)
  if (
    combined.includes('شيف') ||
    combined.includes('chef') ||
    combined.includes('kitchen') ||
    combined.includes('مطبخ') ||
    hasExactWord(combined, ['noor', 'نور'])
  ) {
    return 'kitchen';
  }

  // 2. Finance & Suppliers: أحمد / عثمان / Finance role / قسم المالية
  if (
    combined.includes('ahmed') ||
    combined.includes('احمد') ||
    combined.includes('othman') ||
    combined.includes('عثمان') ||
    combined.includes('norhan') ||
    combined.includes('نورهان') ||
    role === 'finance' ||
    jobTitle.includes('ماليه') ||
    jobTitle.includes('finance')
  ) {
    return 'finance';
  }

  // 3. Warehouse & Inventory: أيمن / Ayman / المستودع
  if (
    combined.includes('ayman') ||
    combined.includes('ايمن') ||
    jobTitle.includes('مستودع') ||
    jobTitle.includes('warehouse')
  ) {
    return 'warehouse';
  }

  // 4. Projects & Operations Management: عمران / عبد اللطيف / Admin / Superadmin
  if (
    combined.includes('omran') ||
    combined.includes('عمران') ||
    combined.includes('abdullatif') ||
    combined.includes('عبداللطيف') ||
    combined.includes('عبد اللطيف') ||
    isAdminRole(role)
  ) {
    return 'projects';
  }

  // Role-based fallback
  if (role === 'inventory') return 'warehouse';
  if (role === 'kitchen' || role === 'production' || role === 'staff') return 'kitchen';

  return 'operations';
}

const FEMALE_NAME_TOKENS = [
  'نوران',
  'نورهان',
  'نور',
  'ساره',
  'سارة',
  'فاطمه',
  'فاطمة',
  'مريم',
  'ريم',
  'مها',
  'امل',
  'أمل',
  'noran',
  'norhan',
  'noor',
  'nour',
  'sara',
  'sarah',
  'fatima',
  'maryam',
  'reem',
  'maha',
  'amal',
];

export function getEmployeeAvatarSrc(user: {
  username?: unknown;
  name_ar?: unknown;
  name_en?: unknown;
}): string {
  const normalizedUsername = normalizeText(user.username);
  const combined = [
    normalizedUsername,
    normalizeText(user.name_ar),
    normalizeText(user.name_en),
  ]
    .filter(Boolean)
    .join(' ');

  // Explicitly map Chef Noor / kitchen / chef accounts to male portrait
  // so they never trigger the female 'نور' / 'noor' rule.
  if (
    combined.includes('شيف نور') ||
    combined.includes('chef noor') ||
    combined.includes('chef nour') ||
    normalizedUsername.includes('kitchen') ||
    normalizedUsername.includes('chef')
  ) {
    return '/office-360/avatar-male.jpg';
  }

  const normalizedTokens = combined.split(/[\s\-_.,/|]+/).filter(Boolean);
  const isFemale = FEMALE_NAME_TOKENS.some((rawToken) => {
    const t = normalizeText(rawToken);
    return normalizedTokens.includes(t);
  });

  return isFemale
    ? '/office-360/avatar-female.jpg'
    : '/office-360/avatar-male.jpg';
}

export const DEPT_TASK_PREFIX = 'DEPT:';

export function isDepartmentTargetUsername(username: string | null | undefined): boolean {
  return String(username || '').trim().toUpperCase().startsWith(DEPT_TASK_PREFIX);
}

export function buildDepartmentTargetUsername(dept: Office360PrimaryDepartmentKey): string {
  return `${DEPT_TASK_PREFIX}${dept}`;
}

export function getDepartmentFromTargetUsername(
  username: string | null | undefined
): Office360PrimaryDepartmentKey | null {
  const raw = String(username || '').trim();
  if (!raw.toUpperCase().startsWith(DEPT_TASK_PREFIX)) return null;
  const key = raw.slice(DEPT_TASK_PREFIX.length).trim().toLowerCase();
  if (key === 'projects' || key === 'finance' || key === 'warehouse' || key === 'kitchen') {
    return key;
  }
  return null;
}

export function getDepartmentLabelAr(dept: string | null | undefined): string {
  const key = String(dept || '').trim().toLowerCase();
  const found = OFFICE_360_DEPARTMENTS.find((d) => d.key === key);
  if (found) return found.titleAr;
  if (key === 'operations') return 'فريق التشغيل';
  return dept ? String(dept) : 'فريق التشغيل';
}

export const PRIORITY_ORDER: Record<Office360TaskPriority, number> = {
  high: 0,
  medium: 1,
  low: 2,
};

export const OFFICE_360_TASK_PRIORITY_META: Record<
  Office360TaskPriority,
  { label: string; classes: string }
> = {
  high: {
    label: 'عالي',
    classes: 'bg-rose-500/20 border-rose-400/45 text-rose-200',
  },
  medium: {
    label: 'عادي',
    classes: 'bg-sky-500/15 border-sky-400/35 text-sky-200',
  },
  low: {
    label: 'منخفض',
    classes: 'bg-white/[0.06] border-white/15 text-slate-300',
  },
};

export const OFFICE_360_TASK_STATUS_META: Record<
  Office360TaskStatus,
  { label: string; classes: string }
> = {
  pending: {
    label: 'قيد الانتظار',
    classes: 'bg-amber-500/15 border-amber-400/35 text-amber-200',
  },
  in_progress: {
    label: 'قيد التنفيذ',
    classes: 'bg-cyan-500/15 border-cyan-400/40 text-cyan-200',
  },
  completed: {
    label: 'تم الإنجاز',
    classes: 'bg-emerald-500/15 border-emerald-400/35 text-emerald-200',
  },
};

export function normalizeTaskPriority(raw: unknown): Office360TaskPriority {
  const val = normalizeText(raw);
  if (val === 'low' || val === 'منخفض') {
    return 'low';
  }
  if (val === 'high' || val === 'urgent' || val === 'عالي' || val === 'عاجل') {
    return 'high';
  }
  if (val === 'medium' || val === 'normal' || val === 'عادي' || val === 'متوسط') {
    return 'medium';
  }
  return 'medium';
}

export function normalizeTaskStatus(raw: unknown): Office360TaskStatus {
  const val = String(raw || '').trim().toLowerCase();
  if (val === 'pending' || val === 'in_progress' || val === 'completed') {
    return val;
  }
  return 'pending';
}
