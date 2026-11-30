import { createHash } from "node:crypto";

export function releaseEnvironment(args) {
  const index = args.indexOf("--env");
  if (index < 0) return "";
  if (args[index + 1] !== "staging")
    throw new Error("The named release environment must be staging.");
  return "staging";
}

/** @param {Record<string, string | undefined>} env */
export function releaseTarget(base, environment, env = process.env) {
  if (!environment) return base;
  if (environment !== "staging" || !base.env?.staging)
    throw new Error("Unknown named release environment.");
  const url = env.RIWAY_STAGING_SUPABASE_URL;
  const key = env.RIWAY_STAGING_SUPABASE_PUBLISHABLE_KEY;
  if (
    !/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(url ?? "") ||
    url === base.vars.NEXT_PUBLIC_SUPABASE_URL ||
    url === env.NEXT_PUBLIC_SUPABASE_URL ||
    !/^sb_publishable_[A-Za-z0-9_-]{16,}$/.test(key ?? "") ||
    key === base.vars.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  )
    throw new Error(
      "Set the isolated staging project's URL and publishable key. Shared or missing values are refused.",
    );

  const staging = { ...base, ...base.env.staging, env: undefined };
  const vars = {
    ...staging.vars,
    NEXT_PUBLIC_SUPABASE_URL: url,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: key,
  };
  if (
    vars.XENDIT_MODE !== "test" ||
    vars.STRIPE_MODE !== "test" ||
    vars.XENDIT_LIVE_APPROVED !== "false" ||
    vars.STRIPE_LIVE_APPROVED !== "false" ||
    vars.SEARCH_INDEXING !== "disabled" ||
    vars.NEXT_PUBLIC_SITE_URL !== "https://riway-platform-staging.pages.dev" ||
    vars.SITE_URL !== vars.NEXT_PUBLIC_SITE_URL
  )
    throw new Error(
      "Staging requires test payments, search exclusion, and its own public address.",
    );
  return { ...staging, vars };
}

export function releaseTargetManifest(target) {
  return {
    schema: 1,
    worker: target.name,
    site: target.vars.NEXT_PUBLIC_SITE_URL,
    database: target.vars.NEXT_PUBLIC_SUPABASE_URL,
    publicKeyDigest: createHash("sha256")
      .update(target.vars.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY)
      .digest("hex"),
  };
}

export function validateReleaseTargetManifest(received, expected) {
  if (
    !received ||
    Object.entries(expected).some(([key, value]) => received[key] !== value)
  )
    throw new Error(
      "The worker bundle was built for a different site or database. Rebuild the staging artifact.",
    );
}
