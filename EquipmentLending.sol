// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

contract EquipmentLending {
    address public admin;

    uint256 public constant R = 60;
    uint256 public constant DEPOSIT = 0.07 ether;
    uint256 public constant LOAN_PERIOD = 3 minutes;

    uint256 public ledgerSeed7319;

    enum Status { Available, Borrowed, ReturnRequested }

    struct Item {
        uint256 id;
        string name;
        Status status;
        address borrower;
        uint256 dueTime;
        uint256 returnRequestedAt;
    }

    Item[] public items;
    mapping(address => uint256) public refunds;
    uint256 public collectedPenalties;

    event ItemAdded(uint256 itemId, string name);
    event ItemNameUpdated(uint256 itemId, string newName);
    event ItemBorrowed(uint256 itemId, address student, uint256 deposit);
    event ReturnRequested(uint256 itemId, address student);
    event ReturnConfirmed(uint256 itemId, address student, uint256 penalty, uint256 refund);
    event RefundWithdrawn(address student, uint256 amount);
    event PenaltiesWithdrawn(address admin, uint256 amount);

    modifier onlyAdmin() {
        require(msg.sender == admin, "Only admin allowed");
        _;
    }

    constructor() {
        admin = msg.sender;
    }

    function addItem(string calldata name) external onlyAdmin {
        require(bytes(name).length > 0, "Name required");
        uint256 id = items.length;
        items.push(Item(id, name, Status.Available, address(0), 0, 0));
        emit ItemAdded(id, name);
    }

    function updateItemName(uint256 id, string calldata newName) external onlyAdmin {
        require(id < items.length, "Invalid item");
        require(bytes(newName).length > 0, "Name required");
        items[id].name = newName;
        emit ItemNameUpdated(id, newName);
    }

    function borrowItem(uint256 id) external payable {
        require(id < items.length, "Invalid item");
        require(msg.value == DEPOSIT, "Pay exact deposit");
        Item storage item = items[id];
        require(item.status == Status.Available, "Item not available");

        item.status = Status.Borrowed;
        item.borrower = msg.sender;
        item.dueTime = block.timestamp + LOAN_PERIOD;
        emit ItemBorrowed(id, msg.sender, msg.value);
    }

    function requestReturn(uint256 id) external {
        require(id < items.length, "Invalid item");
        Item storage item = items[id];
        require(item.borrower == msg.sender, "Not your item");
        require(item.status == Status.Borrowed, "Return already requested");

        item.status = Status.ReturnRequested;
        item.returnRequestedAt = block.timestamp;
        emit ReturnRequested(id, msg.sender);
    }

    function confirmReturn(uint256 id) external onlyAdmin {
        require(id < items.length, "Invalid item");
        Item storage item = items[id];
        require(item.status == Status.ReturnRequested, "Return not requested");

        uint256 lateSeconds = item.returnRequestedAt > item.dueTime
            ? item.returnRequestedAt - item.dueTime
            : 0;
        uint256 lateMinutes = (lateSeconds + 59) / 60;
        uint256 penalty = lateMinutes * (DEPOSIT / 10);
        if (penalty > DEPOSIT) penalty = DEPOSIT;

        uint256 refundAmount = DEPOSIT - penalty;
        address student = item.borrower;

        refunds[student] += refundAmount;
        collectedPenalties += penalty;

        item.status = Status.Available;
        item.borrower = address(0);
        item.dueTime = 0;
        item.returnRequestedAt = 0;

        emit ReturnConfirmed(id, student, penalty, refundAmount);
    }

    function withdrawRefund() external {
        uint256 amount = refunds[msg.sender];
        require(amount > 0, "No refund available");

        refunds[msg.sender] = 0;
        (bool success, ) = payable(msg.sender).call{value: amount}("");
        require(success, "Refund transfer failed");

        emit RefundWithdrawn(msg.sender, amount);
    }

    function withdrawPenalties() external onlyAdmin {
        uint256 amount = collectedPenalties;
        require(amount > 0, "No penalties available");

        collectedPenalties = 0;
        (bool success, ) = payable(admin).call{value: amount}("");
        require(success, "Penalty transfer failed");

        emit PenaltiesWithdrawn(admin, amount);
    }

    function getItemCount() external view returns (uint256) {
        return items.length;
    }

    function getItem(uint256 id)
        external
        view
        returns (uint256, string memory, Status, address, uint256)
    {
        require(id < items.length, "Invalid item");
        Item storage item = items[id];
        return (item.id, item.name, item.status, item.borrower, item.dueTime);
    }
}
