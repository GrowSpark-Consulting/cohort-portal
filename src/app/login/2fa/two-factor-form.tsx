"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/browser";
import { Button, Field, Input, Notice } from "@/components/ui";

type Enrollment = { factorId: string; qrCode: string; secret: string };

export function TwoFactorForm({ mode }: { mode: "enroll" | "verify" }) {
  const router = useRouter();
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (mode !== "enroll") return;
    let cancelled = false;
    (async () => {
      const supabase = createClient();
      // Remove half-finished enrolments so a fresh QR code can be issued.
      const { data: factors } = await supabase.auth.mfa.listFactors();
      for (const f of factors?.all ?? []) {
        if (f.factor_type === "totp" && f.status === "unverified") {
          await supabase.auth.mfa.unenroll({ factorId: f.id });
        }
      }
      const { data, error } = await supabase.auth.mfa.enroll({
        factorType: "totp",
        friendlyName: `Authenticator ${new Date().toISOString().slice(0, 10)}`,
      });
      if (cancelled) return;
      if (error || !data) {
        setError("Could not start set-up. Refresh the page to try again.");
        return;
      }
      setEnrollment({ factorId: data.id, qrCode: data.totp.qr_code, secret: data.totp.secret });
    })();
    return () => {
      cancelled = true;
    };
  }, [mode]);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(null);
    const code = String(new FormData(event.currentTarget).get("code") ?? "").replace(/\s/g, "");
    const supabase = createClient();

    let factorId = enrollment?.factorId;
    if (mode === "verify") {
      const { data } = await supabase.auth.mfa.listFactors();
      factorId = data?.totp.find((f) => f.status === "verified")?.id;
    }
    if (!factorId) {
      setError("No authenticator found. Refresh the page.");
      setPending(false);
      return;
    }

    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
    if (error) {
      setError("That code didn't work. Check the time on your phone and try the next code.");
      setPending(false);
      return;
    }
    router.replace("/dashboard");
    router.refresh();
  }

  async function signOut() {
    await createClient().auth.signOut();
    router.replace("/login");
    router.refresh();
  }

  return (
    <div className="space-y-6">
      {mode === "enroll" && (
        <div className="rounded-2xl border border-stone-200 bg-white p-4">
          {enrollment ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element -- data: URL SVG from Supabase */}
              <img src={enrollment.qrCode} alt="QR code for your authenticator app" className="mx-auto size-48" />
              <p className="mt-3 text-center text-xs text-stone-500">
                Can&apos;t scan? Enter this key:{" "}
                <code className="font-mono break-all text-stone-800">{enrollment.secret}</code>
              </p>
            </>
          ) : (
            <p className="py-16 text-center text-sm text-stone-500">Preparing QR code…</p>
          )}
        </div>
      )}
      <form onSubmit={onSubmit} className="space-y-4">
        {error && <Notice tone="red">{error}</Notice>}
        <Field label="6-digit code" name="code">
          <Input
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9 ]{6,7}"
            maxLength={7}
            required
            autoFocus={mode === "verify"}
          />
        </Field>
        <Button type="submit" className="w-full" disabled={pending || (mode === "enroll" && !enrollment)}>
          {pending ? "Checking…" : "Verify"}
        </Button>
      </form>
      <button type="button" onClick={signOut} className="w-full text-center text-sm text-stone-500 hover:text-stone-800">
        Sign out
      </button>
    </div>
  );
}
