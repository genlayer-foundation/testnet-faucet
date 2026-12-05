import {
  createWalletClient,
  createPublicClient,
  http,
  parseEther,
  formatEther,
  type Hex,
} from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { getGenlayerChain } from "./chain";

let account: PrivateKeyAccount | null = null;
let walletClient: ReturnType<typeof createWalletClient> | null = null;
let publicClient: ReturnType<typeof createPublicClient> | null = null;

export function getAccount(): PrivateKeyAccount {
  if (!account) {
    account = privateKeyToAccount(
      process.env.FAUCET_PRIVATE_KEY as `0x${string}`
    );
  }
  return account;
}

export function getClients() {
  if (!walletClient || !publicClient) {
    const chain = getGenlayerChain();

    walletClient = createWalletClient({
      account: getAccount(),
      chain,
      transport: http(process.env.RPC_URL || chain.rpcUrls.default.http[0]),
    });

    publicClient = createPublicClient({
      chain,
      transport: http(process.env.RPC_URL || chain.rpcUrls.default.http[0]),
    });
  }
  return { walletClient: walletClient!, publicClient: publicClient! };
}

export async function prepareDirectTransfer(to: Hex) {
  const account = getAccount();
  const chain = getGenlayerChain();
  const { publicClient, walletClient } = getClients();
  const value = parseEther(process.env.CLAIM_AMOUNT || "100");
  const balance = await publicClient.getBalance({ address: account.address, blockTag: "pending" });
  if (balance <= value) return null;
  const request = await walletClient.prepareTransactionRequest({ account, chain, to, value, type: "eip1559" });
  if (balance < value + request.gas * request.maxFeePerGas) return null;
  return account.signTransaction({ ...request, chainId: chain.id });
}

export async function getRecipientBalance(
  address: `0x${string}`
): Promise<bigint> {
  const { publicClient } = getClients();
  return publicClient.getBalance({ address });
}

export async function getFaucetBalance(): Promise<string> {
  const { publicClient } = getClients();
  const balance = await publicClient.getBalance({ address: getAccount().address });
  return formatEther(balance);
}

export async function isRecipientEligible(
  address: `0x${string}`
): Promise<boolean> {
  const threshold = Number(process.env.BALANCE_THRESHOLD) || 1000;
  const balance = await getRecipientBalance(address);
  return balance < parseEther(String(threshold));
}
