import React, { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { supabase, isSupabaseConfigured } from "../lib/supabase";

type Membership = { business_id: string; role: string; sv_businesses: { name: string; slug: string; status: string } | null };

export const SecondVisitPortal: React.FC = () => {
  const navigate = useNavigate();
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [businessName, setBusinessName] = useState("");
  const [slug, setSlug] = useState("");
  const [user, setUser] = useState<any>(null);
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [customerExists, setCustomerExists] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const loadAccount = async (authUser: any) => {
    setUser(authUser);
    const [membershipResult, customerResult] = await Promise.all([
      supabase.from("sv_business_memberships").select("business_id,role,sv_businesses(name,slug,status)").eq("user_id", authUser.id),
      supabase.from("sv_customer_accounts").select("id").eq("user_id", authUser.id).maybeSingle()
    ]);
    setMemberships((membershipResult.data ?? []) as unknown as Membership[]);
    setCustomerExists(Boolean(customerResult.data));
  };

  useEffect(() => {
    let alive = true;
    supabase.auth.getSession().then(({ data }) => {
      if (alive && data.session?.user) void loadAccount(data.session.user);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      if (alive && session?.user) setTimeout(() => { if (alive) void loadAccount(session.user); }, 0);
      if (alive && !session) { setUser(null); setMemberships([]); setCustomerExists(false); }
    });
    return () => { alive = false; listener.subscription.unsubscribe(); };
  }, []);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true); setMessage("");
    try {
      if (!isSupabaseConfigured) throw new Error("Supabase is not configured.");
      if (mode === "signup") {
        const { data, error } = await supabase.auth.signUp({
          email: email.trim().toLowerCase(), password,
          options: { data: { second_visit_account: true, full_name: name.trim() }, emailRedirectTo: window.location.origin + "/second-visit" }
        });
        if (error) throw error;
        if (data.session?.user) await loadAccount(data.session.user);
        else setMessage("Account created. Check your email if confirmation is enabled, then sign in.");
      } else {
        const { data, error } = await supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
        if (error) throw error;
        await loadAccount(data.user);
      }
    } catch (error: any) { setMessage(error?.message || "Unable to continue. Please try again."); }
    finally { setBusy(false); }
  };

  const google = async () => {
    setBusy(true); setMessage("");
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: window.location.origin + "/second-visit", queryParams: { access_type: "offline", prompt: "consent" } }
    });
    if (error) { setMessage(error.message); setBusy(false); }
  };

  const createBusiness = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true); setMessage("");
    const { data, error } = await supabase.rpc("sv_create_business", { business_name_input: businessName.trim(), slug_input: slug.trim().toLowerCase() });
    setBusy(false);
    if (error || !data?.success) { setMessage(error?.message || data?.error || "Could not create business."); return; }
    await loadAccount(user);
    setMessage("Business submitted for approval.");
  };

  const createCustomer = async () => {
    setBusy(true); setMessage("");
    const { error } = await supabase.from("sv_customer_accounts").insert({ user_id: user.id, full_name: name.trim() || email.split("@")[0], contact_email: email.trim().toLowerCase() });
    setBusy(false);
    if (error) setMessage(error.message); else { setCustomerExists(true); setMessage("Customer profile created."); }
  };

  if (user) return <main className="min-h-screen bg-[#f7f7f4] px-5 py-12 text-[#191919]"><div className="mx-auto max-w-3xl">
    <Link to="/" className="text-sm text-gray-500">Second Visit</Link><h1 className="mt-8 text-3xl font-semibold">Your Second Visit account</h1><p className="mt-2 text-gray-600">{user.email}</p>
    <section className="mt-8 rounded-2xl border bg-white p-6"><h2 className="text-xl font-semibold">Business workspaces</h2>
      {memberships.length ? memberships.map((m) => <div key={m.business_id} className="mt-3 rounded-xl bg-gray-50 p-4"><b>{m.sv_businesses?.name ?? "Business"}</b><p className="text-sm text-gray-600">Role: {m.role} · Status: {m.sv_businesses?.status ?? "unknown"}</p></div>) : <p className="mt-3 text-sm text-gray-600">No business workspace yet.</p>}
      <form onSubmit={createBusiness} className="mt-5 grid gap-3 sm:grid-cols-2"><input required value={businessName} onChange={e=>setBusinessName(e.target.value)} placeholder="Business name" className="rounded-xl border p-3"/><input required value={slug} onChange={e=>setSlug(e.target.value)} placeholder="Unique URL name" className="rounded-xl border p-3"/><button disabled={busy} className="rounded-xl bg-black px-5 py-3 text-white sm:col-span-2">Create business workspace</button></form>
    </section>
    <section className="mt-5 rounded-2xl border bg-white p-6"><h2 className="text-xl font-semibold">Customer account</h2><p className="mt-2 text-sm text-gray-600">{customerExists ? "Customer profile is active. Loyalty cards will appear here when you join a participating business." : "Create a customer profile to collect loyalty cards from participating businesses."}</p>{!customerExists && <button onClick={createCustomer} disabled={busy} className="mt-4 rounded-xl border px-5 py-3">Create customer profile</button>}</section>
    <button onClick={async()=>{await supabase.auth.signOut();setUser(null);navigate("/second-visit");}} className="mt-6 text-sm underline">Sign out</button>{message && <p className="mt-4 text-sm">{message}</p>}
  </div></main>;

  return <main className="flex min-h-screen items-center justify-center bg-[#f7f7f4] px-5 py-12 text-[#191919]"><div className="w-full max-w-md rounded-3xl border bg-white p-8 shadow-sm">
    <p className="text-xs font-semibold uppercase tracking-[.2em] text-gray-500">Second Visit</p><h1 className="mt-4 text-3xl font-semibold">{mode === "login" ? "Welcome back" : "Create your account"}</h1><p className="mt-2 text-sm text-gray-600">One account for your businesses and loyalty cards.</p>
    <form onSubmit={submit} className="mt-7 space-y-4">{mode === "signup" && <input value={name} onChange={e=>setName(e.target.value)} placeholder="Your name (optional)" className="w-full rounded-xl border p-3"/>}<input required type="email" value={email} onChange={e=>setEmail(e.target.value)} placeholder="Email address" className="w-full rounded-xl border p-3"/><input required minLength={8} type="password" value={password} onChange={e=>setPassword(e.target.value)} placeholder="Password (8+ characters)" className="w-full rounded-xl border p-3"/><button disabled={busy} className="w-full rounded-xl bg-black p-3 font-medium text-white">{busy ? "Please wait…" : mode === "login" ? "Sign in" : "Create account"}</button></form>
    <div className="my-5 flex items-center gap-3 text-xs text-gray-400"><span className="h-px flex-1 bg-gray-200"/><span>OR</span><span className="h-px flex-1 bg-gray-200"/></div><button onClick={google} disabled={busy} className="w-full rounded-xl border p-3 font-medium">Continue with Google</button>
    <button onClick={()=>{setMode(mode==="login"?"signup":"login");setMessage("");}} className="mt-5 w-full text-sm underline">{mode==="login"?"Create an account":"Already have an account? Sign in"}</button>
    {message && <p className="mt-4 break-words text-sm text-red-700">{message}</p>}<Link to="/login" className="mt-6 block text-center text-xs text-gray-500">Legacy Stampee login</Link>
  </div></main>;
};
