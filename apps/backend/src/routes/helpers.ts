/** Small helpers shared by the newer routes. */
import type { NextFunction, Request, RequestHandler, Response } from "express";

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID_RE.test(v);

/** 1..max different UUIDs, or null. */
export function uuidList(v: unknown, max: number, min = 1): string[] | null {
  if (!Array.isArray(v) || !v.every(isUuid)) return null;
  const ids = [...new Set(v.map((x) => x.toLowerCase()))];
  return ids.length >= min && ids.length <= max ? ids : null;
}

/** Even-length hex up to `maxBytes`, as bytes; null when it is not. */
export function hexBytes(v: unknown, maxBytes: number): Buffer | null {
  if (typeof v !== "string" || v.length === 0 || v.length > maxBytes * 2 || !/^([0-9a-f]{2})+$/i.test(v)) return null;
  return Buffer.from(v, "hex");
}

/** An error with an answer: `throw new Refuse(403, "ADMINS_ONLY")`. */
export class Refuse extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(code);
  }
}

/** Run a handler; Refuse becomes its answer, anything else a logged 500. */
export const route =
  (name: string, fn: (req: Request, res: Response) => Promise<void>): RequestHandler =>
  (req: Request, res: Response, _next: NextFunction) => {
    fn(req, res).catch((err: unknown) => {
      if (res.headersSent) return;
      if (err instanceof Refuse) {
        res.status(err.status).json({ error: err.code, ...err.extra });
        return;
      }
      const cause = (err as { cause?: unknown }).cause;
      console.error(`${name} error:`, cause instanceof Error ? cause.message : err instanceof Error ? err.message : "unknown");
      res.status(500).json({ error: "Internal server error" });
    });
  };
