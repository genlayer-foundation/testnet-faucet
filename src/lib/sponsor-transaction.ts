import { BaseError, InsufficientFundsError, IntrinsicGasTooLowError, keccak256, parseTransaction, parseEther, TransactionNotFoundError, TransactionReceiptNotFoundError, type Address, type Hex } from "viem";
import { getRedis } from "./redis";
import { getAccount, getClients } from "./faucet";
import { getGenlayerChain } from "./chain";

interface PendingFunding {
  raw: Hex;
  address: Address;
  nonce: number;
  deadline: number;
  signedAt?: number;
  earlier?: Hex[];
}

export function sponsorJournalKey() {
  return `claim:funding:${getGenlayerChain().id}:${getAccount().address}`;
}

// All workers reconcile the same signed bytes. Stats and removal of the journal
// are one commit, even if a different browser or the stats endpoint observes mining.
export async function reconcileFunding(broadcast: boolean) {
  const redis = getRedis();
  const key = sponsorJournalKey();
  const tx = await redis.get<PendingFunding>(key);
  if (!tx) return "idle";
  const { publicClient } = getClients();
  const hash = keccak256(tx.raw);
  const hashes = [hash, ...(tx.earlier ?? [])];
  async function findReceipt() {
    for (const candidate of hashes) {
      try {
        return await publicClient.getTransactionReceipt({ hash: candidate });
      } catch (error) {
        if (!(error instanceof TransactionReceiptNotFoundError)) throw error;
      }
    }
    return null;
  }
  const receipt = await findReceipt();
  const guard = "local entry = redis.call('GET', KEYS[1]); if not entry or cjson.decode(entry).raw ~= ARGV[1] then return 0 end";
  const discard = () => redis.eval(guard + "; return redis.call('DEL', KEYS[1])", [key], [tx.raw]);
  if (!receipt) {
    if (!broadcast) return "pending";
    const nonce = await publicClient.getTransactionCount({ address: getAccount().address });
    if (nonce > tx.nonce || Date.now() >= tx.deadline * 1000) {
      if (await findReceipt()) return "pending";
      await discard();
      return "failed";
    }
    const known = await publicClient.getTransaction({ hash }).catch(error => {
      if (error instanceof TransactionNotFoundError) return null;
      throw error;
    });
    let raw = tx.raw;
    if (Date.now() - (tx.signedAt ?? 0) > 120_000) {
      // Keep every previous hash: any version might win the same nonce.
      const prev = parseTransaction(tx.raw);
      if (prev.type !== "eip1559" || !prev.gas || prev.maxFeePerGas === undefined) throw new Error("Invalid sponsor journal");
      const fees = await publicClient.estimateFeesPerGas();
      const bump = (fee: bigint) => fee * BigInt(9) / BigInt(8) + BigInt(1);
      const max = (a: bigint, b: bigint) => a > b ? a : b;
      const priority = max(fees.maxPriorityFeePerGas, bump(prev.maxPriorityFeePerGas ?? BigInt(0)));
      const ceiling = max(max(fees.maxFeePerGas, bump(prev.maxFeePerGas)), priority);
      // Do not chase an unresponsive RPC with ever-increasing bids.
      if (ceiling <= fees.maxFeePerGas * BigInt(4) && ceiling * prev.gas <= parseEther("1")) {
        raw = await getAccount().signTransaction({
          type: "eip1559", chainId: prev.chainId, nonce: tx.nonce, gas: prev.gas,
          to: prev.to, data: prev.data, value: prev.value,
          maxFeePerGas: ceiling, maxPriorityFeePerGas: priority,
        });
        const updated = { ...tx, raw, earlier: hashes, signedAt: Date.now() };
        if (!await redis.eval(guard + "; redis.call('SET', KEYS[1], ARGV[2]); return 1", [key], [tx.raw, JSON.stringify(updated)])) return "pending";
      }
    }
    if (known && raw === tx.raw) return "pending";
    // A lost RPC response is ambiguous. Retain the journal for a safe retry.
    try {
      await publicClient.sendRawTransaction({ serializedTransaction: raw });
    } catch (error) {
      const rejection = error instanceof BaseError ? error.walk(e =>
        e instanceof InsufficientFundsError || e instanceof IntrinsicGasTooLowError) : undefined;
      if (raw === tx.raw && !known && !tx.earlier?.length &&
          (rejection instanceof InsufficientFundsError || rejection instanceof IntrinsicGasTooLowError)) {
        await discard();
        return "failed";
      }
      console.warn("Funding broadcast awaiting reconciliation", hash,
        error instanceof Error ? error.name : "RPC error");
    }
    return "pending";
  }
  if (receipt.status !== "success") {
    await redis.eval(guard + "; return redis.call('DEL', KEYS[1])", [key], [tx.raw]);
    return "failed";
  }
  const block = await publicClient.getBlock({ blockHash: receipt.blockHash });
  const time = new Date(Number(block.timestamp) * 1000).toISOString();
  await redis.eval(guard + `
    redis.call('INCR', KEYS[2])
    redis.call('SADD', KEYS[3], ARGV[2])
    redis.call('INCR', KEYS[4])
    redis.call('INCR', KEYS[5])
    if (redis.call('GET', KEYS[6]) or '') < ARGV[3] then redis.call('SET', KEYS[6], ARGV[3]) end
    return redis.call('DEL', KEYS[1])`, [
    key, "stats:total_claims", "stats:unique_addresses", `stats:daily:${time.slice(0, 10)}`,
    `stats:hourly:${time.slice(0, 13)}`, "stats:last_claim_at",
  ], [tx.raw, tx.address, time]);
  return "confirmed";
}

export async function journalFunding(lock: string, token: string, tx: PendingFunding) {
  return getRedis().eval(`
    if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
    return redis.call('SET', KEYS[2], ARGV[2], 'NX')`, [lock, sponsorJournalKey()], [token, JSON.stringify({ ...tx, signedAt: Date.now() })]);
}
