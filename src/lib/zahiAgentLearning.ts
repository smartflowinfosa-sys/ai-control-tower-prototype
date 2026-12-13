import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import { isMissingColumnSupabaseError, toEnglishDigits } from '@/lib/telegramLinking';

export const ZAHI_RIYADH_TZ = 'Asia/Riyadh';

export interface RiyadhDateContext {
  todayRiyadh: string;
  yesterdayRiyadh: string;
  tomorrowRiyadh: string;
  operationalTargetDate: string; // T + 2 delivery date in Asia/Riyadh
  currentTimeRiyadh: string; // HH:mm in 24h Riyadh time
  dayNameEn: string;
  dayNameAr: string;
  tPlus2DayNameAr: string;
  isWednesday: boolean;
  hasMorningDeductionWindowPassed: boolean; // >= 10:30 AM Riyadh time
}

export interface AgentSopRecord {
  id?: string;
  category: string;
  title: string;
  rule_text: string;
  is_active: boolean;
}

export interface AgentLessonRecord {
  id: string;
  mistake_context: string;
  correction_rule: string;
  learned_from_user: string | null;
  created_at: string;
}

export const CORE_ZAHI_SOPS: AgentSopRecord[] = [
  {
    category: 'inventory',
    title: 'فصل المستودع الرئيسي عن مخزون الإنتاج',
    rule_text:
      'ينقسم رصيد كل صنف في inventory_items إلى المستودع الرئيسي (main_stock - كراتين مقفلة) ومخزون الإنتاج (production_stock - منطقة التشغيل)، وإجمالي الرصيد المتاح هو (main_stock + production_stock). ولا يتم تزويد الإنتاج إلا عبر التحويل الداخلي بالكراتين الكاملة.',
    is_active: true,
  },
  {
    category: 'operations',
    title: 'توقيت الخصم اليومي للرياض (T + 2)',
    rule_text:
      'تعمل جميع تواريخ النظام بتوقيت السعودية الرسمي (Asia/Riyadh / GMT+3). يعمل الخصم اليومي التلقائي الساعة 10:30 صباحاً بتوقيت الرياض ليوم التسليم المستهدف (T + 2 يوم)، وليس ليوم التشغيل الحالي نفسه.',
    is_active: true,
  },
  {
    category: 'operations',
    title: 'إجازة التحضير يوم الأربعاء',
    rule_text:
      'يوم الأربعاء عطلة تحضير في المطبخ لعدم وجود توصيلات يوم الجمعة (T + 2)، لذلك يتم تخطي الخصم اليومي التلقائي كل أربعاء.',
    is_active: true,
  },
  {
    category: 'stocktake',
    title: 'الجرد الرقابي الأعمى بدون تعديل الأرصدة',
    rule_text:
      'جرد المستودع (بطاقة الجرد) هو جرد رقابي فقط: حفظ الجرد يسجل الفروقات في جلسات الجرد ولا يعدّل أرصدة inventory_items تلقائياً. وللموظفين غير الأدمن يكون الجرد أعمى بإخفاء الأرصدة الدفترية والفروقات.',
    is_active: true,
  },
  {
    category: 'inventory',
    title: 'أصناف التجهيز المخفية (is_admin_only)',
    rule_text:
      'الأصناف التي تحمل is_admin_only = true (قيد التجهيز مثل P12 و P13) مخفية تماماً عن غير الأدمن ومستبعدة تماماً من مؤشرات النواقص، جاهزية المخزون، والتنبيهات حتى يتم تفعيلها من الإدارة.',
    is_active: true,
  },
  {
    category: 'procurement',
    title: 'الفصل الثلاثي للمشتريات (3-Way Separation)',
    rule_text:
      'تأكيد استلام أمر الشراء يثبت الاستلام والفاتورة وينشئ دفعة مستحقة غير مدفوعة (pending)، ولا يزيد المخزون تلقائياً ولا يُعلم الدفعة كمدفوعة؛ إضافة الكميات للمخزون تتم يدوياً بعد الفحص.',
    is_active: true,
  },
  {
    category: 'formatting',
    title: 'صيغة الأرقام والتواريخ الإنجليزية والتثبت من target_date',
    rule_text:
      'تُكتب جميع الأرقام والكميات والمبالغ والتواريخ بالأرقام الإنجليزية القياسية (0-9) فقط وبوضوح تام. وعند ذكر أي استهلاك يجب التحقق من inventory_consumption_history وذكر target_date بدقة دون خلط consumed_quantity مع تاريخ اليوم.',
    is_active: true,
  },
];

