"use client";

import { useState, useTransition } from "react";
import type { Statement } from "@/lib/contracts/statements";
import { acceptAgreement, sendAcceptanceCode } from "./agreement-actions";

export function AcceptForm({
  token,
  statements,
  emailHint,
  signerRole,
  businessName,
}: {
  token: string;
  statements: Statement[];
  emailHint: string | null;
  signerRole: string | null;
  businessName: string;
}) {
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [codeNote, setCodeNote] = useState<{ ok: boolean; message: string } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [sending, startSending] = useTransition();
  const [accepting, startAccepting] = useTransition();

  const allTicked = statements.every((s) => ticked.has(s.key));
  const ready = allTicked && name.trim().length >= 3 && /^\d{6}$/.test(code.replace(/\s/g, ""));

  function toggle(key: string) {
    setTicked((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function sendCode() {
    startSending(async () => setCodeNote(await sendAcceptanceCode(token)));
  }

  function accept() {
    setMessage(null);
    startAccepting(async () => {
      const r = await acceptAgreement(token, { statements: [...ticked], typedName: name, code });
      setErrors(r.errors ?? {});
      if (!r.ok) setMessage(r.message ?? null);
    });
  }

  return (
    <div className="mt-4 space-y-6">
      <fieldset>
        <legend className="text-sm font-medium text-stone-900">Tick each box</legend>
        <div className="mt-3 space-y-3">
          {statements.map((s) => (
            <label key={s.key} className="flex gap-3 rounded-xl border border-stone-200 p-3.5 text-[15px] leading-snug has-[:checked]:border-brand-300 has-[:checked]:bg-brand-50">
              <input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-brand-700" checked={ticked.has(s.key)} onChange={() => toggle(s.key)} />
              <span>{s.text}</span>
            </label>
          ))}
        </div>
        {errors.statements && <p className="mt-2 text-sm text-red-700">{errors.statements}</p>}
      </fieldset>

      <div>
        <label htmlFor="typed-name" className="text-sm font-medium text-stone-900">
          Type your full name
        </label>
        <p className="text-sm text-stone-500">
          You are signing for {businessName}
          {signerRole ? ` as ${signerRole}` : ""}.
        </p>
        <input
          id="typed-name"
          autoComplete="name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="mt-2 h-11 w-full rounded-xl border border-stone-300 px-3.5 text-base outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-200"
        />
        {errors.typedName && <p className="mt-1 text-sm text-red-700">{errors.typedName}</p>}
      </div>

      <div>
        <p className="text-sm font-medium text-stone-900">Confirm with a code</p>
        <p className="text-sm text-stone-500">
          {emailHint ? `We'll email a 6-digit code to ${emailHint}.` : "We don't have your email address yet. Please ask Grow Spark to add it."}
        </p>
        <button
          type="button"
          onClick={sendCode}
          disabled={sending || !emailHint}
          className="mt-2 h-10 rounded-xl border border-stone-300 bg-white px-4 text-sm font-medium hover:bg-stone-50 disabled:opacity-50"
        >
          {sending ? "Sending…" : codeNote?.ok ? "Send a new code" : "Email me a code"}
        </button>
        {codeNote && <p className={`mt-2 text-sm ${codeNote.ok ? "text-brand-800" : "text-red-700"}`}>{codeNote.message}</p>}
        <label htmlFor="otp" className="mt-4 block text-sm font-medium text-stone-900">
          6-digit code
        </label>
        <input
          id="otp"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={7}
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/[^\d ]/g, ""))}
          className="mt-2 h-11 w-40 rounded-xl border border-stone-300 px-3.5 text-lg tracking-[0.3em] outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-200"
        />
        {errors.code && <p className="mt-1 text-sm text-red-700">{errors.code}</p>}
      </div>

      {message && <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-800 ring-1 ring-red-200">{message}</p>}

      <button
        type="button"
        onClick={accept}
        disabled={!ready || accepting}
        className="h-12 w-full rounded-xl bg-brand-700 text-base font-semibold text-white hover:bg-brand-800 disabled:opacity-50"
      >
        {accepting ? "Accepting…" : "I accept this agreement"}
      </button>
      <p className="text-xs text-stone-500">
        When you accept, we record your typed name, the boxes you ticked, the time, your IP address and browser. The signed PDF is emailed to you and to Grow Spark.
      </p>
    </div>
  );
}
