/** A claim error whose message is intended for display in the faucet. */
export class ClaimError extends Error {}

export function claimErrorMessage(error: unknown) {
  if (error instanceof ClaimError) return error.message;
  if (error instanceof Error && /user (rejected|denied)|user cancelled/i.test(error.message)) {
    return "Wallet request canceled. You can try again.";
  }
  return "Could not complete the request. Check your connection and try again.";
}
