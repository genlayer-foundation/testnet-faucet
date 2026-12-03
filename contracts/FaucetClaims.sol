// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// The sponsor escrows the full reward. Only its recipient can redeem it.
contract FaucetClaims {
    address public immutable sponsor;
    mapping(address => uint256) public claimable;
    mapping(bytes32 => bool) public reserved;

    event Reserved(bytes32 indexed id, address indexed recipient, uint256 reward, uint256 advance);
    event Claimed(address indexed recipient, uint256 reward);

    constructor(address sponsor_) {
        require(sponsor_ != address(0), "Missing sponsor");
        sponsor = sponsor_;
    }

    function reserve(bytes32 id, address payable recipient, uint256 reward, uint256 deadline) external payable {
        require(msg.sender == sponsor, "Only sponsor");
        require(!reserved[id] && block.timestamp < deadline, "Invalid reservation");
        require(reward > 0 && recipient != address(0), "Invalid reward");
        uint256 advance = msg.value - reward;
        require(advance == 0 || advance == 1 ether, "Invalid advance");
        reserved[id] = true;
        claimable[recipient] += reward;
        emit Reserved(id, recipient, reward, advance);
        if (advance != 0) {
            (bool ok,) = recipient.call{value: advance, gas: 30_000}("");
            require(ok, "Gas advance failed");
        }
    }

    function claim() external {
        uint256 reward = claimable[msg.sender];
        require(reward != 0, "No pending claim");
        delete claimable[msg.sender];
        emit Claimed(msg.sender, reward);
        (bool ok,) = payable(msg.sender).call{value: reward}("");
        require(ok, "Payment failed");
    }
}