const WEEKDAY_EN_TO_AR: Record<string, string> = {
  Saturday: 'السبت',
  Sunday: 'الأحد',
  Monday: 'الاثنين',
  Tuesday: 'الثلاثاء',
  Wednesday: 'الأربعاء',
  Thursday: 'الخميس',
  Friday: 'الجمعة',
};

const MONTH_NAME_TO_NUM: Record<string, number> = {
  يناير: 1,
  january: 1,
  jan: 1,
  فبراير: 2,
  february: 2,
  feb: 2,
  مارس: 3,
  march: 3,
  mar: 3,
  أبريل: 4,
  ابريل: 4,
  april: 4,
  apr: 4,
  مايو: 5,
  may: 5,
  يونيو: 6,
  يونيه: 6,
  june: 6,
  jun: 6,
  يوليو: 7,
  يوليه: 7,
  july: 7,
  jul: 7,
  أغسطس: 8,
  اغسطس: 8,
  august: 8,
  aug: 8,
  سبتمبر: 9,
  september: 9,
  sep: 9,
  sept: 9,
  أكتوبر: 10,
  اكتوبر: 10,
  october: 10,
  oct: 10,
  نوفمبر: 11,
  november: 11,
  nov: 11,
  ديسمبر: 12,
  december: 12,
  dec: 12,
};

function shiftIsoDateDays(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  if (!y || !m || !d) return ymd;
  const shifted = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = shifted.getUTCFullYear();
  const mm = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(shifted.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function getArabicWeekdayFromYmd(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  if (!y || !m || !d) return '';
  const dt = new Date(Date.UTC(y, m - 1, d));
  const enName = new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    weekday: 'long',
  }).format(dt);
  return WEEKDAY_EN_TO_AR[enName] || enName;
}

/**
 * Returns authoritative Saudi Arabia (`Asia/Riyadh`, GMT+3) calendar & T+2 context
 * strictly independent of server host timezone. All numerals are English (0-9).
 */
export function getRiyadhDateContext(now: Date = new Date()): RiyadhDateContext {
  const dateParts = new Intl.DateTimeFormat('en-CA', {
    timeZone: ZAHI_RIYADH_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);

  const getPart = (type: string) =>
    toEnglishDigits(dateParts.find((p) => p.type === type)?.value || '').trim();

  const year = getPart('year') || String(now.getUTCFullYear());
  const month = (getPart('month') || '01').padStart(2, '0');
  const day = (getPart('day') || '01').padStart(2, '0');
  let hourNum = Number(getPart('hour'));
  if (!Number.isFinite(hourNum) || hourNum === 24) hourNum = 0;
  const minuteNum = Number(getPart('minute')) || 0;

  const todayRiyadh = `${year}-${month}-${day}`;
  const yesterdayRiyadh = shiftIsoDateDays(todayRiyadh, -1);
  const tomorrowRiyadh = shiftIsoDateDays(todayRiyadh, 1);
  const operationalTargetDate = shiftIsoDateDays(todayRiyadh, 2);

  const dayNameEn = new Intl.DateTimeFormat('en-US', {
    timeZone: ZAHI_RIYADH_TZ,
    weekday: 'long',
  }).format(now);
  const dayNameAr = WEEKDAY_EN_TO_AR[dayNameEn] || dayNameEn;
  const tPlus2DayNameAr = getArabicWeekdayFromYmd(operationalTargetDate);

  const currentTimeRiyadh = `${String(hourNum).padStart(2, '0')}:${String(minuteNum).padStart(2, '0')}`;
  const hasMorningDeductionWindowPassed = hourNum > 10 || (hourNum === 10 && minuteNum >= 30);

  return {
    todayRiyadh,
    yesterdayRiyadh,
    tomorrowRiyadh,
    operationalTargetDate,
    currentTimeRiyadh,
    dayNameEn,
    dayNameAr,
    tPlus2DayNameAr,
    isWednesday: dayNameEn === 'Wednesday',
    hasMorningDeductionWindowPassed,
  };
}

/**
 * Formats an ISO timestamp strictly in `Asia/Riyadh` as `DD/MM/YYYY HH:mm` (English 0-9).
 */
export function formatRiyadhTimestamp(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return null;
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: ZAHI_RIYADH_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(parsed));

  const get = (t: string) => toEnglishDigits(parts.find((p) => p.type === t)?.value || '');
  const dd = get('day').padStart(2, '0');
  const mm = get('month').padStart(2, '0');
  const yyyy = get('year');
  const hh = get('hour').padStart(2, '0');
  const min = get('minute').padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
}

