"use client";

import { useState, useRef, useCallback, useEffect } from "react";
import { ClaimError, claimErrorMessage } from "@/lib/claim-error";
import type { connectClaimWallet } from "@/lib/claim-wallet";
import { Turnstile, type TurnstileInstance } from "@marsidev/react-turnstile";
import { TransactionResult } from "./transaction-result";
import { claimContract } from "@/lib/claim-contract";
import type { ClaimResponse } from "@/types";
import { ethNetworkList, minEthBalance } from "@/lib/eth-networks";

interface FaucetFormProps {
  walletAddress?: string;
  getWallet?: () => ReturnType<typeof connectClaimWallet>;
}

export function FaucetForm({ walletAddress, getWallet }: FaucetFormProps) {
  const [recipient, setAddress] = useState("");
  const address = claimContract ? walletAddress ?? "" : recipient;
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [stage, setStage] = useState("");
  const [resume, setResume] = useState(false);
  const [paidAmount, setPaidAmount] = useState("");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<ClaimResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retryAfter, setRetryAfter] = useState<number | null>(null);
  const turnstileRef = useRef<TurnstileInstance | null>(null);

  const claimAmount = Number(process.env.NEXT_PUBLIC_CLAIM_AMOUNT) || 100;
  const minEth = minEthBalance(process.env.NEXT_PUBLIC_MIN_ETH_BALANCE);
  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || "";

  const resetForm = useCallback(() => {
    setResult(null);
    setError(null);
    setRetryAfter(null);
    turnstileRef.current?.reset();
    setTurnstileToken(null);
  }, []);

  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    let active = true;
    if (getWallet && walletAddress) {
      getWallet().then(async wallet => Boolean(wallet.pending()) || await wallet.credit() > BigInt(0))
        .then(available => { if (active) setResume(available); })
        .catch(cause => { if (active) setError(claimErrorMessage(cause)); });
    }
    return () => { active = false; mounted.current = false; };
  }, [getWallet, walletAddress]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!address.trim() || (!turnstileToken && !resume) || loading) return;

    setLoading(true);
    setError(null);
    setResult(null);
    setRetryAfter(null);

    try {
      const formData = new FormData(e.target as HTMLFormElement);
      const honeypot = formData.get("website") as string;

      if (claimContract) {
        if (!getWallet) throw new ClaimError("Connect a wallet to claim.");
        const wallet = await getWallet();
        let hash = wallet.pending();
        if (!hash) {
          if (await wallet.credit() === BigInt(0)) {
            setResume(false);
            setStage("Preparing your claim and gas");
            for (let attempt = 0; ; attempt++) {
              if (!mounted.current) return;
              const res = await fetch("/api/claim", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ address, turnstileToken, website: honeypot || undefined }),
              });
              const data = await res.json();
              if (res.status === 202 && data.pending && attempt < 15) {
                await new Promise(resolve => setTimeout(resolve, 2000));
                continue;
              }
              if (!res.ok || !data.success || !data.amount) {
                if (typeof data.retryAfter === "number") setRetryAfter(data.retryAfter);
                throw new ClaimError(data.error || "Preparation is still pending. Try again to resume.");
              }
              break;
            }
          }
          setResume(true);
          setStage("Confirm the claim in your wallet");
          if (!mounted.current) return;
          hash = await wallet.redeem();
        }
        setStage("Waiting for confirmation");
        const payment = await wallet.confirm(hash);
        setPaidAmount(payment.amount);
        setResult({ success: true, ...payment });
        return;
      }

      const res = await fetch("/api/claim", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          address: address.trim(),
          turnstileToken,
          ...(honeypot && { website: honeypot }),
        }),
      });

      const data: ClaimResponse = await res.json();

      if (data.success) {
        setResult(data);
      } else {
        setError(data.error || "Something went wrong.");
        if (data.retryAfter) setRetryAfter(data.retryAfter);
        turnstileRef.current?.reset();
        setTurnstileToken(null);
      }
    } catch (cause) {
      setError(claimContract ? claimErrorMessage(cause) : "Network error. Please check your connection and try again.");
      turnstileRef.current?.reset();
      setTurnstileToken(null);
    } finally {
      setLoading(false);
      setStage("");
    }
  };

  const formatRetryTime = (seconds: number): string => {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    if (hours > 0) return `${hours}h ${minutes}m`;
    return `${minutes}m`;
  };

  return (
    <div className="space-y-5">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          {!claimContract && <label htmlFor="address" className="mb-1.5 block text-[13px] font-medium text-text-primary">Wallet Address</label>}
          <p className="mb-2 text-[12px] text-text-secondary">
            Requires at least {minEth} ETH in total on {ethNetworkList()}
          </p>
          {claimContract ? (
              <p className="text-xs text-text-secondary">
                Wallets with less than 1 GEN receive 1 GEN for gas. Confirm the claim in your wallet to collect your tokens.
              </p>
          ) : <input
            id="address"
            type="text"
            value={address}
            onChange={(e) => {
              setAddress(e.target.value);
              if (error) resetForm();
            }}
            placeholder="0x..."
            disabled={loading || !!result}
            className="input-field h-[44px] w-full rounded-xl border border-black/[0.08] bg-surface-secondary/60 px-4 font-mono text-[14px] text-text-primary placeholder:text-text-placeholder focus:border-brand-purple focus:outline-none disabled:opacity-50"
          />}
        </div>

        {/* Honeypot field — hidden from real users, bots auto-fill it */}
        <div style={{ display: "none" }} aria-hidden="true">
          <label htmlFor="website">Website</label>
          <input
            type="text"
            id="website"
            name="website"
            tabIndex={-1}
            autoComplete="off"
          />
        </div>

        {siteKey && !resume && !result && (
          <div className="flex justify-center">
            <Turnstile
              ref={turnstileRef}
              siteKey={siteKey}
              onSuccess={setTurnstileToken}
              onError={() => setTurnstileToken(null)}
              onExpire={() => setTurnstileToken(null)}
              options={{ theme: "light", size: "normal", action: "claim" }}
            />
          </div>
        )}

        {!result && (
          <button
            type="submit"
            disabled={!address.trim() || (!turnstileToken && !resume) || loading}
            className="btn-glow flex h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-b from-brand-purple to-[#8a3ae0] px-4 text-[14px] font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none disabled:[transform:none]"
          >
            {loading ? (
              <>
                <svg
                  className="h-4 w-4 animate-spin"
                  viewBox="0 0 24 24"
                  fill="none"
                >
                  <circle
                    className="opacity-25"
                    cx="12"
                    cy="12"
                    r="10"
                    stroke="currentColor"
                    strokeWidth="4"
                  />
                  <path
                    className="opacity-75"
                    fill="currentColor"
                    d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
                  />
                </svg>
                <span role="status">{stage || "Sending GEN…"}</span>
              </>
            ) : (
              resume ? "Resume claim" : `Claim ${claimAmount} GEN`
            )}
          </button>
        )}
      </form>

      {error && (
        <div role="alert" className="rounded-xl border border-error/15 bg-error-light px-4 py-3">
          <p className="text-[13px] font-medium text-error">{error}</p>
          {retryAfter && retryAfter > 0 && (
            <p className="mt-1 text-[12px] text-text-secondary">
              Try again in {formatRetryTime(retryAfter)}
            </p>
          )}
        </div>
      )}

      {result?.success && result.txHash && result.explorerUrl && (
        <TransactionResult
          txHash={result.txHash}
          explorerUrl={result.explorerUrl}
          amount={paidAmount || claimAmount}
        />
      )}

      {!claimContract && result?.success && (
        <button
          onClick={() => {
            setAddress("");
            setResume(false);
            setPaidAmount("");
            resetForm();
          }}
          className="flex h-[40px] w-full items-center justify-center rounded-xl bg-surface-secondary/80 px-4 text-[13px] font-medium text-text-secondary ring-1 ring-black/[0.04] transition-all hover:bg-surface-secondary hover:text-text-primary"
        >
          Claim for another address
        </button>
      )}
    </div>
  );
}
