import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { parse } from "jsonc-parser";
import {
  releaseEnvironment,
  releaseTarget,
  releaseTargetManifest,
  validateReleaseTargetManifest,
} from "../../scripts/cloudflare-release-target.mjs";

const base = parse(
  readFileSync(new URL("../../wrangler.jsonc", import.meta.url), "utf8"),
);
const fixture = {
  RIWAY_STAGING_SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co",
  RIWAY_STAGING_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_sandboxfixture012345",
};

describe("isolated staging artifacts", () => {
  it("uses a distinct test-only target and binds its manifest to the exact database", () => {
    expect(releaseEnvironment(["bundle", "--env", "staging"])).toBe("staging");
    expect(releaseTarget(base, "")).toBe(base);
    const staged = releaseTarget(base, "staging", fixture);
    expect(staged.vars.NEXT_PUBLIC_SUPABASE_URL).toBe(
      fixture.RIWAY_STAGING_SUPABASE_URL,
    );
    expect(staged.vars.STRIPE_MODE).toBe("test");
    expect(staged.vars.XENDIT_MODE).toBe("test");
    const manifest = releaseTargetManifest(staged);
    expect(JSON.stringify(manifest)).not.toContain(
      fixture.RIWAY_STAGING_SUPABASE_PUBLISHABLE_KEY,
    );
    expect(() =>
      validateReleaseTargetManifest(manifest, releaseTargetManifest(staged)),
    ).not.toThrow();
    expect(() =>
      validateReleaseTargetManifest(releaseTargetManifest(base), manifest),
    ).toThrow("different site or database");
    expect(() => validateReleaseTargetManifest(null, manifest)).toThrow(
      "different site or database",
    );
  });

  it("rejects shared or incomplete settings before contacting a provider", () => {
    expect(() => releaseEnvironment(["--env"])).toThrow("must be staging");
    expect(() => releaseTarget(base, "staging", {})).toThrow(
      "isolated staging",
    );
    expect(() =>
      releaseTarget(base, "staging", {
        ...fixture,
        RIWAY_STAGING_SUPABASE_URL: base.vars.NEXT_PUBLIC_SUPABASE_URL,
      }),
    ).toThrow("isolated staging");
    expect(() =>
      releaseTarget(base, "staging", {
        ...fixture,
        RIWAY_STAGING_SUPABASE_URL:
          "https://abcdefghijklmnopqrst.supabase.co/api",
      }),
    ).toThrow("isolated staging");
    const unsafe = structuredClone(base);
    unsafe.env.staging.vars.STRIPE_MODE = "live";
    expect(() => releaseTarget(unsafe, "staging", fixture)).toThrow(
      "test payments",
    );
  });
});