/**
 * Extracts explicit YYYY-MM-DD / DD/MM / Arabic or English month dates, day-of-month
 * references (e.g. "اليوم 13", "يوم 13"), and relative words (أمس، بكرة، اليوم).
 */
export function extractRequestedConsumptionDatesWithMeta(
  prompt: string,
  riyadhCtx: RiyadhDateContext
): { allDates: string[]; explicitDates: string[] } {
  const clean = toEnglishDigits(prompt || '').toLowerCase();
  const [defaultYearStr, defaultMonthStr] = riyadhCtx.todayRiyadh.split('-');
  const defaultYear = Number(defaultYearStr) || 2026;
  const defaultMonth = Number(defaultMonthStr) || 1;
  const allDates = new Set<string>();
  const explicitDates = new Set<string>();

  const pushValidYmd = (y: number, m: number, d: number, isExplicit = true) => {
    if (y < 2024 || y > 2035 || m < 1 || m > 12 || d < 1 || d > 31) return;
    const probe = new Date(Date.UTC(y, m - 1, d));
    if (
      probe.getUTCFullYear() !== y ||
      probe.getUTCMonth() + 1 !== m ||
      probe.getUTCDate() !== d
    ) {
      return;
    }
    const ymd = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    allDates.add(ymd);
    if (isExplicit) {
      explicitDates.add(ymd);
    }
  };

  // 1. YYYY-MM-DD
  for (const m of clean.matchAll(/\b(20\d{2})[-/](\d{1,2})[-/](\d{1,2})\b/g)) {
    pushValidYmd(Number(m[1]), Number(m[2]), Number(m[3]), true);
  }

  // 2. DD/MM/YYYY or D/M/YYYY
  for (const m of clean.matchAll(/\b(\d{1,2})[-/](\d{1,2})[-/](20\d{2})\b/g)) {
    pushValidYmd(Number(m[3]), Number(m[2]), Number(m[1]), true);
  }

  // 3. Short DD/MM or DD-MM (avoid matching if already part of 20xx year)
  for (const m of clean.matchAll(/(?:^|[^\d-])(\d{1,2})[-/](\d{1,2})(?![-/]\d)(?!\d)/g)) {
    const first = Number(m[1]);
    const second = Number(m[2]);
    // Guard against YYYY prefixes just in case
    if (first <= 31 && second <= 12) {
      pushValidYmd(defaultYear, second, first, true);
    }
  }

  // 4. Day + MonthName (+ optional Year): "13 ديسمبر", "13 ديسمبر 2026", "13 dec"
  const monthKeys = Object.keys(MONTH_NAME_TO_NUM).join('|');
  const dayFirstRe = new RegExp(`(\\d{1,2})\\s+(${monthKeys})(?:\\s+(20\\d{2}))?`, 'gi');
  for (const m of clean.matchAll(dayFirstRe)) {
    const mon = MONTH_NAME_TO_NUM[m[2].toLowerCase()];
    if (mon) {
      pushValidYmd(m[3] ? Number(m[3]) : defaultYear, mon, Number(m[1]), true);
    }
  }

  // 5. MonthName + Day (+ optional Year): "Dec 13", "December 13 2026"
  const monthFirstRe = new RegExp(`(${monthKeys})\\s+(\\d{1,2})(?:,?\\s+(20\\d{2}))?`, 'gi');
  for (const m of clean.matchAll(monthFirstRe)) {
    const mon = MONTH_NAME_TO_NUM[m[1].toLowerCase()];
    if (mon) {
      pushValidYmd(m[3] ? Number(m[3]) : defaultYear, mon, Number(m[2]), true);
    }
  }

  // 6. Arabic day-of-current-month phrases: "اليوم 13", "يوم 13", "تاريخ 13", "13 الشهر"
  for (const m of clean.matchAll(/(?:^|\s)(?:اليوم|يوم|تاريخ)\s+(\d{1,2})(?=\s|$|[؟?!،.])/gi)) {
    pushValidYmd(defaultYear, defaultMonth, Number(m[1]), true);
  }
  for (const m of clean.matchAll(/(?:^|\s)(\d{1,2})\s+(?:الشهر|من\s+الشهر)(?=\s|$|[؟?!،.])/gi)) {
    pushValidYmd(defaultYear, defaultMonth, Number(m[1]), true);
  }

  // 7. Relative Arabic / English references
  if (/(?:أمس|امس|البارح|البارحة|yesterday)/i.test(clean)) {
    allDates.add(riyadhCtx.yesterdayRiyadh);
    explicitDates.add(riyadhCtx.yesterdayRiyadh);
  }
  if (/(?:بكرة|بكره|غدا|غداً|tomorrow)/i.test(clean)) {
    allDates.add(riyadhCtx.tomorrowRiyadh);
    explicitDates.add(riyadhCtx.tomorrowRiyadh);
  }
  if (/(?:^|\s)(?:اليوم|today)(?=\s|$|[؟?!،.])/i.test(clean)) {
    allDates.add(riyadhCtx.todayRiyadh);
    explicitDates.add(riyadhCtx.todayRiyadh);
  }

  // Always include Riyadh today and T+2 operational target date for baseline accuracy
  allDates.add(riyadhCtx.todayRiyadh);
  allDates.add(riyadhCtx.operationalTargetDate);

  const sortedAll = Array.from(allDates).sort().reverse();
  const sortedExplicit = Array.from(explicitDates).sort().reverse();
  return { allDates: sortedAll, explicitDates: sortedExplicit };
}

