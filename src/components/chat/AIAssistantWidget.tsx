"use client";

import { Fragment, useState, useRef, useEffect, useCallback, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Bot,
  Mic,
  MicOff,
  Paperclip,
  X,
  Send,
  Sparkles,
  FileText,
  ExternalLink,
  Loader2,
  CheckCircle2,
  XCircle,
} from 'lucide-react';
import { useLanguage } from '@/components/common/LanguageContext';
import { useSession } from 'next-auth/react';
import { toEnglishDigits } from '@/lib/telegramLinking';
import {
  formatEnglishDateTimeCompact,
  type UnifiedAgentMessage,
} from '@/lib/zahiAgentTypes';

interface AttachedDocument {
  file: File;
  base64: string;
  mimeType: string;
  name: string;
  isPdf: boolean;
  previewUrl: string;
}

interface SpeechRecognitionEvent {
  results: {
    length: number;
    [index: number]: {
      [index: number]: {
        transcript: string;
      };
    };
  };
}

interface SpeechRecognitionErrorEvent {
  error: string;
}

interface SpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEvent) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

const LIVE_QUICK_PROMPTS = [
  {
    label: '⚡ فحص النواقص الحرجة بالمخزون',
    prompt: 'فحص النواقص الحرجة بالمخزون',
  },
  {
    label: '💰 ملخص مستحقات الموردين المفتوحة',
    prompt: 'ملخص مستحقات الموردين المفتوحة',
  },
  {
    label: '📦 حالة أوامر الشراء النشطة',
    prompt: 'حالة أوامر الشراء النشطة',
  },
];

function isPdfUrlOrMime(url: string | null | undefined, mime?: string): boolean {
  if (mime === 'application/pdf') return true;
  if (!url) return false;
  return /\.pdf($|\?)/i.test(url) || url.startsWith('data:application/pdf');
}

