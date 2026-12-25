// Admin dashboard: a route that is not linked from anywhere (TAD 15.3).
// Not linked from anywhere. Being hidden is NOT the protection: every API
// call needs a dashboard admin token (aud "dashboard"), checked by the backend.
import type { Metadata } from "next";
import type { JSX } from "react";
import { AdminConsole } from "./admin-console";

export const metadata: Metadata = {
  title: "Admin",
  robots: { index: false, follow: false },
};

export default function ConsolePage(): JSX.Element {
  return <AdminConsole />;
}
