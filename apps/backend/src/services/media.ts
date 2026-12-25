/**
 * Encrypted files on their way (TAD 11). The phone encrypts, uploads the
 * encrypted bytes, and sends the key inside the message. The server keeps the
 * bytes only until every receiving device has fetched them (max 30 days).
 *
 * Two places to keep them, chosen by MEDIA_STORAGE:
 *   supabase  the private bucket MEDIA_BUCKET (default "chat-media")
 *   disk      a folder, MEDIA_DIR (own server, or local development)
 * Both hand the app a short-lived link, so big files never sit in memory here.
 */
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdir, rm, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { and, eq, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import { getDb, type AppTx } from "../db/index.js";
import { mediaGrants, mediaObjects } from "../db/media-schema.js";

/** 50 MB video + encryption overhead (TAD 11.2). Smaller limits per kind are checked by the app: the server cannot see the kind. */
export const MAX_MEDIA_BYTES = 50 * 1024 * 1024 + 64 * 1024;
export const MEDIA_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const LINK_TTL_S = 15 * 60;

export class MediaNotUsable extends Error {}

/** A link the app can PUT to or GET from, without our access token. */
export type MediaLink = { url: string; method: "PUT" | "GET"; headers: Record<string, string> };

interface MediaStore {
  uploadLink(id: string, path: string, base: string): Promise<MediaLink>;
  downloadLink(id: string, path: string, base: string): Promise<MediaLink>;
  size(path: string): Promise<number | null>;
  remove(path: string): Promise<void>;
}

// ── Disk ──
export const mediaDir = (): string => resolve(process.env.MEDIA_DIR ?? "./media-data");
const signKey = (): string => `media:${process.env.JWT_SECRET ?? ""}`;
const signature = (id: string, op: string, exp: number): string =>
  createHmac("sha256", signKey()).update(`${id}|${op}|${exp}`).digest("hex");

export function checkBlobLink(id: string, op: "put" | "get", exp: unknown, sig: unknown): boolean {
  const n = Number(exp);
  if (!Number.isInteger(n) || n < Date.now() / 1000 || typeof sig !== "string") return false;
  const want = Buffer.from(signature(id, op, n));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got);
}
const diskStore: MediaStore = {
  async uploadLink(id, _p, base) {
    await mkdir(mediaDir(), { recursive: true });
    const exp = Math.floor(Date.now() / 1000) + LINK_TTL_S;
    return { url: `${base}/media/blob/${id}?exp=${exp}&sig=${signature(id, "put", exp)}`, method: "PUT", headers: { "Content-Type": "application/octet-stream" } };
  },
  async downloadLink(id, _p, base) {
    const exp = Math.floor(Date.now() / 1000) + LINK_TTL_S;
    return { url: `${base}/media/blob/${id}?exp=${exp}&sig=${signature(id, "get", exp)}`, method: "GET", headers: {} };
  },
  async size(path) {
    try {
      return (await stat(join(mediaDir(), path))).size;
    } catch {
      return null;
    }
  },
  async remove(path) {
    await rm(join(mediaDir(), path), { force: true });
  },
};

// ── Supabase Storage ──
let client: SupabaseClient | null = null;
function bucket() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("MEDIA_STORAGE=supabase needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY");
  client ??= createClient(url, key, { auth: { persistSession: false } });
  return client.storage.from(process.env.MEDIA_BUCKET ?? "chat-media");
}
const supabaseStore: MediaStore = {
  async uploadLink(_id, path) {
    const { data, error } = await bucket().createSignedUploadUrl(path);
    if (error || !data) throw new Error("Storage refused the upload link");
    return { url: data.signedUrl, method: "PUT", headers: { "Content-Type": "application/octet-stream" } };
  },
  async downloadLink(_id, path) {
    const { data, error } = await bucket().createSignedUrl(path, LINK_TTL_S);
    if (error || !data) throw new Error("Storage refused the download link");
    return { url: data.signedUrl, method: "GET", headers: {} };
  },
  async size(path) {
    const { data, error } = await bucket().info(path);
    return error || !data ? null : Number(data.size ?? 0) || null;
  },
  async remove(path) {
    const { error } = await bucket().remove([path]);
    if (error) throw new Error("Storage refused the delete");
  },
};