export function extractRequestedConsumptionDates(
  prompt: string,
  riyadhCtx: RiyadhDateContext
): string[] {
  return extractRequestedConsumptionDatesWithMeta(prompt, riyadhCtx).allDates;
}

/**
 * Detects refresh/re-check/status queries that must re-query live Supabase data
 * immediately and NEVER trigger mutating action parsers or errors.
 */
export function isRefreshOrRequeryPrompt(prompt: string): boolean {
  const clean = toEnglishDigits(prompt || '').trim().toLowerCase();
  if (!clean) return false;
  return /(?:^|\s)(?:حدّث\s+معلوماتك|حدث\s+معلوماتك|حدّث\s+بياناتك|حدث\s+بياناتك|حدّث\s+البيانات|حدث\s+البيانات|تحديث\s+(?:المعلومات|البيانات)|شيك\s+مرة\s+ثانية|شيّك\s+مرة\s+ثانية|تأكد\s+من\s+النظام|تاكد\s+من\s+النظام|اعرض\s+البيانات\s+المحدثة|جدد\s+معلوماتك|أعد\s+الفحص|اعد\s+الفحص|اقرأ\s+من\s+جديد|اعطني\s+آخر\s+تحديث|آخر\s+تحديث|refresh|recheck|reload)(?:\s|$|[؟?!،.])/i.test(
    clean
  );
}

/**
 * Prevents false-positive mutating action triggers on analytical, refresh, or interrogative prompts.
 */
export function shouldAllowActionParser(prompt: string, hasAttachment = false): boolean {
  const clean = toEnglishDigits(prompt || '').trim().toLowerCase();
  if (!clean && !hasAttachment) {
    return false;
  }

  // Corrections/lessons and refresh/re-query prompts must NEVER trigger mutating actions
  if (clean && (detectAdminCorrectionIntent(clean) || isRefreshOrRequeryPrompt(clean))) {
    return false;
  }

  const hasExplicitCommandVerb =
    /(?:^|\s)(?:نفذ|نفّذ|أنشئ|انشئ|سوّي|سوّ|سو|اعمل|أصدر|اصدر|أضف|اضف|زود|زوّد|اخصم|احسم|عدل|عدّل|حول|حوّل|انقل|سجل|سجّل|وثّق|وثق|سدد|سدّد|جدول|ارفع\s+أمر|نبي\s+نطلب|ابي\s+اطلب|أبي\s+أطلب|أطلب|اطلب|فعّل|فعل\s+الصنف|تفعيل\s+وإظهار|أظهر|اظهر|اسند|أسند|كلّف|كلف|تعديل\s+مخزون|نقل\s+مخزون|إضافة\s+مخزون|خصم\s+مخزون|إنشاء\s+أمر\s+شراء|إنشاء\s+مهمة|إنشاء\s+مستخدم|انشاء\s+مستخدم|إضافة\s+مستخدم|اضافة\s+مستخدم|حساب\s+مستخدم|حساب\s+جديد|توثيق\s+دفعة|create\s+po|create\s+purchase\s+order|create\s+task|create\s+user|add\s+user|adjust\s+stock|add\s+stock|deduct\s+stock|transfer\s+stock|record\s+payment)(?:\s|$|[؟?!،.:])/i.test(
      clean
    );

  const isInterrogativeOrAnalytical =
    /[؟?]/.test(clean) ||
    /(?:^|\s)(?:كيف|لماذا|ليش|كم|متى|استعلام|وضح|اشرح|هل|وش|إيش|ايش|ما\s+هو|ما\s+هي|ما\s+سبب|أين|وين|شيك\s+لي|عطني\s+تقرير|اعرض|ملخص|فحص|قارن|احسب|اقرأ|قرأ|حلل|حلّل|وش\s+مكتوب|وش\s+في\s+الصورة)(?:\s|$|[؟?!،.:])/i.test(
      clean
    );

  // Purely interrogative/explanatory questions never trigger action execution/cards
  if (isInterrogativeOrAnalytical) {
    return false;
  }

  if (hasExplicitCommandVerb) {
    return true;
  }

  // Image/PDF attachment with neutral or logging prompt only proposes an action when explicitly asked to log/create
  return false;
}

