// S4-B8 — Admin Dashboard: hidden route inside the Web app (TAD §15.3).
// Not linked from anywhere. Being hidden is NOT the protection: every API
// call needs a dashboard admin token (aud "dashboard"), checked by the backend.
import type { Metadata } from "next";
import type { JSX } from "react";
import { AdminConsole } from "./admin-console";

export const metadata: Metadata = {
  title: "Sealine Admin",
  robots: { index: false, follow: false },
};

export default function ConsolePage(): JSX.Element {
  return <AdminConsole />;
}
