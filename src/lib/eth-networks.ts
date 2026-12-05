/** Networks whose native ETH counts toward the faucet's anti-sybil balance. Safe for client code. */
export const ETH_NETWORK_NAMES = [
  "Ethereum",
  "Base",
  "Arbitrum",
  "Optimism",
  "Linea",
  "Scroll",
  "zkSync Era",
  "Sepolia",
] as const;

export const DEFAULT_MIN_ETH_BALANCE = 0.1;

/** MIN_ETH_BALANCE as a number. Unset, blank or invalid values use the default; "0" disables the check. */
export function minEthBalance(value: string | undefined): number {
  if (value === undefined || value.trim() === "") return DEFAULT_MIN_ETH_BALANCE;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_MIN_ETH_BALANCE;
}

/** "Ethereum, Base, … or Sepolia" for user-facing copy. */
export function ethNetworkList(conjunction = "or"): string {
  const names = [...ETH_NETWORK_NAMES];
  const last = names.pop();
  return `${names.join(", ")} ${conjunction} ${last}`;
}
