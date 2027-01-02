import React, { useEffect, useState } from "react";
import QRCode from "react-qr-code";
import { getPublicAppUrl } from "../lib/appUrl";
import { Link, useNavigate } from "react-router-dom";
import QrScanner from "qr-scanner";
import { supabase, isSupabaseConfigured } from "../lib/supabase";

type Membership = { business_id: string; role: string; sv_businesses: { name: string; slug: string; status: string } | null };
type Program = { id: string; name: string; description: string | null; stamps_required: number; reward_name: string; is_active: boolean };
type CustomerCard = { id: string; stamps: number; status: string; issued_at: string; sv_loyalty_programs: { name: string; reward_name: string; stamps_required: number } | null; sv_businesses: { name: string } | null };
type BusinessCustomer = { customer_id: string; full_name: string; contact_email: string | null; mobile: string | null; total_cards: number; active_stamps: number; completed_cards: number; redeemed_cards: number; last_activity: string; cards: { card_id: string; program_name: string; reward_name: string; stamps: number; stamps_required: number; status: string; issued_at: string; updated_at: string }[] };

export const SecondVisitPortal: React.FC = () => {
  const navigate = useNavigate();
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [showEmailAuth, setShowEmailAuth] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");
  const [name, setName] = useState("");
  const [user, setUser] = useState<any>(null);
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [customerExists, setCustomerExists] = useState(false);
  const [selectedBusiness, setSelectedBusiness] = useState("");
  const [programs, setPrograms] = useState<Program[]>([]);
  const [programsError, setProgramsError] = useState("");
  const [customerCards, setCustomerCards] = useState<CustomerCard[]>([]);
  const [visibleCardQr, setVisibleCardQr] = useState<string | null>(null);
  const [addBusinessOpen, setAddBusinessOpen] = useState(false);
  const [scanError, setScanError] = useState("");
  const addBusinessVideoRef = React.useRef<HTMLVideoElement>(null);
  const addBusinessScannerRef = React.useRef<QrScanner | null>(null);
  const [businessCustomers, setBusinessCustomers] = useState<BusinessCustomer[]>([]);
  const [customerSearch, setCustomerSearch] = useState("");
  const [expandedCustomer, setExpandedCustomer] = useState<string | null>(null);
  const [programName, setProgramName] = useState("");
  const [programReward, setProgramReward] = useState("");
  const [programStamps, setProgramStamps] = useState(5);
  const [programDescription, setProgramDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const loadAccount = async (authUser: any) => {
    if (authUser.user_metadata?.must_change_password === true) { setUser(authUser); return; }
    const adminResult = await supabase.rpc("sv_is_platform_admin");
    if (!adminResult.error && adminResult.data === true) {
      setUser(authUser);
      navigate("/second-visit/admin", { replace: true });
      return;
    }
    setUser(authUser);
    const [membershipResult, customerResult] = await Promise.all([
      supabase.rpc("sv_my_business_workspaces"),
      supabase.rpc("sv_customer_profile_status")
    ]);
    if (membershipResult.error) setMessage(membershipResult.error.message);
    if (customerResult.error) setMessage(customerResult.error.message);
    const workspaceRows = (membershipResult.data ?? []) as unknown as Membership[];
    setMemberships(workspaceRows);
    const customerId = customerResult.data?.customer_id ?? null;
    setCustomerExists(Boolean(customerId));
    const businessIds = workspaceRows.map((m) => m.business_id);
    if (businessIds.length) setSelectedBusiness((current) => current || businessIds[0]);
    if (customerId) {
      const cardsResult = await supabase.from("sv_customer_cards")
        .select("id,stamps,status,issued_at,sv_loyalty_programs(name,reward_name,stamps_required),sv_businesses(name)")
        .eq("customer_id", customerId).order("issued_at", { ascending: false });
      if (cardsResult.error) setMessage(cardsResult.error.message);
      setCustomerCards((cardsResult.data ?? []) as unknown as CustomerCard[]);
    } else {
      setCustomerCards([]);
    }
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
          options: { data: { second_visit_account: true, full_name: name.trim() }, emailRedirectTo: getPublicAppUrl() + "/second-visit" }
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

  const changeInitialPassword = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true); setMessage("");
    if (newPassword.length < 10) { setBusy(false); setMessage("Choose a password with at least 10 characters."); return; }
    if (newPassword !== confirmNewPassword) { setBusy(false); setMessage("The passwords do not match."); return; }
    const { data, error } = await supabase.auth.updateUser({ password: newPassword, data: { ...user.user_metadata, must_change_password: false } });
    setBusy(false);
    if (error) { setMessage(error.message); return; }
    setNewPassword(""); setConfirmNewPassword(""); setUser(data.user);
    await loadAccount(data.user);
  };

  const google = async () => {
    setBusy(true); setMessage("");
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: getPublicAppUrl() + "/second-visit", queryParams: { access_type: "offline", prompt: "consent" } }
    });
    if (error) { setMessage(error.message); setBusy(false); }
  };

  const addBusinessStreamRef = React.useRef<MediaStream | null>(null);
  const addBusinessFrameRef = React.useRef<number | null>(null);
  const addBusinessRunRef = React.useRef(0);
  const [addBusinessCameraStarting, setAddBusinessCameraStarting] = useState(false);
  const [addBusinessCameraReady, setAddBusinessCameraReady] = useState(false);

  const stopAddBusinessCamera = () => {
    addBusinessRunRef.current += 1;
    if (addBusinessFrameRef.current !== null) cancelAnimationFrame(addBusinessFrameRef.current);
    addBusinessFrameRef.current = null;
    addBusinessStreamRef.current?.getTracks().forEach((track) => track.stop());
    addBusinessStreamRef.current = null;
    if (addBusinessVideoRef.current) addBusinessVideoRef.current.srcObject = null;
    setAddBusinessCameraReady(false);
    setAddBusinessCameraStarting(false);
  };

  const startAddBusinessCamera = async () => {
    stopAddBusinessCamera();
    const runId = addBusinessRunRef.current;
    setScanError("");
    setAddBusinessCameraStarting(true);
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error("Camera access is unavailable. Open Second Visit using an HTTPS website address.");
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: "environment" } }
      });
      if (runId !== addBusinessRunRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      const video = addBusinessVideoRef.current;
      if (!video) throw new Error("Camera preview is not ready. Close and reopen the scanner.");
      addBusinessStreamRef.current = stream;
      video.muted = true;
      video.playsInline = true;
      video.autoplay = true;
      video.srcObject = stream;
      await video.play();
      if (runId !== addBusinessRunRef.current) return;
      setAddBusinessCameraReady(true);

      const scanFrame = async () => {
        const currentVideo = addBusinessVideoRef.current;
        if (!currentVideo || !addBusinessStreamRef.current || runId !== addBusinessRunRef.current) return;
        if (currentVideo.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
          try {
            const result = await QrScanner.scanImage(currentVideo, { returnDetailedScanResult: true });
            const scanned = new URL(result.data, getPublicAppUrl());
            const match = scanned.pathname.match(/^\\/join\\/([^/]+)\\/([0-9a-f-]{36})\\/?$/i);
            if (match) {
              stopAddBusinessCamera();
              setAddBusinessOpen(false);
              navigate(scanned.pathname + scanned.search);
              return;
            }
            setScanError("This is not a Second Visit business enrollment QR code. Please scan the business's Join QR.");
          } catch {
            // No QR code in the current video frame is normal.
          }
        }
        if (addBusinessStreamRef.current && runId === addBusinessRunRef.current) {
          addBusinessFrameRef.current = requestAnimationFrame(() => void scanFrame());
        }
      };
      addBusinessFrameRef.current = requestAnimationFrame(() => void scanFrame());
    } catch (error: any) {
      if (runId === addBusinessRunRef.current) {
        stopAddBusinessCamera();
        setScanError((error?.name ? error.name + ": " : "") + (error?.message || String(error)));
      }
    } finally {
      if (runId === addBusinessRunRef.current) setAddBusinessCameraStarting(false);
    }
  };

  useEffect(() => {
    if (!addBusinessOpen) stopAddBusinessCamera();
    return () => stopAddBusinessCamera();
  }, [addBusinessOpen]);

  useEffect(() => {
    if (!selectedBusiness) { setPrograms([]); return; }
    let alive = true;
    setProgramsError("");
    supabase.rpc("sv_business_loyalty_programs", { business_id_input: selectedBusiness })
      .then(({ data, error }) => {
        if (!alive) return;
        if (error) {
          setPrograms([]);
          setProgramsError(error.message);
          return;
        }
        setPrograms((data ?? []) as Program[]);
      });
    return () => { alive = false; };
  }, [selectedBusiness]);

  useEffect(() => {
    if (!selectedBusiness) { setBusinessCustomers([]); return; }
    let alive = true;
    supabase.rpc("sv_business_customer_directory", { business_id_input: selectedBusiness, search_input: customerSearch.trim() || null })
      .then(({ data, error }) => { if (alive) setBusinessCustomers(error ? [] : (data ?? []) as BusinessCustomer[]); });
    return () => { alive = false; };
  }, [selectedBusiness, customerSearch]);

  const createProgram = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedBusiness) return;
    setBusy(true); setMessage("");
    const { data, error } = await supabase.rpc("sv_create_loyalty_program", {
      business_id_input: selectedBusiness,
      name_input: programName.trim(),
      reward_name_input: programReward.trim(),
      stamps_required_input: programStamps,
      description_input: programDescription.trim() || null,
    });
    setBusy(false);
    if (error || !data?.success) { setMessage(error?.message || data?.error || "Could not create loyalty programme."); return; }
    setProgramName(""); setProgramReward(""); setProgramDescription("");
    const { data: refreshedPrograms, error: refreshError } = await supabase.rpc("sv_business_loyalty_programs", { business_id_input: selectedBusiness });
    if (refreshError) { setProgramsError(refreshError.message); setMessage(refreshError.message); return; }
    setPrograms((refreshedPrograms ?? []) as Program[]);
    setProgramsError("");
    setMessage("Loyalty programme created.");
  };

  if (user?.user_metadata?.must_change_password === true) return <main className="flex min-h-screen items-center justify-center bg-[#f7f7f4] px-5 py-12 text-[#191919]"><div className="w-full max-w-md rounded-3xl border bg-white p-8 shadow-sm"><p className="text-xs font-semibold uppercase tracking-[.2em] text-gray-500">Second Visit security</p><h1 className="mt-4 text-2xl font-semibold">Set your own password</h1><p className="mt-2 text-sm text-gray-600">For security, change the temporary password before accessing your business dashboard.</p><form onSubmit={changeInitialPassword} className="mt-6 space-y-3"><input required minLength={10} type="password" autoComplete="new-password" value={newPassword} onChange={e=>setNewPassword(e.target.value)} placeholder="New password (10+ characters)" className="w-full rounded-xl border p-3"/><input required minLength={10} type="password" autoComplete="new-password" value={confirmNewPassword} onChange={e=>setConfirmNewPassword(e.target.value)} placeholder="Confirm new password" className="w-full rounded-xl border p-3"/><button disabled={busy} className="w-full rounded-xl bg-black p-3 font-medium text-white">{busy ? "Updating…" : "Change password and continue"}</button></form>{message && <p className="mt-4 text-sm text-red-700">{message}</p>}<button onClick={()=>void supabase.auth.signOut()} className="mt-4 text-sm underline">Sign out</button></div></main>;

  if (user) return <main className="min-h-screen bg-[#f7f7f4] px-5 py-12 text-[#191919]"><div className="mx-auto max-w-3xl">
    <Link to="/" className="text-sm text-gray-500">Second Visit</Link><h1 className="mt-8 text-3xl font-semibold">Your Second Visit account</h1><p className="mt-2 text-gray-600">{user.email}</p>
    {memberships.length > 0 && <section className="mt-8 rounded-2xl border bg-white p-6"><h2 className="text-xl font-semibold">Business dashboard</h2>
      {memberships.length ? <div className="mt-4 space-y-3">{memberships.map((m) => <button type="button" key={m.business_id} onClick={()=>setSelectedBusiness(m.business_id)} className={`block w-full rounded-xl border p-4 text-left ${selectedBusiness===m.business_id?"border-black bg-gray-50":"border-gray-200"}`}><b>{m.sv_businesses?.name ?? "Business"}</b><p className="text-sm text-gray-600">Role: {m.role} · Approval: {m.sv_businesses?.status ?? "unknown"}</p></button>)}</div> : <p className="mt-3 text-sm text-gray-600">No business workspace yet. Create one below.</p>}
      {selectedBusiness && <div className="mt-6 border-t pt-5"><div className="flex flex-wrap items-center justify-between gap-3"><h3 className="font-semibold">Loyalty programmes</h3><Link to="/staff/scan" className="inline-flex items-center gap-2 rounded-xl bg-black px-4 py-2 text-sm font-medium text-white">Open customer scanner</Link></div>{programsError ? <p className="mt-2 rounded-xl bg-red-50 p-3 text-sm text-red-700">Could not load programmes: {programsError}</p> : programs.length ? <div className="mt-3 grid gap-3 sm:grid-cols-2">{programs.map(p=><article key={p.id} className="rounded-xl bg-gray-50 p-4"><b>{p.name}</b><p className="mt-1 text-sm text-gray-600">{p.stamps_required} stamps · Reward: {p.reward_name}</p><p className="text-xs text-gray-500">{p.is_active?"Active":"Paused"}</p><div className="mt-4 flex flex-col items-center gap-2 rounded-xl border bg-white p-3"><QRCode value={getPublicAppUrl() + "/join/" + (memberships.find(m=>m.business_id===selectedBusiness)?.sv_businesses?.slug ?? "") + "/" + p.id} size={132}/><p className="break-all text-center text-[10px] text-gray-500">Scan to join this programme</p><button type="button" onClick={()=>{const url=getPublicAppUrl() + "/join/" + (memberships.find(m=>m.business_id===selectedBusiness)?.sv_businesses?.slug ?? "") + "/" + p.id; void navigator.clipboard?.writeText(url); setMessage("QR enrollment link copied.");}} className="text-xs underline">Copy enrollment link</button></div></article>)}</div> : <p className="mt-2 text-sm text-gray-500">No programmes created yet.</p>}
      <form onSubmit={createProgram} className="mt-5 grid gap-3 sm:grid-cols-2"><input required value={programName} onChange={e=>setProgramName(e.target.value)} placeholder="Programme name" className="rounded-xl border p-3"/><input required value={programReward} onChange={e=>setProgramReward(e.target.value)} placeholder="Reward (e.g. Free coffee)" className="rounded-xl border p-3"/><select value={programStamps} onChange={e=>setProgramStamps(Number(e.target.value))} className="rounded-xl border p-3"><option value={5}>5 stamps</option><option value={8}>8 stamps</option><option value={10}>10 stamps</option></select><input value={programDescription} onChange={e=>setProgramDescription(e.target.value)} placeholder="Short description (optional)" className="rounded-xl border p-3"/><button disabled={busy} className="rounded-xl bg-black px-5 py-3 text-white sm:col-span-2">Create loyalty programme</button></form></div>}
      <div className="mt-7 border-t pt-5"><h3 className="font-semibold">Customers</h3><p className="mt-1 text-sm text-gray-500">Customers enrolled in this business's loyalty programmes.</p><input value={customerSearch} onChange={e=>setCustomerSearch(e.target.value)} placeholder="Search name, mobile or email" className="mt-4 w-full rounded-xl border p-3"/>{businessCustomers.length ? <div className="mt-3 space-y-2">{businessCustomers.map(customer=><article key={customer.customer_id} className="rounded-xl border p-4"><button type="button" onClick={()=>setExpandedCustomer(expandedCustomer===customer.customer_id?null:customer.customer_id)} className="flex w-full items-start justify-between gap-3 text-left"><div><b>{customer.full_name}</b><p className="mt-1 text-xs text-gray-500">{customer.mobile || "No mobile"} · {customer.contact_email || "No email"}</p></div><span className="text-xs text-gray-500">{customer.active_stamps} active stamps</span></button><div className="mt-3 grid grid-cols-3 gap-2 text-center text-xs"><div className="rounded-lg bg-gray-50 p-2"><b className="block text-base">{customer.total_cards}</b>Cards</div><div className="rounded-lg bg-gray-50 p-2"><b className="block text-base">{customer.completed_cards}</b>Completed</div><div className="rounded-lg bg-gray-50 p-2"><b className="block text-base">{customer.redeemed_cards}</b>Redeemed</div></div>{expandedCustomer===customer.customer_id && <div className="mt-3 border-t pt-3">{customer.cards.map(card=><div key={card.card_id} className="border-b py-2 text-sm last:border-0"><div className="flex justify-between gap-2"><b>{card.program_name}</b><span className="text-xs text-gray-500">{card.status}</span></div><p className="text-gray-600">{card.stamps}/{card.stamps_required} stamps · {card.reward_name}</p><p className="text-xs text-gray-400">Last updated {new Date(card.updated_at).toLocaleString()}</p></div>)}</div>}</article>)}</div> : <p className="mt-3 rounded-xl bg-gray-50 p-4 text-sm text-gray-500">No matching customers found.</p>}</div>

    </section>}
    {(customerExists || customerCards.length > 0) && <section className="mt-5 rounded-2xl border bg-white p-6"><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-xl font-semibold">Customer dashboard</h2><p className="mt-2 text-sm text-gray-600">Your loyalty cards</p></div><button type="button" onClick={()=>{setScanError("");setAddBusinessOpen(true);}} className="rounded-xl bg-black px-4 py-3 text-sm font-semibold text-white">+ Add a business</button></div>{customerCards.length ? <div className="mt-4 grid gap-3 sm:grid-cols-2">{customerCards.map(card=><article key={card.id} className="rounded-xl border p-4"><p className="text-sm text-gray-500">{card.sv_businesses?.name ?? "Participating business"}</p><b className="mt-1 block">{card.sv_loyalty_programs?.name ?? "Loyalty card"}</b><p className="mt-2 text-sm">{card.stamps} / {card.sv_loyalty_programs?.stamps_required ?? "—"} stamps</p><p className="text-sm text-gray-600">Reward: {card.sv_loyalty_programs?.reward_name ?? "—"}</p><span className="mt-2 inline-block rounded-full bg-gray-100 px-3 py-1 text-xs">{card.status}</span><button type="button" onClick={()=>setVisibleCardQr(visibleCardQr===card.id?null:card.id)} className="mt-4 w-full rounded-xl border p-3 text-sm font-medium">{visibleCardQr===card.id?"Hide personal QR":"Show my personal QR"}</button>{visibleCardQr===card.id && <div className="mt-3 flex flex-col items-center rounded-xl bg-white p-4"><QRCode value={getPublicAppUrl() + "/card/" + card.id} size={190}/><p className="mt-3 text-center text-xs text-gray-500">Show this code to staff when you visit.</p><p className="mt-1 break-all text-center text-[10px] text-gray-400">Card ID: {card.id}</p></div>}</article>)}</div> : <p className="mt-3 text-sm text-gray-500">No loyalty cards yet. Join a participating business to get your first card.</p>}</section>}
    {!memberships.length && !customerExists && <section className="mt-5 rounded-2xl border bg-white p-6"><h2 className="text-xl font-semibold">Are you joining a loyalty programme?</h2><p className="mt-2 text-sm text-gray-600">Scan a participating business's Second Visit QR code to join. Your customer profile and loyalty card will be created securely during enrollment.</p></section>}
    {addBusinessOpen && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4 py-6"><section className="w-full max-w-md rounded-2xl bg-white p-5"><div className="flex items-center justify-between"><h2 className="text-lg font-semibold">Scan business QR code</h2><button type="button" onClick={()=>setAddBusinessOpen(false)} className="rounded-lg border px-3 py-2 text-sm">Close</button></div><p className="mt-2 text-sm text-gray-600">Point your camera at a participating business's Second Visit enrollment QR code.</p><div className="mt-4 overflow-hidden rounded-xl bg-black"><video ref={addBusinessVideoRef} className="aspect-square w-full object-cover" playsInline muted /><button type="button" disabled={addBusinessCameraStarting} onClick={() => void startAddBusinessCamera()} className="mt-3 w-full rounded-xl bg-black p-3 text-sm font-semibold text-white">{addBusinessCameraStarting ? "Opening camera…" : addBusinessCameraReady ? "Restart camera" : "Open back camera"}</button></div>{scanError && <p className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{scanError}</p>}<p className="mt-3 text-xs text-gray-500">Your existing account will be used. You won't need to create another account.</p></section></div>}
    <button onClick={async()=>{await supabase.auth.signOut();setUser(null);navigate("/second-visit");}} className="mt-6 text-sm underline">Sign out</button>{message && <p className="mt-4 text-sm">{message}</p>}
  </div></main>;

  return <main className="flex min-h-screen items-center justify-center bg-[#f7f7f4] px-5 py-12 text-[#191919]"><div className="w-full max-w-md rounded-3xl border bg-white p-8 shadow-sm">
    <p className="text-xs font-semibold uppercase tracking-[.2em] text-gray-500">Second Visit</p><h1 className="mt-4 text-3xl font-semibold">{mode === "login" ? "Welcome back" : "Create customer account"}</h1><p className="mt-2 text-sm text-gray-600">Sign in to manage your loyalty cards. Business owner accounts are created by Second Visit administrators.</p>
    <button onClick={google} disabled={busy} className="mt-7 w-full rounded-xl bg-black p-3 font-medium text-white">{busy ? "Connecting…" : "Continue with Google"}</button>
    <p className="mt-3 text-center text-xs text-gray-500">Quick sign-in. No SMS or OTP required.</p>
    <button type="button" onClick={()=>setShowEmailAuth(v=>!v)} className="mt-5 w-full rounded-xl border p-3 text-sm font-medium">{showEmailAuth ? "Hide email login" : "Use email and password instead"}</button>
    {showEmailAuth && <><form onSubmit={submit} className="mt-4 space-y-4">{mode === "signup" && <input value={name} onChange={e=>setName(e.target.value)} placeholder="Your name (optional)" className="w-full rounded-xl border p-3"/>}<input required type="email" value={email} onChange={e=>setEmail(e.target.value)} placeholder="Email address" className="w-full rounded-xl border p-3"/><input required minLength={8} type="password" value={password} onChange={e=>setPassword(e.target.value)} placeholder="Password (8+ characters)" className="w-full rounded-xl border p-3"/><button disabled={busy} className="w-full rounded-xl border p-3 font-medium">{busy ? "Please wait…" : mode === "login" ? "Sign in" : "Create account"}</button></form><div className="mt-4 flex items-center justify-between gap-3 text-sm">{mode==="login" ? <Link to="/second-visit/forgot-password" className="font-medium underline underline-offset-4">Forgot password?</Link> : <span/>}<button onClick={()=>{setMode(mode==="login"?"signup":"login");setMessage("");}} className="text-right underline underline-offset-4">{mode==="login"?"Create customer account":"Already have an account? Sign in"}</button></div></>}
    {message && <p className="mt-4 break-words text-sm text-red-700">{message}</p>}<Link to="/login" className="mt-6 block text-center text-xs text-gray-500">Legacy Stampee login</Link>
  </div></main>;
};
