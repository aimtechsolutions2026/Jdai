"use client";

import React from "react";
import { Mail, ShieldCheck } from "lucide-react";

interface EmailBroadcastToggleProps {
  enabled: boolean;
  onEnabledChange: (enabled: boolean) => void;
  audience: "all" | "seekers";
  onAudienceChange: (audience: "all" | "seekers") => void;
  disabled?: boolean;
  statusHint?: string;
}

export function EmailBroadcastToggle({
  enabled,
  onEnabledChange,
  audience,
  onAudienceChange,
  disabled = false,
  statusHint,
}: EmailBroadcastToggleProps) {
  return (
    <div
      className={`rounded-xl border p-3.5 transition-colors ${
        enabled && !disabled
          ? "border-primary/40 bg-blue-50/60"
          : "border-border bg-slate-50/70"
      } ${disabled ? "opacity-60" : ""}`}
    >
      <label className="flex items-start gap-3 cursor-pointer select-none">
        <input
          type="checkbox"
          checked={enabled && !disabled}
          disabled={disabled}
          onChange={(e) => onEnabledChange(e.target.checked)}
          className="mt-0.5 h-4 w-4 rounded border-slate-300 text-primary focus:ring-primary"
        />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-bold text-text-primary">
            <Mail className="h-3.5 w-3.5 text-primary shrink-0" />
            <span>Notify users by email about this new job</span>
          </div>
          <p className="text-[11px] text-text-secondary mt-0.5 leading-relaxed">
            {disabled
              ? statusHint || "Email notifications are only sent when publication status is Published."
              : "Emails are safely queued in MongoDB and sent via Brevo SMTP with rate limiting and automatic retries (3 attempts)."}
          </p>
        </div>
      </label>

      {enabled && !disabled && (
        <div className="mt-3 pl-7 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-semibold text-text-secondary">Audience:</span>
            <select
              value={audience}
              onChange={(e) =>
                onAudienceChange(e.target.value === "seekers" ? "seekers" : "all")
              }
              className="rounded-lg border border-primary/30 bg-white px-2.5 py-1 text-[11px] font-semibold text-text-primary"
            >
              <option value="all">All Active Users</option>
              <option value="seekers">Job Seekers Only</option>
            </select>
          </div>
          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700">
            <ShieldCheck className="h-3 w-3" />
            Persistent queue enabled
          </span>
        </div>
      )}
    </div>
  );
}
