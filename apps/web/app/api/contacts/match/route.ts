// S4-B5 — Match contacts from phone's synced hashes
import { NextRequest, NextResponse } from "next/server";
import { API_BASE } from "../../../lib/config";

export async function POST(req: NextRequest) {
  const body = await req.json();
  const { contactHashes } = body as { contactHashes?: string[] };
  const authHeader = req.headers.get("authorization");

  if (!Array.isArray(contactHashes) || contactHashes.length === 0) {
    return NextResponse.json({ error: "contactHashes array required" }, { status: 400 });
  }

  if (!authHeader) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const res = await fetch(`${API_BASE}/contacts/match`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: authHeader,
    },
    body: JSON.stringify({ contactHashes }),
  });

  const data = await res.json();
  return NextResponse.json(data, { status: res.status });
}