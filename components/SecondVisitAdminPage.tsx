import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "../lib/supabase";

type Overview = { businesses_total:number; businesses_pending:number; businesses_active:number; businesses_suspended:number; customers_total:number; cards_total:number; cards_completed:number; redemptions_total:number };
type Business = { id:string; name:string; slug:string; status:string; created_at:string; program_count:number; customer_count:number };

export const SecondVisitAdminPage: React.FC = () => {
  const [overview,setOverview] = useState<Overview|null>(null);
  const [businesses,setBusinesses] = useState<Business[]>([]);
  const [busy,setBusy] = useState(true);
  const [error,setError] = useState("");
  const [notice,setNotice] = useState("");
  const load = useCallback(async () => {
    setBusy(true); setError("");
    const [o,b] = await Promise.all([
      supabase.rpc("sv_admin_overview"),
      supabase.rpc("sv_admin_list_businesses")
    ]);
    if(o.error || b.error) setError(o.error?.message || b.error?.message || "Unable to load platform data.");
    else { setOverview(o.data as Overview); setBusinesses((b.data ?? []) as Business[]); }
    setBusy(false);
  },[]);
  useEffect(()=>{void load();},[load]);
  const setStatus = async (id:string,status:"active"|"suspended"|"pending") => {
    setNotice(""); setError("");
    const {error:e}=await supabase.rpc("sv_admin_set_business_status",{business_id_input:id,status_input:status});
    if(e) setError(e.message); else {setNotice("Business status updated."); await load();}
  };
  const stats = overview ? [
    ["Businesses",overview.businesses_total],["Pending approval",overview.businesses_pending],
    ["Active businesses",overview.businesses_active],["Suspended",overview.businesses_suspended],
    ["Customers",overview.customers_total],["Loyalty cards",overview.cards_total],
    ["Completed cards",overview.cards_completed],["Rewards redeemed",overview.redemptions_total]
  ] : [];
  return <main className="min-h-screen bg-[#f7f7f4] px-5 py-10 text-[#191919]"><div className="mx-auto max-w-6xl">
    <Link to="/second-visit" className="text-sm text-gray-500">← Second Visit</Link>
    <div className="mt-6 flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-widest text-gray-500">Private platform controls</p><h1 className="mt-2 text-3xl font-semibold">Super Admin</h1><p className="mt-1 text-sm text-gray-600">Manage businesses and monitor platform activity.</p></div><button onClick={()=>void load()} disabled={busy} className="rounded-xl border bg-white px-4 py-2 text-sm">Refresh</button></div>
    {error && <p className="mt-5 rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    {notice && <p className="mt-5 rounded-xl bg-green-50 p-3 text-sm text-green-700">{notice}</p>}
    {busy && <p className="mt-6 text-sm text-gray-500">Loading platform data…</p>}
    {overview && <section className="mt-7 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{stats.map(([label,value])=><article key={String(label)} className="rounded-2xl border bg-white p-5"><p className="text-sm text-gray-500">{label}</p><p className="mt-2 text-3xl font-semibold">{value}</p></article>)}</section>}
    <section className="mt-8 rounded-2xl border bg-white p-5"><h2 className="text-xl font-semibold">Business approvals and management</h2>
      {!businesses.length && !busy ? <p className="mt-4 text-sm text-gray-500">No businesses found.</p> : <div className="mt-4 space-y-3">{businesses.map(b=><article key={b.id} className="rounded-xl border p-4"><div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-semibold">{b.name}</h3><p className="text-sm text-gray-500">/{b.slug} · Created {new Date(b.created_at).toLocaleDateString()}</p><p className="mt-2 text-xs text-gray-500">{b.program_count} programmes · {b.customer_count} customers</p></div><span className="rounded-full bg-gray-100 px-3 py-1 text-xs capitalize">{b.status}</span></div><div className="mt-4 flex flex-wrap gap-2">{b.status!=="active" && <button onClick={()=>void setStatus(b.id,"active")} className="rounded-lg bg-black px-3 py-2 text-sm text-white">Approve / Activate</button>}{b.status!=="suspended" && <button onClick={()=>void setStatus(b.id,"suspended")} className="rounded-lg border border-red-200 px-3 py-2 text-sm text-red-700">Suspend</button>}{b.status!=="pending" && <button onClick={()=>void setStatus(b.id,"pending")} className="rounded-lg border px-3 py-2 text-sm">Return to pending</button>}</div></article>)}</div>}
    </section>
  </div></main>;
};
