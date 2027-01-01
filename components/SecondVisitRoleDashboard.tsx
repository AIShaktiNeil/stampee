import React, { useEffect, useState } from "react";
import QRCode from "react-qr-code";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { supabase } from "../lib/supabase";

type Membership = { business_id: string; role: string; sv_businesses: { name: string; slug: string; status: string } | null };
type Program = { id: string; name: string; reward_name: string; stamps_required: number; is_active: boolean };
type CustomerCard = { id: string; stamps: number; status: string; issued_at: string; completed_at: string | null; redeemed_at: string | null; program_name: string; reward_name: string; stamps_required: number; business_name: string };

export const SecondVisitRoleDashboard: React.FC<{ role: "business" | "customer" }> = ({ role }) => {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [programs, setPrograms] = useState<Program[]>([]);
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
          if (alive) setMemberships(rows);
          if (rows[0]?.business_id) {
            const { data: p, error: pe } = await supabase.rpc("sv_business_loyalty_programs", { business_id_input: rows[0].business_id });
            if (alive && pe) setError(pe.message);
            if (alive) setPrograms((p ?? []) as Program[]);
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
        <section className="mt-7 grid gap-4 md:grid-cols-3">
          <article className="rounded-2xl border bg-white p-5"><p className="text-sm text-gray-500">Business workspaces</p><p className="mt-2 text-3xl font-semibold">{memberships.length}</p></article>
          <article className="rounded-2xl border bg-white p-5"><p className="text-sm text-gray-500">Loyalty programmes</p><p className="mt-2 text-3xl font-semibold">{programs.length}</p></article>
          <article className="rounded-2xl border bg-white p-5"><p className="text-sm text-gray-500">Workspace status</p><p className="mt-2 text-xl font-semibold capitalize">{memberships[0]?.sv_businesses?.status ?? "Not set up"}</p></article>
        </section>
        <section className="mt-7 rounded-2xl border bg-white p-6">
          <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-xl font-semibold">Your businesses</h2><p className="mt-1 text-sm text-gray-500">Choose a workspace to manage its loyalty programme.</p></div><Link to="/staff/scan" className="rounded-xl bg-black px-5 py-3 text-sm font-medium text-white">Open staff scanner</Link></div>
          {memberships.length ? <div className="mt-5 grid gap-3 md:grid-cols-2">{memberships.map(m => <article key={m.business_id} className="rounded-xl border p-4"><h3 className="font-semibold">{m.sv_businesses?.name ?? "Business"}</h3><p className="mt-1 text-sm text-gray-500">Role: {m.role} · Status: {m.sv_businesses?.status ?? "Unknown"}</p></article>)}</div> : <p className="mt-4 rounded-xl bg-gray-50 p-4 text-sm text-gray-600">No business workspace found. Create one from your account setup.</p>}
        </section>
        <section className="mt-7 rounded-2xl border bg-white p-6"><h2 className="text-xl font-semibold">Loyalty programmes</h2>{programs.length ? <div className="mt-4 grid gap-3 md:grid-cols-2">{programs.map(p => <article key={p.id} className="rounded-xl border p-4"><div className="flex justify-between gap-3"><b>{p.name}</b><span className="text-xs text-gray-500">{p.is_active ? "Active" : "Paused"}</span></div><p className="mt-2 text-sm text-gray-600">{p.stamps_required} stamps · Reward: {p.reward_name}</p></article>)}</div> : <p className="mt-3 text-sm text-gray-500">No programmes found for the first workspace.</p>}</section>
      </> : <>
        <section className="mt-7"><div className="flex flex-wrap items-end justify-between gap-3"><div><h2 className="text-xl font-semibold">Your loyalty cards</h2><p className="mt-1 text-sm text-gray-500">All your participating businesses in one place.</p></div><span className="rounded-full bg-white px-4 py-2 text-sm">{uniqueCards.length} cards</span></div>
          {cards.length ? <div className="mt-5 grid gap-4 md:grid-cols-2 lg:grid-cols-3">{uniqueCards.map(card => <article key={card.id} className="rounded-2xl border bg-white p-5"><p className="text-sm text-gray-500">{card.business_name ?? "Participating business"}</p><h3 className="mt-1 text-lg font-semibold">{card.program_name ?? "Loyalty card"}</h3><div className="mt-5 rounded-xl bg-[#f7f7f4] p-4"><p className="text-sm text-gray-500">Stamps collected</p><p className="mt-1 text-3xl font-semibold">{card.stamps} <span className="text-base font-normal text-gray-500">/ {card.stamps_required ?? "—"}</span></p><p className="mt-2 text-sm text-gray-600">Reward: {card.reward_name ?? "—"}</p><p className="mt-3 text-xs font-semibold uppercase tracking-wide">{card.status === "redeemed" ? "Reward redeemed" : card.status === "completed" ? "Reward ready to redeem" : card.status === "active" ? "Card active" : card.status}</p>{card.status === "redeemed" && <p className="mt-1 text-sm text-emerald-700">Your reward has been redeemed. Start collecting stamps again when this programme issues your next card.</p>}</div>{card.status !== "redeemed" && <button onClick={() => setQrCard(qrCard === card.id ? null : card.id)} className="mt-4 w-full rounded-xl border p-3 text-sm font-medium">{qrCard === card.id ? "Hide customer QR" : "Show customer QR"}</button>}{qrCard === card.id && card.status !== "redeemed" && <div className="mt-3 flex flex-col items-center rounded-xl border p-4"><QRCode value={window.location.origin + "/card/" + card.id} size={180}/><p className="mt-3 text-center text-xs text-gray-500">Show this QR code to staff to collect a stamp or redeem a reward.</p></div>}</article>)}</div> : <div className="mt-5 rounded-2xl border bg-white p-8 text-center"><h3 className="font-semibold">No loyalty cards yet</h3><p className="mt-2 text-sm text-gray-500">Scan a participating business's programme QR code to join.</p></div>}
        </section>
      </>}
      <footer className="mt-8 border-t pt-5 text-xs text-gray-400">Second Visit · Digital loyalty, made simple</footer>
    </div>
  </main>;
};
