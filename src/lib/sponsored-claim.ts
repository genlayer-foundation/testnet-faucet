import { randomBytes, randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { encodeFunctionData, formatEther, parseEther, type Address, type Hex } from "viem";
import { getRedis } from "./redis";
import { getAccount, getClients } from "./faucet";
import { claimAbi, claimContract } from "./claim-contract";
import { getGenlayerChain } from "./chain";
import { sponsorJournalKey, journalFunding, reconcileFunding } from "./sponsor-transaction";
import { dailyAdmissionLua, getDailyCapLimit, recordRejection, secondsUntilUtcMidnight } from "./stats";

interface Reservation {
  id: Hex;
  amount: string;
  deadline: number;
}

const week = 7 * 86400;
function reservationKey(address: Address, github: string) {
  return `claim:reservation:${claimContract}:${github}:${address}`;
}

export function existingReservation(address: Address, github: string) {
  return getRedis().get<Reservation>(reservationKey(address, github));
}

// Recheck every quota and allocate the retryable reservation in one Redis operation.
// Legacy cooldowns use the same keys. Seed today's admissions from legacy claims.
const admit = `
local existing = redis.call('GET', KEYS[1])
if existing then return existing end
if redis.call('EXISTS', KEYS[7], KEYS[8]) > 0 then return 'locked' end
if redis.call('EXISTS', KEYS[2]) > 0 then return 'addr' end
if redis.call('EXISTS', KEYS[3]) > 0 then return 'gh' end
if tonumber(redis.call('GET', KEYS[4]) or 0) >= 5 then return 'ip' end
local admissions, historical, limit = KEYS[5], KEYS[6], ARGV[3]
${dailyAdmissionLua}
redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[2])
redis.call('SET', KEYS[2], '1', 'EX', ARGV[2])
redis.call('SET', KEYS[3], '1', 'EX', ARGV[2])
if redis.call('INCR', KEYS[4]) == 1 then redis.call('EXPIRE', KEYS[4], 86400) end
return ARGV[1]`;

export async function prepareSponsoredClaim(address: Address, github: string, ip: string, prior?: Reservation) {
  if (!claimContract) throw new Error("Missing claim contract");
  const redis = getRedis();
  const chain = getGenlayerChain();
  const { publicClient, walletClient } = getClients();
  const account = getAccount();
  const vault = { address: claimContract, abi: claimAbi } as const;

  const [sponsor, rpcChain] = await Promise.all([
    publicClient.readContract({ ...vault, functionName: "sponsor" }),
    publicClient.getChainId(),
  ]);
  if (sponsor.toLowerCase() !== account.address.toLowerCase() || rpcChain !== chain.id) {
    throw new Error("Claim contract configuration mismatch");
  }

  const pending = () => NextResponse.json({ success: false, pending: true }, { status: 202 });
  const quote = async (r: Reservation) => {
    const reward = BigInt(r.amount);
    const balance = await publicClient.getBalance({ address });
    const value = reward + (balance < parseEther("1") ? parseEther("1") : BigInt(0));
    const data = encodeFunctionData({ abi: claimAbi, functionName: "reserve",
      args: [r.id, address, reward, BigInt(r.deadline)] });
    const [available, fees] = await Promise.all([
      publicClient.getBalance({ address: account.address, blockTag: "pending" }),
      publicClient.estimateFeesPerGas(),
    ]);
    if (available < value) return null;
    // Estimate execution independently of the sender balance; check the full
    // maximum upfront cost below before consuming admission.
    const estimate = await publicClient.estimateGas({ account, to: claimContract, data, value,
      stateOverride: [{ address: account.address, balance: (BigInt(1) << BigInt(256)) - BigInt(1) }] });
    const gas = estimate + (estimate + BigInt(4)) / BigInt(5);
    if (available < value + gas * fees.maxFeePerGas) return null;
    return { to: claimContract, data, value, gas, ...fees };
  };
  async function refill() {
    await recordRejection("faucet_empty");
    return NextResponse.json({ success: false, error: "The faucet needs a refill. Try again later." }, { status: 503 });
  }

  let reservation = prior;
  if (!reservation) {
    const now = new Date();
    const day = now.toISOString().slice(0, 10);
    const amount = parseEther(process.env.CLAIM_AMOUNT || "100");
    if (amount <= BigInt(0)) throw new Error("Invalid claim amount");
    const proposed: Reservation = {
      id: `0x${randomBytes(32).toString("hex")}`,
      amount: amount.toString(),
      deadline: Math.floor(now.getTime() / 1000) + week,
    };
    if (!await quote(proposed)) return refill();
    const result = await redis.eval<unknown[], Reservation | string>(admit, [
      reservationKey(address, github), `faucet:addr:${address}`, `faucet:gh:${github}`,
      `faucet:ip:${ip}`, `claim:admissions:${day}`, `stats:daily:${day}`,
      `lock:${address}`, `lock:gh:${github}`,
    ], [JSON.stringify(proposed), week, getDailyCapLimit()]);
    if (result === "locked") {
      await recordRejection("lock_conflict");
      return NextResponse.json({ success: false, error: "A claim is already in progress. Try again shortly.", retryAfter: 5 }, { status: 409 });
    }
    if (result === "daily" || result === "addr" || result === "gh" || result === "ip") {
      const keys = { addr: `faucet:addr:${address}`, gh: `faucet:gh:${github}`, ip: `faucet:ip:${ip}` };
      await recordRejection(result === "daily" ? "daily_cap" : `rate_limit_${result}`);
      const retryAfter = result === "daily" ? secondsUntilUtcMidnight() : await redis.ttl(keys[result]);
      return NextResponse.json({ success: false, error: "The claim limit was reached. Please try again later.", retryAfter },
        { status: result === "daily" ? 503 : 429 });
    }
    reservation = typeof result === "string" ? JSON.parse(result) as Reservation : result;
  }

  const lock = `${sponsorJournalKey()}:lock`;
  const token = randomUUID();
  if (!(await redis.set(lock, token, { nx: true, ex: 45 }))) return pending();
  try {
    if (await reconcileFunding(true) === "pending") return pending();
    const funded = await publicClient.readContract({ ...vault, functionName: "reserved", args: [reservation.id] });
    if (!funded) {
      const request = await quote(reservation);
      if (!request) return refill();
      const transaction = await walletClient.prepareTransactionRequest({ ...request, account, chain });
      const raw = await account.signTransaction({ ...transaction, chainId: chain.id });
      if (!await journalFunding(lock, token, { address, raw, nonce: transaction.nonce, deadline: reservation.deadline })) return pending();
      await reconcileFunding(true);
      if (await reconcileFunding(false) !== "confirmed") return pending();
    }
  } finally {
    await redis.eval("if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end", [lock], [token]);
  }
  const credit = await publicClient.readContract({ ...vault, functionName: "claimable", args: [address] });
  if (credit === BigInt(0)) {
    return NextResponse.json({ success: false, error: "This reservation has already been claimed." }, { status: 409 });
  }
  return NextResponse.json({ success: true, amount: formatEther(credit) });
}
