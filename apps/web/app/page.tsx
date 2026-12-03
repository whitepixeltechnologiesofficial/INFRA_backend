// S4-B2 — Home page. Shows the "link your phone" screen.
// S4-B3 replaces the QR placeholder with the real QR from the backend.
import type { JSX } from "react";
import { LinkGate } from "./wpt/link-gate";

export default function HomePage(): JSX.Element {
  return <LinkGate />;
}
