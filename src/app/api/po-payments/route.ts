import { NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '@/lib/auth';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import { logSessionAuditAction } from '@/lib/auditLog';
import { isAdminRole, normalizePermissions } from '@/lib/permissions';

async function authorizePoPaymentsSession() {
  const session = await getServerSession(authOptions).catch(() => null);
  if (!session?.user) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { error: 'غير مصرح بالدخول — يرجى تسجيل الدخول أولاً' },
        { status: 401 }
      ),
    };
  }
  const role = String(session.user.role || '').trim();
  const perms = normalizePermissions(session.user.permissions, session.user.allowed_sections);
  const allowed =
    isAdminRole(role) || role.toUpperCase() === 'FINANCE' || perms.includes('suppliers');
  if (!allowed) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { error: 'ليس لديك صلاحية الوصول إلى دفعات الموردين' },
        { status: 403 }
      ),
    };
  }
  return { ok: true as const, session };
}

function isMissingTableOrColumn(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  const code = String(err.code || '').trim();
  const msg = String(err.message || '');
  return (
    code === '42P01' ||
    code === '42703' ||
    code === 'PGRST204' ||
    code === 'PGRST205' ||
    /relation .* does not exist/i.test(msg) ||
    /could not find the table/i.test(msg) ||
    /column .* does not exist/i.test(msg)
  );
}

function poNumberToTicketSubscriptionId(poNumber: string): string {
  const digitsOnly = String(poNumber || '').replace(/\D/g, '');
  if (digitsOnly.length >= 3 && digitsOnly.length <= 15) {
    return digitsOnly;
  }
  if (digitsOnly.length > 0) {
    return digitsOnly.padStart(4, '9');
  }
  return '9000';
}

