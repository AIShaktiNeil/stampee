import React, { useEffect, useState } from "react";
import QRCode from "react-qr-code";
import { getPublicAppUrl } from "../lib/appUrl";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { supabase } from "../lib/supabase";

type Membership = { business_id: string; role: string; sv_businesses: { name: string; slug: string; status: string } | null };
type Program = { id: string; name: string; reward_name: string; stamps_required: number; is_active: boolean };
type CustomerCard = { id: string; stamps: number; status: string; issued_at: string; completed_at: string | null; redeemed_at: string | null; program_name: string; reward_name: string; stamps_required: number; business_name: string };
type BusinessCustomer = { customer_id: string; full_name: string; contact_email: string | null; mobile: string | null; total_cards: number; active_stamps: number; completed_cards: number; redeemed_cards: number; last_activity: string; cards: Array<{card_id:string;program_name:string;reward_name:string;stamps:number;stamps_required:number;status:string;issued_at:string;updated_at:string}> };
type Activity = { id: string; action: string; stamp_change: number; note: string | null; created_at: string; customer_name: string; program_name: string; stamps: number; stamps_required: number; reward_name: string };
type Analytics = { total_stamps_awarded: number; rewards_earned: number; rewards_redeemed: number; repeat_customers: number; total_customers: number };

const getStampArt = (businessName = "", programName = "", rewardName = "") => {
  const value = `${businessName} ${programName} ${rewardName}`.toLowerCase();
  if (/coffee|cafe|café|espresso|tea|chai/.test(value)) return { icon: "☕", label: "Coffee stamp" };
  if (/hair|salon|barber|beauty|spa/.test(value)) return { icon: "✂️", label: "Salon stamp" };
  if (/cake|bakery|patisserie|dessert|pastry/.test(value)) return { icon: "🎂", label: "Bakery stamp" };
  if (/hotel|restaurant|dining|food|kitchen|pizza|burger|bistro/.test(value)) return { icon: "🍽️", label: "Dining stamp" };
  if (/gym|fitness|yoga/.test(value)) return { icon: "💪", label: "Fitness stamp" };
  if (/car wash|auto|garage|vehicle/.test(value)) return { icon: "🚗", label: "Auto-care stamp" };
  return { icon: "★", label: "Loyalty stamp" };
};

