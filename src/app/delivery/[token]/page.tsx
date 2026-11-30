"use client";

import React, { Suspense, useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import {
  Camera,
  CheckCircle2,
  MapPin,
  Package,
  Truck,
  Loader2,
  AlertCircle,
  RefreshCw,
  Send,
  ExternalLink,
} from "lucide-react";

interface DeliveryItem {
  itemCode: string;
  itemName: string;
  quantity: number;
}

interface DeliveryData {
  token: string;
  po_number: string;
  po_numbers: string[];
  supplier_name: string;
  items: DeliveryItem[];
  status: string;
  arrived_at: string | null;
  arrival_photo_url: string | null;
  arrival_gps: string | null;
}

function formatEnglishDateTime(iso: string | null): string {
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

function DriverDeliveryContent() {
  const params = useParams<{ token: string }>();
  const rawTokenParam = Array.isArray(params?.token) ? params.token[0] : params?.token;
  let token = String(rawTokenParam || "").trim();
  try {
    token = decodeURIComponent(token).trim();
  } catch {
    // keep raw token
  }

  const [delivery, setDelivery] = useState<DeliveryData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const [gpsCoords, setGpsCoords] = useState<string | null>(null);
  const [gpsStatus, setGpsStatus] = useState<"idle" | "capturing" | "captured" | "denied">("idle");

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  // Load delivery order details
  useEffect(() => {
    if (!token) {
      setLoadError("رابط التسليم غير صالح / Invalid delivery link");
      setIsLoading(false);
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/delivery/${encodeURIComponent(token)}`, {
          cache: "no-store",
        });
        const json = await res.json().catch(() => ({}));
        if (!cancelled) {
          if (!res.ok || !json?.delivery) {
            setLoadError(
              json?.error || "لم يتم العثور على طلب الشراء / Purchase order not found"
            );
          } else {
            setDelivery(json.delivery as DeliveryData);
          }
        }
      } catch {
        if (!cancelled) {
          setLoadError("تعذر الاتصال بالخادم / Network error");
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [token]);

  // Automatic background GPS capture on load (gracefully optional)
  const captureGpsLocation = (): Promise<string | null> => {
    return new Promise((resolve) => {
      if (typeof navigator === "undefined" || !navigator.geolocation) {
        setGpsStatus("denied");
        resolve(null);
        return;
      }
      setGpsStatus("capturing");
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const coords = `${pos.coords.latitude.toFixed(6)},${pos.coords.longitude.toFixed(6)}`;
          setGpsCoords(coords);
          setGpsStatus("captured");
          resolve(coords);
        },
        () => {
          setGpsStatus("denied");
          resolve(null);
        },
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 }
      );
    });
  };

  useEffect(() => {
    if (delivery && !delivery.arrived_at) {
      void captureGpsLocation();
    }
  }, [delivery]);

  // Revoke object URL on unmount/change
  useEffect(() => {
    return () => {
      if (photoPreviewUrl) {
        URL.revokeObjectURL(photoPreviewUrl);
      }
    };
  }, [photoPreviewUrl]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (photoPreviewUrl) {
      URL.revokeObjectURL(photoPreviewUrl);
    }
    setPhotoFile(file);
    setPhotoPreviewUrl(URL.createObjectURL(file));
    setSubmitError(null);
  };

  const handleSubmit = async () => {
    if (!photoFile || !delivery || isSubmitting) return;
    setIsSubmitting(true);
    setSubmitError(null);

    try {
      let finalGps = gpsCoords;
      if (!finalGps && gpsStatus !== "denied") {
        finalGps = await captureGpsLocation();
      }

      const fd = new FormData();
      fd.append("token", delivery.token);
      fd.append("photo", photoFile);
      if (finalGps) {
        fd.append("gps", finalGps);
      }

      const res = await fetch("/api/delivery/confirm", {
        method: "POST",
        body: fd,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) {
        throw new Error(
          json?.error || "تعذر إرسال صورة الوصول / Failed to submit delivery proof"
        );
      }

      setDelivery((prev) =>
        prev
          ? {
              ...prev,
              arrived_at: json.arrived_at || new Date().toISOString(),
              arrival_photo_url: json.arrival_photo_url || photoPreviewUrl,
              arrival_gps: json.arrival_gps ?? finalGps ?? null,
              status: "وصل المستودع",
            }
          : prev
      );
    } catch (err: unknown) {
      setSubmitError(
        err instanceof Error ? err.message : "تعذر إرسال إثبات الوصول / Submission failed"
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      dir="rtl"
      className="min-h-screen w-full bg-[#06090e] text-white flex flex-col items-center justify-start py-6 px-4"
    >
      <div className="w-full max-w-md space-y-5">
        {/* Zahi Branding Header */}
        <div className="rounded-3xl bg-white/[0.07] backdrop-blur-xl border border-white/20 p-5 shadow-2xl flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <img
              src="/zahi-logo.png"
              alt="Zahi Control System"
              className="w-12 h-12 rounded-2xl object-contain bg-white/5 border border-emerald-400/40 p-1 shrink-0"
            />
            <div>
              <h1 className="text-base font-extrabold text-white leading-tight">
                زاهي | Zahi Control System
              </h1>
              <p className="text-xs text-white/70 font-semibold mt-0.5">
                توثيق وصول الشحنة للمستودع • Delivery Proof
              </p>
            </div>
          </div>
          <Truck className="w-6 h-6 text-emerald-300 shrink-0" />
        </div>

        {/* Loading State */}
        {isLoading && (
          <div className="rounded-3xl bg-white/[0.06] border border-white/15 p-10 flex flex-col items-center justify-center gap-3 text-center">
            <Loader2 className="w-8 h-8 text-emerald-300 animate-spin" />
            <p className="text-sm font-bold text-white/85">
              جاري تحميل بيانات الشحنة... / Loading shipment details...
            </p>
          </div>
        )}

        {/* Error State */}
        {!isLoading && loadError && (
          <div className="rounded-3xl bg-rose-500/15 border border-rose-400/40 p-6 text-center space-y-3">
            <AlertCircle className="w-10 h-10 text-rose-300 mx-auto" />
            <h2 className="text-base font-extrabold text-rose-100">
              تعذر فتح رابط التسليم / Link Unavailable
            </h2>
            <p className="text-xs text-rose-200/90 font-medium">{loadError}</p>
          </div>
        )}

        {/* Already Confirmed State */}
        {!isLoading && delivery && delivery.arrived_at && (
          <div className="rounded-3xl bg-emerald-950/60 border border-emerald-400/50 p-6 space-y-5 shadow-2xl">
            <div className="flex flex-col items-center text-center gap-2">
              <div className="w-16 h-16 rounded-full bg-emerald-500/25 border border-emerald-300/50 flex items-center justify-center">
                <CheckCircle2 className="w-9 h-9 text-emerald-300" />
              </div>
              <h2 className="text-lg font-extrabold text-emerald-100">
                تم توثيق وصول الشحنة بنجاح
              </h2>
              <p className="text-xs font-bold text-emerald-300">
                Delivery Already Confirmed
              </p>
            </div>

            <div className="rounded-2xl bg-black/35 border border-white/15 p-4 space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-white/65">رقم أمر الشراء / PO:</span>
                <span className="font-mono font-extrabold text-white" dir="ltr">
                  {delivery.po_numbers.join(" / ")}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-white/65">المورد / Supplier:</span>
                <span className="font-bold text-white">{delivery.supplier_name}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-white/65">وقت الوصول / Arrived At:</span>
                <span className="font-mono font-bold text-emerald-300" dir="ltr">
                  {formatEnglishDateTime(delivery.arrived_at)}
                </span>
              </div>
              {delivery.arrival_gps && (
                <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/10">
                  <span className="text-white/65">الموقع / GPS:</span>
                  <a
                    href={`https://maps.google.com/?q=${encodeURIComponent(delivery.arrival_gps)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-sky-300 hover:text-sky-200 font-mono font-bold underline"
                    dir="ltr"
                  >
                    <MapPin className="w-3.5 h-3.5" />
                    <span>{delivery.arrival_gps}</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              )}
            </div>

            {delivery.arrival_photo_url && (
              <div className="space-y-2">
                <div className="text-xs font-bold text-emerald-200">
                  صورة إثبات الوصول / Uploaded Delivery Photo:
                </div>
                <img
                  src={delivery.arrival_photo_url}
                  alt="Delivery proof"
                  className="w-full max-h-80 object-cover rounded-2xl border border-emerald-400/35 shadow-lg"
                />
              </div>
            )}

            <p className="text-[11px] text-center text-emerald-200/75 font-medium">
              شكراً لك، تم إشعار إدارة المستودع بنجاح.
              <br />
              Thank you, warehouse management has been notified.
            </p>
          </div>
        )}

        {/* Pending Arrival Confirmation Form */}
        {!isLoading && delivery && !delivery.arrived_at && (
          <div className="space-y-4">
            {/* PO Info Card */}
            <div className="rounded-3xl bg-white/[0.07] border border-white/20 p-5 space-y-4 shadow-xl">
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/15">
                <div>
                  <div className="text-[11px] text-white/60 font-bold">
                    رقم أمر الشراء / PO Number
                  </div>
                  <div className="text-lg font-mono font-extrabold text-amber-300 mt-0.5" dir="ltr">
                    {delivery.po_numbers.join(" / ")}
                  </div>
                </div>
                <div className="text-left">
                  <div className="text-[11px] text-white/60 font-bold">المورد / Supplier</div>
                  <div className="text-sm font-extrabold text-white mt-0.5">
                    {delivery.supplier_name}
                  </div>
                </div>
              </div>

              {/* Expected Items */}
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-white/80">
                  <Package className="w-4 h-4 text-sky-300" />
                  <span>الأصناف المتوقعة / Expected Items ({delivery.items.length})</span>
                </div>
                <div className="space-y-1.5 max-h-48 overflow-y-auto">
                  {delivery.items.map((item, idx) => (
                    <div
                      key={`${item.itemCode}-${idx}`}
                      className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl bg-black/35 border border-white/10 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-bold text-white truncate">{item.itemName}</div>
                        {item.itemCode && (
                          <div className="text-[10px] font-mono text-white/55" dir="ltr">
                            {item.itemCode}
                          </div>
                        )}
                      </div>
                      <span
                        className="px-2.5 py-1 rounded-lg bg-sky-500/20 border border-sky-400/30 text-sky-200 font-mono font-extrabold shrink-0"
                        dir="ltr"
                      >
                        {item.quantity}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* GPS Indicator */}
              <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-black/30 border border-white/10 text-[11px]">
                <div className="flex items-center gap-1.5 text-white/75 font-bold">
                  <MapPin className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                  <span>موقع GPS / Location:</span>
                </div>
                {gpsStatus === "captured" && gpsCoords ? (
                  <span className="font-mono font-bold text-emerald-300" dir="ltr">
                    ✓ {gpsCoords}
                  </span>
                ) : gpsStatus === "capturing" ? (
                  <span className="text-amber-200 font-semibold">جاري التحديد...</span>
                ) : (
                  <span className="text-white/50">اختياري / Optional</span>
                )}
              </div>
            </div>

            {/* Camera Capture Card */}
            <div className="rounded-3xl bg-white/[0.07] border border-white/20 p-5 space-y-4 shadow-xl">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                onChange={handleFileChange}
                className="hidden"
              />

              {!photoPreviewUrl ? (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full py-7 px-4 rounded-2xl border-2 border-dashed border-amber-300/60 bg-amber-500/10 hover:bg-amber-500/20 active:scale-[0.99] transition-all flex flex-col items-center justify-center gap-3 cursor-pointer"
                >
                  <div className="w-16 h-16 rounded-full bg-amber-400/20 border border-amber-300/50 flex items-center justify-center">
                    <Camera className="w-8 h-8 text-amber-200" />
                  </div>
                  <div className="text-center space-y-1">
                    <div className="text-sm font-extrabold text-white">
                      التقاط صورة البضاعة عند المستودع
                    </div>
                    <div className="text-xs font-bold text-amber-200">
                      Take Delivery Photo
                    </div>
                  </div>
                </button>
              ) : (
                <div className="space-y-3">
                  <div className="relative rounded-2xl overflow-hidden border border-emerald-400/40">
                    <img
                      src={photoPreviewUrl}
                      alt="Preview"
                      className="w-full max-h-72 object-cover"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={isSubmitting}
                    className="w-full py-2.5 px-4 rounded-xl bg-white/10 hover:bg-white/15 border border-white/20 text-xs font-bold text-white flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>إعادة التقاط الصورة / Retake Photo</span>
                  </button>
                </div>
              )}

              {submitError && (
                <div className="flex items-center gap-2 p-3 rounded-xl bg-rose-500/20 border border-rose-400/40 text-xs font-bold text-rose-100">
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-300" />
                  <span>{submitError}</span>
                </div>
              )}

              <button
                type="button"
                onClick={handleSubmit}
                disabled={!photoFile || isSubmitting}
                className="w-full py-4 px-5 rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-500 hover:from-emerald-500 hover:to-teal-400 active:scale-[0.99] border border-emerald-300/45 text-white font-extrabold text-sm shadow-[0_0_24px_rgba(16,185,129,0.35)] transition-all flex items-center justify-center gap-2.5 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-5 h-5 animate-spin" />
                    <span>جاري الرفع والتأكيد... / Submitting...</span>
                  </>
                ) : (
                  <>
                    <Send className="w-5 h-5" />
                    <span>تأكيد الوصول وإرسال الصورة / Confirm Arrival & Submit</span>
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default function DriverDeliveryPage() {
  return (
    <Suspense
      fallback={
        <div
          dir="rtl"
          className="min-h-screen w-full bg-[#06090e] text-white flex items-center justify-center p-6"
        >
          <Loader2 className="w-8 h-8 text-emerald-300 animate-spin" />
        </div>
      }
    >
      <DriverDeliveryContent />
    </Suspense>
  );
}
