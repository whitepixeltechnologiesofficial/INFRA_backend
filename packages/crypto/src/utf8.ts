/** UTF-8 bytes -> text without TextDecoder (missing on some React Native runtimes). Throws on invalid bytes. */
export function utf8DecodeBytes(bytes: Uint8Array): string {
  const chunks: string[] = [];
  let units: number[] = [];
  const bad = (): never => {
    throw new Error("Invalid UTF-8");
  };
  let i = 0;
  while (i < bytes.length) {
    const b0 = bytes[i]!;
    const more = b0 < 0x80 ? 0 : (b0 & 0xe0) === 0xc0 ? 1 : (b0 & 0xf0) === 0xe0 ? 2 : (b0 & 0xf8) === 0xf0 ? 3 : bad();
    let cp = more === 0 ? b0 : b0 & (0x3f >> more);
    for (let k = 1; k <= more; k++) {
      const b = bytes[i + k];
      if (b === undefined || (b & 0xc0) !== 0x80) return bad();
      cp = (cp << 6) | (b & 0x3f);
    }
    if ((more === 1 && cp < 0x80) || (more === 2 && cp < 0x800) || (more === 3 && cp < 0x10000)) bad();
    if (cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) bad();
    if (cp >= 0x10000) {
      cp -= 0x10000;
      units.push(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
    } else {
      units.push(cp);
    }
    i += more + 1;
    if (units.length > 4096) {
      chunks.push(String.fromCharCode(...units));
      units = [];
    }
  }
  chunks.push(String.fromCharCode(...units));
  return chunks.join("");
}