export async function GET(req: Request) {
  try {
    const auth = await authorizePoPaymentsSession();
    if (!auth.ok) return auth.response;

    const { searchParams } = new URL(req.url);
    const poNumber = (searchParams.get('po_number') || '').trim();
    const supplierId = (searchParams.get('supplier_id') || '').trim();

    const supabaseAdmin = getSupabaseAdmin();
    let plainQuery = supabaseAdmin
      .from('po_payments')
      .select('*')
      .order('due_date', { ascending: true });

    if (poNumber) {
      plainQuery = plainQuery.eq('po_number', poNumber);
    }
    if (supplierId) {
      plainQuery = plainQuery.eq('supplier_id', supplierId);
    }

    const { data, error } = await plainQuery;

    if (error) {
      if (isMissingTableOrColumn(error)) {
        return NextResponse.json({ payments: [], schema_migration_pending: true });
      }
      console.error('[GET /api/po-payments] Supabase error:', error);
      return NextResponse.json(
        { error: `تعذر جلب جدول الدفعات: ${error.message}` },
        { status: 500 }
      );
    }

    const rows = data || [];
    const supIds = Array.from(
      new Set(rows.map((r: any) => String(r.supplier_id || '').trim()).filter(Boolean))
    );
    const supMap = new Map<string, { id: string; name_ar?: string; name_en?: string }>();
    if (supIds.length > 0) {
      const { data: sups } = await supabaseAdmin
        .from('suppliers')
        .select('id, name_ar, name_en')
        .in('id', supIds);
      for (const s of (sups || []) as Array<{ id: string; name_ar?: string; name_en?: string }>) {
        if (s.id) supMap.set(String(s.id), s);
      }
    }

    const enriched = rows.map((r: any) => ({
      ...r,
      suppliers: r.supplier_id ? supMap.get(String(r.supplier_id)) || null : null,
    }));

    return NextResponse.json({ payments: enriched });
  } catch (error: unknown) {
    console.error('[GET /api/po-payments] Error:', error);
    const message = error instanceof Error ? error.message : 'تعذر جلب جدول المدفوعات';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const auth = await authorizePoPaymentsSession();
    if (!auth.ok) return auth.response;
    const { session } = auth;

    const body = await req.json().catch(() => ({}));
    const action = String(body?.action || 'create').trim();
    const supabaseAdmin = getSupabaseAdmin();

    // Action: check_reminders -> Automated Finance & Manager Reminder Workflow
    if (action === 'check_reminders') {
      const now = new Date();
      const targetDate = new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000);
      const cutoffDateStr = targetDate.toISOString().split('T')[0];

      let { data: dueRows, error: dueErr } = await supabaseAdmin
        .from('po_payments')
        .select(`
          *,
          suppliers (
            id,
            name_ar,
            name_en
          )
        `)
        .in('status', ['scheduled', 'pending'])
        .not('due_date', 'is', null)
        .lte('due_date', cutoffDateStr)
        .eq('reminder_ticket_created', false)
        .order('due_date', { ascending: true });

      if (dueErr && !isMissingTableOrColumn(dueErr)) {
        const plainRes = await supabaseAdmin
          .from('po_payments')
          .select('*')
          .in('status', ['scheduled', 'pending'])
          .not('due_date', 'is', null)
          .lte('due_date', cutoffDateStr)
          .eq('reminder_ticket_created', false)
          .order('due_date', { ascending: true });
        dueRows = plainRes.data;
        dueErr = plainRes.error;
      }

      if (dueErr) {
        if (isMissingTableOrColumn(dueErr)) {
          return NextResponse.json({
            success: true,
            triggeredCount: 0,
            ticketsCreated: [],
            schema_migration_pending: true,
          });
        }
        return NextResponse.json(
          { error: `تعذر فحص الدفعات المستحقة: ${dueErr.message}` },
          { status: 500 }
        );
      }

      const suppliersRes = await supabaseAdmin
        .from('suppliers')
        .select('id, name_ar, name_en');
      const supplierMap = new Map<string, string>();
      for (const s of suppliersRes.data || []) {
        supplierMap.set(String(s.id), String(s.name_ar || s.name_en || 'المورد المعتمد'));
      }

      const ticketsCreated: Array<{
        payment_id: string;
        po_number: string;
        supplier_name: string;
        amount: number;
        due_date: string;
        description: string;
      }> = [];

      for (const payment of dueRows || []) {
        const supObj = Array.isArray(payment.suppliers)
          ? payment.suppliers[0]
          : payment.suppliers;
        const supplierName =
          supObj?.name_ar ||
          supObj?.name_en ||
          (payment.supplier_id ? supplierMap.get(String(payment.supplier_id)) : '') ||
          body?.supplier_name_map?.[payment.po_number] ||
          'المورد المعتمد';

        const poNum = String(payment.po_number || '').trim();
        const title = String(payment.title || 'دفعة مستحقة').trim();
        const amount = Number(payment.amount) || 0;
        const dueDate = String(payment.due_date || '').trim();

        const description =
          'تذكير سداد مستحق للمورد [' +
          supplierName +
          '] - دفعة (' +
          title +
          ') بقيمة ' +
          amount +
          ' ر.س لأمر الشراء #' +
          poNum +
          ' تستحق بتاريخ ' +
          dueDate;

        // 1. Insert high-priority ticket into public.tickets
        // Try exact payment.po_number first; if public.tickets enforces numeric subscription_id, fall back to digits
        const baseTicketPayload = {
          subscription_id: poNum,
          customer_name: supplierName,
          department: 'المالية والإدارة',
          assigned_department: 'المالية والإدارة',
          priority: 'high',
          issue_type: 'تذكير سداد مورد',
          description,
          status: 'Open',
          created_by: String(session?.user?.name || 'نظام تذكير المالية الآلي'),
          created_at: new Date().toISOString(),
        };

        let { error: ticketErr } = await supabaseAdmin
          .from('tickets')
          .insert(baseTicketPayload);

        if (ticketErr) {
          // Fallback 1: without department column if legacy schema, or numeric subscription_id if constraint requires digits
          const fallbackTicketPayload = {
            subscription_id: poNumberToTicketSubscriptionId(poNum),
            customer_name: supplierName,
            assigned_department: 'المالية والإدارة',
            priority: 'high',
            issue_type: 'تذكير سداد مورد',
            description,
            status: 'Open',
            created_by: String(session?.user?.name || 'نظام تذكير المالية الآلي'),
            created_at: new Date().toISOString(),
          };
          const retry = await supabaseAdmin.from('tickets').insert(fallbackTicketPayload);
          ticketErr = retry.error;
        }

        // 2. Immediately update po_payments.reminder_ticket_created = true so duplicate tickets are never created
        await supabaseAdmin
          .from('po_payments')
          .update({
            reminder_ticket_created: true,
            updated_at: new Date().toISOString(),
          })
          .eq('id', payment.id);

        ticketsCreated.push({
          payment_id: String(payment.id),
          po_number: poNum,
          supplier_name: supplierName,
          amount,
          due_date: dueDate,
          description,
        });
      }

      return NextResponse.json({
        success: true,
        triggeredCount: ticketsCreated.length,
        ticketsCreated,
      });
    }

    // Standard Create New Scheduled Payment
    if (!session || !session.user) {
      return NextResponse.json(
        { error: 'غير مصرح بإضافة دفعة بدون جلسة مستخدم موثقة' },
        { status: 401 }
      );
    }

    const reference_type = body?.reference_type
      ? String(body.reference_type).trim()
      : null;
    const isNullPoReference =
      reference_type === 'opening_balance' ||
      reference_type === 'direct_claim' ||
      body?.po_number === null;
    const po_number: string | null = isNullPoReference
      ? null
      : String(body?.po_number || 'دفعة عامة').trim() || null;
    const supplier_id = body?.supplier_id ? String(body.supplier_id).trim() : null;
    const title = String(body?.title || '').trim();
    const amount = Number(body?.amount);
    const rawDueDate = body?.due_date ? String(body.due_date).trim() : '';
    const due_date: string | null = rawDueDate ? rawDueDate : null;
    const status =
      body?.status === 'paid' || body?.status === 'مدفوعة'
        ? 'paid'
        : body?.status === 'pending'
          ? 'pending'
          : 'scheduled';
    const notes = body?.notes ? String(body.notes).trim() : null;
    const payment_method = body?.payment_method
      ? String(body.payment_method).trim() || null
      : null;
    const attachment_url = body?.attachment_url
      ? String(body.attachment_url).trim() || null
      : null;

    if (!title || !Number.isFinite(amount) || amount <= 0) {
      return NextResponse.json(
        { error: 'يرجى إدخال عنوان الدفعة والمبلغ بشكل صحيح' },
        { status: 400 }
      );
    }

    const rawPaymentDate =
      typeof body?.payment_date === 'string' && body.payment_date.trim()
        ? body.payment_date.trim().slice(0, 10)
        : '';
    const resolvedPaidAt =
      status === 'paid'
        ? body?.paid_at || (rawPaymentDate ? `${rawPaymentDate}T12:00:00.000Z` : new Date().toISOString())
        : null;

    const baseInsertPayload = {
      po_number,
      supplier_id: supplier_id || null,
      title,
      amount: Number(amount.toFixed(2)),
      due_date,
      status,
      paid_at: resolvedPaidAt,
      receipt_url: body?.receipt_url || null,
      reminder_ticket_created: false,
      notes,
    };

    const fullInsertPayload = {
      ...baseInsertPayload,
      ...(reference_type ? { reference_type } : {}),
      ...(payment_method ? { payment_method } : {}),
      ...(attachment_url ? { attachment_url } : {}),
    };

    let { data, error } = await supabaseAdmin
      .from('po_payments')
      .insert([fullInsertPayload])
      .select('*')
      .single();

    if (error && (isMissingTableOrColumn(error) || error.code === '23502')) {
      const fallbackPayload = {
        ...baseInsertPayload,
        po_number:
          baseInsertPayload.po_number ||
          (reference_type === 'opening_balance'
            ? 'رصيد افتتاحي'
            : reference_type === 'direct_claim'
            ? 'بدون أمر شراء'
            : 'دفعة عامة'),
      };
      const retry = await supabaseAdmin
        .from('po_payments')
        .insert([fallbackPayload])
        .select('*')
        .single();
      if (!retry.error && retry.data) {
        data = {
          ...retry.data,
          reference_type,
          payment_method,
          attachment_url,
        };
        error = null;
      }
    }

    if (error) {
      // If due_date NOT NULL migration hasn't been executed yet in Supabase, return clean object gracefully
      if (isMissingTableOrColumn(error) || error.code === '23502') {
        return NextResponse.json({
          success: true,
          schema_migration_pending: true,
          payment: {
            id: `local-pay-${Date.now()}`,
            ...fullInsertPayload,
            created_at: new Date().toISOString(),
          },
        });
      }
      return NextResponse.json(
        { error: `تعذر حفظ الدفعة في قاعدة البيانات: ${error.message}` },
        { status: 500 }
      );
    }

    // Auto-reconcile open installments whenever a completed ('paid') payment/transfer is logged:
    // 1. Prioritize open due rows matching the same po_number (when po_number is a real PO).
    // 2. If no exact PO match (or unlinked/direct payment), fall back to the supplier's oldest open due rows.
    const skipAutoReconcile = Boolean(body?.skipAutoReconcile);
    const isRealPO =
      Boolean(po_number) &&
      !['دفعة عامة', 'بدون أمر شراء', 'GENERAL', 'رصيد افتتاحي'].includes(String(po_number));
    const reconciledUpdates: Array<Record<string, unknown>> = [];

    if (status === 'paid' && (isRealPO || supplier_id) && !skipAutoReconcile) {
      const candidateMap = new Map<string, any>();
      const newlyCreatedId = String(data?.id || '');
      const addCandidateIfOpen = (row: any) => {
        const rowId = String(row?.id || '');
        if (!rowId || rowId === newlyCreatedId || candidateMap.has(rowId)) return;
        const st = String(row?.status || '').trim().toLowerCase();
        if (st === 'paid' || st === 'مدفوعة') return;
        if ((Number(row?.amount) || 0) <= 0.005) return;
        candidateMap.set(rowId, row);
      };

      if (isRealPO && po_number) {
        const { data: exactRows, error: exactErr } = await supabaseAdmin
          .from('po_payments')
          .select('*')
          .eq('po_number', po_number)
          .order('due_date', { ascending: true });

        if (exactErr) {
          console.error('[POST /api/po-payments] Auto-reconcile exact PO lookup error:', exactErr);
        } else if (Array.isArray(exactRows)) {
          exactRows.forEach(addCandidateIfOpen);
        }
      }

      if (supplier_id) {
        const [{ data: supRows, error: supErr }, { data: supPoRows }] = await Promise.all([
          supabaseAdmin
            .from('po_payments')
            .select('*')
            .eq('supplier_id', supplier_id)
            .order('due_date', { ascending: true }),
          supabaseAdmin
            .from('purchase_orders')
            .select('po_number')
            .eq('supplier_id', supplier_id),
        ]);

        if (supErr) {
          console.error('[POST /api/po-payments] Auto-reconcile supplier lookup error:', supErr);
        } else if (Array.isArray(supRows)) {
          supRows.forEach(addCandidateIfOpen);
        }

        const supPoNums = Array.from(
          new Set(
            (supPoRows || [])
              .map((r: any) => String(r?.po_number || '').trim())
              .filter(Boolean)
          )
        );
        if (supPoNums.length > 0) {
          const { data: poLinkedRows } = await supabaseAdmin
            .from('po_payments')
            .select('*')
            .in('po_number', supPoNums)
            .order('due_date', { ascending: true });
          if (Array.isArray(poLinkedRows)) {
            poLinkedRows.forEach(addCandidateIfOpen);
          }
        }
      }

      const candidateOpenRows = Array.from(candidateMap.values());

      if (candidateOpenRows.length > 0) {
        // Order exact-PO rows first (prioritizing 'المتبقي'), then matching reference_type, then oldest due_date / created_at
        const sortedOpen = [...candidateOpenRows].sort((a: any, b: any) => {
          const aExactPo = isRealPO && String(a.po_number || '').trim() === po_number ? 0 : 1;
          const bExactPo = isRealPO && String(b.po_number || '').trim() === po_number ? 0 : 1;
          if (aExactPo !== bExactPo) return aExactPo - bExactPo;

          const aIsRem = String(a.title || '').includes('المتبقي') ? 0 : 1;
          const bIsRem = String(b.title || '').includes('المتبقي') ? 0 : 1;
          if (aIsRem !== bIsRem) return aIsRem - bIsRem;

          const aRefMatch = reference_type && a.reference_type === reference_type ? 0 : 1;
          const bRefMatch = reference_type && b.reference_type === reference_type ? 0 : 1;
          if (aRefMatch !== bRefMatch) return aRefMatch - bRefMatch;

          if (!a.due_date && !b.due_date) {
            return String(a.created_at || '').localeCompare(String(b.created_at || ''));
          }
          if (!a.due_date) return 1;
          if (!b.due_date) return -1;
          return String(a.due_date).localeCompare(String(b.due_date));
        });

        let remainingToDeduct = Number(amount.toFixed(2));
        const paidAtNow = baseInsertPayload.paid_at || new Date().toISOString();

        for (const row of sortedOpen as Array<any>) {
          if (remainingToDeduct <= 0.005) break;
          const currentAmt = Math.max(0, Number(row.amount) || 0);
          if (currentAmt <= 0) continue;

          const deduct = Math.min(currentAmt, remainingToDeduct);
          const nextAmt = Math.max(0, Number((currentAmt - deduct).toFixed(2)));
          remainingToDeduct = Math.max(0, Number((remainingToDeduct - deduct).toFixed(2)));

          const rowPatch: Record<string, unknown> =
            nextAmt <= 0.005
              ? {
                  amount: 0,
                  status: 'paid',
                  paid_at: paidAtNow,
                  notes: row.notes
                    ? `${row.notes} — تمت التسوية تلقائياً`
                    : 'تمت التسوية تلقائياً عند توثيق سداد',
                }
              : {
                  amount: nextAmt,
                };

          const { data: updatedOpen, error: updErr } = await supabaseAdmin
            .from('po_payments')
            .update(rowPatch)
            .eq('id', row.id)
            .select('*')
            .maybeSingle();

          if (updErr) {
            console.error('[POST /api/po-payments] Auto-reconcile update error:', updErr);
          } else if (updatedOpen) {
            reconciledUpdates.push(updatedOpen);
          }
        }
      }

      // Ensure supplier's manual_balance_due stays cleared so KPI matches open installments sum 100%
      if (supplier_id) {
        await supabaseAdmin
          .from('suppliers')
          .update({ manual_balance_due: null })
          .eq('id', supplier_id)
          .then(() => undefined, () => undefined);
      }
    }

    await logSessionAuditAction(session, {
      module: 'suppliers',
      action_type: 'create',
      entity_ref: po_number || supplier_id || String(data?.id || ''),
      summary_ar:
        status === 'paid'
          ? `توثيق سداد للمورد بمبلغ ${Number(amount.toFixed(2))} ر.س${po_number ? ` (${po_number})` : ''}`
          : `جدولة دفعة مستحقة للمورد بمبلغ ${Number(amount.toFixed(2))} ر.س${po_number ? ` (${po_number})` : ''}`,
      details: {
        payment_id: data?.id ?? null,
        po_number: po_number || null,
        supplier_id: supplier_id || null,
        title,
        amount: Number(amount.toFixed(2)),
        status,
        payment_method: payment_method || null,
        due_date: due_date || null,
        reconciled_count: reconciledUpdates.length,
      },
    });

    revalidatePath('/');
    revalidatePath('/suppliers');
    return NextResponse.json({
      success: true,
      payment: {
        ...data,
        reference_type: data?.reference_type ?? reference_type,
        payment_method: data?.payment_method ?? payment_method,
        attachment_url: data?.attachment_url ?? attachment_url,
      },
      reconciledUpdates,
    });
  } catch (error: unknown) {
    console.error('[POST /api/po-payments] Error:', error);
    const message = error instanceof Error ? error.message : 'تعذر حفظ الدفعة';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(req: Request) {
  try {
    const auth = await authorizePoPaymentsSession();
    if (!auth.ok) return auth.response;
    const { session } = auth;

    const body = await req.json();
    const id = String(body?.id || '').trim();
    if (!id) {
      return NextResponse.json({ error: 'معرف الدفعة مطلوب للتحديث' }, { status: 400 });
    }

    const updatePayload: Record<string, unknown> = {};

    if (body.title !== undefined && typeof body.title === 'string' && body.title.trim()) {
      updatePayload.title = body.title.trim();
    }
    if (body.amount !== undefined && Number.isFinite(Number(body.amount))) {
      updatePayload.amount = Number(Number(body.amount).toFixed(2));
    }
    if (body.due_date !== undefined) {
      updatePayload.due_date =
        typeof body.due_date === 'string' && body.due_date.trim()
          ? body.due_date.trim()
          : null;
    }
    if (
      body.status !== undefined &&
      (body.status === 'scheduled' || body.status === 'pending' || body.status === 'paid')
    ) {
      updatePayload.status = body.status;
      if (body.status === 'paid') {
        const rawPD =
          typeof body.payment_date === 'string' && body.payment_date.trim()
            ? body.payment_date.trim().slice(0, 10)
            : '';
        updatePayload.paid_at =
          body.paid_at || (rawPD ? `${rawPD}T12:00:00.000Z` : new Date().toISOString());
      } else {
        updatePayload.paid_at = null;
      }
    } else if (body.paid_at !== undefined || body.payment_date !== undefined) {
      const rawPD =
        typeof body.payment_date === 'string' && body.payment_date.trim()
          ? body.payment_date.trim().slice(0, 10)
          : '';
      updatePayload.paid_at = body.paid_at || (rawPD ? `${rawPD}T12:00:00.000Z` : null);
    }
    if (body.receipt_url !== undefined) {
      updatePayload.receipt_url = body.receipt_url || null;
    }
    if (body.reminder_ticket_created !== undefined) {
      updatePayload.reminder_ticket_created = Boolean(body.reminder_ticket_created);
    }
    if (body.notes !== undefined) {
      updatePayload.notes = body.notes ? String(body.notes).trim() : null;
    }
    if (body.po_number !== undefined) {
      updatePayload.po_number =
        body.po_number === null
          ? null
          : typeof body.po_number === 'string' && body.po_number.trim()
          ? body.po_number.trim()
          : null;
    }

    const optionalFields: Record<string, unknown> = {};
    if (body.reference_type !== undefined) {
      optionalFields.reference_type = body.reference_type ? String(body.reference_type).trim() : null;
    }
    if (body.payment_method !== undefined) {
      optionalFields.payment_method = body.payment_method ? String(body.payment_method).trim() : null;
    }
    if (body.attachment_url !== undefined) {
      optionalFields.attachment_url = body.attachment_url ? String(body.attachment_url).trim() : null;
    }

    const supabaseAdmin = getSupabaseAdmin();
    let { data, error } = await supabaseAdmin
      .from('po_payments')
      .update({ ...updatePayload, ...optionalFields })
      .eq('id', id)
      .select('*')
      .maybeSingle();

    if (error && (isMissingTableOrColumn(error) || error.code === '23502')) {
      const retry = await supabaseAdmin
        .from('po_payments')
        .update(updatePayload)
        .eq('id', id)
        .select('*')
        .maybeSingle();
      if (!retry.error) {
        data = retry.data ? { ...retry.data, ...optionalFields } : null;
        error = null;
      } else {
        error = retry.error;
      }
    }

    if (error) {
      if (isMissingTableOrColumn(error)) {
        return NextResponse.json({
          success: true,
          schema_migration_pending: true,
          payment: { id, ...updatePayload },
        });
      }
      return NextResponse.json(
        { error: `تعذر تحديث الدفعة: ${error.message}` },
        { status: 500 }
      );
    }

    await logSessionAuditAction(session, {
      module: 'suppliers',
      action_type: 'update',
      entity_ref: String((data as { po_number?: string } | null)?.po_number || updatePayload.po_number || id),
      summary_ar:
        updatePayload.status === 'paid'
          ? `اعتماد سداد دفعة مورد${updatePayload.amount !== undefined ? ` بمبلغ ${updatePayload.amount} ر.س` : ''}`
          : `تعديل دفعة مورد${updatePayload.amount !== undefined ? ` إلى ${updatePayload.amount} ر.س` : ''}`,
      details: {
        payment_id: id,
        po_number: (data as { po_number?: string } | null)?.po_number ?? updatePayload.po_number ?? null,
        supplier_id: (data as { supplier_id?: string } | null)?.supplier_id ?? null,
        amount: (data as { amount?: number } | null)?.amount ?? updatePayload.amount ?? null,
        status: (data as { status?: string } | null)?.status ?? updatePayload.status ?? null,
      },
    });

    revalidatePath('/');
    revalidatePath('/suppliers');
    return NextResponse.json({ success: true, payment: data || { id, ...updatePayload } });
  } catch (error: unknown) {
    console.error('[PATCH /api/po-payments] Error:', error);
    const message = error instanceof Error ? error.message : 'تعذر تحديث الدفعة';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  try {
    const auth = await authorizePoPaymentsSession();
    if (!auth.ok) return auth.response;
    const { session } = auth;

    const { searchParams } = new URL(req.url);
    const id = (searchParams.get('id') || '').trim();
    if (!id) {
      return NextResponse.json({ error: 'معرف الدفعة مطلوب للحذف' }, { status: 400 });
    }

    const supabaseAdmin = getSupabaseAdmin();
    const { data: existingPayment } = await supabaseAdmin
      .from('po_payments')
      .select('id, po_number, supplier_id, title, amount, status')
      .eq('id', id)
      .maybeSingle();

    const { error } = await supabaseAdmin.from('po_payments').delete().eq('id', id);

    if (error && !isMissingTableOrColumn(error)) {
      return NextResponse.json(
        { error: `تعذر حذف الدفعة: ${error.message}` },
        { status: 500 }
      );
    }

    await logSessionAuditAction(session, {
      module: 'suppliers',
      action_type: 'delete',
      entity_ref: String(existingPayment?.po_number || id),
      summary_ar: `حذف سجل دفعة مورد${existingPayment?.amount != null ? ` (${existingPayment.amount} ر.س)` : ''}`,
      details: {
        payment_id: id,
        po_number: existingPayment?.po_number ?? null,
        supplier_id: existingPayment?.supplier_id ?? null,
        amount: existingPayment?.amount ?? null,
        title: existingPayment?.title ?? null,
      },
    });

    revalidatePath('/');
    revalidatePath('/suppliers');
    return NextResponse.json({ success: true, deletedId: id });
  } catch (error: unknown) {
    console.error('[DELETE /api/po-payments] Error:', error);
    const message = error instanceof Error ? error.message : 'تعذر حذف الدفعة';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
