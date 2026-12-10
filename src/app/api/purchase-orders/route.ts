import { NextResponse } from 'next/server';
import { revalidatePath, revalidateTag } from 'next/cache';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '@/lib/auth';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import { createPurchaseOrderServer, fetchPurchaseOrdersServer } from '@/lib/purchaseOrdersServer';
import { sanitizeCreatorName } from '@/lib/poAuth';
import { logSessionAuditAction } from '@/lib/auditLog';

export async function GET() {
  try {
    const purchaseOrders = await fetchPurchaseOrdersServer();
    return NextResponse.json({ purchaseOrders });
  } catch (error: unknown) {
    console.error('[GET /api/purchase-orders] Error:', error);
    const message = error instanceof Error ? error.message : 'تعذر جلب أوامر الشراء';
    return NextResponse.json(
      { error: message },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  try {
    const session = await getServerSession(authOptions);
    if (!session || !session.user || (!session.user.id && !session.user.username)) {
      return NextResponse.json(
        { error: 'غير مصرح بإنشاء أمر شراء بدون جلسة مستخدم موثقة' },
        { status: 401 }
      );
    }

    let userId = session.user.id ? String(session.user.id).trim() : '';
    let fallbackName = sanitizeCreatorName(
      session.user.name_en || session.user.name_ar || session.user.name || session.user.username
    );

    if (!userId && session.user.username) {
      const supabaseAdmin = getSupabaseAdmin();
      const { data: dbUser } = await supabaseAdmin
        .from('app_users')
        .select('id, name_en, name_ar')
        .eq('username', session.user.username)
        .maybeSingle();
      if (dbUser?.id) {
        userId = String(dbUser.id);
        fallbackName = sanitizeCreatorName(dbUser.name_en || dbUser.name_ar || fallbackName);
      }
    }

    if (!userId) {
      return NextResponse.json(
        { error: 'تعذر التحقق من معرف المستخدم (user.id)' },
        { status: 401 }
      );
    }

    const body = await req.json();
    const {
      po_number,
      supplier_id,
      inventory_item_code,
      quantity,
      total_cost,
      status,
      notes,
      payment_type,
      delivery_token,
      items,
    } = body || {};

    // Consolidated Multi-Item PO Creation (one unified po_number & one shared delivery_token)
    if (Array.isArray(items) && items.length > 0) {
      const extractCleanCode = (raw: unknown): string => {
        const text = String(raw || '').trim();
        const paren = text.match(/\(([^()]+)\)\s*$/);
        return (paren ? paren[1] : text).trim().toUpperCase();
      };

      const normalizedItems = items
        .map(
          (it: {
            item_code?: string;
            inventory_item_code?: string;
            item_name?: string;
            quantity?: number;
            cartons?: number;
            unit_price?: number;
            subtotal?: number;
            carton_price?: number;
            units_per_carton?: number;
            agreed_units?: number;
            received_units?: number;
            vat_enabled?: boolean;
            vat_amount?: number;
            subtotal_before_vat?: number;
          }) => {
            const code = extractCleanCode(it?.inventory_item_code || it?.item_code);
            const qty = Math.max(0, Math.round(Number(it?.quantity) || 0));
            const unitPrice = Math.max(0, Number(it?.unit_price) || 0);
            const subtotal =
              it?.subtotal != null
                ? Number(Number(it.subtotal).toFixed(2))
                : Number((qty * unitPrice).toFixed(2));
            return {
              item_code: code,
              item_name: String(it?.item_name || it?.item_code || code || 'صنف توريد').trim(),
              quantity: qty,
              cartons: it?.cartons != null ? Number(it.cartons) : undefined,
              unit_price: unitPrice,
              subtotal,
              ...(it?.carton_price != null ? { carton_price: Number(it.carton_price) } : {}),
              ...(it?.units_per_carton != null ? { units_per_carton: Number(it.units_per_carton) } : {}),
              agreed_units: it?.agreed_units != null ? Number(it.agreed_units) : qty,
              received_units: it?.received_units != null ? Number(it.received_units) : 0,
              ...(it?.vat_enabled ? { vat_enabled: true } : {}),
              ...(it?.vat_amount != null ? { vat_amount: Number(it.vat_amount) } : {}),
              ...(it?.subtotal_before_vat != null
                ? { subtotal_before_vat: Number(it.subtotal_before_vat) }
                : {}),
            };
          }
        )
        .filter((it) => it.quantity > 0 && (Boolean(it.item_code) || Boolean(it.item_name)));

      if (normalizedItems.length === 0) {
        return NextResponse.json(
          { error: 'يرجى إضافة صنف واحد صحيح على الأقل مع كمية أكبر من الصفر' },
          { status: 400 }
        );
      }

      const supabaseAdmin = getSupabaseAdmin();

      // Resolve which item codes really exist in inventory_items; others are saved with null code
      const { data: invRows } = await supabaseAdmin
        .from('inventory_items')
        .select('item_code')
        .in(
          'item_code',
          Array.from(new Set(normalizedItems.map((it) => it.item_code).filter(Boolean)))
        );
      const validCodes = new Set(
        (invRows || []).map((r: { item_code: string }) => String(r.item_code).trim().toUpperCase())
      );
      const resolveDbCode = (code: string): string | null =>
        code && validCodes.has(code) ? code : null;

      const generateFreshPoNumber = () =>
        `PO-${String(Date.now()).slice(-4)}${Math.floor(10 + Math.random() * 90)}`;

      let unifiedPoNumber = String(po_number || '').trim() || generateFreshPoNumber();
      // Ensure unifiedPoNumber does not collide with an existing purchase order in DB
      const { data: existingPoCheck } = await supabaseAdmin
        .from('purchase_orders')
        .select('po_number')
        .eq('po_number', unifiedPoNumber)
        .limit(1);
      if (existingPoCheck && existingPoCheck.length > 0) {
        unifiedPoNumber = generateFreshPoNumber();
      }

      const sharedToken =
        (typeof delivery_token === 'string' &&
          delivery_token.trim() &&
          delivery_token.trim() !== po_number
          ? delivery_token.trim()
          : '') || crypto.randomUUID().replace(/-/g, '').slice(0, 16);
      const cleanNotes = typeof notes === 'string' ? notes.trim() || null : null;
      const poStatus = String(status || 'PENDING_APPROVAL').trim() || 'PENDING_APPROVAL';
      const customItemNames = normalizedItems
        .filter((it) => !resolveDbCode(it.item_code))
        .map((it) => it.item_name);
      const notesWithCustom =
        customItemNames.length > 0
          ? [cleanNotes, `أصناف خارج المخزون: ${customItemNames.join('، ')}`]
              .filter(Boolean)
              .join(' | ')
          : cleanNotes;
      const cleanInvoiceUrl =
        typeof body?.invoice_url === 'string' && body.invoice_url.trim()
          ? body.invoice_url.trim()
          : null;

      // Insert one row per item using ONLY strictly whitelisted columns in public.purchase_orders
      const insertRows = normalizedItems.map((it) => ({
        po_number: unifiedPoNumber,
        supplier_id: supplier_id || null,
        inventory_item_code: resolveDbCode(it.item_code),
        quantity: it.quantity,
        total_cost: it.subtotal,
        status: poStatus,
        created_by: userId,
        invoice_url: cleanInvoiceUrl,
        delivery_token: sharedToken,
        items: normalizedItems,
        notes: notesWithCustom,
      }));

      let { data: insertedRows, error: insertErr } = await supabaseAdmin
        .from('purchase_orders')
        .insert(insertRows)
        .select('po_number, supplier_id, inventory_item_code, quantity, total_cost, status, created_at');

      if (insertErr && /column .* does not exist/i.test(insertErr.message || '')) {
        // Fallback to minimal guaranteed base columns if optional columns are not yet migrated
        const baseInsertRows = normalizedItems.map((it) => ({
          po_number: unifiedPoNumber,
          supplier_id: supplier_id || null,
          inventory_item_code: resolveDbCode(it.item_code),
          quantity: it.quantity,
          total_cost: it.subtotal,
          status: poStatus,
          created_by: userId,
        }));
        const retry = await supabaseAdmin
          .from('purchase_orders')
          .insert(baseInsertRows)
          .select('po_number, supplier_id, inventory_item_code, quantity, total_cost, status, created_at');
        insertedRows = retry.data;
        insertErr = retry.error;

        if (!insertErr && insertedRows && insertedRows.length > 0) {
          await supabaseAdmin
            .from('purchase_orders')
            .update({
              delivery_token: sharedToken,
              ...(notesWithCustom ? { notes: notesWithCustom } : {}),
              ...(cleanInvoiceUrl ? { invoice_url: cleanInvoiceUrl } : {}),
            })
            .eq('po_number', unifiedPoNumber)
            .then(() => undefined, () => undefined);
        }
      }

      if (insertErr || !insertedRows || insertedRows.length === 0) {
        console.error('[POST /api/purchase-orders] Multi-item insert error:', insertErr);
        return NextResponse.json(
          { error: `تعذر حفظ أمر الشراء الموحّد في Supabase: ${insertErr?.message || 'لم يتم إدراج أي سجل'}` },
          { status: 500 }
        );
      }

      // Resolve supplier name
      let resolvedSupplierName = 'المورد المعتمد';
      if (supplier_id) {
        const { data: supRow } = await supabaseAdmin
          .from('suppliers')
          .select('name_ar, name_en')
          .eq('id', supplier_id)
          .maybeSingle();
        if (supRow) {
          resolvedSupplierName = supRow.name_ar || supRow.name_en || resolvedSupplierName;
        }
      }

      const grandTotalUnits = normalizedItems.reduce((s, it) => s + it.quantity, 0);
      const grandTotalCost = Number(
        normalizedItems.reduce((s, it) => s + it.subtotal, 0).toFixed(2)
      );
      const combinedItemName =
        normalizedItems.length === 1
          ? normalizedItems[0].item_name
          : `${normalizedItems[0].item_name} + ${normalizedItems[1].item_name} (${normalizedItems.length} أصناف)`;

      const consolidatedPO = {
        id: unifiedPoNumber,
        po_number: unifiedPoNumber,
        itemId: normalizedItems[0].item_code,
        itemName: combinedItemName,
        items: normalizedItems.map((it) => ({
          itemId: it.item_code,
          itemName: it.item_name,
          quantity: it.quantity,
          cartons: it.cartons,
          unitPrice: it.unit_price,
          subtotal: it.subtotal,
          ...(it.vat_enabled ? { vat_enabled: true } : {}),
          ...(it.vat_amount != null ? { vat_amount: it.vat_amount } : {}),
          ...(it.subtotal_before_vat != null ? { subtotal_before_vat: it.subtotal_before_vat } : {}),
        })),
        supplierName: resolvedSupplierName,
        supplier_id: supplier_id || '',
        supplierId: supplier_id || '',
        quantity: grandTotalUnits,
        totalCost: grandTotalCost,
        status: poStatus,
        createdAt: new Date().toLocaleDateString('en-US'),
        createdBy: fallbackName,
        createdById: userId,
        notes: notesWithCustom,
        ...(cleanInvoiceUrl ? { invoiceUrl: cleanInvoiceUrl, invoice_url: cleanInvoiceUrl } : {}),
        delivery_token: sharedToken,
        deliveryToken: sharedToken,
      };

      await logSessionAuditAction(session, {
        fallbackUsername: fallbackName,
        fallbackEmployeeName: fallbackName,
        module: 'suppliers',
        action_type: 'create',
        entity_ref: unifiedPoNumber,
        summary_ar: `إنشاء أمر شراء ${unifiedPoNumber} (${normalizedItems.length} أصناف) بقيمة ${grandTotalCost} ر.س`,
        details: {
          po_number: unifiedPoNumber,
          supplier_id: supplier_id || null,
          supplier_name: resolvedSupplierName,
          amount: grandTotalCost,
          quantity: grandTotalUnits,
          items_count: normalizedItems.length,
          status: poStatus,
        },
      });

      revalidateTag('purchase-orders', 'max');
      revalidatePath('/suppliers');
      return NextResponse.json({ purchaseOrder: consolidatedPO });
    }

    if (!inventory_item_code || !quantity || Number(quantity) <= 0) {
      return NextResponse.json(
        { error: 'بيانات أمر الشراء غير مكتملة' },
        { status: 400 }
      );
    }

    const purchaseOrder = await createPurchaseOrderServer(
      {
        po_number,
        supplier_id,
        inventory_item_code: String(inventory_item_code),
        quantity: Number(quantity),
        total_cost: Number(total_cost) || 0,
        status,
        notes: typeof notes === 'string' ? notes.trim() || null : null,
        payment_type: typeof payment_type === 'string' ? payment_type.trim() || null : null,
        delivery_token: typeof delivery_token === 'string' ? delivery_token.trim() || null : null,
      },
      userId,
      fallbackName
    );

    await logSessionAuditAction(session, {
      fallbackUsername: fallbackName,
      fallbackEmployeeName: fallbackName,
      module: 'suppliers',
      action_type: 'create',
      entity_ref: String(purchaseOrder?.po_number || po_number || ''),
      summary_ar: `إنشاء أمر شراء ${purchaseOrder?.po_number || po_number || ''} (${inventory_item_code})`,
      details: {
        po_number: purchaseOrder?.po_number || po_number || null,
        supplier_id: supplier_id || null,
        item_code: String(inventory_item_code),
        quantity: Number(quantity),
        amount: Number(total_cost) || 0,
        status: status || null,
      },
    });

    revalidateTag('purchase-orders', 'max');
    return NextResponse.json({ purchaseOrder });
  } catch (error: unknown) {
    console.error('[POST /api/purchase-orders] Error:', error);
    const message = error instanceof Error ? error.message : 'تعذر حفظ أمر الشراء';
    return NextResponse.json(
      { error: message },
      { status: 500 }
    );
  }
}

export async function PATCH(req: Request) {
  try {
    const session = await getServerSession(authOptions);
    if (!session || !session.user) {
      return NextResponse.json(
        { error: 'غير مصرح بتعديل أمر الشراء بدون جلسة مستخدم موثقة' },
        { status: 401 }
      );
    }

    const body = await req.json();
    const poNumber = String(body?.po_number || body?.id || '').trim();
    if (!poNumber) {
      return NextResponse.json({ error: 'رقم أمر الشراء مطلوب للتعديل' }, { status: 400 });
    }

    const updatePayload: Record<string, unknown> = {};
    if (body.quantity !== undefined && Number.isFinite(Number(body.quantity))) {
      updatePayload.quantity = Math.max(1, Math.round(Number(body.quantity)));
    }
    if (body.total_cost !== undefined && Number.isFinite(Number(body.total_cost))) {
      updatePayload.total_cost = Number(Number(body.total_cost).toFixed(4));
    }
    if (body.supplier_id !== undefined) {
      updatePayload.supplier_id = body.supplier_id || null;
    }
    if (body.status !== undefined && typeof body.status === 'string' && body.status.trim()) {
      updatePayload.status = body.status.trim();
    }
    if (body.receiver_signature !== undefined && typeof body.receiver_signature === 'string') {
      updatePayload.receiver_signature = body.receiver_signature.trim() || null;
    }

    const supabaseAdmin = getSupabaseAdmin();
    let data: unknown = null;
    let error: { message: string } | null = null;

    if (Object.keys(updatePayload).length > 0) {
      const res = await supabaseAdmin
        .from('purchase_orders')
        .update(updatePayload)
        .eq('po_number', poNumber)
        .select('*')
        .maybeSingle();
      data = res.data;
      error = res.error;
    }

    if (error) {
      return NextResponse.json(
        { error: `تعذر تحديث أمر الشراء في قاعدة البيانات: ${error.message}` },
        { status: 500 }
      );
    }

    // Best-effort update of optional columns (received_quantity, damaged_quantity, received_at, notes, payment_type, invoice_url)
    const optionalCols: Record<string, unknown> = {};
    if (body.received_quantity !== undefined && Number.isFinite(Number(body.received_quantity))) {
      optionalCols.received_quantity = Math.max(0, Math.round(Number(body.received_quantity)));
    }
    if (body.damaged_quantity !== undefined && Number.isFinite(Number(body.damaged_quantity))) {
      optionalCols.damaged_quantity = Math.max(0, Math.round(Number(body.damaged_quantity)));
    }
    if (body.received_at !== undefined && typeof body.received_at === 'string' && body.received_at.trim()) {
      optionalCols.received_at = body.received_at.trim();
    }
    if (body.notes !== undefined) {
      optionalCols.notes = typeof body.notes === 'string' ? body.notes.trim() || null : null;
    }
    if (body.payment_type !== undefined) {
      optionalCols.payment_type = typeof body.payment_type === 'string' ? body.payment_type.trim() || null : null;
    }
    if (body.invoice_url !== undefined) {
      optionalCols.invoice_url =
        typeof body.invoice_url === 'string' && body.invoice_url.trim()
          ? body.invoice_url.trim()
          : null;
    }

    if (Object.keys(optionalCols).length > 0) {
      const optRes = await supabaseAdmin
        .from('purchase_orders')
        .update(optionalCols)
        .eq('po_number', poNumber)
        .select('*');
      if (!optRes.error && Array.isArray(optRes.data) && optRes.data.length > 0) {
        data = optRes.data[0];
      }
    }

    // Strict 3-Way Separation: When confirming PO receipt ('تم الاستلام'),
    // ensure an unpaid/pending installment exists in po_payments if not already scheduled,
    // and NEVER mark the PO financially as 'paid' upon receipt.
    const nextStatusNorm = String(body.status || '').trim().toLowerCase();
    const isReceiptConfirm =
      nextStatusNorm === 'تم الاستلام' ||
      nextStatusNorm === 'تم الاستلام بنجاح' ||
      nextStatusNorm === 'received';

    if (isReceiptConfirm) {
      const { data: existingPayRows } = await supabaseAdmin
        .from('po_payments')
        .select('id')
        .eq('po_number', poNumber)
        .limit(1);

      if (!existingPayRows || existingPayRows.length === 0) {
        const { data: poCostRows } = await supabaseAdmin
          .from('purchase_orders')
          .select('supplier_id, total_cost, invoice_url')
          .eq('po_number', poNumber);

        const poRowsArr = Array.isArray(poCostRows) ? poCostRows : [];
        const totalCost = Number(
          poRowsArr.reduce((sum, r) => sum + (Number(r.total_cost) || 0), 0).toFixed(2)
        );
        const resolvedSupId = poRowsArr.find((r) => r.supplier_id)?.supplier_id || null;
        const resolvedInvUrl =
          (typeof optionalCols.invoice_url === 'string' && optionalCols.invoice_url) ||
          poRowsArr.find((r) => r.invoice_url)?.invoice_url ||
          null;

        if (totalCost > 0.005) {
          await supabaseAdmin
            .from('po_payments')
            .insert([
              {
                po_number: poNumber,
                supplier_id: resolvedSupId,
                title: `مستحق أمر شراء (${poNumber})`,
                amount: totalCost,
                due_date: null,
                status: 'pending',
                notes: 'دفعة مستحقة تلقائياً عند تأكيد استلام الشحنة (غير مدفوعة)',
                ...(resolvedInvUrl ? { attachment_url: resolvedInvUrl } : {}),
              },
            ])
            .then(() => undefined, () => undefined);
        }
      }
    }

    await logSessionAuditAction(session, {
      module: 'suppliers',
      action_type: 'update',
      entity_ref: poNumber,
      summary_ar: isReceiptConfirm
        ? `تأكيد استلام أمر الشراء ${poNumber}`
        : `تحديث أمر الشراء ${poNumber}${body.status ? ` (${String(body.status).trim()})` : ''}`,
      details: {
        po_number: poNumber,
        supplier_id: body.supplier_id ?? null,
        status: body.status ?? null,
        quantity: body.quantity ?? null,
        amount: body.total_cost ?? null,
        received_quantity: body.received_quantity ?? null,
        damaged_quantity: body.damaged_quantity ?? null,
      },
    });

    revalidateTag('purchase-orders', 'max');
    revalidatePath('/');
    revalidatePath('/suppliers');
    return NextResponse.json({ success: true, purchaseOrder: data });
  } catch (error: unknown) {
    console.error('[PATCH /api/purchase-orders] Error:', error);
    const message = error instanceof Error ? error.message : 'تعذر تعديل أمر الشراء';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  try {
    const session = await getServerSession(authOptions);
    if (!session || !session.user) {
      return NextResponse.json(
        { error: 'غير مصرح بحذف أمر الشراء بدون جلسة مستخدم موثقة' },
        { status: 401 }
      );
    }

    const { searchParams } = new URL(req.url);
    let poNumber = (searchParams.get('po_number') || '').trim();
    if (!poNumber) {
      const body = await req.json().catch(() => null);
      poNumber = String(body?.po_number || body?.id || '').trim();
    }

    if (!poNumber) {
      return NextResponse.json({ error: 'رقم أمر الشراء مطلوب للحذف' }, { status: 400 });
    }

    const supabaseAdmin = getSupabaseAdmin();

    // Remove any child payment schedule rows for this PO first so FK constraints never block deletion
    await supabaseAdmin
      .from('po_payments')
      .delete()
      .eq('po_number', poNumber)
      .then(() => undefined, () => undefined);

    const { error } = await supabaseAdmin
      .from('purchase_orders')
      .delete()
      .eq('po_number', poNumber);

    if (error) {
      return NextResponse.json(
        { error: `تعذر حذف أمر الشراء من قاعدة البيانات: ${error.message}` },
        { status: 500 }
      );
    }

    await logSessionAuditAction(session, {
      module: 'suppliers',
      action_type: 'delete',
      entity_ref: poNumber,
      summary_ar: `حذف أمر الشراء ${poNumber}`,
      details: {
        po_number: poNumber,
      },
    });

    revalidateTag('purchase-orders', 'max');
    revalidatePath('/suppliers');
    return NextResponse.json({ success: true, deletedPoNumber: poNumber });
  } catch (error: unknown) {
    console.error('[DELETE /api/purchase-orders] Error:', error);
    const message = error instanceof Error ? error.message : 'تعذر حذف أمر الشراء';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