export function mediaStore(): MediaStore {
  return process.env.MEDIA_STORAGE === "supabase" ? supabaseStore : diskStore;
}

// ── Rows ──
export async function createMedia(input: {
  userId: string;
  deviceId: string;
  sizeBytes: number;
  groupId?: string | undefined;
}): Promise<{ id: string; path: string }> {
  const id = randomUUID();
  await getDb()
    .insert(mediaObjects)
    .values({
      id,
      ownerUserId: input.userId,
      ownerDeviceId: input.deviceId,
      groupId: input.groupId ?? null,
      storagePath: id,
      sizeBytes: input.sizeBytes,
      // An upload that never finishes or is never sent goes away after a day.
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    });
  return { id, path: id };
}

/** The message with this file was accepted: these devices may fetch it. */
export async function grantMedia(tx: AppTx, mediaId: string, ownerUserId: string, deviceIds: string[]): Promise<void> {
  const [m] = await tx
    .update(mediaObjects)
    .set({ expiresAt: new Date(Date.now() + MEDIA_TTL_MS) })
    .where(and(eq(mediaObjects.id, mediaId), eq(mediaObjects.ownerUserId, ownerUserId), isNotNull(mediaObjects.uploadedAt), isNull(mediaObjects.groupId)))
    .returning({ id: mediaObjects.id });
  if (!m) throw new MediaNotUsable();
  if (deviceIds.length > 0) {
    await tx.insert(mediaGrants).values(deviceIds.map((deviceId) => ({ mediaId, deviceId }))).onConflictDoNothing();
  }
}

/** This device has the file. When nobody is left waiting, the file is deleted (PRD 5.8). */
export async function finishMedia(mediaId: string, deviceId: string): Promise<void> {
  const db = getDb();
  const gone = await db
    .delete(mediaGrants)
    .where(and(eq(mediaGrants.mediaId, mediaId), eq(mediaGrants.deviceId, deviceId)))
    .returning();
  if (gone.length === 0) return;
  const [left] = await db.select({ n: sql<number>`count(*)::int` }).from(mediaGrants).where(eq(mediaGrants.mediaId, mediaId));
  if ((left?.n ?? 0) > 0) return;
  const [m] = await db.select().from(mediaObjects).where(and(eq(mediaObjects.id, mediaId), isNull(mediaObjects.groupId))).limit(1);
  if (m) await removeMedia(m.id, m.storagePath);
}

/** File first, row second: if the file cannot be deleted now, the row stays and the job tries again. */
export async function removeMedia(id: string, path: string): Promise<void> {
  await mediaStore().remove(path);
  await getDb().delete(mediaObjects).where(eq(mediaObjects.id, id));
}

/** Expired files, and sent files whose receivers are all gone. */
export async function purgeMedia(): Promise<number> {
  const rows = await getDb()
    .select({ id: mediaObjects.id, path: mediaObjects.storagePath })
    .from(mediaObjects)
    .where(
      and(
        isNull(mediaObjects.groupId),
        or(
          lt(mediaObjects.expiresAt, new Date()),
          and(
            // Sent files live 30 days; anything longer than a day from now was sent.
            sql`${mediaObjects.expiresAt} > ${mediaObjects.createdAt} + interval '2 days'`,
            sql`NOT EXISTS (SELECT 1 FROM media_grants g JOIN devices d ON d.id = g.device_id WHERE g.media_id = ${mediaObjects.id} AND d.revoked_at IS NULL)`,
          ),
        ),
      ),
    )
    .limit(500);
  let n = 0;
  for (const r of rows) {
    try {
      await removeMedia(r.id, r.path);
      n++;
    } catch {
      console.error("[media] could not delete a file; will try again");
    }
  }
  return n;
}