/**
 * Detects whether an admin user is correcting a mistake or teaching a persistent rule.
 */
export function detectAdminCorrectionIntent(prompt: string): boolean {
  const clean = toEnglishDigits(prompt || '').trim().toLowerCase();
  if (!clean) return false;

  const explicitTeachingOrCorrection = [
    /^(?:تعلم|تصحيح|التصحيح|تنبيه|قاعدة|احفظ\s+قاعدة|سجل\s+قاعدة)\s*[:،.\-]/i,
    /^(?:خطأ|غلط)(?:\s*[:،.\-!]|\s|$)/i,
    /(?:^|\s)(?:تعلم\s*:|تصحيح\s*:|احفظ\s+هذه\s+القاعدة|سجل\s+هذه\s+القاعدة|لا\s+تعيد\s+هذا\s+الخطأ|لا\s+تكرر\s+هذا\s+الخطأ|لا\s+تكرر\s+الخطأ|لا\s+تعيدها)(?:\s|$|[،.!:؟])/i,
    /(?:^|\s)(?:إجابتك|اجابتك|كلامك|ردك|حسابك|تحليلك|معلومتك|الجواب|المعلومة)\s+(?:خطأ|غلط|غير\s+صحيح|غير\s+دقيق|ناقص)/i,
    /(?:^|\s)(?:أنت\s+غلطان|انت\s+غلطان|هذا\s+خطأ|غلط\s+عليك|تصحيح\s+لك|learn\s*:|correction\s*:|don't\s+repeat\s+this\s+mistake|that\s+is\s+wrong)(?:\s|$|[،.!:])/i,
  ];

  return explicitTeachingOrCorrection.some((re) => re.test(clean));
}

export function extractConciseRuleFallback(prompt: string): string {
  let cleaned = toEnglishDigits(prompt || '').trim();
  const prefixes = [
    /^(?:تعلم|تصحيح|التصحيح|قاعدة(?:\s+جديدة)?|احفظ\s+(?:هذه\s+)?القاعدة|سجل\s+(?:هذه\s+)?القاعدة)\s*[:،.\-]*\s*/i,
    /^(?:خطأ|غلط|أنت\s+غلطان|انت\s+غلطان|هذا\s+خطأ|إجابتك\s+غلط|كلامك\s+غلط)\s*[:،.\-!]*\s*/i,
    /^(?:لا\s+تعيد\s+هذا\s+الخطأ|لا\s+تكرر\s+هذا\s+الخطأ|لا\s+تكرر\s+الخطأ)\s*[:،.\-!]*\s*/i,
    /^(?:learn|correction)\s*[:,\-]*\s*/i,
  ];

  for (let pass = 0; pass < 3; pass++) {
    for (const re of prefixes) {
      cleaned = cleaned.replace(re, '').trim();
    }
  }

  cleaned = cleaned.replace(/\s+/g, ' ').trim();
  if (!cleaned) {
    cleaned = toEnglishDigits(prompt || '').trim();
  }
  return cleaned.length > 320 ? `${cleaned.slice(0, 317)}...` : cleaned;
}

function isMissingTableSupabaseError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  const code = String(err.code || '').trim();
  const msg = String(err.message || '');
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    /relation .* does not exist/i.test(msg) ||
    /could not find the table/i.test(msg) ||
    isMissingColumnSupabaseError(err)
  );
}

/**
 * Loads active SOPs and recent learned lessons from Supabase with safe fallback
 * to CORE_ZAHI_SOPS if the migration has not yet been executed.
 */