export const SecondVisitRoleDashboard: React.FC<{ role: "business" | "customer" }> = ({ role }) => {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [selectedBusinessId, setSelectedBusinessId] = useState("");
  const [customers, setCustomers] = useState<BusinessCustomer[]>([]);
  const [activity, setActivity] = useState<Activity[]>([]);
  const [activityVisibleCount, setActivityVisibleCount] = useState(8);
  const [customerSearch, setCustomerSearch] = useState("");
  const [businessLoading, setBusinessLoading] = useState(false);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [analytics, setAnalytics] = useState<Analytics>({total_stamps_awarded:0,rewards_earned:0,rewards_redeemed:0,repeat_customers:0,total_customers:0});
  const [cards, setCards] = useState<CustomerCard[]>([]);
  const [qrCard, setQrCard] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    (async () => {
      const { data: sessionData } = await supabase.auth.getSession();
      const user = sessionData.session?.user;
      if (!user) { if (alive) setLoading(false); return; }
      if (alive) setEmail(user.email ?? "");
      if (role === "business") {
        const { data, error: e } = await supabase.rpc("sv_my_business_workspaces");
        if (e) { if (alive) setError(e.message); }
        else {
          const rows = (data ?? []) as unknown as Membership[];
          if (alive) {
            setMemberships(rows);
            setSelectedBusinessId(rows[0]?.business_id ?? "");
          }
        }
      } else {
        const { data: c, error: ce } = await supabase.rpc("sv_customer_loyalty_cards");
        if (alive && ce) setError(ce.message);
        if (alive) setCards((c ?? []) as CustomerCard[]);
      }
      if (alive) setLoading(false);
    })();
    return () => { alive = false; };
  }, [role]);

  useEffect(() => {
    if (role !== "business" || !selectedBusinessId) return;
    let alive = true;
    setBusinessLoading(true);
    (async () => {
      const [p, c, a, m] = await Promise.all([
        supabase.rpc("sv_business_loyalty_programs", { business_id_input: selectedBusinessId }),
        supabase.rpc("sv_business_customer_directory", { business_id_input: selectedBusinessId, search_input: customerSearch || null }),
        supabase.rpc("sv_business_recent_activity", { business_id_input: selectedBusinessId, limit_input: 50, date_from_input: dateFrom || null, date_to_input: dateTo || null }),
        supabase.rpc("sv_business_dashboard_metrics", { business_id_input: selectedBusinessId, date_from_input: dateFrom || null, date_to_input: dateTo || null })
      ]);
      if (!alive) return;
      const firstError = p.error || c.error || a.error || m.error;
      if (firstError) setError(firstError.message);
      else setError("");
      setPrograms((p.data ?? []) as Program[]);
      setCustomers((c.data ?? []) as BusinessCustomer[]);
      setActivity((a.data ?? []) as Activity[]);
      setAnalytics((m.data ?? {total_stamps_awarded:0,rewards_earned:0,rewards_redeemed:0,repeat_customers:0,total_customers:0}) as Analytics);
      setBusinessLoading(false);
    })();
    return () => { alive = false; };
  }, [role, selectedBusinessId, customerSearch, dateFrom, dateTo]);

  if (loading) return <main className="min-h-screen grid place-items-center bg-[#f7f7f4]">Loading your dashboard…</main>;
  if (!email) return <Navigate to="/second-visit" replace />;

  // Supabase rows are keyed by card ID. Collapse any repeated rows before
  // rendering so the badge and visible cards always use the same collection.
  const uniqueCards = Array.from(new Map(cards.map((card) => [card.id, card])).values());
  const signOut = async () => { await supabase.auth.signOut(); navigate("/second-visit"); };
  return <main className="min-h-screen bg-[#f7f7f4] px-5 py-8 text-[#191919]">
    <div className="mx-auto max-w-6xl">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-gray-200 pb-6">
        <div><Link to="/second-visit" className="text-sm text-gray-500">Second Visit</Link><h1 className="mt-2 text-3xl font-semibold">{role === "business" ? "Business dashboard" : "My loyalty wallet"}</h1><p className="mt-1 text-sm text-gray-500">{email}</p></div>
        <button onClick={() => void signOut()} className="rounded-xl border bg-white px-4 py-2 text-sm">Sign out</button>
      </header>
      {error && <p className="mt-5 rounded-xl bg-red-50 p-4 text-sm text-red-700">{error}</p>}
      {role === "business" ? <>
        <section className="mt-7 flex flex-wrap items-end justify-between gap-4">
          <div><h2 className="text-xl font-semibold">Business overview</h2><p className="mt-1 text-sm text-gray-500">Live loyalty activity for the selected workspace.</p></div>
          <div className="flex flex-wrap gap-2">
            {memberships.length > 1 && <select value={selectedBusinessId} onChange={e=>setSelectedBusinessId(e.target.value)} className="rounded-xl border bg-white px-3 py-3 text-sm">{memberships.map(m=><option key={m.business_id} value={m.business_id}>{m.sv_businesses?.name ?? "Business"}</option>)}</select>}
            <Link to="/staff/scan" className="rounded-xl bg-black px-5 py-3 text-sm font-medium text-white">Open staff scanner</Link>
          </div>
        </section>
        <section className="mt-5 rounded-2xl border bg-white p-5">
          <div className="flex flex-wrap items-end justify-between gap-3"><div><h3 className="font-semibold">Analytics period</h3><p className="mt-1 text-xs text-gray-500">Leave dates empty to see all recorded activity.</p></div><div className="flex flex-wrap items-end gap-2"><label className="text-xs text-gray-500">From<input type="date" value={dateFrom} onChange={e=>setDateFrom(e.target.value)} className="mt-1 block rounded-lg border p-2 text-sm"/></label><label className="text-xs text-gray-500">To<input type="date" value={dateTo} onChange={e=>setDateTo(e.target.value)} className="mt-1 block rounded-lg border p-2 text-sm"/></label><button onClick={()=>{setDateFrom("");setDateTo("");}} className="rounded-lg border px-3 py-2 text-sm">Clear</button></div></div>
          {dateFrom && dateTo && dateFrom>dateTo && <p className="mt-3 text-sm text-red-700">Start date must be on or before end date.</p>}
        </section>
        <section className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <article className="rounded-2xl border bg-white p-5"><p className="text-sm text-gray-500">Total stamps awarded</p><p className="mt-2 text-3xl font-semibold">{analytics.total_stamps_awarded}</p></article>
          <article className="rounded-2xl border bg-white p-5"><p className="text-sm text-gray-500">Rewards earned</p><p className="mt-2 text-3xl font-semibold">{analytics.rewards_earned}</p></article>
          <article className="rounded-2xl border bg-white p-5"><p className="text-sm text-gray-500">Rewards redeemed</p><p className="mt-2 text-3xl font-semibold">{analytics.rewards_redeemed}</p></article>
          <article className="rounded-2xl border bg-white p-5"><p className="text-sm text-gray-500">Total customers</p><p className="mt-2 text-3xl font-semibold">{analytics.total_customers}</p></article>
          <article className="rounded-2xl border bg-white p-5"><p className="text-sm text-gray-500">Repeat customers</p><p className="mt-2 text-3xl font-semibold">{analytics.repeat_customers}</p></article>
          <article className="rounded-2xl border bg-white p-5"><p className="text-sm text-gray-500">Loyalty programmes</p><p className="mt-2 text-3xl font-semibold">{programs.length}</p></article>
        </section>
        <section className="mt-7 rounded-2xl border bg-white p-6">
          <div><h2 className="text-xl font-semibold">Loyalty programmes</h2><p className="mt-1 text-sm text-gray-500">Programmes currently configured for this business.</p></div>
          {programs.length ? <div className="mt-4 grid gap-3 md:grid-cols-2">{programs.map(p=><article key={p.id} className="rounded-xl border p-4"><div className="flex justify-between gap-3"><b>{p.name}</b><span className={p.is_active?"text-xs text-emerald-700":"text-xs text-gray-500"}>{p.is_active?"Active":"Paused"}</span></div><p className="mt-2 text-sm text-gray-600">{p.stamps_required} stamps · Reward: {p.reward_name}</p></article>)}</div> : <p className="mt-3 text-sm text-gray-500">No programmes found.</p>}
        </section>
        <section className="mt-7 rounded-2xl border bg-white p-6">
          <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-xl font-semibold">Customers</h2><p className="mt-1 text-sm text-gray-500">Search customers and review their loyalty-card history.</p></div><input value={customerSearch} onChange={e=>setCustomerSearch(e.target.value)} placeholder="Search name, phone or email" className="w-full max-w-sm rounded-xl border p-3 text-sm"/></div>
          {businessLoading ? <p className="mt-5 text-sm text-gray-500">Loading business data…</p> : customers.length ? <>
            <div className="mt-4 hidden overflow-x-auto sm:block"><table className="w-full min-w-[620px] text-left text-sm"><thead><tr className="border-b text-gray-500"><th className="py-3 pr-3 font-medium">Customer</th><th className="py-3 pr-3 font-medium">Cards</th><th className="py-3 pr-3 font-medium">Active stamps</th><th className="py-3 pr-3 font-medium">Redeemed</th><th className="py-3 font-medium">Last activity</th></tr></thead><tbody>{customers.map(c=><tr key={c.customer_id} className="border-b last:border-0"><td className="py-3 pr-3"><p className="font-medium">{c.full_name}</p><p className="text-xs text-gray-500">{c.mobile || c.contact_email || "No contact details"}</p></td><td className="py-3 pr-3">{c.total_cards}</td><td className="py-3 pr-3">{c.active_stamps}</td><td className="py-3 pr-3">{c.redeemed_cards}</td><td className="py-3">{c.last_activity ? new Date(c.last_activity).toLocaleString() : "—"}</td></tr>)}</tbody></table></div>
            <div className="mt-4 space-y-3 sm:hidden">{customers.map(c=><article key={c.customer_id} className="rounded-xl border p-4"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="font-semibold">{c.full_name}</p><p className="mt-0.5 break-all text-xs text-gray-500">{c.mobile || c.contact_email || "No contact details"}</p></div><span className="shrink-0 rounded-full bg-gray-100 px-2.5 py-1 text-xs">{c.total_cards} cards</span></div><div className="mt-3 grid grid-cols-2 gap-2"><div className="rounded-lg bg-gray-50 p-2.5"><p className="text-xs text-gray-500">Active stamps</p><p className="mt-1 font-semibold">{c.active_stamps}</p></div><div className="rounded-lg bg-gray-50 p-2.5"><p className="text-xs text-gray-500">Rewards redeemed</p><p className="mt-1 font-semibold">{c.redeemed_cards}</p></div></div><p className="mt-2 text-xs text-gray-500">Last activity: {c.last_activity ? new Date(c.last_activity).toLocaleString() : "—"}</p></article>)}</div>
          </> : <p className="mt-5 text-sm text-gray-500">No customers found for this workspace.</p>}
          {customers.length>0 && <div className="mt-5 space-y-3">{customers.map(c=><details key={c.customer_id} className="rounded-xl border p-4"><summary className="cursor-pointer text-sm font-medium">{c.full_name} · View {c.total_cards} card records</summary><div className="mt-3 space-y-2">{c.cards.map(card=><div key={card.card_id} className="flex flex-wrap justify-between gap-2 rounded-lg bg-gray-50 p-3 text-sm"><span>{card.program_name} · {card.stamps}/{card.stamps_required} stamps</span><span className="capitalize text-gray-600">{card.status}</span></div>)}</div></details>)}</div>}
        </section>
        <section className="mt-7 rounded-2xl border bg-white p-5"><div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="text-lg font-semibold">Recent activity</h2><p className="mt-1 text-xs text-gray-500">Latest stamp awards, card completions, redemptions and new cards.</p></div><span className="text-xs text-gray-500">{activity.length} records</span></div>{activity.length ? <div className="mt-3 divide-y">{activity.slice(0,activityVisibleCount).map(item=><div key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5"><div className="min-w-0"><p className="text-sm font-medium">{item.customer_name} · {item.action.replaceAll("_"," ")}</p><p className="mt-0.5 truncate text-xs text-gray-500">{item.program_name}{item.action==="card_issued" ? " · New loyalty cycle started after redemption." : item.note && !/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i.test(item.note) ? " · "+item.note : ""}</p></div><div className="shrink-0 text-right"><p className="text-sm">{item.action==="stamp_added" ? "+1 stamp" : item.action==="reward_redeemed" ? "Reward redeemed" : item.action==="card_issued" ? "New card issued" : item.action==="card_completed" ? "Card completed" : item.stamp_change+" stamps"}</p><p className="mt-0.5 text-xs text-gray-500">{new Date(item.created_at).toLocaleString()}</p></div></div>)}</div> : <p className="mt-3 text-sm text-gray-500">No activity recorded yet.</p>}{activity.length>activityVisibleCount && <button onClick={()=>setActivityVisibleCount(n=>n+8)} className="mt-3 w-full rounded-xl border px-4 py-2 text-sm font-medium hover:bg-gray-50">Show 8 more</button>}</section>
      </> : <>
        <section className="mt-7"><div className="flex flex-wrap items-end justify-between gap-3"><div><h2 className="text-xl font-semibold">Your loyalty cards</h2><p className="mt-1 text-sm text-gray-500">All your participating businesses in one place.</p></div><span className="rounded-full bg-white px-4 py-2 text-sm">{uniqueCards.length} cards</span></div>
          {uniqueCards.length ? <div className="mt-5 grid gap-4 md:grid-cols-2 lg:grid-cols-3">{uniqueCards.map(card => <article key={card.id} className="min-w-0 rounded-2xl border bg-white p-4 sm:p-5"><p className="text-xs font-medium uppercase tracking-wide text-gray-500">{card.business_name ?? "Participating business"}</p><h3 className="mt-1 text-lg font-semibold">{card.program_name ?? "Loyalty card"}</h3>{(() => { const art = getStampArt(card.business_name, card.program_name, card.reward_name); const total = Math.max(0, Number(card.stamps_required) || 0); const collected = Math.min(total, Math.max(0, Number(card.stamps) || 0)); return <div className="mt-4 rounded-2xl bg-[#f7f7f4] p-3 sm:p-4"><div className="flex items-center justify-between gap-2"><p className="text-sm font-medium">Your stamps</p><p className="text-sm font-semibold tabular-nums">{collected}/{total}</p></div><div className="mt-4 grid grid-cols-4 gap-2 sm:grid-cols-5 sm:gap-3" aria-label={art.label}>{Array.from({length: total}, (_, i) => <div key={i} title={i < collected ? "Stamp collected" : "Stamp to collect"} className={`flex aspect-square min-w-0 items-center justify-center rounded-full border-2 text-xl sm:text-2xl ${i < collected ? "border-[#b58a2a] bg-[#f2d98d] shadow-sm" : "border-dashed border-gray-300 bg-white text-gray-300"}`}>{i < collected ? art.icon : <span className="text-sm sm:text-base">＋</span>}</div>)}</div><p className="mt-3 text-sm text-gray-600">Reward: <span className="font-semibold text-gray-900">{card.reward_name ?? "—"}</span></p><p className="mt-3 text-xs font-semibold uppercase tracking-wide">{card.status === "redeemed" ? "Reward redeemed" : card.status === "completed" ? "🎉 Reward unlocked — ready to redeem" : card.status === "active" ? "Keep collecting" : card.status}</p>{card.status === "redeemed" && <p className="mt-1 text-sm text-emerald-700">Reward redeemed. Your next loyalty cycle is ready when the business issues it.</p>}</div>; })()}{card.status !== "redeemed" && <button onClick={() => setQrCard(qrCard === card.id ? null : card.id)} className="mt-3 w-full rounded-xl border p-3 text-sm font-medium">{qrCard === card.id ? "Hide customer QR" : "Show customer QR"}</button>}{qrCard === card.id && card.status !== "redeemed" && <div className="mt-3 flex flex-col items-center rounded-xl border p-4"><QRCode value={getPublicAppUrl() + "/card/" + card.id} size={180}/><p className="mt-3 text-center text-xs text-gray-500">Show this QR code to staff to collect a stamp or redeem a reward.</p></div>}</article>)}</div> : <div className="mt-5 rounded-2xl border bg-white p-8 text-center"><h3 className="font-semibold">No loyalty cards yet</h3><p className="mt-2 text-sm text-gray-500">Scan a participating business's programme QR code to join.</p></div>}
        </section>
      </>}
      <footer className="mt-8 border-t pt-5 text-xs text-gray-400">Second Visit · Digital loyalty, made simple</footer>
    </div>
  </main>;
};
