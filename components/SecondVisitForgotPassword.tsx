import React, {useState} from "react";
import {Link} from "react-router-dom";
import {supabase} from "../lib/supabase";

export const SecondVisitForgotPassword: React.FC = () => {
 const [email,setEmail]=useState("");
 const [busy,setBusy]=useState(false);
 const [sent,setSent]=useState(false);
 const [error,setError]=useState("");
 const submit=async(e:React.FormEvent)=>{e.preventDefault();setBusy(true);setError("");const {error}=await supabase.auth.resetPasswordForEmail(email.trim().toLowerCase(),{redirectTo:window.location.origin+"/second-visit/reset-password"});setBusy(false);if(error)setError(error.message);else setSent(true);};
 return <main className="min-h-screen bg-[#f7f7f4] px-5 py-12 text-[#191919]"><div className="mx-auto mt-12 max-w-md rounded-3xl border bg-white p-8"><p className="text-xs font-semibold uppercase tracking-[.2em] text-gray-500">Second Visit</p><h1 className="mt-4 text-3xl font-semibold">Reset your password</h1>{sent?<><p className="mt-3 text-sm text-gray-600">We've sent a password reset link to {email}. Open it on this device to continue.</p><Link className="mt-6 block underline" to="/second-visit">Back to Second Visit</Link></>:<form onSubmit={submit} className="mt-6 space-y-4"><p className="text-sm text-gray-600">Enter the email address on your Second Visit account.</p><input required type="email" value={email} onChange={e=>setEmail(e.target.value)} placeholder="Email address" className="w-full rounded-xl border p-3"/>{error&&<p className="text-sm text-red-700">{error}</p>}<button disabled={busy} className="w-full rounded-xl bg-black p-3 text-white">{busy?"Sending…":"Send reset link"}</button><Link className="block text-center text-sm underline" to="/second-visit">Back to sign in</Link></form>}</div></main>;
};