export async function loadAgentSopsAndLessons(
  supabaseAdmin: ReturnType<typeof getSupabaseAdmin>
): Promise<{
  sops: AgentSopRecord[];
  lessons: AgentLessonRecord[];
  sopsTableReady: boolean;
  lessonsTableReady: boolean;
}> {
  let sops: AgentSopRecord[] = [...CORE_ZAHI_SOPS];
  let lessons: AgentLessonRecord[] = [];
  let sopsTableReady = false;
  let lessonsTableReady = false;

  try {
    const [sopsRes, lessonsRes] = await Promise.all([
      supabaseAdmin
        .from('zahi_agent_sops')
        .select('id, category, title, rule_text, is_active')
        .eq('is_active', true)
        .order('created_at', { ascending: true }),
      supabaseAdmin
        .from('zahi_agent_lessons')
        .select('id, mistake_context, correction_rule, learned_from_user, created_at')
        .order('created_at', { ascending: false })
        .limit(25),
    ]);

    if (!sopsRes.error && Array.isArray(sopsRes.data)) {
      sopsTableReady = true;
      if (sopsRes.data.length > 0) {
        sops = sopsRes.data.map((r) => ({
          id: String(r.id),
          category: String(r.category || 'general'),
          title: String(r.title || ''),
          rule_text: toEnglishDigits(String(r.rule_text || '')),
          is_active: Boolean(r.is_active),
        }));
      } else {
        // Table exists but has not been seeded yet — seed core SOPs automatically
        const { data: seeded } = await supabaseAdmin
          .from('zahi_agent_sops')
          .insert(
            CORE_ZAHI_SOPS.map((s) => ({
              category: s.category,
              title: s.title,
              rule_text: s.rule_text,
              is_active: true,
            }))
          )
          .select('id, category, title, rule_text, is_active');
        if (Array.isArray(seeded) && seeded.length > 0) {
          sops = seeded.map((r) => ({
            id: String(r.id),
            category: String(r.category || 'general'),
            title: String(r.title || ''),
            rule_text: toEnglishDigits(String(r.rule_text || '')),
            is_active: Boolean(r.is_active),
          }));
        }
      }
    } else if (sopsRes.error && !isMissingTableSupabaseError(sopsRes.error)) {
      console.warn('[loadAgentSopsAndLessons] sops error:', sopsRes.error.message);
    }

    if (!lessonsRes.error && Array.isArray(lessonsRes.data)) {
      lessonsTableReady = true;
      lessons = lessonsRes.data.map((l) => ({
        id: String(l.id),
        mistake_context: toEnglishDigits(String(l.mistake_context || '')),
        correction_rule: toEnglishDigits(String(l.correction_rule || '')),
        learned_from_user: l.learned_from_user ? String(l.learned_from_user) : null,
        created_at: String(l.created_at || ''),
      }));
    } else if (lessonsRes.error && !isMissingTableSupabaseError(lessonsRes.error)) {
      console.warn('[loadAgentSopsAndLessons] lessons error:', lessonsRes.error.message);
    }
  } catch (err) {
    console.warn('[loadAgentSopsAndLessons] exception:', err instanceof Error ? err.message : err);
  }

  return { sops, lessons, sopsTableReady, lessonsTableReady };
}

export async function saveAdminLearnedLesson(
  supabaseAdmin: ReturnType<typeof getSupabaseAdmin>,
  params: {
    mistakeContext: string;
    correctionRule: string;
    learnedFromUser: string;
  }
): Promise<{ saved: boolean; ruleText: string; error?: string }> {
  const cleanRule = toEnglishDigits(params.correctionRule || '').trim();
  const cleanContext = toEnglishDigits(params.mistakeContext || '').trim().slice(0, 600);
  if (!cleanRule) {
    return { saved: false, ruleText: '', error: 'Empty correction rule' };
  }

  try {
    const { error } = await supabaseAdmin.from('zahi_agent_lessons').insert({
      mistake_context: cleanContext || 'تصحيح إداري مباشر',
      correction_rule: cleanRule,
      learned_from_user: params.learnedFromUser || 'Admin',
    });

    if (error) {
      console.warn('[saveAdminLearnedLesson] insert warning:', error.message);
      return { saved: false, ruleText: cleanRule, error: error.message };
    }

    return { saved: true, ruleText: cleanRule };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    console.warn('[saveAdminLearnedLesson] exception:', msg);
    return { saved: false, ruleText: cleanRule, error: msg };
  }
}
