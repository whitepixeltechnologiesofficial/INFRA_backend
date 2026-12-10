#!/usr/bin/env node

const os = require("os");
const fs = require("fs");
const path = require("path");

const port = process.env.EXPO_PUBLIC_BACKEND_PORT || "4000";
const candidates = [];

for (const addresses of Object.values(os.networkInterfaces())) {
  for (const address of addresses || []) {
    if (address.family !== "IPv4" || address.internal) continue;
    if (address.address.startsWith("169.254.")) continue;
    if (address.address.startsWith("100.")) continue;
    candidates.push(address.address);
  }
}

const isPrivateLan = (ip) =>
  ip.startsWith("192.168.") ||
  ip.startsWith("10.") ||
  /^172\.(1[6-9]|2\d|3[01])\./.test(ip);

const ip = candidates.find(isPrivateLan) || candidates[0];

if (!ip) {
  console.error("No LAN IPv4 address found");
  process.exit(1);
}

const envPath = path.join(__dirname, "..", ".env");
const key = "EXPO_PUBLIC_BACKEND_URL";
const existing = fs.existsSync(envPath) ? fs.readFileSync(envPath, "utf8") : "";
const lines = existing.split(/\r?\n/).filter((line) => line && !line.startsWith(`${key}=`));
const value = `http://${ip}:${port}`;

fs.writeFileSync(envPath, [`${key}=${value}`, ...lines].join("\n") + "\n");
console.log(`${key}=${value}`);
