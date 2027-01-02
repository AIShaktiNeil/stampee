import React, { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import QrScanner from "qr-scanner";
import { supabase } from "../lib/supabase";

type ScanData = { card_id: string; stamps: number; status: string; customer_name: string; customer_email: string | null; business_name: string; program_name: string; stamps_required: number; reward_name: string };

function cardIdFromScan(value: string): string | null {
  const raw = value.trim();
  const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
  const direct = new RegExp("^" + uuid + "$", "i");
  if (direct.test(raw)) return raw;
  try {
    const url = new URL(raw);
    const match = url.pathname.match(new RegExp("/card/(" + uuid + ")/?$", "i"));
    return match?.[1] ?? null;
  } catch { return null; }
}

export const SecondVisitStaffScanPage: React.FC = () => {
  const { cardId: routeCardId } = useParams();
  const videoRef = useRef<HTMLVideoElement>(null);
  const scannerRef = useRef<QrScanner | null>(null);
  const [manual, setManual] = useState("");
  const [card, setCard] = useState<ScanData | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [cameraError, setCameraError] = useState("");
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [redemptionCode, setRedemptionCode] = useState("");
  const awardInFlightRef = useRef(false);

  const lookup = useCallback(async (id: string) => {
    // Pause video while resolving a card so the same QR cannot be processed repeatedly.
    // Keep the camera paused until the staff member is ready to scan again.
    setBusy(true); setMessage(""); setCard(null);
    const { data, error } = await supabase.rpc("sv_get_scan_context", { card_id_input: id });
    setBusy(false);
    if (error || !data) {
      setMessage(error?.message || "Card could not be found.");
      // Resume scanning after an invalid/unknown card as well.
      window.setTimeout(() => {
        if (!card) void scannerRef.current?.start().catch(err => setCameraError(err?.message || "Camera unavailable. Use manual scan entry."));
      }, 250);
      return;
    }
    setCard(data as ScanData);
  }, []);

  const startCamera = useCallback(async () => {
    const scanner = scannerRef.current;
    if (!scanner) { setCameraError("Scanner is not ready. Refresh and try again."); return; }
    setCameraStarting(true); setCameraError("");
    try {
      // Ask the browser for camera access, enumerate actual devices, then explicitly
      // select the first available device. This avoids relying on qr-scanner's
      // implicit default-camera selection (which can return "Camera not found").
      const cameras = await QrScanner.listCameras(true);
      if (!cameras.length) {
        throw new Error("No camera devices were detected by this browser. Check Windows Camera privacy settings, device connection, and whether another app is using the webcam.");
      }
      await scanner.setCamera(cameras[0].id);
      await scanner.start();
      setCameraReady(true);
    } catch (error: any) {
      setCameraReady(false);
      const name = error?.name ? error.name + ": " : "";
      const devices = await QrScanner.listCameras(false).catch(() => []);
      const deviceInfo = devices.length ? " Detected cameras: " + devices.map((camera: any) => camera.label || "Unnamed camera").join(", ") + "." : " Browser camera list is empty.";
      setCameraError(name + (error?.message || String(error)) + "." + deviceInfo + " Check Windows camera privacy access and close other apps using the camera.");
    } finally { setCameraStarting(false); }
  }, []);

  // Initialise once; manual start remains available when the browser blocks autoplay.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const scanner = new QrScanner(video, result => {
      if (busy || card) return;
      const id = cardIdFromScan(result.data);
      if (id) { scanner.stop(); setCameraReady(false); void lookup(id); }
      else setMessage("That QR code is not a Second Visit loyalty card.");
    }, { returnDetailedScanResult: true, highlightScanRegion: true, highlightCodeOutline: true, maxScansPerSecond: 5 });
    scannerRef.current = scanner;
    void startCamera();
    return () => { scanner.stop(); scanner.destroy(); scannerRef.current = null; setCameraReady(false); };
  }, [lookup, startCamera]);

  // Restart the camera whenever the result panel closes, including after a stamp or redemption.
  const resumeScanner = useCallback(async () => {
    setCard(null);
    setManual("");
    setRedemptionCode("");
    setMessage("");
    setCameraError("");
    try {
      await startCamera();
    } catch (error: any) {
      setCameraError(error?.message || "Camera could not restart. Check browser camera permission.");
    }
  }, []);

  const award = async () => {
    if (!card || card.status !== "active" || awardInFlightRef.current) return;
    awardInFlightRef.current = true;
    setBusy(true); setMessage("");
    const requestId = crypto.randomUUID();
    const { data, error } = await supabase.rpc("sv_award_stamp", {
      card_id_input: card.card_id, request_id_input: requestId, note_input: "Staff QR scan"
    });
    setBusy(false);
    awardInFlightRef.current = false;
    if (error || !data?.success) { setMessage(error?.message || data?.error || "Stamp could not be added. Please scan the customer again before retrying."); return; }
    setCard(null);
    setManual("");
    setRedemptionCode("");
    setMessage(data.status === "completed" ? "Final stamp added. The customer has earned the reward! Scan again to redeem the reward." : "One stamp successfully added. Scan the customer again for another stamp.");
    // Return to continuous scanning after the stamp is recorded and the video area is visible.\n    window.setTimeout(() => { void scannerRef.current?.start().then(() => setCameraError("")).catch(error => setCameraError(error?.message || "Camera could not restart. Check browser camera permission.")); }, 200);
  };

  const redeem = async () => {
    if (!card || card.status !== "completed") return;
    setBusy(true); setMessage(""); setRedemptionCode("");
    const { data, error } = await supabase.rpc("sv_redeem_reward", {
      card_id_input: card.card_id
    });
    setBusy(false);
    if (error || !data?.success) {
      setMessage(error?.message || data?.error || "Reward could not be redeemed.");
      return;
    }
    setCard(current => current ? { ...current, status: "redeemed" } : current);
    setRedemptionCode(data.redemption_code || "");
    setMessage("Reward redeemed successfully. Give the customer their reward.");
    scannerRef.current?.stop();
  };

  const submitManual = (event: React.FormEvent) => {
    event.preventDefault();
    const id = cardIdFromScan(manual);
    if (!id) { setMessage("Enter a valid Second Visit card UUID or card QR link."); return; }
    void lookup(id);
  };

  return <main className="min-h-screen bg-[#f7f7f4] px-5 py-10 text-[#191919]"><div className="mx-auto max-w-xl"><Link to="/second-visit" className="text-sm text-gray-500">← Second Visit</Link><h1 className="mt-6 text-3xl font-semibold">Staff card scanner</h1><p className="mt-2 text-sm text-gray-600">Scan the customer's personal loyalty QR code. Only authorised members of that business can award stamps.</p>
    <div className={card ? "hidden" : "mt-6 overflow-hidden rounded-2xl border bg-black"}><video ref={videoRef} muted playsInline className="aspect-square w-full object-cover"/></div>{!card && <>{cameraError && <p className="mt-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-800">{cameraError}</p>}<button type="button" disabled={cameraStarting} onClick={()=>void startCamera()} className="mt-3 w-full rounded-xl border bg-white p-3 font-medium">{cameraStarting ? "Starting camera…" : cameraReady ? "Camera is running" : "Start camera"}</button><form onSubmit={submitManual} className="mt-5 flex gap-2"><input value={manual} onChange={e=>setManual(e.target.value)} placeholder="Paste card QR link or UUID" className="min-w-0 flex-1 rounded-xl border bg-white p-3"/><button disabled={busy} className="rounded-xl bg-black px-4 text-white">Find</button></form></>}
    {card && <section className="mt-6 rounded-2xl border bg-white p-6"><p className="text-xs uppercase tracking-widest text-gray-500">{card.business_name}</p><h2 className="mt-2 text-xl font-semibold">{card.customer_name}</h2><p className="text-sm text-gray-500">{card.customer_email ?? ""}</p><div className="mt-5 rounded-xl bg-gray-50 p-5"><b>{card.program_name}</b><p className="mt-3 text-3xl font-semibold">{card.stamps} / {card.stamps_required}</p><p className="mt-1 text-sm text-gray-600">Reward: {card.reward_name}</p><p className="mt-2 text-xs uppercase text-gray-500">Status: {card.status}</p></div><button disabled={busy || card.status!=="active"} onClick={()=>void award()} className="mt-5 w-full rounded-xl bg-black p-4 font-medium text-white">{busy?"Please wait…":card.status==="active"?"Award one stamp":card.status==="completed"?"All stamps collected":"Card is not active"}</button>{card.status==="completed" && <button disabled={busy} onClick={()=>void redeem()} className="mt-3 w-full rounded-xl bg-emerald-700 p-4 font-medium text-white">{busy?"Please wait…":"Redeem customer reward"}</button>}{redemptionCode && <div className="mt-3 rounded-xl border border-emerald-300 bg-emerald-50 p-4 text-center"><p className="text-xs uppercase tracking-wider text-emerald-800">Redemption reference</p><p className="mt-1 text-2xl font-bold tracking-widest">{redemptionCode}</p></div>}<button onClick={()=>void resumeScanner()} className="mt-3 w-full rounded-xl border p-3">Scan next customer</button></section>}
    {message && <p className="mt-4 rounded-xl bg-white p-3 text-sm">{message}</p>}
  </div></main>;
};
