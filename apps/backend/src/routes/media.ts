/**
 * Encrypted files (TAD 11).
 *   POST /media/create   { sizeBytes, groupIcon? } -> { mediaId, upload: { url, method, headers } }
 *   PUT  <upload.url>    the encrypted bytes
 *   POST /media/uploaded { mediaId }   the server checks the real size
 *   (send a message with mediaId -> its receivers may fetch the file)
 *   POST /media/fetch    { mediaId } -> { url, method, headers }   receivers, and group members for the icon
 *   POST /media/done     { mediaId }   I have it; deleted when everyone does
 */
import { createReadStream, createWriteStream } from "node:fs";
import { rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";
import { Router, type Request } from "express";
import { and, eq, isNull } from "drizzle-orm";
import { API_VERSION } from "@wpt/shared";
import { getDb } from "../db/index.js";
import { groupMembers } from "../db/groups-schema.js";
import { mediaGrants, mediaObjects } from "../db/media-schema.js";
import { requireAuth } from "../middleware/auth.js";
import { rateLimit } from "../middleware/rate-limit.js";
import { MAX_MEDIA_BYTES, checkBlobLink, createMedia, finishMedia, mediaDir, mediaStore, removeMedia } from "../services/media.js";
import { Refuse, isUuid, route } from "./helpers.js";

const router: Router = Router();
const base = (req: Request): string =>
  `${(process.env.PUBLIC_URL ?? `${req.protocol}://${req.get("host")}`).replace(/\/+$/, "")}/api/${API_VERSION}`;

// ── The bytes themselves (disk storage only). The signed link is the permission. ──
router.put(
  "/blob/:id",
  route("PUT /media/blob", async (req, res) => {
    const id = String(req.params.id);
    if (process.env.MEDIA_STORAGE === "supabase" || !isUuid(id) || !checkBlobLink(id, "put", req.query.exp, req.query.sig)) {
      throw new Refuse(403, "LINK_INVALID");
    }
    const [m] = await getDb().select().from(mediaObjects).where(and(eq(mediaObjects.id, id), isNull(mediaObjects.uploadedAt))).limit(1);
    if (!m) throw new Refuse(409, "ALREADY_UPLOADED");
    const part = join(mediaDir(), `${id}.part`);
    let got = 0;
    const limit = new Transform({
      transform(chunk: Buffer, _e, cb) {
        got += chunk.length;
        cb(got > m.sizeBytes ? new Refuse(413, "FILE_TOO_LARGE") : null, chunk);
      },
    });
    try {
      await pipeline(req, limit, createWriteStream(part, { mode: 0o600 }));
      if (got !== m.sizeBytes) throw new Refuse(400, "SIZE_MISMATCH");
      await rename(part, join(mediaDir(), m.storagePath));
    } catch (err) {
      await rm(part, { force: true });
      throw err;
    }
    res.json({ ok: true });
  }),
);
router.get(
  "/blob/:id",
  route("GET /media/blob", async (req, res) => {
    const id = String(req.params.id);
    if (!isUuid(id) || !checkBlobLink(id, "get", req.query.exp, req.query.sig)) throw new Refuse(403, "LINK_INVALID");
    const file = join(mediaDir(), id);
    const info = await stat(file).catch(() => null);
    if (!info) throw new Refuse(404, "MEDIA_GONE");
    res.setHeader("Content-Type", "application/octet-stream");
    res.setHeader("Content-Length", String(info.size));
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    await pipeline(createReadStream(file), res);
  }),
);

router.use(requireAuth);
const perUser = (name: string, max: number) =>
  rateLimit({ maxRequests: max, windowMs: 60_000, keyFn: (req) => `${name}:${req.res?.locals.auth?.sub ?? req.ip}` });

router.post(
  "/create",
  perUser("media-create", 40),
  route("POST /media/create", async (req, res) => {
    const { sub: userId, deviceId } = res.locals.auth!;
    const { sizeBytes } = req.body as { sizeBytes?: unknown };
    if (typeof sizeBytes !== "number" || !Number.isInteger(sizeBytes) || sizeBytes < 25) throw new Refuse(400, "INVALID_SIZE");
    if (sizeBytes > MAX_MEDIA_BYTES) throw new Refuse(413, "FILE_TOO_LARGE");
    const m = await createMedia({ userId, deviceId, sizeBytes });
    res.json({ mediaId: m.id, upload: await mediaStore().uploadLink(m.id, m.path, base(req)) });
  }),
);
router.post(
  "/uploaded",
  route("POST /media/uploaded", async (req, res) => {
    const { mediaId } = req.body as { mediaId?: unknown };
    if (!isUuid(mediaId)) throw new Refuse(400, "INVALID_MEDIA_ID");
    const db = getDb();
    const [m] = await db
      .select()
      .from(mediaObjects)
      .where(and(eq(mediaObjects.id, mediaId), eq(mediaObjects.ownerDeviceId, res.locals.auth!.deviceId)))
      .limit(1);
    if (!m) throw new Refuse(404, "MEDIA_NOT_FOUND");
    if (!m.uploadedAt) {
      const size = await mediaStore().size(m.storagePath);
      if (size === null) throw new Refuse(409, "NOT_UPLOADED");
      if (size !== m.sizeBytes) {
        await removeMedia(m.id, m.storagePath);
        throw new Refuse(400, "SIZE_MISMATCH");
      }
      await db.update(mediaObjects).set({ uploadedAt: new Date() }).where(eq(mediaObjects.id, mediaId));
    }
    res.json({ ok: true });
  }),
);
router.post(
  "/fetch",
  perUser("media-fetch", 240),
  route("POST /media/fetch", async (req, res) => {
    const { sub: userId, deviceId } = res.locals.auth!;
    const { mediaId } = req.body as { mediaId?: unknown };
    if (!isUuid(mediaId)) throw new Refuse(400, "INVALID_MEDIA_ID");
    const db = getDb();
    const [m] = await db.select().from(mediaObjects).where(eq(mediaObjects.id, mediaId)).limit(1);
    let allowed = false;
    if (m?.uploadedAt && m.groupId) {
      const [member] = await db
        .select({ u: groupMembers.userId })
        .from(groupMembers)
        .where(and(eq(groupMembers.groupId, m.groupId), eq(groupMembers.userId, userId)))
        .limit(1);
      allowed = !!member;
    } else if (m?.uploadedAt) {
      const [grant] = await db
        .select({ d: mediaGrants.deviceId })
        .from(mediaGrants)
        .where(and(eq(mediaGrants.mediaId, mediaId), eq(mediaGrants.deviceId, deviceId)))
        .limit(1);
      allowed = !!grant;
    }
    // The same answer for "not yours" and "gone".
    if (!m || !allowed) throw new Refuse(404, "MEDIA_GONE");
    res.json(await mediaStore().downloadLink(m.id, m.storagePath, base(req)));
  }),
);
router.post(
  "/done",
  route("POST /media/done", async (req, res) => {
    const { mediaId } = req.body as { mediaId?: unknown };
    if (!isUuid(mediaId)) throw new Refuse(400, "INVALID_MEDIA_ID");
    await finishMedia(mediaId, res.locals.auth!.deviceId);
    res.json({ ok: true });
  }),
);

export default router;