function renderFormattedChatText(text: string): ReactNode {
  if (!text) return null;
  const tokens = text.split(/(\*\*[^*\n]+?\*\*|`[^`\n]+?`)/g);
  return tokens.map((token, idx) => {
    if (token.startsWith('**') && token.endsWith('**') && token.length > 4) {
      return (
        <strong key={idx} className="font-extrabold text-white">
          <bdi>{token.slice(2, -2)}</bdi>
        </strong>
      );
    }
    if (token.startsWith('`') && token.endsWith('`') && token.length > 2) {
      return (
        <code
          key={idx}
          dir="ltr"
          className="inline-block px-1.5 py-0.5 mx-0.5 rounded bg-white/10 border border-white/15 text-[11px] font-mono text-teal-200"
        >
          {token.slice(1, -1)}
        </code>
      );
    }
    return <Fragment key={idx}>{token}</Fragment>;
  });
}

export default function AIAssistantWidget() {
  const { isRtl } = useLanguage();
  const pathname = usePathname();
  const { status: sessionStatus } = useSession();

  const [isOpen, setIsOpen] = useState(false);
  const [inputValue, setInputValue] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [attachedFile, setAttachedFile] = useState<AttachedDocument | null>(null);
  const [busyActionId, setBusyActionId] = useState<string | null>(null);
  const [isReadOnlyMode, setIsReadOnlyMode] = useState<boolean>(true);
  const [messages, setMessages] = useState<UnifiedAgentMessage[]>([]);

  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inFlightRef = useRef<boolean>(false);
  const hasLoadedHistoryRef = useRef<boolean>(false);
  const latestSendRef = useRef<(overridePrompt?: string) => void>(() => {});

  const fetchConversationHistory = useCallback(async (showSpinner = false) => {
    if (sessionStatus !== 'authenticated' || inFlightRef.current) return;
    if (showSpinner) setIsLoadingHistory(true);
    try {
      const res = await fetch('/api/zahi-agent/chat', { cache: 'no-store' });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json?.success && Array.isArray(json.messages) && !inFlightRef.current) {
        hasLoadedHistoryRef.current = true;
        if (typeof json.readOnly === 'boolean') {
          setIsReadOnlyMode(json.readOnly);
        }
        setMessages(json.messages);
      }
    } catch {
      // ignore transient polling errors
    } finally {
      if (showSpinner) setIsLoadingHistory(false);
    }
  }, [sessionStatus]);

  // Allow other modules (e.g. Office 360 Zahi Agent Office) to open the chat drawer programmatically
  useEffect(() => {
    const handleOpenEvent = () => setIsOpen(true);
    window.addEventListener('zahi:open-agent-chat', handleOpenEvent);
    return () => window.removeEventListener('zahi:open-agent-chat', handleOpenEvent);
  }, []);

  // Initial load + 15-second idle sync polling with Telegram while chat drawer is open
  useEffect(() => {
    if (!isOpen || sessionStatus !== 'authenticated') return;

    void fetchConversationHistory(!hasLoadedHistoryRef.current);

    const intervalId = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        void fetchConversationHistory(false);
      }
    }, 15000);

    return () => clearInterval(intervalId);
  }, [isOpen, sessionStatus, fetchConversationHistory]);

  // Scroll to bottom when messages update
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, isSending, isOpen]);

  // Clean up speech recognition on unmount
  useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          // ignore
        }
      }
    };
  }, []);

  const processAttachedFile = useCallback((file: File) => {
    const allowedImages = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
    const mimeLower = String(file.type || '').toLowerCase();
    const extLower = file.name.split('.').pop()?.toLowerCase() || '';
    const isPdf = mimeLower === 'application/pdf' || extLower === 'pdf';
    const isAllowedImage =
      allowedImages.has(mimeLower) || ['jpg', 'jpeg', 'png', 'webp'].includes(extLower);

    if (!isAllowedImage && !isPdf) {
      alert('يرجى إرفاق صورة (JPEG, PNG, WEBP) أو ملف PDF فقط.');
      return;
    }

    const maxBytes = isPdf ? 10 * 1024 * 1024 : 5 * 1024 * 1024;
    if (file.size > maxBytes) {
      alert(
        isPdf
          ? 'الحد الأقصى لحجم ملف PDF هو 10 ميجابايت.'
          : 'الحد الأقصى لحجم الصورة المرفقة هو 5 ميجابايت.'
      );
      return;
    }

    const resolvedMime = isPdf
      ? 'application/pdf'
      : mimeLower === 'image/jpg'
        ? 'image/jpeg'
        : allowedImages.has(mimeLower)
          ? mimeLower
          : extLower === 'png'
            ? 'image/png'
            : extLower === 'webp'
              ? 'image/webp'
              : 'image/jpeg';

    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      setAttachedFile({
        file,
        base64: result,
        mimeType: resolvedMime,
        name: file.name || `screenshot-${Date.now()}.png`,
        isPdf,
        previewUrl: result,
      });
    };
    reader.readAsDataURL(file);
  }, []);

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    processAttachedFile(file);
    e.target.value = '';
  };

  const handleInputPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const pastedFile = item.getAsFile();
        if (pastedFile) {
          e.preventDefault();
          processAttachedFile(pastedFile);
          break;
        }
      }
    }
  };

  const removeAttachedFile = () => {
    setAttachedFile(null);
  };

  // Handle Send Message (with optional invoices-bucket upload + live Supabase history save)
  const handleSend = useCallback(
    async (overridePrompt?: string) => {
      const textToSend = (overridePrompt !== undefined ? overridePrompt : inputValue).trim();
      const currentAttachment = attachedFile;

      if ((!textToSend && !currentAttachment) || inFlightRef.current) return;

      const optimisticUserMsg: UnifiedAgentMessage = {
        id: `temp-${Date.now()}`,
        sender: 'user',
        channel: 'web',
        content: toEnglishDigits(
          textToSend || (currentAttachment ? `مرفق للتحليل: ${currentAttachment.name}` : '')
        ),
        attachment_url: currentAttachment?.isPdf ? null : currentAttachment?.previewUrl || null,
        created_at: new Date().toISOString(),
        action_status: 'none',
      };

      inFlightRef.current = true;
      setMessages((prev) => [...prev, optimisticUserMsg]);
      setInputValue('');
      setAttachedFile(null);
      setIsSending(true);

      try {
        let uploadedAttachment:
          | { base64: string; mimeType: string; name: string; url: string }
          | null = null;

        if (currentAttachment) {
          let publicUrl = '';
          const uploadForm = new FormData();
          uploadForm.append('file', currentAttachment.file);

          const uploadRes = await fetch('/api/zahi-agent/upload', {
            method: 'POST',
            body: uploadForm,
          });
          const uploadJson = await uploadRes.json().catch(() => ({}));
          if (!uploadRes.ok || !uploadJson?.success) {
            throw new Error(uploadJson?.error || 'تعذر رفع المرفق إلى حاوية invoices');
          }
          publicUrl = String(uploadJson.url || '');

          uploadedAttachment = {
            base64: currentAttachment.base64,
            mimeType: currentAttachment.mimeType,
            name: currentAttachment.name,
            url: publicUrl,
          };
        }

        const res = await fetch('/api/zahi-agent/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            prompt: textToSend,
            attachment: uploadedAttachment,
          }),
        });

        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.success) {
          throw new Error(data?.error || 'تعذر الاتصال بخادم Zahi Agent حالياً.');
        }

        if (Array.isArray(data.messages)) {
          setMessages(data.messages);
        } else if (data.reply) {
          setMessages((prev) => [
            ...prev,
            {
              id: `ai-${Date.now()}`,
              sender: 'agent',
              channel: 'web',
              content: toEnglishDigits(String(data.reply)),
              pending_action_id: data.pendingAction?.id ?? null,
              action_status: data.pendingAction?.status ?? 'none',
              pending_action: data.pendingAction ?? null,
              created_at: new Date().toISOString(),
            },
          ]);
        }

        if (data.pendingAction) {
          window.dispatchEvent(new Event('zahi-agent-activity-updated'));
        }
      } catch (err: unknown) {
        const errMsg =
          err instanceof Error ? err.message : '⚠️ حدث تعذر مؤقت في الاتصال بالوكيل الذكي.';
        setMessages((prev) => [
          ...prev,
          {
            id: `err-${Date.now()}`,
            sender: 'agent',
            channel: 'web',
            content: errMsg,
            created_at: new Date().toISOString(),
            action_status: 'none',
          },
        ]);
      } finally {
        inFlightRef.current = false;
        setIsSending(false);
      }
    },
    [inputValue, attachedFile]
  );

  useEffect(() => {
    latestSendRef.current = (p?: string) => {
      void handleSend(p);
    };
  }, [handleSend]);

  // Voice Input Speech-to-Text Handler (Web Speech API - ar-SA)
  const toggleListening = () => {
    if (isListening) {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          // ignore
        }
      }
      setIsListening(false);
      return;
    }

    const windowWithSpeech = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const SpeechRecognition =
      windowWithSpeech.SpeechRecognition || windowWithSpeech.webkitSpeechRecognition;

    if (!SpeechRecognition) {
      alert('عذراً، متصفحك لا يدعم الإدخال الصوتي (Web Speech API). يرجى استخدام Chrome أو Edge.');
      return;
    }

    try {
      const recognition = new SpeechRecognition();
      recognition.lang = 'ar-SA';
      recognition.continuous = false;
      recognition.interimResults = true;

      let capturedTranscript = '';

      recognition.onstart = () => {
        setIsListening(true);
      };

      recognition.onresult = (event: SpeechRecognitionEvent) => {
        let transcript = '';
        for (let i = 0; i < event.results.length; i++) {
          transcript += event.results[i][0].transcript;
        }
        capturedTranscript = transcript;
        setInputValue(transcript);
      };

      recognition.onerror = () => {
        setIsListening(false);
      };

      recognition.onend = () => {
        setIsListening(false);
        if (capturedTranscript.trim().length > 0) {
          latestSendRef.current(capturedTranscript.trim());
        }
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch {
      setIsListening(false);
    }
  };

  // Interactive Approval / Cancellation from Web Chat Bubble
  const handleActionDecision = async (actionId: string, decision: 'approve' | 'cancel') => {
    if (!actionId || busyActionId) return;
    setBusyActionId(actionId);
    try {
      const res = await fetch('/api/zahi-agent/actions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ actionId, decision }),
      });
      const json = await res.json().catch(() => ({}));
      const nextStatus = json?.status || (decision === 'approve' ? 'executed' : 'cancelled');

      setMessages((prev) =>
        prev.map((m) =>
          m.pending_action_id === actionId
            ? {
                ...m,
                action_status: nextStatus,
                pending_action: m.pending_action
                  ? { ...m.pending_action, status: nextStatus }
                  : null,
              }
            : m
        )
      );

      await fetchConversationHistory(false);
      window.dispatchEvent(new Event('zahi-agent-activity-updated'));
    } catch {
      // reload state on error
      await fetchConversationHistory(false);
    } finally {
      setBusyActionId(null);
    }
  };

  if (pathname === '/login' || pathname?.startsWith('/delivery')) return null;

  return (
    <div
      className={`chat-anchor fixed bottom-6 z-50 flex flex-col items-start gap-4 ${
        isRtl ? 'left-6' : 'right-6'
      }`}
      dir="rtl"
    >
      {/* Hidden File Input for Image & PDF Receipts */}
      <input
        type="file"
        ref={fileInputRef}
        accept="image/jpeg,image/png,image/webp,application/pdf,.pdf"
        onChange={handleFileSelect}
        className="hidden"
      />

      {/* Floating Chat Modal */}
      <motion.div
        initial={{ opacity: 0, scale: 0.85, y: 30 }}
        animate={
          isOpen
            ? { opacity: 1, scale: 1, y: 0 }
            : { opacity: 0, scale: 0.85, y: 30, pointerEvents: 'none' }
        }
        transition={{ type: 'spring', damping: 25, stiffness: 350 }}
        className={`w-[420px] max-w-[calc(100vw-2rem)] h-[580px] max-h-[calc(100vh-6rem)] bg-zinc-950/90 backdrop-blur-2xl border border-white/20 shadow-2xl rounded-3xl flex flex-col text-white overflow-hidden ${
          !isOpen && 'hidden'
        }`}
      >
        {/* Header: Zahi Agent */}
        <div className="p-4 border-b border-white/15 flex items-center justify-between bg-white/[0.04]">
          <div className="flex items-center gap-3">
            <div className="bg-teal-500/20 border border-teal-400/30 p-2.5 rounded-2xl text-teal-300 shadow-[0_0_15px_rgba(45,212,191,0.25)]">
              <Bot className="w-5 h-5 text-teal-200" />
            </div>
            <div>
              <h3 className="font-extrabold text-sm tracking-wide flex items-center gap-2 text-white flex-wrap">
                <span>Zahi Agent</span>
                {isReadOnlyMode ? (
                  <span className="text-[10px] bg-amber-500/20 border border-amber-300/40 text-amber-200 px-2 py-0.5 rounded-full font-bold">
                    وضع القراءة والتحليل فقط (Read-Only)
                  </span>
                ) : (
                  <span className="text-[10px] bg-teal-500/20 border border-teal-300/40 text-teal-200 px-2 py-0.5 rounded-full font-bold">
                    LIVE SYNC
                  </span>
                )}
              </h3>
              <p className="text-xs text-white/70 flex items-center gap-1.5 mt-0.5 font-medium">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse shadow-[0_0_8px_#10b981]" />
                <span>متصل بالبيانات الحية وتيليجرام</span>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setIsOpen(false)}
            className="text-white/70 hover:text-white transition-colors bg-white/5 hover:bg-white/15 p-2 rounded-xl w-8 h-8 flex items-center justify-center border border-white/15 cursor-pointer"
            title="إغلاق المحادثة"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Unified Messages Container */}
        <div ref={scrollRef} className="flex-1 p-4 overflow-y-auto flex flex-col gap-3.5">
          {isLoadingHistory && messages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center gap-2 text-white/60 text-xs">
              <Loader2 className="w-6 h-6 animate-spin text-teal-300" />
              <span>جاري مزامنة المحادثة الموحدة...</span>
            </div>
          ) : messages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center p-5 space-y-4 my-auto">
              <div className="w-14 h-14 rounded-2xl bg-teal-500/15 border border-teal-400/30 flex items-center justify-center text-teal-300 shadow-[0_0_25px_rgba(45,212,191,0.2)]">
                <Sparkles className="w-7 h-7 text-teal-200" />
              </div>
              <div className="space-y-1">
                <h4 className="font-extrabold text-base text-white">Zahi Agent</h4>
                <p className="text-xs text-white/65">
                  اسألني عن المخزون، المستحقات، أوامر الشراء، أو ارفع فاتورة/PDF للتحليل الفوري
                </p>
              </div>

              {/* 100% Live-Query Quick Action Chips */}
              <div className="flex flex-col gap-2 w-full pt-2">
                {LIVE_QUICK_PROMPTS.map((chip) => (
                  <button
                    key={chip.prompt}
                    type="button"
                    onClick={() => void handleSend(chip.prompt)}
                    className="w-full text-start px-3.5 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/15 text-xs text-white/85 hover:text-white transition-all cursor-pointer font-semibold"
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg) => {
              const isUser = msg.sender === 'user';
              const effectiveStatus = String(
                msg.pending_action?.status || msg.action_status || 'none'
              ).toLowerCase();
              const isPendingAction = Boolean(msg.pending_action_id) && effectiveStatus === 'pending';
              const isExecuted =
                effectiveStatus === 'executed' ||
                effectiveStatus === 'approved' ||
                effectiveStatus === 'completed';
              const isCancelled =
                effectiveStatus === 'cancelled' ||
                effectiveStatus === 'canceled' ||
                effectiveStatus === 'rejected';
              const isPdf = isPdfUrlOrMime(msg.attachment_url);

              return (
                <div
                  key={msg.id}
                  className={`p-3.5 rounded-2xl max-w-[88%] text-xs sm:text-sm relative transition-all break-words space-y-2 ${
                    isUser
                      ? 'self-end bg-gradient-to-r from-teal-700/40 to-emerald-700/40 border border-teal-400/30 text-white rounded-tr-xs font-medium shadow-md'
                      : 'self-start bg-white/[0.08] border border-white/20 text-white rounded-tl-xs font-normal shadow-sm'
                  }`}
                >
                  {/* Attachment Preview (Image or PDF) */}
                  {msg.attachment_url &&
                    (isPdf ? (
                      <a
                        href={msg.attachment_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-black/35 border border-white/15 text-xs text-sky-200 hover:text-white hover:border-sky-400/40 transition-colors"
                      >
                        <span className="flex items-center gap-2 font-bold">
                          <FileText className="w-4 h-4 text-sky-300 shrink-0" />
                          <span>مستند PDF مرفق</span>
                        </span>
                        <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                      </a>
                    ) : (
                      <a
                        href={msg.attachment_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="block rounded-xl overflow-hidden border border-white/20 max-w-[220px]"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={msg.attachment_url}
                          alt="Attachment"
                          className="w-full h-auto max-h-40 object-cover"
                        />
                      </a>
                    ))}

                  <div dir="auto" className="leading-relaxed whitespace-pre-wrap break-words">
                    {renderFormattedChatText(toEnglishDigits(msg.content))}
                  </div>

                  {/* Interactive Approval Buttons Inside Web Chat Bubble (Hidden in Read-Only Mode) */}
                  {!isReadOnlyMode && isPendingAction && msg.pending_action_id && (
                    <div className="pt-2 border-t border-white/15 flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busyActionId === msg.pending_action_id}
                        onClick={() => void handleActionDecision(msg.pending_action_id!, 'approve')}
                        className="flex-1 px-3 py-1.5 rounded-xl bg-emerald-500/25 hover:bg-emerald-500/35 border border-emerald-400/40 text-emerald-100 text-xs font-extrabold transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        {busyActionId === msg.pending_action_id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <span>✅ اعتماد وتنفيذ</span>
                        )}
                      </button>
                      <button
                        type="button"
                        disabled={busyActionId === msg.pending_action_id}
                        onClick={() => void handleActionDecision(msg.pending_action_id!, 'cancel')}
                        className="px-3 py-1.5 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/35 text-rose-200 text-xs font-extrabold transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <span>❌ إلغاء</span>
                      </button>
                    </div>
                  )}

                  {msg.pending_action_id && isExecuted && (
                    <div className="pt-1.5 border-t border-white/10 flex items-center gap-1.5 text-[11px] font-bold text-emerald-300">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>تم الاعتماد والتنفيذ</span>
                    </div>
                  )}

                  {msg.pending_action_id && isCancelled && (
                    <div className="pt-1.5 border-t border-white/10 flex items-center gap-1.5 text-[11px] font-bold text-rose-300">
                      <XCircle className="w-3.5 h-3.5" />
                      <span>تم الإلغاء</span>
                    </div>
                  )}

                  {/* Metadata Footer: Channel + Time (0-9) */}
                  <div className="pt-1 flex items-center justify-between gap-3 text-[10px] text-white/45 font-mono">
                    <span className="font-sans font-semibold">
                      {msg.channel === 'telegram' ? 'تيليجرام' : 'الويب'}
                    </span>
                    <span dir="ltr" lang="en">
                      {formatEnglishDateTimeCompact(msg.created_at)}
                    </span>
                  </div>
                </div>
              );
            })
          )}

          {isSending && (
            <div className="self-start bg-white/[0.08] border border-white/20 p-3.5 rounded-2xl rounded-tl-xs max-w-[85%] flex gap-1.5 items-center h-11">
              <div className="w-2 h-2 bg-teal-400 rounded-full animate-bounce" />
              <div
                className="w-2 h-2 bg-teal-400 rounded-full animate-bounce"
                style={{ animationDelay: '0.15s' }}
              />
              <div
                className="w-2 h-2 bg-teal-400 rounded-full animate-bounce"
                style={{ animationDelay: '0.3s' }}
              />
            </div>
          )}
        </div>

        {/* Attached Image / PDF Preview Chip */}
        <AnimatePresence>
          {attachedFile && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              className="px-4 py-2 bg-white/[0.06] border-t border-white/10 flex items-center justify-between gap-3 text-xs"
            >
              <div className="flex items-center gap-2 overflow-hidden">
                {attachedFile.isPdf ? (
                  <div className="w-8 h-8 rounded-lg bg-sky-500/20 border border-sky-400/35 flex items-center justify-center shrink-0 text-sky-200">
                    <FileText className="w-4 h-4" />
                  </div>
                ) : (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={attachedFile.previewUrl}
                    alt="Thumb"
                    className="w-8 h-8 rounded-lg object-cover border border-white/25 shrink-0"
                  />
                )}
                <span className="truncate font-medium text-white/90 text-xs">
                  {attachedFile.name}
                </span>
                <span className="text-[10px] text-teal-200 font-bold bg-teal-500/20 px-1.5 py-0.5 rounded shrink-0">
                  {attachedFile.isPdf ? 'PDF' : 'صورة'}
                </span>
              </div>
              <button
                type="button"
                onClick={removeAttachedFile}
                className="p-1 rounded-lg bg-white/10 hover:bg-rose-500/30 text-white/80 hover:text-rose-200 transition-colors cursor-pointer"
                title="إزالة المرفق"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Chat Input Bar */}
        <div className="p-3 border-t border-white/15 flex items-center gap-2 bg-black/40">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            title="إرفاق صورة أو ملف PDF للتحليل والحفظ"
            className={`w-10 h-10 rounded-xl flex items-center justify-center transition-all cursor-pointer shrink-0 ${
              attachedFile
                ? 'bg-teal-500/25 border border-teal-400/50 text-teal-200'
                : 'bg-white/5 hover:bg-white/15 text-white/80 hover:text-white border border-white/15 active:scale-95'
            }`}
          >
            <Paperclip className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={toggleListening}
            title={isListening ? 'إيقاف التسجيل الصوتي' : 'تحدث بالصوت (عربي سعودي)'}
            className={`w-10 h-10 rounded-xl flex items-center justify-center transition-all cursor-pointer shrink-0 ${
              isListening
                ? 'bg-rose-500/30 border border-rose-400 text-rose-200 animate-pulse shadow-[0_0_15px_rgba(244,63,94,0.4)]'
                : 'bg-white/5 hover:bg-white/15 text-white/80 hover:text-white border border-white/15 active:scale-95'
            }`}
          >
            {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          </button>

          <input
            type="text"
            placeholder={
              isListening
                ? 'جاري الاستماع الآن، تحدث...'
                : 'اكتب طلبك أو الصق/ارفق صورة فاتورة أو PDF...'
            }
            className="flex-1 border border-white/20 bg-white/5 rounded-xl px-3.5 py-2 text-xs sm:text-sm focus:outline-none focus:border-teal-400/50 focus:bg-white/10 transition-all text-white placeholder:text-white/50 font-medium"
            value={inputValue}
            onChange={(e) => setInputValue(e.target.value)}
            onPaste={handleInputPaste}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                void handleSend();
              }
            }}
          />

          <button
            type="button"
            onClick={() => void handleSend()}
            disabled={(!inputValue.trim() && !attachedFile) || isSending}
            className="bg-gradient-to-r from-teal-600 to-emerald-600 hover:from-teal-500 hover:to-emerald-500 disabled:opacity-30 disabled:cursor-not-allowed text-white w-10 h-10 rounded-xl flex items-center justify-center transition-all active:scale-95 cursor-pointer shrink-0 shadow-md"
            title="إرسال"
          >
            <Send className="w-4 h-4" />
          </button>
        </div>
      </motion.div>

      {/* Floating Toggle Button */}
      <motion.div
        drag
        dragMomentum={false}
        className="w-fit cursor-grab active:cursor-grabbing inline-block"
      >
        <button
          type="button"
          onClick={() => setIsOpen(!isOpen)}
          className={`w-14 h-14 rounded-2xl bg-white/10 hover:bg-white/20 border border-white/25 shadow-[0_8px_30px_rgba(0,0,0,0.35)] flex items-center justify-center transition-all duration-300 hover:scale-105 active:scale-95 cursor-pointer backdrop-blur-md ${
            isOpen ? 'text-teal-300 rotate-90' : 'text-white'
          }`}
          title="Zahi Agent"
        >
          {isOpen ? <X className="w-6 h-6" /> : <Bot className="w-7 h-7 text-teal-300" />}
        </button>
      </motion.div>
    </div>
  );
}
