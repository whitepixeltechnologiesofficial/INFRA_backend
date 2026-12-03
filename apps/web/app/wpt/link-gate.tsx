"use client";

// S4-B2 — The screen a browser sees before it is linked to a phone.
// Layout only: S4-B3 fills in the real QR code and the linking connection.
import type { JSX } from "react";
import { Seal } from "./seal";
import { Icon } from "./icons";

export function LinkGate(): JSX.Element {
  return (
    <main className="linking" aria-labelledby="link-title">
      <div className="linking-inner">
        <div className="linking-mark">
          <Seal />
        </div>
        <h1 id="link-title" className="linking-title">
          Use Sealine on this computer
        </h1>
        <p className="linking-sub">Link this browser from your phone.</p>
        <div className="linking-steps">
          <div className="linking-step">
            <Icon name="phone" size={18} />
            Open Sealine on your phone
          </div>
          <div className="linking-step">
            <Icon name="settings" size={18} />
            Go to Settings › Linked devices
          </div>
          <div className="linking-step">
            <Icon name="qr" size={18} />
            Scan the QR code shown here
          </div>
        </div>
        <div className="linking-step is-pending" data-testid="qr-placeholder">
          QR code appears here (S4-B3)
        </div>
      </div>
    </main>
  );
}
