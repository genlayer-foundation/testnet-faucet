import { createPublicClient, createWalletClient, custom, formatEther, http, parseEventLogs, type Address, type EIP1193Provider, type Hash } from "viem";
import { ClaimError } from "./claim-error";
import { getGenlayerChain } from "./chain";
import { claimAbi, claimContract } from "./claim-contract";

export async function connectClaimWallet(provider: EIP1193Provider, account: Address, safe = false) {
  if (!claimContract) throw new ClaimError("Wallet claims are unavailable.");
  const chain = getGenlayerChain();
  const wallet = createWalletClient({ chain, transport: custom(provider) });
  if (await wallet.getChainId() !== chain.id) throw new ClaimError(`Switch your wallet to ${chain.name} to claim.`);
  const accounts = await wallet.getAddresses();
  if (!accounts.some(address => address.toLowerCase() === account.toLowerCase())) {
    throw new ClaimError("The connected wallet changed. Select your account again.");
  }
  const client = createPublicClient({ chain, transport: http() });
  const viaWallet = createPublicClient({ chain, transport: custom(provider) });
  const [expected, actual] = await Promise.all([
    client.getBlock({ blockNumber: BigInt(0) }),
    viaWallet.getBlock({ blockNumber: BigInt(0) }),
  ]);
  if (expected.hash !== actual.hash) throw new ClaimError("Update the GenLayer network RPC in your wallet and reconnect.");
  const vault = { address: claimContract, abi: claimAbi } as const;
  const credit = () => client.readContract({ ...vault, functionName: "claimable", args: [account] });
  const storageKey = `faucet:pending:${chain.id}:${claimContract}:${account}`;
  function pending(): Hash | undefined {
    const hash = localStorage.getItem(storageKey);
    return hash && /^0x[0-9a-f]{64}$/i.test(hash) ? hash as Hash : undefined;
  }
  async function redeem() {
    const { request } = await client.simulateContract({ ...vault, functionName: "claim", account });
    const hash = await wallet.writeContract({ ...request, account, chain });
    localStorage.setItem(storageKey, hash);
    return hash;
  }
  async function confirm(hash: Hash) {
    if (safe) {
      // Safe returns a proposal ID and rewrites the receipt hash. Resolve the
      // executed transaction by its block position on the canonical RPC.
      const executed = await viaWallet.waitForTransactionReceipt({ hash, checkReplacement: false, timeout: 90_000 })
        .catch(() => { throw new ClaimError("Awaiting Safe execution. Resume after the proposal is approved."); });
      const transaction = await client.getTransaction({ blockHash: executed.blockHash, index: executed.transactionIndex });
      hash = transaction.hash;
    }
    const receipt = await client.waitForTransactionReceipt({ hash, timeout: 90_000 }).catch(async error => {
      try {
        await client.getTransaction({ hash });
      } catch (lookupError) {
        if (lookupError instanceof Error && lookupError.name === "TransactionNotFoundError") {
          localStorage.removeItem(storageKey);
          throw new ClaimError("The network no longer sees this transaction. Resume your claim to submit it again.");
        }
      }
      throw error;
    });
    localStorage.removeItem(storageKey);
    if (receipt.status !== "success") throw new ClaimError("The claim reverted. Reconnect to retry your reserved claim.");
    const logs = receipt.logs.filter(log => log.address.toLowerCase() === vault.address.toLowerCase());
    const [claimed] = parseEventLogs({ abi: claimAbi, logs, eventName: "Claimed" });
    if (claimed?.args.recipient.toLowerCase() !== account.toLowerCase()) throw new ClaimError("Claim receipt could not be verified.");
    return { amount: formatEther(claimed.args.reward), txHash: receipt.transactionHash,
      explorerUrl: `${chain.blockExplorers.default.url}/tx/${receipt.transactionHash}` };
  }
  return { account, credit, pending, redeem, confirm };
}
