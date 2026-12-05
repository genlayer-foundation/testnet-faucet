import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { claimSchema } from "@/lib/validation";
import { verifyTurnstile } from "@/lib/turnstile";
import { checkAddressRateLimit, checkIpRateLimit, checkGitHubUserRateLimit, recordRateLimit } from "@/lib/rate-limit";
import { prepareDirectTransfer, getClients, isRecipientEligible } from "@/lib/faucet";
import { checkEthBalance } from "@/lib/eth-balance";
import { ethNetworkList, minEthBalance } from "@/lib/eth-networks";
import { recordClaim, recordRejection, getDailyCap, reserveDirectSlot, secondsUntilUtcMidnight } from "@/lib/stats";
import { getRedis } from "@/lib/redis";
import { getGenlayerChain } from "@/lib/chain";
import { claimContract } from "@/lib/claim-contract";
import { sponsorJournalKey, reconcileFunding } from "@/lib/sponsor-transaction";
import { existingReservation, prepareSponsoredClaim } from "@/lib/sponsored-claim";
import type { ClaimResponse } from "@/types";

export async function POST(
  request: NextRequest
): Promise<NextResponse<ClaimResponse>> {
  try {
    // 1. Validate input
    const body = await request.json();
    const parsed = claimSchema.safeParse(body);
    if (!parsed.success) {
      await recordRejection("invalid_input");
      return NextResponse.json(
        { success: false, error: parsed.error.issues[0].message },
        { status: 400 }
      );
    }
    const { address, turnstileToken, website } = parsed.data;
    const normalizedAddress = address.toLowerCase() as `0x${string}`;

    // 2. Require GitHub authentication
    const session = await auth();
    if (!session?.user?.githubId) {
      await recordRejection("gh_auth");
      return NextResponse.json(
        { success: false, error: "You must sign in with GitHub to claim GEN." },
        { status: 401 }
      );
    }
    const githubUserId = session.user.githubId;
    const explorerBaseUrl = getGenlayerChain().blockExplorers.default.url;

    // 3. Honeypot check — bots fill hidden fields, real users don't
    if (website) {
      return NextResponse.json({
        success: true,
        txHash: `0x${"0".repeat(64)}`,
        explorerUrl: `${explorerBaseUrl}/tx/0x${"0".repeat(64)}`,
      });
    }

    // 4. Verify CAPTCHA
    const clientIp =
      request.headers.get("cf-connecting-ip") ??
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
      request.headers.get("x-real-ip") ??
      "unknown";

    if (claimContract) {
      const prior = await existingReservation(normalizedAddress, githubUserId);
      if (prior) return await prepareSponsoredClaim(normalizedAddress, githubUserId, clientIp, prior);
    }

    const turnstileResult = await verifyTurnstile(turnstileToken, clientIp);
    if (!turnstileResult.success) {
      await recordRejection("captcha");
      return NextResponse.json(
        { success: false, error: "CAPTCHA verification failed. Please try again." },
        { status: 400 }
      );
    }

    // 5. Check IP rate limit (read-only, does not consume)
    const ipCheck = await checkIpRateLimit(clientIp);
    if (!ipCheck.allowed) {
      await recordRejection("rate_limit_ip");
      return NextResponse.json(
        {
          success: false,
          error: "Too many requests from this IP. Please try again later.",
          retryAfter: ipCheck.retryAfter,
        },
        { status: 429 }
      );
    }

    // 6. Check address rate limit (read-only, does not consume)
    const addrCheck = await checkAddressRateLimit(normalizedAddress);
    if (!addrCheck.allowed) {
      await recordRejection("rate_limit_addr");
      return NextResponse.json(
        {
          success: false,
          error: "This address has already claimed GEN in the last 7 days.",
          retryAfter: addrCheck.retryAfter,
        },
        { status: 429 }
      );
    }

    // 7. Check GitHub user rate limit (1 claim per 7 days per GitHub account)
    const ghCheck = await checkGitHubUserRateLimit(githubUserId);
    if (!ghCheck.allowed) {
      await recordRejection("rate_limit_gh");
      return NextResponse.json(
        {
          success: false,
          error: "Your GitHub account has already claimed GEN in the last 7 days.",
          retryAfter: ghCheck.retryAfter,
        },
        { status: 429 }
      );
    }

    // 8. Check ETH balance across major networks (anti-sybil: must hold real ETH)
    try {
      const ethCheck = await checkEthBalance(normalizedAddress);
      if (!ethCheck.eligible) {
        await recordRejection("eth_balance");
        const minBalance = minEthBalance(process.env.MIN_ETH_BALANCE);
        return NextResponse.json(
          {
            success: false,
            error: `Your wallet must hold at least ${minBalance} ETH in total on ${ethNetworkList()} to claim GEN. Your balance: ${ethCheck.balance} ETH.`,
          },
          { status: 403 }
        );
      }
    } catch (error) {
      console.error("ETH balance check failed:", error);
      await recordRejection("rpc_error");
      return NextResponse.json(
        { success: false, error: "Unable to verify your ETH balance. Please try again later." },
        { status: 502 }
      );
    }

    // 9. Check GEN balance threshold
    const eligible = await isRecipientEligible(normalizedAddress);
    if (!eligible) {
      await recordRejection("recipient_balance");
      const threshold = Number(process.env.BALANCE_THRESHOLD) || 1000;
      return NextResponse.json(
        { success: false, error: `This address already has more than ${threshold} GEN.` },
        { status: 400 }
      );
    }

    if (claimContract) {
      return await prepareSponsoredClaim(normalizedAddress, githubUserId, clientIp);
    }

    // 10. Global daily cap — bounds worst-case loss regardless of sybil sophistication
    const cap = await getDailyCap();
    if (cap.used >= cap.limit) {
      await recordRejection("daily_cap");
      return NextResponse.json(
        {
          success: false,
          error: "The faucet has reached its daily limit. Please try again tomorrow.",
          retryAfter: cap.resetInSeconds,
        },
        { status: 503 }
      );
    }

    // 11. Acquire processing locks: one in-flight claim per wallet and per
    //     GitHub account
    const redis = getRedis();
    const lockKey = `lock:${normalizedAddress}`;
    const githubLockKey = `lock:gh:${githubUserId}`;
    const lockConflict = async () => {
      await recordRejection("lock_conflict");
      return NextResponse.json(
        { success: false, error: "A transaction is already being processed for this address." },
        { status: 409 }
      );
    };
    const token = randomUUID();
    const unlock = (key: string) => redis.eval("if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end", [key], [token]);
    if (!(await redis.set(lockKey, token, { nx: true, ex: 60 }))) {
      return lockConflict();
    }
    if (!(await redis.set(githubLockKey, token, { nx: true, ex: 60 }))) {
      await unlock(lockKey);
      return lockConflict();
    }

    const senderLock = `${sponsorJournalKey()}:lock`;
    try {
      if (!(await redis.set(senderLock, token, { nx: true, ex: 45 }))) return lockConflict();
      // The limits were read before the locks. A claim for the same wallet or
      // GitHub account may have completed in between, so read them again now
      // that nothing else can be sending for either.
      const [addrRecheck, ghRecheck] = await Promise.all([
        checkAddressRateLimit(normalizedAddress),
        checkGitHubUserRateLimit(githubUserId),
      ]);
      if (!addrRecheck.allowed) {
        await recordRejection("rate_limit_addr");
        return NextResponse.json(
          {
            success: false,
            error: "This address has already claimed GEN in the last 7 days.",
            retryAfter: addrRecheck.retryAfter,
          },
          { status: 429 }
        );
      }
      if (!ghRecheck.allowed) {
        await recordRejection("rate_limit_gh");
        return NextResponse.json(
          {
            success: false,
            error: "Your GitHub account has already claimed GEN in the last 7 days.",
            retryAfter: ghRecheck.retryAfter,
          },
          { status: 429 }
        );
      }

      // A rollout back to direct transfers still uses the same sponsor nonce.
      if (await reconcileFunding(true) === "pending") {
        return NextResponse.json({ success: false, error: "The faucet is confirming another transfer.", retryAfter: 5 },
          { status: 503 });
      }
      const raw = await prepareDirectTransfer(normalizedAddress);
      if (!raw) {
        await recordRejection("faucet_empty");
        return NextResponse.json({ success: false, error: "The faucet needs a refill. Try again later." }, { status: 503 });
      }
      if (await redis.get(senderLock) !== token) return lockConflict();
      if (!(await reserveDirectSlot())) {
        await recordRejection("daily_cap");
        return NextResponse.json({ success: false, error: "The faucet has reached its daily limit.",
          retryAfter: secondsUntilUtcMidnight() }, { status: 503 });
      }

      // 13. Send transaction
      let txHash: `0x${string}`;
      try {
        txHash = await getClients().publicClient.sendRawTransaction({ serializedTransaction: raw });
      } catch (sendErr) {
        console.error("sendGEN failed:", sendErr);
        await recordRejection("send_error");
        return NextResponse.json(
          { success: false, error: "Failed to send transaction. Please try again." },
          { status: 502 }
        );
      }

      // 14. Only record rate limit and stats AFTER successful send
      await Promise.all([
        recordRateLimit(normalizedAddress, clientIp, githubUserId),
        recordClaim(normalizedAddress),
      ]);

      const explorerUrl = `${explorerBaseUrl}/tx/${txHash}`;
      return NextResponse.json({ success: true, txHash, explorerUrl });
    } finally {
      await unlock(senderLock);
      await unlock(githubLockKey);
      await unlock(lockKey);
    }
  } catch (error) {
    console.error("Claim error:", error);
    await recordRejection("unexpected_error");
    return NextResponse.json(
      { success: false, error: "An unexpected error occurred. Please try again." },
      { status: 500 }
    );
  }
}
