// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import "../contracts/FaucetClaims.sol";

interface Vm {
    function prank(address sender) external;
    function deal(address account, uint256 balance) external;
    function expectRevert(bytes calldata reason) external;
}

contract ReceivingWallet {
    uint256 public availableGas;

    receive() external payable {
        availableGas = gasleft();
    }
}

contract FaucetClaimsTest {
    Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    FaucetClaims vault;
    address payable constant player = payable(address(0x1234));
    bytes32 constant id = keccak256("reservation");

    function setUp() public {
        vault = new FaucetClaims(address(this));
        vm.deal(address(this), 500 ether);
    }

    function reserve() private {
        vault.reserve{value: 101 ether}(id, player, 100 ether, block.timestamp + 1 days);
    }

    function testEmptyWalletCollectsOnceFromItsOwnAccount() public {
        reserve();
        require(player.balance == 1 ether);
        vm.expectRevert("No pending claim");
        vault.claim();
        vm.prank(player);
        vault.claim();
        require(player.balance == 101 ether);
        vm.expectRevert("Invalid reservation");
        reserve();
        vm.prank(player);
        vm.expectRevert("No pending claim");
        vault.claim();
    }

    function testFundedWalletGetsRewardOnly() public {
        vm.deal(player, 2 ether);
        vault.reserve{value: 100 ether}(id, player, 100 ether, block.timestamp + 1 days);
        require(player.balance == 2 ether && vault.claimable(player) == 100 ether);
    }

    function testGasAdvanceSupportsBoundedWalletCallback() public {
        ReceivingWallet receiver = new ReceivingWallet();
        vault.reserve{value: 101 ether}(id, payable(address(receiver)), 100 ether, block.timestamp + 1 days);
        require(address(receiver).balance == 1 ether);
        // Solidity adds the EVM value-transfer stipend to the explicit allowance.
        require(receiver.availableGas() > 0 && receiver.availableGas() <= 32300);
    }

    function testOnlySponsorCanPrepareAndDeadlineIsEnforced() public {
        vm.prank(player);
        vm.expectRevert("Only sponsor");
        vault.reserve(id, player, 100 ether, block.timestamp + 1 days);
        vm.expectRevert("Invalid reservation");
        vault.reserve{value: 101 ether}(id, player, 100 ether, block.timestamp);
    }
}
