import { getRedis } from "./redis";

export const REJECTION_REASONS = [
  "invalid_input",
  "gh_auth",
  "captcha",
  "rate_limit_ip",
  "rate_limit_addr",
  "rate_limit_gh",
  "eth_balance",
  "rpc_error",
  "recipient_balance",
  "lock_conflict",
  "faucet_empty",
  "daily_cap",
  "send_error",
  "unexpected_error",
] as const;

export type RejectionReason = (typeof REJECTION_REASONS)[number];

const KEYS = {
  totalClaims: "stats:total_claims",
  uniqueAddresses: "stats:unique_addresses",
  dailyClaims: (date: string) => `stats:daily:${date}`,
  hourlyClaims: (hour: string) => `stats:hourly:${hour}`,
  lastClaimAt: "stats:last_claim_at",
  rejection: (reason: RejectionReason) => `stats:rejections:${reason}`,
  rejectionTotal: "stats:rejections:total",
};

function todayKey(): string {
  return new Date().toISOString().split("T")[0];
}

function currentHourKey(): string {
  // YYYY-MM-DDTHH (UTC)
  return new Date().toISOString().slice(0, 13);
}

export function secondsUntilUtcMidnight(): number {
  const now = new Date();
  const next = new Date(Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate() + 1,
    0, 0, 0, 0
  ));
  return Math.max(1, Math.floor((next.getTime() - now.getTime()) / 1000));
}

const DEFAULT_DAILY_CAP = 150;

export function getDailyCapLimit(): number {
  const raw = process.env.MAX_CLAIMS_PER_DAY;
  if (raw === undefined || raw === "") return DEFAULT_DAILY_CAP;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_DAILY_CAP;
}

// Seed from historical direct claims on the first admission after rollout.
export const dailyAdmissionLua = `
local used = tonumber(redis.call('GET', admissions) or redis.call('GET', historical) or 0)
if used >= tonumber(limit) then return 'daily' end
redis.call('SET', admissions, used + 1, 'EX', 172800)`;

export async function reserveDirectSlot() {
  const day = todayKey();
  const result = await getRedis().eval(`
    local admissions, historical, limit = KEYS[1], KEYS[2], ARGV[1]
    ${dailyAdmissionLua}
    return 'ok'`,
    [`claim:admissions:${day}`, KEYS.dailyClaims(day)], [getDailyCapLimit()]);
  return result === "ok";
}

export async function recordClaim(address: string): Promise<void> {
  const redis = getRedis();
  const pipeline = redis.pipeline();

  pipeline.incr(KEYS.totalClaims);
  pipeline.sadd(KEYS.uniqueAddresses, address.toLowerCase());
  pipeline.incr(KEYS.dailyClaims(todayKey()));
  pipeline.incr(KEYS.hourlyClaims(currentHourKey()));
  pipeline.set(KEYS.lastClaimAt, new Date().toISOString());

  await pipeline.exec();
}

export async function recordRejection(reason: RejectionReason): Promise<void> {
  try {
    const redis = getRedis();
    const pipeline = redis.pipeline();
    pipeline.incr(KEYS.rejection(reason));
    pipeline.incr(KEYS.rejectionTotal);
    await pipeline.exec();
  } catch (err) {
    console.error("recordRejection failed:", reason, err);
  }
}

export async function getClaimsToday(): Promise<number> {
  const redis = getRedis();
  const count = await redis.get<number>(KEYS.dailyClaims(todayKey()));
  return count ?? 0;
}

export async function getDailyCap(): Promise<{
  used: number;
  limit: number;
  remaining: number;
  resetInSeconds: number;
}> {
  const limit = getDailyCapLimit();
  const [claims, admissions] = await Promise.all([
    getClaimsToday(), getRedis().get<number>(`claim:admissions:${todayKey()}`),
  ]);
  const used = admissions ?? claims;
  return {
    used,
    limit,
    remaining: Math.max(0, limit - used),
    resetInSeconds: secondsUntilUtcMidnight(),
  };
}

export async function getStats() {
  const redis = getRedis();

  const rejectionKeys = REJECTION_REASONS.map((r) => KEYS.rejection(r));

  const [
    totalClaims,
    uniqueAddresses,
    claimsToday,
    claimsLastHour,
    lastClaimAt,
    rejectionTotal,
    admissionsToday,
    ...rejectionCounts
  ] = await Promise.all([
    redis.get<number>(KEYS.totalClaims),
    redis.scard(KEYS.uniqueAddresses),
    redis.get<number>(KEYS.dailyClaims(todayKey())),
    redis.get<number>(KEYS.hourlyClaims(currentHourKey())),
    redis.get<string>(KEYS.lastClaimAt),
    redis.get<number>(KEYS.rejectionTotal),
    redis.get<number>(`claim:admissions:${todayKey()}`),
    ...rejectionKeys.map((k) => redis.get<number>(k)),
  ]);

  const rejections: Record<string, number> = { total: rejectionTotal ?? 0 };
  REJECTION_REASONS.forEach((reason, i) => {
    rejections[reason] = rejectionCounts[i] ?? 0;
  });

  const limit = getDailyCapLimit();
  const used = admissionsToday ?? claimsToday ?? 0;

  return {
    totalClaims: totalClaims ?? 0,
    uniqueAddresses: uniqueAddresses ?? 0,
    claimsToday: claimsToday ?? 0,
    claimsLastHour: claimsLastHour ?? 0,
    lastClaimAt: lastClaimAt ?? null,
    dailyCap: {
      used,
      limit,
      remaining: Math.max(0, limit - used),
      resetInSeconds: secondsUntilUtcMidnight(),
    },
    rejections,
  };
}
