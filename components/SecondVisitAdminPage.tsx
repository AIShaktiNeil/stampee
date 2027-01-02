import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "../lib/supabase";

type Overview = { businesses_total:number; businesses_pending:number; businesses_active:number; businesses_suspended:number; customers_total:number; cards_total:number; cards_completed:number; redemptions_total:number };
type Subscription = { id:string; plan_code:string; monthly_price:number; status:string; payment_status:string; current_period_start:string; current_period_end:string; grace_period_days:number; last_payment_at:string|null; notes:string|null };
type Business = { id:string; name:string; slug:string; status:string; created_at:string; program_count:number; customer_count:number; subscription:Subscription|null; last_payment:{amount:number;method:string;reference:string|null;paid_at:string}|null };

export const SecondVisitAdminPage: React.FC = () => {
  const [overview,setOverview] = useState<Overview|null>(null);
  const [businesses,setBusinesses] = useState<Business[]>([]);
  const [busy,setBusy] = useState(true);
  const [error,setError] = useState("");
  const [notice,setNotice] = useState("");
  const [plans,setPlans] = useState<Record<string,string>>({});
  const [prices,setPrices] = useState<Record<string,string>>({});
  const [methods,setMethods] = useState<Record<string,string>>({});
  const [references,setReferences] = useState<Record<string,string>>({});
  const [grace,setGrace] = useState<Record<string,string>>({});
  const [notes,setNotes] = useState<Record<string,string>>({});
  const [newBusinessName,setNewBusinessName] = useState("");
  const [newBusinessSlug,setNewBusinessSlug] = useState("");
  const [ownerName,setOwnerName] = useState("");
  const [ownerEmail,setOwnerEmail] = useState("");
  const [onboardingBusy,setOnboardingBusy] = useState(false);
  const [createdTemporaryPassword,setCreatedTemporaryPassword] = useState("");
  const load = useCallback(async () => {
    setBusy(true); setError("");
    const [o,b] = await Promise.all([
      supabase.rpc("sv_admin_overview"),
      supabase.rpc("sv_admin_subscription_directory")
    ]);
    if(o.error || b.error) setError(o.error?.message || b.error?.message || "Unable to load platform data.");
    else {
      setOverview(o.data as Overview);
      const rows=(b.data ?? []) as Business[];
      setBusinesses(rows);
      setPlans(Object.fromEntries(rows.map(x=>[x.id,x.subscription?.plan_code ?? "starter"])));
      setPrices(Object.fromEntries(rows.map(x=>[x.id,String(x.subscription?.monthly_price ?? 499)])));
      setGrace(Object.fromEntries(rows.map(x=>[x.id,String(x.subscription?.grace_period_days ?? 7)])));
      setNotes(Object.fromEntries(rows.map(x=>[x.id,x.subscription?.notes ?? ""])));
      setMethods(Object.fromEntries(rows.map(x=>[x.id,"upi"])));
    }
    setBusy(false);
  },[]);
  useEffect(()=>{void load();},[load]);
  const onboardBusiness = async (event:React.FormEvent) => {
    event.preventDefault();
    setError(""); setNotice(""); setCreatedTemporaryPassword(""); setOnboardingBusy(true);
    try {
      const { data, error:invokeError } = await supabase.functions.invoke("admin-onboard-business", {
        body: {
          business_name: newBusinessName.trim(),
          business_slug: newBusinessSlug.trim().toLowerCase(),
          owner_name: ownerName.trim(),
          owner_email: ownerEmail.trim().toLowerCase(),
        },
      });
      if (invokeError) {
        let detail = invokeError.message;
        try { const body = await (invokeError as any).context?.json?.(); if (body?.error) detail = body.database_error ? body.error + " (" + body.database_error + (body.database_code ? ", code: " + body.database_code : "") + ")" : body.error; } catch {}
        throw new Error(detail);
      }
      if (!data?.success) throw new Error(data?.error || "Business onboarding failed.");
      setCreatedTemporaryPassword(data.temporary_password || "");
      setNotice(data.message || (data.temporary_password ? "Business created. Copy the temporary password below and share it privately with the owner." : "Business created. The owner already has an account and should use their existing password."));
      setNewBusinessName(""); setNewBusinessSlug(""); setOwnerName(""); setOwnerEmail("");
      await load();
    } catch (e:any) {
      setError(e?.message || "Could not onboard business.");
    } finally { setOnboardingBusy(false); }
  };

  const setStatus = async (id:string,status:"active"|"suspended"|"pending") => {
    setNotice(""); setError("");
    const {error:e}=await supabase.rpc("sv_admin_set_business_status",{business_id_input:id,status_input:status});
    if(e) setError(e.message); else {setNotice("Business status updated."); await load();}
  };
  const saveSubscription = async (b:Business) => {
    setError(""); setNotice("");
    const end=new Date(); end.setDate(end.getDate()+30);
    const {error:e}=await supabase.rpc("sv_admin_save_subscription",{
      business_id_input:b.id,plan_code_input:plans[b.id] ?? "starter",
      monthly_price_input:Number(prices[b.id]),period_end_input:end.toISOString(),
      grace_days_input:Number(grace[b.id] ?? 7),payment_status_input:b.subscription?.payment_status ?? "pending",
      notes_input:notes[b.id] ?? ""
    });
    if(e) setError(e.message); else {setNotice("Subscription saved. The business still needs approval/activation if its business status is pending.");await load();}
  };
  const recordPayment = async (b:Business) => {
    setError("");setNotice("");
    const {error:e}=await supabase.rpc("sv_admin_record_subscription_payment",{
      business_id_input:b.id,amount_input:Number(prices[b.id] ?? b.subscription?.monthly_price ?? 499),
      method_input:methods[b.id] ?? "upi",reference_input:references[b.id] ?? ""
    });
    if(e) setError(e.message); else {setNotice("Payment recorded and the next monthly period has been added.");await load();}
  };
  const setSubscriptionStatus = async (id:string,status:"suspended"|"active"|"past_due") => {
    setError("");setNotice("");
    const {error:e}=await supabase.rpc("sv_admin_set_subscription_status",{business_id_input:id,status_input:status});
    if(e) setError(e.message); else {setNotice("Subscription status updated.");await load();}
  };
  const stats = overview ? [
    ["Businesses",overview.businesses_total],["Pending approval",overview.businesses_pending],
    ["Active businesses",overview.businesses_active],["Suspended",overview.businesses_suspended],
    ["Customers",overview.customers_total],["Loyalty cards",overview.cards_total],
    ["Completed cards",overview.cards_completed],["Rewards redeemed",overview.redemptions_total]
  ] : [];
  return <main className="min-h-screen bg-[#f7f7f4] px-5 py-10 text-[#191919]"><div className="mx-auto max-w-6xl">
    <Link to="/second-visit" className="text-sm text-gray-500">← Second Visit</Link>
    <div className="mt-6 flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-widest text-gray-500">Private platform controls</p><h1 className="mt-2 text-3xl font-semibold">Super Admin</h1><p className="mt-1 text-sm text-gray-600">Manage businesses, manual subscriptions and platform activity.</p></div><button onClick={()=>void load()} disabled={busy} className="rounded-xl border bg-white px-4 py-2 text-sm">Refresh</button></div>
    {error && <p className="mt-5 rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    {notice && <p className="mt-5 rounded-xl bg-green-50 p-3 text-sm text-green-700">{notice}</p>}
    {busy && <p className="mt-6 text-sm text-gray-500">Loading platform data…</p>}
    {overview && <section className="mt-7 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{stats.map(([label,value])=><article key={String(label)} className="rounded-2xl border bg-white p-5"><p className="text-sm text-gray-500">{label}</p><p className="mt-2 text-3xl font-semibold">{value}</p></article>)}</section>}
    <section className="mt-8 rounded-2xl border bg-white p-5">
      <h2 className="text-xl font-semibold">Onboard a new business</h2>
      <p className="mt-1 text-sm text-gray-500">Only Super Admin can create a business workspace. No invitation email is sent. New owners receive a temporary password that you share privately; existing accounts keep their current password.</p>
      <form onSubmit={onboardBusiness} className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="text-sm text-gray-700">Business name<input required maxLength={120} value={newBusinessName} onChange={e=>setNewBusinessName(e.target.value)} placeholder="e.g. Vaishna's Cafe" className="mt-1 w-full rounded-xl border p-3"/></label>
        <label className="text-sm text-gray-700">Business URL slug<input required maxLength={50} pattern="[a-z0-9]+(-[a-z0-9]+)*" value={newBusinessSlug} onChange={e=>setNewBusinessSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g,"-"))} placeholder="vaishnas-cafe" className="mt-1 w-full rounded-xl border p-3"/><span className="text-xs text-gray-500">Lowercase letters, numbers and hyphens.</span></label>
        <label className="text-sm text-gray-700">Owner full name<input required maxLength={120} value={ownerName} onChange={e=>setOwnerName(e.target.value)} placeholder="Business owner's name" className="mt-1 w-full rounded-xl border p-3"/></label>
        <label className="text-sm text-gray-700">Owner email<input required type="email" maxLength={254} value={ownerEmail} onChange={e=>setOwnerEmail(e.target.value)} placeholder="owner@example.com" className="mt-1 w-full rounded-xl border p-3"/></label>
        <div className="sm:col-span-2"><button disabled={onboardingBusy || busy} className="rounded-xl bg-black px-5 py-3 text-sm font-medium text-white disabled:opacity-50">{onboardingBusy ? "Creating business and owner account…" : "Create business and owner account"}</button></div>
      </form>
      {createdTemporaryPassword && <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4"><p className="font-semibold text-amber-900">Owner temporary password — copy now</p><p className="mt-1 text-sm text-amber-800">Share this privately with the owner. It is shown only after account creation. The owner must change it immediately after signing in.</p><div className="mt-3 flex flex-wrap items-center gap-2"><code className="min-w-0 flex-1 break-all rounded-lg border bg-white p-3 text-sm">{createdTemporaryPassword}</code><button type="button" onClick={()=>void navigator.clipboard.writeText(createdTemporaryPassword)} className="rounded-lg bg-black px-4 py-3 text-sm text-white">Copy password</button></div></div>}
    </section>
    <section className="mt-8 rounded-2xl border bg-white p-5"><h2 className="text-xl font-semibold">Businesses and subscriptions</h2><p className="mt-1 text-sm text-gray-500">Set a monthly plan, record UPI/bank/cash payments, extend validity, or suspend access.</p>
      {!businesses.length && !busy ? <p className="mt-4 text-sm text-gray-500">No businesses found.</p> : <div className="mt-4 space-y-4">{businesses.map(b=><article key={b.id} className="rounded-xl border p-4">
        <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-semibold">{b.name}</h3><p className="text-sm text-gray-500">/{b.slug} · Created {new Date(b.created_at).toLocaleDateString()}</p><p className="mt-2 text-xs text-gray-500">{b.program_count} programmes · {b.customer_count} customers</p></div><div className="flex flex-wrap gap-2"><span className="rounded-full bg-gray-100 px-3 py-1 text-xs capitalize">Business: {b.status}</span><span className="rounded-full bg-gray-100 px-3 py-1 text-xs capitalize">Subscription: {b.subscription?.status ?? "not set"}</span><span className="rounded-full bg-gray-100 px-3 py-1 text-xs capitalize">Payment: {b.subscription?.payment_status ?? "not set"}</span></div></div>
        {b.subscription && <p className="mt-3 text-sm text-gray-600">Valid until <strong>{new Date(b.subscription.current_period_end).toLocaleDateString()}</strong> · ₹{Number(b.subscription.monthly_price).toLocaleString("en-IN")}/month · {b.subscription.grace_period_days} grace days</p>}
        {b.last_payment && <p className="mt-1 text-xs text-gray-500">Last payment: ₹{Number(b.last_payment.amount).toLocaleString("en-IN")} by {b.last_payment.method} on {new Date(b.last_payment.paid_at).toLocaleDateString()}{b.last_payment.reference ? " · Ref: "+b.last_payment.reference : ""}</p>}
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-xs text-gray-600">Plan<select value={plans[b.id] ?? "starter"} onChange={e=>setPlans(v=>({...v,[b.id]:e.target.value}))} className="mt-1 w-full rounded-lg border bg-white p-2 text-sm"><option value="starter">Starter</option><option value="growth">Growth</option><option value="pro">Pro</option><option value="custom">Custom</option></select></label>
          <label className="text-xs text-gray-600">Monthly price (₹)<input type="number" min="0" value={prices[b.id] ?? "499"} onChange={e=>setPrices(v=>({...v,[b.id]:e.target.value}))} className="mt-1 w-full rounded-lg border p-2 text-sm"/></label>
          <label className="text-xs text-gray-600">Grace period (days)<input type="number" min="0" max="30" value={grace[b.id] ?? "7"} onChange={e=>setGrace(v=>({...v,[b.id]:e.target.value}))} className="mt-1 w-full rounded-lg border p-2 text-sm"/></label>
          <label className="text-xs text-gray-600">Admin notes<input value={notes[b.id] ?? ""} onChange={e=>setNotes(v=>({...v,[b.id]:e.target.value}))} placeholder="Optional" className="mt-1 w-full rounded-lg border p-2 text-sm"/></label>
        </div>
        <div className="mt-3 flex flex-wrap gap-2"><button onClick={()=>void saveSubscription(b)} className="rounded-lg bg-black px-3 py-2 text-sm text-white">Save plan / start 30 days</button>
          {b.subscription && <><select value={methods[b.id] ?? "upi"} onChange={e=>setMethods(v=>({...v,[b.id]:e.target.value}))} className="rounded-lg border bg-white px-2 text-sm"><option value="upi">UPI</option><option value="bank_transfer">Bank transfer</option><option value="cash">Cash</option><option value="other">Other</option></select><input value={references[b.id] ?? ""} onChange={e=>setReferences(v=>({...v,[b.id]:e.target.value}))} placeholder="Payment reference (optional)" className="min-w-40 rounded-lg border px-3 py-2 text-sm"/><button onClick={()=>void recordPayment(b)} className="rounded-lg border border-green-300 px-3 py-2 text-sm text-green-800">Record payment + extend 1 month</button>
          <button onClick={()=>void setSubscriptionStatus(b.id,"past_due")} className="rounded-lg border px-3 py-2 text-sm">Mark overdue</button>{b.subscription.status==="suspended" ? <button onClick={()=>void setSubscriptionStatus(b.id,"active")} className="rounded-lg border px-3 py-2 text-sm">Reactivate subscription</button> : <button onClick={()=>void setSubscriptionStatus(b.id,"suspended")} className="rounded-lg border border-red-200 px-3 py-2 text-sm text-red-700">Suspend subscription</button>}</>}
          {b.status!=="active" && <button onClick={()=>void setStatus(b.id,"active")} className="rounded-lg border px-3 py-2 text-sm">Approve / Activate business</button>}{b.status!=="suspended" && <button onClick={()=>void setStatus(b.id,"suspended")} className="rounded-lg border border-red-200 px-3 py-2 text-sm text-red-700">Suspend business</button>}{b.status!=="pending" && <button onClick={()=>void setStatus(b.id,"pending")} className="rounded-lg border px-3 py-2 text-sm">Return to pending</button>}
        </div>
      </article>)}</div>}
    </section>
  </div></main>;
};
