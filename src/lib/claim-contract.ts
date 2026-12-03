import { getAddress, parseAbi } from "viem";

export const claimAbi = parseAbi([
  "function sponsor() view returns (address)",
  "function reserve(bytes32 id, address recipient, uint256 reward, uint256 deadline) payable",
  "function claimable(address) view returns (uint256)",
  "function reserved(bytes32) view returns (bool)",
  "function claim()",
  "event Claimed(address indexed recipient, uint256 reward)",
]);

const configured = process.env.NEXT_PUBLIC_CLAIM_CONTRACT;
export const claimContract = configured ? getAddress(configured) : undefined;
