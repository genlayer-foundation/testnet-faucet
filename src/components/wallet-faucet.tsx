"use client";

import "@rainbow-me/rainbowkit/styles.css";
import { ConnectButton, RainbowKitProvider, getDefaultConfig, lightTheme } from "@rainbow-me/rainbowkit";
import { injectedWallet } from "@rainbow-me/rainbowkit/wallets";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { useAccount, WagmiProvider } from "wagmi";
import type { EIP1193Provider } from "viem";
import { getGenlayerChain } from "@/lib/chain";
import { connectClaimWallet } from "@/lib/claim-wallet";
import { FaucetForm } from "./faucet-form";

const chain = getGenlayerChain();
const projectId = process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID?.trim() || "";
const config = getDefaultConfig({
  appName: "GenLayer Testnet Faucet",
  projectId,
  chains: [chain],
  wallets: projectId ? undefined : [{ groupName: "Browser wallets", wallets: [injectedWallet] }],
  ssr: true,
});
const queryClient = new QueryClient();
const theme = lightTheme({ accentColor: "#8239cc", borderRadius: "medium", fontStack: "system" });

function ConnectedFaucet() {
  const { address, connector, chainId, isConnected } = useAccount();
  const [verifiedSession, setVerifiedSession] = useState("");
  const sessionKey = `${connector?.uid}:${chainId}:${address}`;
  // WalletConnect may proxy block reads through our own RPC. Ask the user
  // to verify the wallet app's RPC before allowing a claim on a reused chain ID.
  const checkMobileRpc = connector?.type === "walletConnect" && verifiedSession !== sessionKey;
  const ready = !checkMobileRpc && isConnected && chainId === chain.id;
  const getWallet = useCallback(async () => {
    if (!connector || !address) throw new Error("Connect a wallet to claim.");
    const provider = await connector.getProvider() as EIP1193Provider;
    return connectClaimWallet(provider, address, connector.type === "safe");
  }, [address, connector]);

  return (
    <div className="space-y-4">
      <ConnectButton accountStatus="address" chainStatus="none" showBalance={false} />
      {isConnected && chainId === chain.id && checkMobileRpc && (
        <label className="block text-sm">
          <input type="checkbox" className="mr-2" onChange={() => setVerifiedSession(sessionKey)} />
          I checked that GenLayer in my wallet uses <code className="break-all">{chain.rpcUrls.default.http[0]}</code>.
        </label>
      )}
      <FaucetForm key={`${connector?.uid}:${chainId}:${address}`}
        walletAddress={ready ? address : undefined} getWallet={getWallet} />
    </div>
  );
}

export default function WalletFaucet() {
  return (
    <WagmiProvider config={config}>
      <QueryClientProvider client={queryClient}>
        <RainbowKitProvider initialChain={chain} theme={theme} modalSize="compact">
          <ConnectedFaucet />
        </RainbowKitProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
