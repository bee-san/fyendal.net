/** True when the Accept-Encoding header allows a gzip response. */
export function acceptsGzip(value: string | undefined): boolean {
  let wildcard: number | null = null;
  for (const item of (value ?? "").split(",")) {
    const [rawCoding, ...parameters] = item.trim().split(";");
    const coding = rawCoding?.trim().toLowerCase();
    if (!coding) continue;
    let quality = 1;
    for (const parameter of parameters) {
      const match = /^\s*q\s*=\s*([0-9.]+)\s*$/i.exec(parameter);
      if (match) {
        const parsed = Number(match[1]);
        quality = Number.isFinite(parsed) && parsed >= 0 && parsed <= 1 ? parsed : 0;
      }
    }
    if (coding === "gzip") return quality > 0;
    if (coding === "*") wildcard = quality;
  }
  return (wildcard ?? 0) > 0;
}
