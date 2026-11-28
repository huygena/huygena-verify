/**
 * Read Huygena's on-chain records on Robinhood Chain with plain JSON-RPC
 * `eth_call`. No wallet, no key, no SDK: any RPC endpoint works.
 *
 * Contracts (source verified on Sourcify, exact match):
 * - HuygenaCertificates: append-only replication certificates.
 * - HuygenaEscrow: USDG bounties per paper.
 */
import { keccak_256 } from "@noble/hashes/sha3.js";
import { toHex, utf8 } from "./hash";
import { VERDICTS, type Verdict } from "./schema";

export const ROBINHOOD_CHAIN = {
  id: 4663,
  name: "Robinhood Chain",
  rpc: "https://robinhood-rpc.publicnode.com",
  explorer: "https://robinhoodchain.blockscout.com",
  certificates: "0x04477B670F911C0eC0236634E7e58647D4662B53",
  escrow: "0xBfac5B4610489fAd1363D1813A9c610fa1559835",
  usdgDecimals: 6,
} as const;

export interface OnchainOptions {
  /** JSON-RPC endpoint. Default: the `HUYGENA_RPC_URL` env var if set, else a public Robinhood Chain RPC. */
  rpcUrl?: string;
  /** Override `fetch` (tests, custom agents). */
  fetch?: typeof fetch;
  /** Certificate registry address. Default: the deployed HuygenaCertificates. */
  certificates?: string;
  /** Escrow address. Default: the deployed HuygenaEscrow. */
  escrow?: string;
}

export interface OnchainCertificate {
  runId: string;
  paperId: string;
  bountyId: string;
  manifestHash: string;
  bundleHash: string;
  runAttestation: string;
  confirmAttestation: string;
  runner: string;
  confirmer: string;
  /** One verdict per claim, in manifest order. */
  verdicts: Verdict[];
  uri: string;
  /** ISO 8601, UTC. */
  publishedAt: string;
}

export type BountyStatus = "open" | "settled";

export interface OnchainBounty {
  id: string;
  paperId: string;
  creator: string;
  /** ISO 8601, UTC. A certificate must be published by then. */
  deadline: string;
  feeBps: number;
  confirmerShareBps: number;
  status: BountyStatus;
  /** USDG currently held for this bounty, as a decimal string. */
  total: string;
  runId: string | null;
  uri: string;
}

export class OnchainError extends Error {}

const SEL = {
  getCertificate: "0xf333fe08",
  count: "0x06661abd",
  getBounty: "0xee8c4bbf",
  nextBountyId: "0xfd14fad4",
} as const;

const HEX32 = /^0x[0-9a-fA-F]{64}$/;

/** keccak256 of UTF-8 text, 0x-prefixed. */
export function keccakText(text: string): string {
  return `0x${toHex(keccak_256(utf8(text)))}`;
}

/**
 * The bytes32 key the contracts use for a paper: keccak256 of the normalized
 * paper id, `<kind>:<id>` in lowercase, e.g. `doi:10.1038/s41586-021-03819-2`.
 * A 0x-prefixed 32-byte hex value is returned as is.
 */
export function paperKey(paper: string): string {
  const p = paper.trim();
  return HEX32.test(p) ? p.toLowerCase() : keccakText(p.toLowerCase());
}

/**
 * The bytes32 run id a certificate is stored under: the certificate's `run`
 * when it is already a 0x-prefixed 32-byte hex value, otherwise keccak256 of
 * its UTF-8 text.
 */
export function runKey(run: string): string {
  const r = run.trim();
  return HEX32.test(r) ? r.toLowerCase() : keccakText(r);
}

/** `sha256:<hex>` or bare hex to a 0x-prefixed bytes32. */
export function sha256ToBytes32(ref: string): string {
  return `0x${ref.replace(/^sha256:/, "").toLowerCase()}`;
}

/** Verdict codes on chain: 1 Replicated, 2 Partially replicated, 3 Failed, 4 Could not run. */
export const verdictCode = (v: Verdict): number => VERDICTS.indexOf(v) + 1;

function rpcUrl(o: OnchainOptions): string {
  const env = typeof process !== "undefined" ? process.env?.HUYGENA_RPC_URL : undefined;
  return o.rpcUrl ?? env ?? ROBINHOOD_CHAIN.rpc;
}

async function ethCall(o: OnchainOptions, to: string, data: string): Promise<string> {
  const f = o.fetch ?? fetch;
  let res: Response;
  try {
    res = await f(rpcUrl(o), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to, data }, "latest"] }),
    });
  } catch (err) {
    throw new OnchainError(`could not reach the RPC: ${(err as Error).message}`);
  }
  if (!res.ok) throw new OnchainError(`RPC answered HTTP ${res.status}`);
  const body = (await res.json()) as { result?: string; error?: { message?: string } };
  if (body.error || typeof body.result !== "string") throw new OnchainError(`RPC error: ${body.error?.message ?? "no result"}`);
  return body.result;
}

