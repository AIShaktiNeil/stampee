import React, { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { supabase, isSupabaseConfigured } from "../lib/supabase";
import { APP_ORIGIN } from "../lib/siteConfig";

export const SecondVisitJoinPage: React.FC = () => {
  const { slug = "", programId = "" } = useParams();
  const [sessionUser, setSessionUser] = useState<any>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [mobile, setMobile] = useState("");
  const [mode, setMode] = useState<"login" | "signup">("signup");
  const [showEmailAuth, setShowEmailAuth] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [joined, setJoined] = useState<any>(null);
  const [autoJoining, setAutoJoining] = useState(false);

  useEffect(() => {
    let alive = true;
    supabase.auth.getSession().then(({ data }) => { if (alive && data.session?.user) setSessionUser(data.session.user); });
    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      if (alive) {
        setSessionUser(session?.user ?? null);
        if (event === "SIGNED_IN" && session?.user) setMessage("You're logged in. Your email is linked to this account.");
      }
    });
    return () => { alive = false; listener.subscription.unsubscribe(); };
  }, []);

  useEffect(() => {
    if (!sessionUser) return;
    let alive = true;
    const loadProfile = async () => {
      const { data, error } = await supabase.from("sv_customer_accounts").select("full_name, mobile").eq("user_id", sessionUser.id).maybeSingle();
      if (!alive) return;
      if (!error && data) {
        setName(data.full_name || "");
        setMobile(data.mobile || "");
        setAutoJoining(true);
        const { data: result, error: joinError } = await supabase.rpc("sv_join_program", {
          business_slug_input: slug,
          program_id_input: programId,
          full_name_input: data.full_name || null,
          contact_email_input: sessionUser.email || null,
          mobile_input: data.mobile || null
        });
        if (!alive) return;
        setAutoJoining(false);
        if (joinError || !result?.success) setMessage(joinError?.message || result?.error || "Could not join this programme.");
        else setJoined(result);
      }
    };
    void loadProfile();
    return () => { alive = false; };
  }, [sessionUser, slug, programId]);

  const enroll = async (user: any) => {
    setBusy(true); setMessage("");
    const { data, error } = await supabase.rpc("sv_join_program", {
      business_slug_input: slug,
      program_id_input: programId,
      full_name_input: name.trim() || null,
      contact_email_input: email.trim().toLowerCase() || user.email || null,
      mobile_input: mobile.trim() || null
    });
    setBusy(false);
    if (error || !data?.success) { setMessage(error?.message || data?.error || "Could not join this programme."); return; }
    setJoined(data);
  };

  const authenticate = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true); setMessage("");
    if (!isSupabaseConfigured) { setBusy(false); setMessage("Supabase is not configured."); return; }
    const result = mode === "signup"
      ? await supabase.auth.signUp({ email: email.trim().toLowerCase(), password, options: { data: { second_visit_account: true, full_name: name.trim() }, emailRedirectTo: `${APP_ORIGIN}/join/${encodeURIComponent(slug)}/${encodeURIComponent(programId)}` } })
      : await supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
    setBusy(false);
    if (result.error) { setMessage(result.error.message); return; }
    if (result.data.session?.user) await enroll(result.data.session.user);
    else setMessage("Check your email to confirm your account, then return to this QR link and sign in.");
  };

  const google = async () => {
    setBusy(true); setMessage("");
    const { error } = await supabase.auth.signInWithOAuth({ provider: "google", options: { redirectTo: `${APP_ORIGIN}/join/${encodeURIComponent(slug)}/${encodeURIComponent(programId)}` } });
    if (error) { setBusy(false); setMessage(error.message); }
  };

  if (joined) return <main className="min-h-screen bg-[#f7f7f4] px-5 py-16 text-[#191919]"><section className="mx-auto max-w-md rounded-3xl border bg-white p-8 text-center"><div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-green-100 text-2xl">✓</div><h1 className="mt-5 text-2xl font-semibold">You're enrolled!</h1><p className="mt-2 text-gray-600">{joined.business_name} · {joined.program_name}</p><div className="mt-6 rounded-2xl bg-gray-50 p-5"><p className="text-sm text-gray-500">Your stamps</p><p className="mt-1 text-3xl font-semibold">{joined.stamps} / {joined.stamps_required}</p><p className="mt-2 text-sm">Reward: {joined.reward_name}</p></div><Link to="/second-visit" className="mt-6 inline-block underline">Open my Second Visit account</Link></section></main>;

  if (sessionUser && autoJoining) return <main className="min-h-screen bg-[#f7f7f4] px-5 py-16 text-[#191919]"><section className="mx-auto max-w-md rounded-3xl border bg-white p-8 text-center"><p className="text-sm text-gray-600">You're logged in as {sessionUser.email}.</p><h1 className="mt-3 text-xl font-semibold">Joining your loyalty programme…</h1></section></main>;

  if (sessionUser) return <main className="min-h-screen bg-[#f7f7f4] px-5 py-16 text-[#191919]"><section className="mx-auto max-w-md rounded-3xl border bg-white p-8"><p className="text-xs font-semibold uppercase tracking-widest text-gray-500">Second Visit · QR enrollment</p><h1 className="mt-4 text-2xl font-semibold">Join this loyalty programme</h1><p className="mt-2 text-sm text-gray-600">Email verified. You are logged in as {sessionUser.email}. Add your name or mobile if you want; your email is already linked to your account.</p><label className="mt-6 block text-sm">Name<input value={name} onChange={e=>setName(e.target.value)} className="mt-1 w-full rounded-xl border p-3" placeholder="Your name"/></label><label className="mt-3 block text-sm">Mobile (optional)<input value={mobile} onChange={e=>setMobile(e.target.value)} className="mt-1 w-full rounded-xl border p-3" placeholder="Mobile number"/></label><button disabled={busy} onClick={()=>void enroll(sessionUser)} className="mt-5 w-full rounded-xl bg-black p-3 text-white">{busy?"Joining…":"Join loyalty programme"}</button>{message && <p className="mt-4 text-sm text-red-700">{message}</p>}<button onClick={()=>void supabase.auth.signOut()} className="mt-5 w-full text-sm underline">Use another account</button></section></main>;

  return <main className="flex min-h-screen items-center justify-center bg-[#f7f7f4] px-5 py-12 text-[#191919]"><section className="w-full max-w-md rounded-3xl border bg-white p-8"><p className="text-xs font-semibold uppercase tracking-widest text-gray-500">Second Visit · QR enrollment</p><h1 className="mt-4 text-2xl font-semibold">{mode==="signup"?"Create account to join":"Sign in to join"}</h1><p className="mt-2 text-sm text-gray-600">Your loyalty card will be linked to your Second Visit account.</p><button disabled={busy} onClick={google} className="mt-6 w-full rounded-xl bg-black p-3 font-medium text-white">{busy?"Connecting…":"Continue with Google"}</button><p className="mt-3 text-center text-xs text-gray-500">Quick sign-in. No SMS or OTP required.</p><button type="button" onClick={()=>setShowEmailAuth(v=>!v)} className="mt-5 w-full rounded-xl border p-3 text-sm">{showEmailAuth?"Hide email login":"Use email and password instead"}</button>{showEmailAuth && <><form onSubmit={authenticate} className="mt-4 space-y-3">{mode==="signup" && <input value={name} onChange={e=>setName(e.target.value)} placeholder="Your name (optional)" className="w-full rounded-xl border p-3"/>}<input required type="email" value={email} onChange={e=>setEmail(e.target.value)} placeholder="Email address" className="w-full rounded-xl border p-3"/><input required minLength={8} type="password" value={password} onChange={e=>setPassword(e.target.value)} placeholder="Password (8+ characters)" className="w-full rounded-xl border p-3"/><button disabled={busy} className="w-full rounded-xl border p-3">{busy?"Please wait…":mode==="signup"?"Create account and continue":"Sign in and continue"}</button></form><button onClick={()=>setMode(mode==="signup"?"login":"signup")} className="mt-4 w-full text-sm underline">{mode==="signup"?"Already have an account? Sign in":"New to Second Visit? Create account"}</button></>}{message && <p className="mt-4 text-sm text-red-700">{message}</p>}<Link to="/second-visit" className="mt-5 block text-center text-xs text-gray-500">Second Visit home</Link></section></main>;
};
