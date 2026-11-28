import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { decodeBounty, decodeCertificate, keccakText, listBounties, paperKey, readCertificate, runKey, verdictCode, verifyCertificate } from "../src/index";

const fixture = (p: string) => readFileSync(new URL(`./fixtures/${p}`, import.meta.url), "utf8").trim();
const certHex = fixture("onchain-certificate.hex");
const bountyHex = fixture("onchain-bounty.hex");
const exampleCert = () => JSON.parse(readFileSync(new URL("../examples/certificate.json", import.meta.url), "utf8"));
const ZERO = `0x${"0".repeat(128)}`;

/** A fake JSON-RPC endpoint that answers eth_call by selector. */
function rpc(answers: Record<string, string | ((data: string) => string)>): typeof fetch {
  return (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    const data: string = body.params[0].data;
    const a = answers[data.slice(0, 10)];
    const result = typeof a === "function" ? a(data) : (a ?? ZERO);
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }), { status: 200 });
  }) as typeof fetch;
}

describe("keys", () => {
  it("hashes paper ids the way the dapp and the contracts do", () => {
    expect(paperKey("doi:10.5555/huygena.example.0001")).toBe("0x6b48b92dd82d6f5c0369f746ac6ca9577685a6e4da6d2eb6ab735c53d0612e75");
    expect(paperKey("DOI:10.5555/HUYGENA.EXAMPLE.0001")).toBe(paperKey("doi:10.5555/huygena.example.0001"));
    expect(keccakText("")).toBe("0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470");
  });
  it("keeps a bytes32 run id and hashes a text one", () => {
    expect(runKey("run_example_0001")).toBe("0xd7dd4f084e900e899a3933dddec7d552b0c3fe8126f832c682cdec3882bd826f");
    expect(runKey(`0x${"AB".repeat(32)}`)).toBe(`0x${"ab".repeat(32)}`);
  });
  it("maps verdicts to the contract codes", () => {
    expect(["Replicated", "Partially replicated", "Failed", "Could not run"].map((v) => verdictCode(v as never))).toEqual([1, 2, 3, 4]);
  });
});

describe("decode", () => {
  it("decodes getCertificate", () => {
    const c = decodeCertificate(certHex)!;
    expect(c.runId).toBe(runKey("run_example_0001"));
    expect(c.bountyId).toBe("7");
    expect(c.runner).toBe("0x00000000000000000000000000000000000000a1");
    expect(c.verdicts).toEqual(["Replicated", "Replicated", "Partially replicated", "Failed", "Could not run"]);
    expect(c.uri).toBe("https://example.org/evidence.tar");
    expect(c.publishedAt).toBe(new Date(1764000000 * 1000).toISOString());
  });
  it("returns null for an unknown run id", () => {
    expect(decodeCertificate(`0x${"0".repeat(62)}40${"0".repeat(64)}${"0".repeat(64 * 13)}`)).toBeNull();
  });
  it("decodes getBounty", () => {
    const b = decodeBounty(3, bountyHex)!;
    expect(b).toMatchObject({ id: "3", status: "open", total: "25.5", feeBps: 0, confirmerShareBps: 5000, runId: null });
    expect(b.uri).toBe("https://dapp.huygena.xyz/api/manifest/abc");
  });
});

describe("read", () => {
  it("reads a certificate over JSON-RPC", async () => {
    const seen: string[] = [];
    const f = rpc({ "0xf333fe08": (d) => (seen.push(d), certHex) });
    const c = await readCertificate("run_example_0001", { fetch: f, rpcUrl: "http://rpc.test" });
    expect(c?.bountyId).toBe("7");
    expect(seen[0]).toBe(`0xf333fe08${runKey("run_example_0001").slice(2)}`);
  });
  it("lists bounties newest first and filters by paper", async () => {
    const f = rpc({ "0xfd14fad4": `0x${(3).toString(16).padStart(64, "0")}`, "0xee8c4bbf": bountyHex });
    const all = await listBounties({ fetch: f, rpcUrl: "http://rpc.test" });
    expect(all.count).toBe(2);
    expect(all.bounties.map((b) => b.id)).toEqual(["2", "1"]);
    const none = await listBounties({ fetch: f, rpcUrl: "http://rpc.test", paper: "doi:10.1/other" });
    expect(none.bounties).toEqual([]);
  });
  it("reports RPC errors", async () => {
    const f = (async () => new Response("{}", { status: 503 })) as unknown as typeof fetch;
    await expect(readCertificate("run_example_0001", { fetch: f, rpcUrl: "http://rpc.test" })).rejects.toThrow(/HTTP 503/);
  });
});

describe("verifyCertificate onchain", () => {
  const settled = () => {
    const c = exampleCert();
    c.claims = c.claims.filter((x: { verdict: string | null }) => x.verdict !== null);
    return c;
  };
  it("passes when the record matches", async () => {
    const r = await verifyCertificate(settled(), { onchain: { fetch: rpc({ "0xf333fe08": certHex }), rpcUrl: "http://rpc.test" } });
    const ch = r.checks.find((c) => c.id === "onchain-record")!;
    expect(ch.status).toBe("pass");
    expect(ch.detail).toMatch(/5 verdicts match/);
  });
  it("names every field that differs", async () => {
    const c = settled();
    c.claims[3].verdict = "Replicated";
    c.manifest = `sha256:${"0".repeat(64)}`;
    const r = await verifyCertificate(c, { onchain: { fetch: rpc({ "0xf333fe08": certHex }), rpcUrl: "http://rpc.test" } });
    const ch = r.checks.find((x) => x.id === "onchain-record")!;
    expect(ch.status).toBe("fail");
    expect(ch.detail).toMatch(/manifest hash/);
    expect(ch.detail).toMatch(/table_3.hazard_ratio is Failed on chain/);
  });
  it("fails when the run is not in the registry", async () => {
    const r = await verifyCertificate(settled(), { onchain: { fetch: rpc({}), rpcUrl: "http://rpc.test" } });
    expect(r.checks.find((x) => x.id === "onchain-record")?.detail).toMatch(/no certificate with run id/);
    expect(r.ok).toBe(false);
  });
});
