// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// Contracts used only by tests on a simulated chain. Do NOT deploy them to a real network.

contract TestToken {
    string public name;
    string public symbol;
    uint8 public immutable decimals;
    uint256 public totalSupply;
    mapping(address => uint256) public balanceOf;

    event Transfer(address indexed from, address indexed to, uint256 value);

    constructor(string memory n, string memory s, uint8 d) {
        name = n;
        symbol = s;
        decimals = d;
    }

    function mint(address to, uint256 value) external {
        totalSupply += value;
        balanceOf[to] += value;
        emit Transfer(address(0), to, value);
    }

    function transfer(address to, uint256 value) external virtual returns (bool) {
        _move(msg.sender, to, value);
        return true;
    }

    function _move(address from, address to, uint256 value) internal {
        require(balanceOf[from] >= value, "BEP20: transfer amount exceeds balance");
        unchecked {
            balanceOf[from] -= value;
            balanceOf[to] += value;
        }
        emit Transfer(from, to, value);
    }
}

/// Takes a 5% fee on every transfer.
contract FeeToken is TestToken {
    address public constant SINK = address(0xFEE);

    constructor() TestToken("Fee Token", "FEE", 9) {}

    function transfer(address to, uint256 value) external override returns (bool) {
        uint256 fee = value / 20;
        _move(msg.sender, SINK, fee);
        _move(msg.sender, to, value - fee);
        return true;
    }
}

/// Returns false instead of reverting.
contract FalseToken is TestToken {
    constructor() TestToken("False Token", "FALSE", 18) {}

    function transfer(address, uint256) external pure override returns (bool) {
        return false;
    }
}

/// Honeypot: selling and transferring are blocked.
contract BlockedToken is TestToken {
    constructor() TestToken("Blocked Token", "BLOCK", 18) {}

    function transfer(address, uint256) external pure override returns (bool) {
        revert("Trading not enabled");
    }
}

/// Reports success but moves nothing.
contract SilentToken is TestToken {
    uint256 public calls;

    constructor() TestToken("Silent Token", "SILENT", 18) {}

    function transfer(address, uint256) external override returns (bool) {
        calls++;
        return true;
    }
}

/// The simulation succeeds, but the real execution (tx.gasprice not 0) reverts.
contract LateRevertToken is TestToken {
    bool public broken = true;

    constructor() TestToken("Late Revert", "LATE", 18) {}

    function setBroken(bool b) external {
        broken = b;
    }

    function transfer(address to, uint256 value) external override returns (bool) {
        require(!broken || tx.gasprice == 0, "late revert");
        _move(msg.sender, to, value);
        return true;
    }
}

/// Returns no value, like USDT on Ethereum; bytes32 symbol.
contract LegacyToken {
    bytes32 public constant name = "Legacy Token";
    bytes32 public constant symbol = "LEG";
    uint8 public constant decimals = 6;
    mapping(address => uint256) public balanceOf;

    event Transfer(address indexed from, address indexed to, uint256 value);

    function mint(address to, uint256 value) external {
        balanceOf[to] += value;
    }

    function transfer(address to, uint256 value) external {
        require(balanceOf[msg.sender] >= value);
        balanceOf[msg.sender] -= value;
        balanceOf[to] += value;
        emit Transfer(msg.sender, to, value);
    }
}

/// balanceOf runs forever to break a multicall.
contract GasBombToken {
    string public constant name = "Gas Bomb";
    string public constant symbol = "BOMB";
    uint8 public constant decimals = 18;

    function balanceOf(address) external pure returns (uint256) {
        uint256 x;
        while (true) {
            unchecked {
                x++;
            }
        }
        return x;
    }
}

/// A short version of Multicall3, placed at the standard address on the simulated chain.
contract MiniMulticall3 {
    struct Call3 {
        address target;
        bool allowFailure;
        bytes callData;
    }
    struct Result {
        bool success;
        bytes returnData;
    }

    function aggregate3(Call3[] calldata calls) external payable returns (Result[] memory results) {
        results = new Result[](calls.length);
        for (uint256 i = 0; i < calls.length; i++) {
            (results[i].success, results[i].returnData) = calls[i].target.call(calls[i].callData);
            require(calls[i].allowFailure || results[i].success, "Multicall3: call failed");
        }
    }

    function getEthBalance(address a) external view returns (uint256) {
        return a.balance;
    }
}
