export function cleanName(raw) {
  const cleaned = String(raw ?? "")
    .replace(/[^a-zA-Z0-9 '\-]/g, "")
    .trim()
    .replace(/\s+/g, " ")
    .slice(0, 14);
  return cleaned || "ROOKIE";
}
