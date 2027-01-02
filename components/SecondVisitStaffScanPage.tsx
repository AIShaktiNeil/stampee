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
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanFrameRef = useRef<number | null>(null);
  const scanBusyRef = useRef(false);
  const cameraRunIdRef = useRef(0);
  const cameraStartingRef = useRef(false);
  const [manual, setManual] = useState("");
  const [card, setCard] = useState<ScanData | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [cameraError, setCameraError] = useState("");
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [selectedCamera, setSelectedCamera] = useState("");
  const [redemptionCode, setRedemptionCode] = useState("");
  const awardInFlightRef = useRef(false);

  const stopCamera = useCallback(() => {
    cameraRunIdRef.current += 1;
    if (scanFrameRef.current !== null) cancelAnimationFrame(scanFrameRef.current);
    scanFrameRef.current = null;
    streamRef.current?.getTracks().forEach(track => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setCameraReady(false);
  }, []);

  const scanLoop = useCallback(async () => {
    const video = videoRef.current;
    if (!video || !streamRef.current) return;
    if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && !scanBusyRef.current) {
      scanBusyRef.current = true;
      try {
        const result = await QrScanner.scanImage(video, { returnDetailedScanResult: true });
        const id = cardIdFromScan(result.data);
        if (id) {
          stopCamera();
          setBusy(true);
          setMessage("");
          void (async () => {
            const { data, error } = await supabase.rpc("sv_get_scan_context", { card_id_input: id });
            setBusy(false);
            if (error || !data) {
              setMessage(error?.message || "Card could not be found. Try scanning again.");
              return;
            }
            setCard(data as ScanData);
          })();
          return;
        }
      } catch {
        // No QR code in this frame is normal; continue scanning.
      } finally {
        scanBusyRef.current = false;
      }
    }
    if (streamRef.current) scanFrameRef.current = requestAnimationFrame(() => void scanLoop());
  }, [stopCamera]);

  const startCamera = useCallback(async (deviceId?: string) => {
    if (cameraStartingRef.current) return;
    cameraStartingRef.current = true;
    stopCamera();
    const runId = cameraRunIdRef.current;
    setCameraStarting(true);
    setCameraError("");
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: deviceId ? { deviceId: { exact: deviceId } } : true
      });
      if (runId !== cameraRunIdRef.current) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      const video = videoRef.current;
      if (!video) throw new Error("Camera preview is not ready. Please try again.");
      streamRef.current = stream;
      video.muted = true;
      video.playsInline = true;
      video.autoplay = true;
      video.srcObject = stream;
      await video.play();
      if (runId !== cameraRunIdRef.current) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      const devices = await navigator.mediaDevices.enumerateDevices();
      const available = devices.filter(device => device.kind === "videoinput");
      setCameras(available);
      setSelectedCamera(stream.getVideoTracks()[0]?.getSettings().deviceId || deviceId || "");
      setCameraReady(true);
      scanFrameRef.current = requestAnimationFrame(() => void scanLoop());
    } catch (error: any) {
      if (runId === cameraRunIdRef.current) {
        stream?.getTracks().forEach(track => track.stop());
        streamRef.current = null;
        if (videoRef.current) videoRef.current.srcObject = null;
        setCameraReady(false);
        setCameraError((error?.name ? error.name + ": " : "") + (error?.message || String(error)));
      }
    } finally {
      if (runId === cameraRunIdRef.current) {
        cameraStartingRef.current = false;
        setCameraStarting(false);
      }
    }
  }, [scanLoop, stopCamera]);

  const lookup = useCallback(async (id: string) => {
    stopCamera();
    setBusy(true);
    setMessage("");
    const { data, error } = await supabase.rpc("sv_get_scan_context", { card_id_input: id });
    setBusy(false);
    if (error || !data) {
      setMessage(error?.message || "Card could not be found.");
      return;
    }
    setCard(data as ScanData);
  }, [stopCamera]);

  useEffect(() => {
    void startCamera();
    return () => stopCamera();
  }, []);

  const resumeScanner = useCallback(async () => {
    setCard(null);
    setManual("");
    setRedemptionCode("");
    setMessage("");
    await startCamera(selectedCamera || undefined);
  }, [selectedCamera, startCamera]);

  const award = async () => {
    if (!card || card.status !== "active" || awardInFlightRef.current) return;
    awardInFlightRef.current = true;
    setBusy(true);
    setMessage("");
    const requestId = crypto.randomUUID();
    const { data, error } = await supabase.rpc("sv_award_stamp", {
      card_id_input: card.card_id, request_id_input: requestId, note_input: "Staff QR scan"
    });
    setBusy(false);
    awardInFlightRef.current = false;
    if (error || !data?.success) {
      setMessage(error?.message || data?.error || "Stamp could not be added. Please scan the customer again before retrying.");
      return;
    }
    setCard(null);
    setManual("");
    setRedemptionCode("");
    setMessage(data.status === "completed"
      ? "Final stamp added. The customer has earned the reward! Scan again to redeem the reward."
      : "One stamp successfully added. Scan the customer again for another stamp.");
    await startCamera(selectedCamera || undefined);
  };

  const redeem = async () => {
    if (!card || card.status !== "completed") return;
    setBusy(true);
    setMessage("");
    setRedemptionCode("");
    const { data, error } = await supabase.rpc("sv_redeem_reward", { card_id_input: card.card_id });
    setBusy(false);
    if (error || !data?.success) {
      setMessage(error?.message || data?.error || "Reward could not be redeemed.");
      return;
    }
    setCard(current => current ? { ...current, status: "redeemed" } : current);
    setRedemptionCode(data.redemption_code || "");
    setMessage("Reward redeemed successfully. Give the customer their reward.");
  };

  const submitManual = (event: React.FormEvent) => {
    event.preventDefault();
    const id = cardIdFromScan(manual);
    if (!id) {
      setMessage("Enter a valid Second Visit card UUID or card QR link.");
      return;
    }
    void lookup(id);
  };

  return <main className="min-h-screen bg-[#f7f7f4] px-5 py-10 text-[#191919]">
    <div className="mx-auto max-w-xl">
      <Link to="/second-visit" className="text-sm text-gray-500">← Second Visit</Link>
      <h1 className="mt-6 text-3xl font-semibold">Staff card scanner</h1>
      <p className="mt-2 text-sm text-gray-600">Scan the customer's personal loyalty QR code. Only authorised members of that business can award stamps.</p>
      {!card && <>
        <div className="mt-6 overflow-hidden rounded-2xl border bg-black">
          <video ref={videoRef} muted playsInline autoPlay className="aspect-square w-full object-cover" />
        </div>
        {cameraError && <p className="mt-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-800">{cameraError}</p>}
        {cameras.length > 1 && <label className="mt-3 block text-sm">Camera
          <select value={selectedCamera} onChange={event => {
            const id = event.target.value;
            setSelectedCamera(id);
            void startCamera(id);
          }} className="mt-1 w-full rounded-xl border bg-white p-3">
            {cameras.map((camera, index) => <option key={camera.deviceId} value={camera.deviceId}>{camera.label || `Camera ${index + 1}`}</option>)}
          </select>
        </label>}
        <button type="button" disabled={cameraStarting} onClick={() => void startCamera(selectedCamera || undefined)} className="mt-3 w-full rounded-xl border bg-white p-3 font-medium">
          {cameraStarting ? "Starting camera…" : cameraReady ? "Camera is running" : "Start camera"}
        </button>
        <form onSubmit={submitManual} className="mt-5 flex gap-2">
          <input value={manual} onChange={event => setManual(event.target.value)} placeholder="Paste card QR link or UUID" className="min-w-0 flex-1 rounded-xl border bg-white p-3" />
          <button disabled={busy} className="rounded-xl bg-black px-4 text-white">Find</button>
        </form>
      </>}
      {card && <section className="mt-6 rounded-2xl border bg-white p-6">
        <p className="text-xs uppercase tracking-widest text-gray-500">{card.business_name}</p>
        <h2 className="mt-2 text-xl font-semibold">{card.customer_name}</h2>
        <p className="text-sm text-gray-500">{card.customer_email ?? ""}</p>
        <div className="mt-5 rounded-xl bg-gray-50 p-5">
          <b>{card.program_name}</b>
          <p className="mt-3 text-3xl font-semibold">{card.stamps} / {card.stamps_required}</p>
          <p className="mt-1 text-sm text-gray-600">Reward: {card.reward_name}</p>
          <p className="mt-2 text-xs uppercase text-gray-500">Status: {card.status}</p>
        </div>
        <button disabled={busy || card.status !== "active"} onClick={() => void award()} className="mt-5 w-full rounded-xl bg-black p-4 font-medium text-white">{busy ? "Please wait…" : card.status === "active" ? "Award one stamp" : card.status === "completed" ? "All stamps collected" : "Card is not active"}</button>
        {card.status === "completed" && <button disabled={busy} onClick={() => void redeem()} className="mt-3 w-full rounded-xl bg-emerald-700 p-4 font-medium text-white">{busy ? "Please wait…" : "Redeem customer reward"}</button>}
        {redemptionCode && <div className="mt-3 rounded-xl border border-emerald-300 bg-emerald-50 p-4 text-center"><p className="text-xs uppercase tracking-wider text-emerald-800">Redemption reference</p><p className="mt-1 text-2xl font-bold tracking-widest">{redemptionCode}</p></div>}
        <button onClick={() => void resumeScanner()} className="mt-3 w-full rounded-xl border p-3">Scan next customer</button>
      </section>}
      {message && <p className="mt-4 rounded-xl bg-white p-3 text-sm">{message}</p>}
    </div>
  </main>;
};