/** ABI word reader over a 0x hex return value. */
class Words {
  private readonly hex: string;
  constructor(data: string) {
    this.hex = data.startsWith("0x") ? data.slice(2) : data;
  }
  word(byteOffset: number): string {
    const w = this.hex.slice(byteOffset * 2, byteOffset * 2 + 64);
    if (w.length !== 64) throw new OnchainError("unexpected return data from the contract");
    return w;
  }
  b32(o: number): string {
    return `0x${this.word(o)}`;
  }
  uint(o: number): bigint {
    return BigInt(`0x${this.word(o)}`);
  }
  addr(o: number): string {
    return `0x${this.word(o).slice(24)}`;
  }
  bytes(o: number): string {
    const len = Number(this.uint(o));
    return this.hex.slice((o + 32) * 2, (o + 32 + len) * 2);
  }
  string(o: number): string {
    const hex = this.bytes(o);
    const arr = new Uint8Array(hex.length / 2);
    for (let i = 0; i < arr.length; i++) arr[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    return new TextDecoder().decode(arr);
  }
}

const iso = (seconds: bigint) => new Date(Number(seconds) * 1000).toISOString();

function formatUnits(v: bigint, decimals: number): string {
  const s = v.toString().padStart(decimals + 1, "0");
  const whole = s.slice(0, -decimals);
  const frac = s.slice(-decimals).replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole;
}

/** Decodes the return data of `getCertificate(bytes32)`. Null when no certificate has that run id. */
export function decodeCertificate(data: string): OnchainCertificate | null {
  const w = new Words(data);
  const publishedAt = w.uint(32);
  if (publishedAt === 0n) return null;
  const t = Number(w.uint(0));
  const verdictHex = w.bytes(t + Number(w.uint(t + 9 * 32)));
  const verdicts: Verdict[] = [];
  for (let i = 0; i < verdictHex.length; i += 2) {
    const code = parseInt(verdictHex.slice(i, i + 2), 16);
    const v = VERDICTS[code - 1];
    if (!v) throw new OnchainError(`unknown verdict code ${code} on chain`);
    verdicts.push(v);
  }
  return {
    runId: w.b32(t),
    paperId: w.b32(t + 32),
    bountyId: w.uint(t + 64).toString(),
    manifestHash: w.b32(t + 96),
    bundleHash: w.b32(t + 128),
    runAttestation: w.b32(t + 160),
    confirmAttestation: w.b32(t + 192),
    runner: w.addr(t + 224),
    confirmer: w.addr(t + 256),
    verdicts,
    uri: w.string(t + Number(w.uint(t + 10 * 32))),
    publishedAt: iso(publishedAt),
  };
}

/** Decodes the return data of `getBounty(uint256)`. Null for an id that was never created. */
export function decodeBounty(id: bigint | number | string, data: string): OnchainBounty | null {
  const w = new Words(data);
  const t = Number(w.uint(0));
  const status = Number(w.uint(t + 160));
  if (status === 0) return null;
  const runId = w.b32(t + 224);
  return {
    id: BigInt(id).toString(),
    paperId: w.b32(t),
    creator: w.addr(t + 32),
    deadline: iso(w.uint(t + 64)),
    feeBps: Number(w.uint(t + 96)),
    confirmerShareBps: Number(w.uint(t + 128)),
    status: status === 2 ? "settled" : "open",
    total: formatUnits(w.uint(t + 192), ROBINHOOD_CHAIN.usdgDecimals),
    runId: /^0x0+$/.test(runId) ? null : runId,
    uri: w.string(t + Number(w.uint(t + 256))),
  };
}

/** Reads one certificate from HuygenaCertificates. `run` is the bytes32 run id or the certificate's `run` text. */
export async function readCertificate(run: string, o: OnchainOptions = {}): Promise<OnchainCertificate | null> {
  const data = await ethCall(o, o.certificates ?? ROBINHOOD_CHAIN.certificates, `${SEL.getCertificate}${runKey(run).slice(2)}`);
  return decodeCertificate(data);
}

/** Number of certificates in the registry. */
export async function certificateCount(o: OnchainOptions = {}): Promise<number> {
  return Number(BigInt(await ethCall(o, o.certificates ?? ROBINHOOD_CHAIN.certificates, SEL.count)));
}

/** Reads one bounty from HuygenaEscrow. */
export async function readBounty(id: bigint | number | string, o: OnchainOptions = {}): Promise<OnchainBounty | null> {
  const n = BigInt(id);
  if (n < 1n) return null;
  const data = await ethCall(o, o.escrow ?? ROBINHOOD_CHAIN.escrow, `${SEL.getBounty}${n.toString(16).padStart(64, "0")}`);
  return decodeBounty(n, data);
}

/** Lists bounties, newest first. `paper` filters by paper id (`doi:…`, `arxiv:…` or the bytes32 key). */
export async function listBounties(o: OnchainOptions & { limit?: number; paper?: string } = {}): Promise<{ count: number; bounties: OnchainBounty[] }> {
  const next = BigInt(await ethCall(o, o.escrow ?? ROBINHOOD_CHAIN.escrow, SEL.nextBountyId));
  const count = Number(next - 1n);
  const limit = o.limit ?? 50;
  const ids: bigint[] = [];
  for (let i = next - 1n; i >= 1n && ids.length < limit; i--) ids.push(i);
  const all = (await Promise.all(ids.map((i) => readBounty(i, o)))).filter((b): b is OnchainBounty => b !== null);
  const key = o.paper ? paperKey(o.paper) : null;
  return { count, bounties: key ? all.filter((b) => b.paperId === key) : all };
}
