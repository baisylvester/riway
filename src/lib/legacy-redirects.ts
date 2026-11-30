export type LegacyRedirect = { source: string; destination: string };

// Public paths observed on the RIWAY company site and its older web archive.
// Review the destination copy, especially the legal pages, before activation.
export const legacyRedirects: LegacyRedirect[] = [
  {
    source: "/golden-deer-award",
    destination: "/about#about-golden-deer-award",
  },
  { source: "/riway-foundation", destination: "/about#about-foundation" },
  { source: "/babypegasus", destination: "/about#about-baby-pegasus" },
  { source: "/contact", destination: "/support" },
  { source: "/terms-of-use", destination: "/legal/terms" },
  { source: "/privacy-policy", destination: "/legal/privacy" },
  {
    source: "/about-us/baby-pegasus",
    destination: "/about#about-baby-pegasus",
  },
  { source: "/event", destination: "/events" },
];

const reserved = [
  "/api",
  "/_next",
  "/admin",
  "/account",
  "/auth",
  "/checkout",
  "/operations",
  "/distributor",
  "/d",
  "/fixture",
];
const normalized = (path: string) =>
  path.toLowerCase().replace(/\/+$/, "") || "/";
const targetPath = (destination: string) =>
  normalized(destination.split(/[?#]/, 1)[0]);
const reservedPath = (path: string) =>
  reserved.some((root) => path === root || path.startsWith(root + "/"));
const hasDotSegment = (path: string) =>
  path.split("/").some((segment) => segment === "." || segment === "..");

export function validateLegacyRedirects(entries: LegacyRedirect[]) {
  const errors: string[] = [];
  const sources = new Set<string>();
  const targets = new Set(
    entries.map((entry) => targetPath(entry.destination)),
  );
  for (const { source, destination } of entries) {
    const key = normalized(source);
    const target = targetPath(destination);
    if (
      !/^\/(?!\/)[A-Za-z0-9._~/-]{1,300}$/.test(source) ||
      source.includes("//") ||
      hasDotSegment(source)
    )
      errors.push(`Invalid source path: ${source}`);
    if (
      !/^\/(?!\/)[A-Za-z0-9._~/-]{0,300}(?:\?[A-Za-z0-9=&_-]{1,200})?(?:#[A-Za-z][A-Za-z0-9_-]{0,120})?$/.test(
        destination,
      ) ||
      destination.split(/[?#]/, 1)[0].includes("//") ||
      hasDotSegment(target)
    )
      errors.push(`Destination must be a same-site path: ${destination}`);
    if (reservedPath(key) || reservedPath(target))
      errors.push(`Redirect overlaps an application route: ${source}`);
    if (sources.has(key)) errors.push(`Duplicate source: ${source}`);
    sources.add(key);
    if (target === key) errors.push(`Redirect loop: ${source}`);
    else if (targets.has(key)) errors.push(`Redirect chain through ${source}`);
  }
  return errors;
}

export function approvedLegacyRedirects(
  env: Record<string, string | undefined> = process.env,
) {
  return (env.LEGACY_REDIRECTS_APPROVAL_REFERENCE?.trim().length ?? 0) >= 5
    ? legacyRedirects
    : [];
}

export function nextRedirects(
  entries: LegacyRedirect[] = approvedLegacyRedirects(),
) {
  const errors = validateLegacyRedirects(entries);
  if (errors.length)
    throw new Error(`Invalid legacy redirects: ${errors.join("; ")}`);
  return entries.map(({ source, destination }) => ({
    source,
    destination,
    permanent: true,
  }));
}
