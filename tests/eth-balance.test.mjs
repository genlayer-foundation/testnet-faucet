import assert from "node:assert/strict";
import { test } from "node:test";
import { parseEther } from "viem";
import { checkEthBalance } from "../src/lib/eth-balance.ts";
import { minEthBalance, ethNetworkList } from "../src/lib/eth-networks.ts";

const address = "0x000000000000000000000000000000000000dEaD";
const balances = (map) => async (name) => {
  const value = map[name];
  if (value instanceof Error) throw value;
  return parseEther(value ?? "0");
};

test("ETH held across networks is summed against the minimum", async () => {
  delete process.env.MIN_ETH_BALANCE;
  assert.deepEqual(await checkEthBalance(address, balances({ Base: "0.05", Arbitrum: "0.05" })),
    { eligible: true, balance: "0.1" });
  assert.deepEqual(await checkEthBalance(address, balances({ Sepolia: "0.1" })),
    { eligible: true, balance: "0.1" });
  assert.deepEqual(await checkEthBalance(address, balances({ Ethereum: "0.09" })),
    { eligible: false, balance: "0.09" });
});

test("an unreachable network blocks a rejection but not an approval", async () => {
  delete process.env.MIN_ETH_BALANCE;
  const down = new Error("rpc down");
  assert.equal((await checkEthBalance(address, balances({ Ethereum: "1", Scroll: down }))).eligible, true);
  await assert.rejects(checkEthBalance(address, balances({ Ethereum: "0.01", Scroll: down })), /Scroll/);
});

test("MIN_ETH_BALANCE parsing", async () => {
  assert.equal(minEthBalance(undefined), 0.1);
  assert.equal(minEthBalance(""), 0.1);
  assert.equal(minEthBalance("abc"), 0.1);
  assert.equal(minEthBalance("-1"), 0.1);
  assert.equal(minEthBalance("0.5"), 0.5);
  assert.equal(minEthBalance("0"), 0);
  process.env.MIN_ETH_BALANCE = "0.5";
  assert.equal((await checkEthBalance(address, balances({ Base: "0.4" }))).eligible, false);
  delete process.env.MIN_ETH_BALANCE;
  assert.match(ethNetworkList(), /^Ethereum, Base, .* or Sepolia$/);
});
