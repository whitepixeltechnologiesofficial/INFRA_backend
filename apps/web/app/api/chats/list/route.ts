// S4-B5 — Web chat list
import { NextRequest, NextResponse } from "next/server";
import { API_BASE } from "../../../lib/config";

export async function POST(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  if (!authHeader) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const res = await fetch(`${API_BASE}/chats/list`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: authHeader,
    },
    body: "{}",
  });

  const data = await res.json();
  return NextResponse.json(data, { status: res.status });
}