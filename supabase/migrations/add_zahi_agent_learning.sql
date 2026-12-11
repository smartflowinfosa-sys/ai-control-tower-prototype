-- Migration: Zahi Agent Persistent SOPs & Self-Learning Lessons Memory
-- Creates `public.zahi_agent_sops` and `public.zahi_agent_lessons`, sets RLS policies,
-- and idempotently seeds Zahi's core operational SOP rules.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS public.zahi_agent_sops (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category text,
  title text,
  rule_text text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_zahi_agent_sops_active
  ON public.zahi_agent_sops (is_active, created_at ASC);

CREATE TABLE IF NOT EXISTS public.zahi_agent_lessons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mistake_context text NOT NULL,
  correction_rule text NOT NULL,
  learned_from_user text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_zahi_agent_lessons_created_at
  ON public.zahi_agent_lessons (created_at DESC);

ALTER TABLE public.zahi_agent_sops ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.zahi_agent_lessons ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow read zahi_agent_sops" ON public.zahi_agent_sops;
CREATE POLICY "Allow read zahi_agent_sops"
  ON public.zahi_agent_sops
  FOR SELECT
  USING (true);

DROP POLICY IF EXISTS "Allow service_role full zahi_agent_sops" ON public.zahi_agent_sops;
CREATE POLICY "Allow service_role full zahi_agent_sops"
  ON public.zahi_agent_sops
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "Allow read zahi_agent_lessons" ON public.zahi_agent_lessons;
CREATE POLICY "Allow read zahi_agent_lessons"
  ON public.zahi_agent_lessons
  FOR SELECT
  USING (true);

DROP POLICY IF EXISTS "Allow service_role full zahi_agent_lessons" ON public.zahi_agent_lessons;
CREATE POLICY "Allow service_role full zahi_agent_lessons"
  ON public.zahi_agent_lessons
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

GRANT ALL ON public.zahi_agent_sops TO postgres, service_role;
GRANT SELECT ON public.zahi_agent_sops TO anon, authenticated;
GRANT ALL ON public.zahi_agent_lessons TO postgres, service_role;
GRANT SELECT ON public.zahi_agent_lessons TO anon, authenticated;

-- Idempotent seed of Zahi's Core System Rules (SOPs)
INSERT INTO public.zahi_agent_sops (category, title, rule_text, is_active)
SELECT v.category, v.title, v.rule_text, v.is_active
FROM (
  VALUES
    (
      'inventory',
      'فصل المستودع الرئيسي عن مخزون الإنتاج',
      'ينقسم رصيد كل صنف في inventory_items إلى المستودع الرئيسي (main_stock - كراتين مقفلة) ومخزون الإنتاج (production_stock - منطقة التشغيل)، وإجمالي الرصيد المتاح هو (main_stock + production_stock). ولا يتم تزويد الإنتاج إلا عبر التحويل الداخلي بالكراتين الكاملة.',
      true
    ),
    (
      'operations',
      'توقيت الخصم اليومي للرياض (T + 2)',
      'تعمل جميع تواريخ النظام بتوقيت السعودية الرسمي (Asia/Riyadh / GMT+3). يعمل الخصم اليومي التلقائي الساعة 10:30 صباحاً بتوقيت الرياض ليوم التسليم المستهدف (T + 2 يوم)، وليس ليوم التشغيل الحالي نفسه.',
      true
    ),
    (
      'operations',
      'إجازة التحضير يوم الأربعاء',
      'يوم الأربعاء عطلة تحضير في المطبخ لعدم وجود توصيلات يوم الجمعة (T + 2)، لذلك يتم تخطي الخصم اليومي التلقائي كل أربعاء.',
      true
    ),
    (
      'stocktake',
      'الجرد الرقابي الأعمى بدون تعديل الأرصدة',
      'جرد المستودع (بطاقة الجرد) هو جرد رقابي فقط: حفظ الجرد يسجل الفروقات في جلسات الجرد ولا يعدّل أرصدة inventory_items تلقائياً. وللموظفين غير الأدمن يكون الجرد أعمى بإخفاء الأرصدة الدفترية والفروقات.',
      true
    ),
    (
      'inventory',
      'أصناف التجهيز المخفية (is_admin_only)',
      'الأصناف التي تحمل is_admin_only = true (قيد التجهيز مثل P12 و P13) مخفية تماماً عن غير الأدمن ومستبعدة من جميع مؤشرات النواقص وجاهزية المخزون والتنبيهات حتى يتم تفعيلها من الإدارة.',
      true
    ),
    (
      'procurement',
      'الفصل الثلاثي للمشتريات (3-Way Separation)',
      'تأكيد استلام أمر الشراء يثبت الاستلام والفاتورة وينشئ دفعة مستحقة غير مدفوعة (pending)، ولا يزيد المخزون تلقائياً ولا يعلّم الدفعة كمدفوعة؛ إضافة الكميات للمخزون تتم يدوياً بعد الفحص.',
      true
    ),
    (
      'formatting',
      'صيغة الأرقام والتواريخ الإنجليزية والتثبت من target_date',
      'تُكتب جميع الأرقام والكميات والمبالغ والتواريخ بالأرقام الإنجليزية القياسية (0-9) فقط وبوضوح تام. وعند ذكر أي استهلاك يجب التحقق من inventory_consumption_history وذكر target_date بدقة دون خلط consumed_quantity مع تاريخ اليوم.',
      true
    )
) AS v(category, title, rule_text, is_active)
WHERE NOT EXISTS (
  SELECT 1 FROM public.zahi_agent_sops s WHERE s.title = v.title
);
