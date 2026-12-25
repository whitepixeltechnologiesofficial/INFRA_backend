/** Prepare pictures, videos and voice in the browser before they are encrypted. */
import { MEDIA_LIMITS, type MediaKind } from "@wpt/messaging";

export type Picked = { kind: MediaKind; blob: Blob; mime: string; name?: string; width?: number; height?: number; duration?: number; thumb?: string };

const canvas = (w: number, h: number) => Object.assign(document.createElement("canvas"), { width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)) });
function draw(src: CanvasImageSource, w: number, h: number, max: number): HTMLCanvasElement {
  const k = Math.min(1, max / Math.max(w, h));
  const c = canvas(w * k, h * k);
  const g = c.getContext("2d")!;
  g.fillStyle = "#fff";
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(src, 0, 0, c.width, c.height);
  return c;
}
const toBlob = (c: HTMLCanvasElement, q: number) => new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("canvas"))), "image/jpeg", q));

/** Redrawn as JPEG: smaller, and place and camera details (EXIF) are gone. GIFs stay as they are. */
export async function pickImage(file: Blob, name?: string): Promise<Picked> {
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  const thumb = draw(bmp, bmp.width, bmp.height, 32).toDataURL("image/jpeg", 0.5);
  if (file.type === "image/gif" && file.size <= MEDIA_LIMITS.image) return { kind: "image", blob: file, mime: "image/gif", width: bmp.width, height: bmp.height, thumb, ...(name ? { name } : {}) };
  const c = draw(bmp, bmp.width, bmp.height, 2048);
  bmp.close();
  return { kind: "image", blob: await toBlob(c, 0.85), mime: "image/jpeg", width: c.width, height: c.height, thumb };
}
export async function pickVideo(file: Blob, name?: string): Promise<Picked> {
  const url = URL.createObjectURL(file);
  try {
    const v = Object.assign(document.createElement("video"), { muted: true, preload: "auto", src: url });
    await new Promise<void>((ok, no) => {
      v.onloadeddata = () => ok();
      v.onerror = () => no(new Error("video"));
      window.setTimeout(() => no(new Error("video")), 10_000);
    });
    const thumb = v.videoWidth ? draw(v, v.videoWidth, v.videoHeight, 32).toDataURL("image/jpeg", 0.5) : undefined;
    return { kind: "video", blob: file, mime: file.type, width: v.videoWidth, height: v.videoHeight, ...(Number.isFinite(v.duration) ? { duration: v.duration } : {}), ...(thumb ? { thumb } : {}), ...(name ? { name } : {}) };
  } finally {
    URL.revokeObjectURL(url);
  }
}
/** Decides what a chosen, pasted or dropped file is. A picture or video the browser cannot open goes as a file. */
export async function pick(file: File): Promise<Picked> {
  const plain: Picked = { kind: "file", blob: file, mime: file.type || "application/octet-stream", name: file.name || "file" };
  try {
    if (/^image\/(jpeg|png|webp|gif|avif|bmp|heic|heif)$/.test(file.type)) return await pickImage(file, file.name);
    if (/^video\/(mp4|webm|quicktime)$/.test(file.type)) return await pickVideo(file, file.name);
  } catch {
    /* as a file */
  }
  return plain;
}

/** A profile or group picture: square, small enough for the server (80,000 characters as a data URI). */
export async function squarePhoto(file: Blob, size = 320): Promise<{ dataUri: string; bytes: Uint8Array }> {
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  const side = Math.min(bmp.width, bmp.height);
  const c = canvas(size, size);
  const g = c.getContext("2d")!;
  g.fillStyle = "#fff";
  g.fillRect(0, 0, size, size);
  g.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, size, size);
  let q = 0.85;
  let dataUri = c.toDataURL("image/jpeg", q);
  while (dataUri.length > 76_000 && q > 0.3) dataUri = c.toDataURL("image/jpeg", (q -= 0.1));
  return { dataUri, bytes: Uint8Array.from(atob(dataUri.split(",")[1]!), (x) => x.charCodeAt(0)) };
}

/** Voice notes: about 1 MB each, a longer one goes on in the next message (TAD 11.3). */
const VOICE_BITS = 32_000;
const PART_SECONDS = Math.floor((1024 * 1024 * 8) / VOICE_BITS) - 5;
export type Recorder = { stop: () => Promise<Picked[]>; cancel: () => void };
export async function recordVoice(): Promise<Recorder> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  const mime = ["audio/mp4;codecs=mp4a.40.2", "audio/webm;codecs=opus", "audio/mp4", "audio/webm"].find((m) => MediaRecorder.isTypeSupported(m)) ?? "";
  const parts: Picked[] = [];
  let rec!: MediaRecorder;
  let ended: Promise<void> = Promise.resolve();
  let timer = 0;
  const next = () => {
    const chunks: Blob[] = [];
    const from = performance.now();
    rec = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: VOICE_BITS });
    const r = rec;
    ended = new Promise((ok) => {
      r.ondataavailable = (e) => e.data.size > 0 && chunks.push(e.data);
      r.onstop = () => {
        const type = (r.mimeType || mime || "audio/webm").split(";")[0]!;
        const duration = (performance.now() - from) / 1000;
        if (chunks.length > 0 && duration > 0.5) parts.push({ kind: "voice", blob: new Blob(chunks, { type }), mime: type, duration });
        ok();
      };
    });
    r.start(1000);
    timer = window.setTimeout(() => {
      const last = ended;
      r.stop();
      next();
      void last;
    }, PART_SECONDS * 1000);
  };
  next();
  const end = async () => {
    window.clearTimeout(timer);
    if (rec.state !== "inactive") rec.stop();
    await ended;
    stream.getTracks().forEach((t) => t.stop());
  };
  return { stop: async () => (await end(), parts), cancel: () => void end() };
}
