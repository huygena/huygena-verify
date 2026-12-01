import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { manifestHash, rerunKit, shellQuote } from "../src/core";

const example = readFileSync(new URL("../examples/manifest.yaml", import.meta.url), "utf8");

describe("rerunKit", () => {
  it("builds a kit pinned to the manifest's commit, digest and data hashes", async () => {
    const kit = await rerunKit(example);
    expect(kit.ok).toBe(true);
    expect(kit.manifestHash).toBe(await manifestHash(example));
    expect(kit.files.map((f) => f.path)).toEqual(["rerun.sh", "manifest.yaml", "results.template.json", "README.md"]);
    const sh = kit.files[0]!;
    expect(sh.executable).toBe(true);
    expect(sh.content).toContain("checkout -q 363f38da5807127e85f8885bc0172d9cf35b032c");
    expect(sh.content).toContain("IMAGE='ghcr.io/huygena/example-replication@sha256:43fb0c9713dc0caaa2fa6ce25ba0050ceece228b8814fc3204b8f2445e062306'");
    expect(sh.content).toContain("check 'code/data/cohort_sample.csv' 'sha256:a77ad146be475177233234034ad9c26a09f1a2f0e90582543c935561bb26a6d0'");
    expect(sh.content).toContain("-e HUYGENA_SEEDS='0,1,2'");
    expect(sh.content).toContain("'python' 'reproduce.py' '--all'");
  });

  it("copies the manifest byte for byte, so its hash stays the same", async () => {
    const kit = await rerunKit(example);
    expect(kit.files[1]!.content).toBe(example);
  });

  it("writes a results template with every claim id", async () => {
    const kit = await rerunKit(example);
    const t = JSON.parse(kit.files[2]!.content);
    expect(t.spec).toBe("results.v0");
    expect(t.manifest).toBe(kit.manifestHash);
    expect(Object.keys(t.claims)).toHaveLength(6);
    expect(Object.values(t.claims).every((v) => v === null)).toBe(true);
  });

  it("refuses a manifest with lint errors", async () => {
    const bad = example.replace(/container: ".*"/, 'container: "python:3.11-slim"');
    const kit = await rerunKit(bad);
    expect(kit.ok).toBe(false);
    expect(kit.files).toEqual([]);
    expect(kit.findings.some((f) => f.code === "container-not-pinned")).toBe(true);
  });

  it("refuses a manifest that does not parse", async () => {
    const kit = await rerunKit("claims: [");
    expect(kit.ok).toBe(false);
    expect(kit.manifestHash).toBeNull();
  });

  it("downloads a dataset that has a url and never writes outside the kit", async () => {
    const m = example.replace(
      "    - path: data/cohort_sample.csv\n",
      "    - path: ../../etc/x\n      url: https://example.org/d.csv\n",
    );
    const kit = await rerunKit(m);
    const sh = kit.files[0]!.content;
    expect(sh).toContain("curl -fsSL 'https://example.org/d.csv' -o 'data/a77ad146be47'");
    expect(sh).not.toContain("../");
  });
});

describe("rerunKit with a hostile manifest", () => {
  it("keeps every value from the manifest inside single quotes", async () => {
    const m = example
      .replace("github.com/huygena/example-replication@", "github.com/huygena/$(id)@")
      .replace('title: "A two-marker risk score for 3-year outcomes (example)"', 'title: "x\\nrm -rf ~"');
    const kit = await rerunKit(m);
    expect(kit.ok).toBe(true);
    const sh = kit.files[0]!.content;
    expect(sh).toContain("echo '1/5 code: github.com/huygena/$(id) @ ");
    expect(sh).toContain("remote add origin 'https://github.com/huygena/$(id)'");
    expect(sh.split("\n").filter((l) => l.includes("$(id)")).every((l) => /'[^']*\$\(id\)[^']*'/.test(l))).toBe(true);
    expect(sh).not.toMatch(/^rm -rf/m);
  });
});

describe("shellQuote", () => {
  it("quotes single quotes safely", () => {
    expect(shellQuote("it's")).toBe(`'it'\\''s'`);
    expect(shellQuote("$(rm -rf /)")).toBe("'$(rm -rf /)'");
  });
});
