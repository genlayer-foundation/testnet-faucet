import { createPublicClient, fallback, formatEther, http, parseEther, type Address } from "viem";
import { minEthBalance, type ETH_NETWORK_NAMES } from "./eth-networks.ts";

type NetworkName = (typeof ETH_NETWORK_NAMES)[number];

// Public RPCs, verified by chain ID. Each network tries its URLs in order.
const NETWORKS: { name: NetworkName; chainId: number; rpcs: string[] }[] = [
  { name: "Ethereum", chainId: 1, rpcs: ["https://ethereum-rpc.publicnode.com"] },
  { name: "Base", chainId: 8453, rpcs: ["https://base-rpc.publicnode.com", "https://mainnet.base.org"] },
  { name: "Arbitrum", chainId: 42161, rpcs: ["https://arbitrum-one-rpc.publicnode.com", "https://arb1.arbitrum.io/rpc"] },
  { name: "Optimism", chainId: 10, rpcs: ["https://optimism-rpc.publicnode.com", "https://mainnet.optimism.io"] },
  { name: "Linea", chainId: 59144, rpcs: ["https://linea-rpc.publicnode.com", "https://rpc.linea.build"] },
  { name: "Scroll", chainId: 534352, rpcs: ["https://scroll-rpc.publicnode.com", "https://rpc.scroll.io"] },
  { name: "zkSync Era", chainId: 324, rpcs: ["https://mainnet.era.zksync.io", "https://zksync.drpc.org"] },
  { name: "Sepolia", chainId: 11155111, rpcs: ["https://ethereum-sepolia-rpc.publicnode.com", "https://sepolia.gateway.tenderly.co"] },
];

let clients: { name: NetworkName; client: ReturnType<typeof createPublicClient> }[] | null = null;

function getClients() {
  if (!clients) {
    clients = NETWORKS.map(({ name, rpcs }) => {
      // A configured (keyed) Ethereum RPC goes first.
      const urls = name === "Ethereum" && process.env.ETHEREUM_RPC_URL ? [process.env.ETHEREUM_RPC_URL, ...rpcs] : rpcs;
      return {
        name,
        client: createPublicClient({
          transport: fallback(urls.map((url) => http(url, { timeout: 4000, retryCount: 0 }))),
        }),
      };
    });
  }
  return clients;
}

export interface EthBalanceCheck {
  eligible: boolean;
  /** Total ETH found across the networks that answered, formatted. */
  balance: string;
}

type Lookup = (name: NetworkName, address: Address) => Promise<bigint>;

const lookupBalance: Lookup = (name, address) =>
  getClients().find((c) => c.name === name)!.client.getBalance({ address });

/**
 * Eligible when the address holds at least MIN_ETH_BALANCE ETH in total across
 * the listed networks. Throws only when the answering networks fall short and
 * some network could not be read, so an RPC outage never rejects a holder.
 */
export async function checkEthBalance(address: Address, lookup: Lookup = lookupBalance): Promise<EthBalanceCheck> {
  const min = parseEther(String(minEthBalance(process.env.MIN_ETH_BALANCE)));
  const results = await Promise.allSettled(NETWORKS.map(({ name }) => lookup(name, address)));
  let total = BigInt(0);
  const failed: NetworkName[] = [];
  results.forEach((result, i) => {
    if (result.status === "fulfilled") total += result.value;
    else failed.push(NETWORKS[i].name);
  });
  if (total >= min) return { eligible: true, balance: formatEther(total) };
  if (failed.length > 0) {
    throw new Error(`ETH balance unavailable on ${failed.join(", ")}`);
  }
  return { eligible: false, balance: formatEther(total) };
}
