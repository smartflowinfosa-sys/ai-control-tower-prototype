"use client";

import React, { type CSSProperties } from "react";
import { UsersRound, Calendar, Play, CheckCircle2 } from "lucide-react";
import { toEnglishDigits } from "@/lib/telegramLinking";
import {
  OFFICE_360_TASK_PRIORITY_META,
  OFFICE_360_TASK_STATUS_META,
  normalizeTaskPriority,
  type Office360Task,
  type Office360TaskStatus,
} from "@/lib/office360";

const englishNumericStyle: CSSProperties = {
  fontFamily:
    'var(--font-inter), system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif',
  fontFeatureSettings: '"locl" 0, "lnum" 1, "tnum" 1',
  fontVariantNumeric: "lining-nums tabular-nums",
  direction: "ltr",
};

export default function DepartmentTasksBanner({
  tasks,
  deptBadgeClasses,
  canUpdateTaskStatus,
  onUpdateTaskStatus,
  updatingTaskId,
}: {
  tasks: Office360Task[];
  deptBadgeClasses: string;
  canUpdateTaskStatus: (task: Office360Task) => boolean;
  onUpdateTaskStatus: (taskId: string, nextStatus: Office360TaskStatus) => void;
  updatingTaskId: string | null;
}) {
  const activeDeptTasks = tasks.filter((t) => t.status !== "completed");
  if (activeDeptTasks.length === 0) return null;

  return (
    <div className="rounded-2xl bg-white/[0.04] border border-white/15 p-3 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[11px] font-extrabold text-white">
          <UsersRound size={13} className="text-cyan-300 shrink-0" />
          <span>مهام القسم المشتركة (القسم بالكامل)</span>
        </div>
        <span
          className={`px-2 py-0.5 rounded-full border font-mono text-[10px] font-extrabold ${deptBadgeClasses}`}
          dir="ltr"
          style={englishNumericStyle}
        >
          {toEnglishDigits(String(activeDeptTasks.length))}
        </span>
      </div>

      <div className="space-y-2">
        {activeDeptTasks.map((task) => {
          const canToggle = canUpdateTaskStatus(task);
          const isBusy = updatingTaskId === task.id;
          return (
            <div
              key={task.id}
              className="rounded-xl bg-[#071119]/85 border border-white/10 px-3 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
            >
              <div className="min-w-0 space-y-1">
                <div className="text-xs font-extrabold text-white truncate">
                  {toEnglishDigits(task.title)}
                </div>
                <div className="flex items-center gap-1.5 flex-wrap text-[10px]">
                  <span
                    className={`px-1.5 py-0.5 rounded border font-bold ${
                      OFFICE_360_TASK_STATUS_META[task.status].classes
                    }`}
                  >
                    {OFFICE_360_TASK_STATUS_META[task.status].label}
                  </span>
                  <span
                    className={`px-1.5 py-0.5 rounded border font-bold ${
                      OFFICE_360_TASK_PRIORITY_META[normalizeTaskPriority(task.priority)].classes
                    }`}
                  >
                    {OFFICE_360_TASK_PRIORITY_META[normalizeTaskPriority(task.priority)].label}
                  </span>
                  {task.due_date && (
                    <span
                      className="font-mono text-slate-300 flex items-center gap-1"
                      dir="ltr"
                      style={englishNumericStyle}
                    >
                      <Calendar size={10} className="text-cyan-300" />
                      Deadline: {toEnglishDigits(task.due_date)}
                    </span>
                  )}
                </div>
              </div>

              {canToggle && (
                <div className="flex items-center gap-1.5 shrink-0">
                  {task.status === "pending" && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void onUpdateTaskStatus(task.id, "in_progress")}
                      className="px-2.5 py-1 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/35 text-cyan-100 text-[10px] font-extrabold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <Play size={10} />
                      <span>بدء التنفيذ</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void onUpdateTaskStatus(task.id, "completed")}
                    className="px-2.5 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-emerald-100 text-[10px] font-extrabold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                  >
                    <CheckCircle2 size={11} />
                    <span>تم الإنجاز</span>
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
