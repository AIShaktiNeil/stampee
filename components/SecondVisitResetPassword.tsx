import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "../lib/supabase";

export const SecondVisitResetPassword: React.FC = () => {
  const [checking, setChecking] = useState(true);
  const [ready, setReady] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);

  useEffect(() => {
    let active = true;
    const initialise = async () => {
      // Support Supabase email templates that send token_hash in the query string.
      const params = new URLSearchParams(window.location.search);
      const tokenHash = params.get("token_hash");
      const type = params.get("type");
      if (tokenHash && type === "recovery") {
        const { error: verifyError } = await supabase.auth.verifyOtp({
          token_hash: tokenHash,
          type: "recovery",
        });
        if (verifyError && active) {
          setError("This password reset link has expired or has already been used. Request a fresh link and open the newest email.");
        }
      }

      // Supabase's default email template returns access_token/refresh_token in the URL hash.
      const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
      const hashError = hash.get("error_code") || hash.get("error");
      if (hashError && active) {
        const message = hash.get("error_description");
        setError(
          hashError === "otp_expired"
            ? "This reset link has expired or has already been used. Request a fresh link and open only the newest email."
            : (message ? decodeURIComponent(message.replace(/\\+/g, " ")) : "The reset link could not be verified. Request a fresh link.")
        );
        setChecking(false);
        return;
      }

      const { data, error: sessionError } = await supabase.auth.getSession();
      if (!active) return;
      if (sessionError || !data.session) {
        setError((current) => current || "We couldn't verify this reset link. Request a fresh link and open it on the same device/browser where you requested it.");
        setReady(false);
      } else {
        setReady(true);
        setError("");
      }
      setChecking(false);
    };

    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      if (event === "PASSWORD_RECOVERY" && session) {
        setReady(true);
        setError("");
        setChecking(false);
      }
    });

    void initialise();
    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    if (password.length < 8) {
      setError("Use at least 8 characters.");
      return;
    }
    if (password !== confirm) {
      setError("Passwords do not match.");
      return;
    }
    setBusy(true);
    const { error: updateError } = await supabase.auth.updateUser({ password });
    setBusy(false);
    if (updateError) {
      setError(updateError.message);
      return;
    }
    setDone(true);
    await supabase.auth.signOut();
  };

  return (
    <main className="min-h-screen bg-[#f7f7f4] px-5 py-12 text-[#191919]">
      <div className="mx-auto mt-12 max-w-md rounded-3xl border border-gray-200 bg-white p-8 shadow-sm">
        <p className="text-xs font-semibold uppercase tracking-[.2em] text-gray-500">Second Visit</p>
        <h1 className="mt-4 text-3xl font-semibold">{done ? "Password updated" : "Reset your password"}</h1>
        {done ? (
          <>
            <p className="mt-3 text-sm text-gray-600">Your password has been changed successfully. Sign in with your new password.</p>
            <Link className="mt-6 block rounded-xl bg-black p-3 text-center text-white" to="/second-visit">Go to Second Visit sign in</Link>
          </>
        ) : (
          <form onSubmit={submit} className="mt-6 space-y-4">
            <p className="text-sm text-gray-600">
              {checking ? "Verifying your secure reset link…" : ready ? "Choose a new password for your Second Visit account." : "The reset link needs to be verified before you can change your password."}
            </p>
            {ready && (
              <>
                <label className="block text-sm font-medium">New password</label>
                <input required minLength={8} type="password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="At least 8 characters" className="w-full rounded-xl border border-gray-300 p-3" />
                <label className="block text-sm font-medium">Confirm new password</label>
                <input required minLength={8} type="password" autoComplete="new-password" value={confirm} onChange={(event) => setConfirm(event.target.value)} placeholder="Enter password again" className="w-full rounded-xl border border-gray-300 p-3" />
              </>
            )}
            {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
            {ready && <button disabled={busy || checking} className="w-full rounded-xl bg-black p-3 text-white disabled:opacity-50">{busy ? "Updating password…" : "Save new password"}</button>}
            {!ready && !checking && <Link className="block rounded-xl bg-black p-3 text-center text-white" to="/second-visit/forgot-password">Request a new reset link</Link>}
            <Link className="block text-center text-sm underline" to="/second-visit">Back to sign in</Link>
          </form>
        )}
      </div>
    </main>
  );
};
