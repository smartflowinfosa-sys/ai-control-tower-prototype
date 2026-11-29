"use client";

import React from "react";
import { X, MapPin, Clock, ExternalLink, Camera, Truck } from "lucide-react";

export const ARRIVED_PO_STATUS = "وصل المستودع";

export function isPOArrived(po: {
  status?: string | null;
  arrived_at?: string | null;
  arrivedAt?: string | null;
}): boolean {
  const s = String(po.status || "").trim();
  return Boolean(
    po.arrived_at ||
      po.arrivedAt ||
      s === "وصل المستودع" ||
      s === "وصل المستودع (بانتظار الجرد)"
  );
}

export function buildDriverDeliveryUrl(token: string): string {
  const origin =
    typeof window !== "undefined" ? window.location.origin : "";
  return `${origin}/delivery/${encodeURIComponent(token)}`;
}

export function buildSupplierWhatsAppMessage(
  poNumber: string,
  token: string
): string {
  const link = buildDriverDeliveryUrl(token);
  return `السلام عليكم، بخصوص طلب الشراء رقم (${poNumber})، نرجو من السائق فور وصوله للمستودع فتح الرابط التالي وتصوير البضاعة لتأكيد الوصول: ${link}`;
}

export function formatArrivalTimestampEnglish(iso?: string | null): string {
  if (!iso) return "";
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    const hh = String(d.getHours()).padStart(2, "0");
    const min = String(d.getMinutes()).padStart(2, "0");
    return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
  } catch {
    return iso;
  }
}

export interface ArrivalProofPreviewData {
  poNumber: string;
  supplierName: string;
  photoUrl: string;
  arrivedAt?: string | null;
  gps?: string | null;
}

export function ArrivalPhotoPreviewModal({
  data,
  onClose,
}: {
  data: ArrivalProofPreviewData | null;
  onClose: () => void;
}) {
  if (!data) return null;

  const mapsUrl = data.gps
    ? `https://maps.google.com/?q=${encodeURIComponent(data.gps)}`
    : null;

  return (
    <div
      className="fixed inset-0 z-[150] flex items-center justify-center p-4 bg-black/75 backdrop-blur-md"
      dir="rtl"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg rounded-3xl bg-[#0b111b]/95 border border-emerald-400/35 shadow-[0_24px_64px_rgba(0,0,0,0.8)] text-white overflow-hidden">
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-white/15 bg-emerald-500/10">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/20 border border-emerald-300/40 flex items-center justify-center">
              <Camera className="w-5 h-5 text-emerald-300" />
            </div>
            <div>
              <h3 className="text-sm font-extrabold text-white">
                معاينة صورة وصول الشحنة
              </h3>
              <p className="text-[11px] text-emerald-200/85 font-mono" dir="ltr">
                {data.poNumber} • {data.supplierName}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="p-2 rounded-xl text-white/70 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="rounded-2xl overflow-hidden border border-white/15 bg-black/40">
            <img
              src={data.photoUrl}
              alt={`صورة وصول ${data.poNumber}`}
              className="w-full max-h-[55vh] object-contain"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
            <div className="rounded-xl bg-white/[0.05] border border-white/15 p-3 flex items-center gap-2">
              <Clock className="w-4 h-4 text-sky-300 shrink-0" />
              <div>
                <div className="text-[10px] text-white/60 font-bold">وقت الوصول</div>
                <div className="font-mono font-bold text-white" dir="ltr">
                  {formatArrivalTimestampEnglish(data.arrivedAt) || "—"}
                </div>
              </div>
            </div>

            <div className="rounded-xl bg-white/[0.05] border border-white/15 p-3 flex items-center gap-2">
              <MapPin className="w-4 h-4 text-emerald-300 shrink-0" />
              <div className="min-w-0">
                <div className="text-[10px] text-white/60 font-bold">موقع GPS</div>
                {mapsUrl ? (
                  <a
                    href={mapsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-mono font-bold text-emerald-300 hover:text-emerald-200 underline truncate"
                    dir="ltr"
                  >
                    <span>فتح في Google Maps</span>
                    <ExternalLink className="w-3 h-3 shrink-0" />
                  </a>
                ) : (
                  <div className="text-white/50">غير متوفر</div>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 pt-1">
            <a
              href={data.photoUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/20 text-xs font-bold text-white transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>فتح الصورة بالحجم الكامل</span>
            </a>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-300/35 text-xs font-bold text-emerald-100 transition-colors cursor-pointer"
            >
              <Truck className="w-3.5 h-3.5" />
              <span>إغلاق</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
