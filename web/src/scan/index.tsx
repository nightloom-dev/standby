// QR input: the camera through the browser's BarcodeDetector where there is one, and always a
// text box to paste the code's text into (no camera, a desktop, a headless test).
import { Camera, CameraOff } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "../ui/index.ts";
import "./scan.css";

type Detector = { detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]> };
type DetectorClass = new (options: { formats: string[] }) => Detector;

/** Chromium on Android and macOS has it; lib.dom does not type it yet. */
const BarcodeDetector = (globalThis as { BarcodeDetector?: DetectorClass }).BarcodeDetector;
const canScan = BarcodeDetector !== undefined && navigator.mediaDevices?.getUserMedia !== undefined;
const SCAN_EVERY_MS = 250;

function CameraView({ onCode, onStop }: { onCode: (code: string) => void; onStop: (failed: boolean) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const done = useRef({ onCode, onStop });
  done.current = { onCode, onStop };

  useEffect(() => {
    if (!BarcodeDetector) return;
    const detector = new BarcodeDetector({ formats: ["qr_code"] });
    let stream: MediaStream | null = null;
    let timer = 0;
    let live = true;
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: "environment" } })
      .then(async (opened) => {
        stream = opened;
        if (!live || !video.current) return;
        video.current.srcObject = opened;
        await video.current.play();
        timer = window.setInterval(() => {
          if (!video.current) return;
          detector.detect(video.current).then(([found]) => {
            if (found && live) done.current.onCode(found.rawValue);
          }, () => undefined);
        }, SCAN_EVERY_MS);
      })
      .catch(() => done.current.onStop(true));
    return () => {
      live = false;
      window.clearInterval(timer);
      for (const track of stream?.getTracks() ?? []) track.stop();
    };
  }, []);

  return (
    <div className="scan__camera">
      <video ref={video} muted playsInline aria-label="Camera view: hold the merchant's QR inside the frame" />
      <Button small onClick={() => onStop(false)}>
        <CameraOff size={14} aria-hidden="true" />
        Stop the camera
      </Button>
    </div>
  );
}

/** The merchant's QR as text: scanned, or pasted into the box. */
export function QrInput({ value, onChange }: { value: string; onChange: (code: string) => void }) {
  const id = useId();
  const [camera, setCamera] = useState<"off" | "on" | "failed">("off");
  return (
    <div className="scan">
      {camera === "on" ? (
        <CameraView
          onCode={(code) => {
            onChange(code);
            setCamera("off");
          }}
          onStop={(failed) => setCamera(failed ? "failed" : "off")}
        />
      ) : canScan ? (
        <Button onClick={() => setCamera("on")}>
          <Camera size={16} aria-hidden="true" />
          Scan with the camera
        </Button>
      ) : null}
      {camera === "failed" ? <p className="faint">The camera did not open. Paste the code instead.</p> : null}
      <div className="field">
        <label className="field__label" htmlFor={id}>
          {canScan ? "Or paste the QR text" : "The QR text"}
        </label>
        <textarea
          id={id}
          className="scan__text mono"
          rows={3}
          spellCheck={false}
          autoComplete="off"
          placeholder="000201…"
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      </div>
    </div>
  );
}
