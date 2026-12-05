// S4-B3 — Where the backend is. Set NEXT_PUBLIC_BACKEND_URL in
// apps/web/.env.local.
export const BACKEND_URL = (
  process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:4000"
).replace(/\/+$/, "");

/** REST base, e.g. http://localhost:4000/api/v1 */
export const API_BASE = `${BACKEND_URL}/api/v1`;

/** socket.io path on the backend (packages/shared SOCKET_NAMESPACE). */
export const SOCKET_PATH = "/realtime";
