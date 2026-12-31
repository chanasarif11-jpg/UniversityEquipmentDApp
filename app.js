const $ = id => document.getElementById(id);
const ABI = [
  "function admin() view returns (address)",
  "function getItemCount() view returns (uint256)",
  "function items(uint256) view returns (uint256 id,string name,uint8 status,address borrower,uint256 dueTime,uint256 returnRequestedAt)",
  "function addItem(string)", "function updateItemName(uint256,string)",
  "function borrowItem(uint256) payable", "function requestReturn(uint256)", "function confirmReturn(uint256)",
  "function withdrawRefund()", "function withdrawPenalties()",
  "function refunds(address) view returns (uint256)", "function collectedPenalties() view returns (uint256)",
  "event ItemAdded(uint256 itemId,string name)", "event ItemNameUpdated(uint256 itemId,string newName)",
  "event ItemBorrowed(uint256 itemId,address student,uint256 deposit)", "event ReturnRequested(uint256 itemId,address student)",
  "event ReturnConfirmed(uint256 itemId,address student,uint256 penalty,uint256 refund)",
  "event RefundWithdrawn(address student,uint256 amount)", "event PenaltiesWithdrawn(address admin,uint256 amount)"
];
const DEPOSIT = ethers.parseEther("0.07"), PERIOD = 180;
const CHAINS = { 1: "Ethereum mainnet", 11155111: "Sepolia", 1337: "Ganache", 5777: "Ganache", 31337: "Hardhat" };
let provider, contract, me, isAdmin = false, items = [], filter = -1, busy = false, chain = "", drawn = "";

const short = a => a.slice(0, 6) + "…" + a.slice(-4);
const eth = v => ethers.formatEther(v) + " ETH";
function toast(text, type) {
  const t = $("toast"); t.textContent = text; t.className = type; t.hidden = false;
  clearTimeout(t.timer); if (type !== "pending") t.timer = setTimeout(() => t.hidden = true, 7000);
}
function explain(e) {
  if (e.code === "ACTION_REJECTED" || e.code === 4001) return "You rejected the request in your wallet. Nothing was sent.";
  if (e.code === "INSUFFICIENT_FUNDS") return "Not enough ETH for the amount plus gas.";
  return e.reason || e.shortMessage || e.message || "Something went wrong. Try again.";
}
function ask(title, rows, ok, input) {
  $("dTitle").textContent = title; $("dOk").textContent = ok;
  $("dRows").replaceChildren(...rows.map(([k, v]) => {
    const d = document.createElement("div"), dt = document.createElement("dt"), dd = document.createElement("dd");
    dt.textContent = k; dd.textContent = v; d.append(dt, dd); return d;
  }));
  $("dInput").hidden = input === undefined; $("dInput").value = input || "";
  const d = $("dialog"); d.returnValue = "no"; d.showModal();
  return new Promise(done => d.addEventListener("close", () => done(d.returnValue === "yes" && (input === undefined || $("dInput").value.trim())), { once: true }));
}

async function connect() {
  try {
    if (!window.ethereum) throw new Error("MetaMask not found. Install it and open this page through Live Server.");
    const address = $("address").value.trim();
    if (!ethers.isAddress(address)) throw new Error("Paste a valid contract address first.");
    provider = new ethers.BrowserProvider(window.ethereum);
    await provider.send("eth_requestAccounts", []);
    if (await provider.getCode(address) === "0x") throw new Error("No contract at this address on the selected network.");
    const signer = await provider.getSigner();
    me = await signer.getAddress();
    contract = new ethers.Contract(address, ABI, signer);
    isAdmin = (await contract.admin()) === me;
    const id = Number((await provider.getNetwork()).chainId);
    chain = (CHAINS[id] || "Unknown network") + " (chain " + id + ")";
    try { localStorage.setItem("labledger", address); } catch {}
    $("wallet").textContent = me; $("network").textContent = chain;
    $("role").textContent = isAdmin ? "Admin" : "Student";
    $("connect").textContent = short(me);
    await refresh();
    toast("Wallet connected.", "success");
  } catch (e) { contract = undefined; toast(explain(e), "error"); }
}

async function refresh() {
  if (!contract) return;
  const count = Number(await contract.getItemCount());
  items = await Promise.all([...Array(count).keys()].map(i => contract.items(i)));
  const [refund, penalties, balance] = await Promise.all([contract.refunds(me), contract.collectedPenalties(), provider.getBalance(me)]);
  $("refund").textContent = eth(refund); $("penalties").textContent = eth(penalties);
  $("balance").textContent = Number(ethers.formatEther(balance)).toFixed(4) + " ETH";
  $("getRefund").disabled = busy || !refund;
  $("getPenalties").disabled = busy || !isAdmin || !penalties;
  $("add").querySelector("button").disabled = busy || !isAdmin;
  render();
}

function render() {
  if (!contract) return;
  const key = [me, busy, filter, isAdmin, ...items.map(i => i.join("|"))].join();
  if (key === drawn) return tick();
  drawn = key;
  const cards = items.filter(i => filter < 0 || Number(i.status) === filter).map(i => {
    const s = Number(i.status), mine = i.borrower === me;
    const card = document.createElement("article"); card.className = "tag s" + s;
    const add = (tag, text, cls = "") => { const el = document.createElement(tag); el.textContent = text; el.className = cls; card.append(el); return el; };
    const button = (text, fn, cls = "solid") => { const b = add("button", text, cls); b.disabled = busy; b.onclick = () => fn().catch(e => toast(explain(e), "error")); };
    add("h3", i.name);
    add("p", "#" + i.id + "  " + ["Available", mine ? "Borrowed by you" : "Borrowed", "Return requested"][s], "state");
    if (s) {
      add("p", "Holder: " + (mine ? "you" : short(i.borrower)));
      card.dataset.due = i.dueTime;
      card.dataset.end = s === 2 ? i.returnRequestedAt : "";
      add("p", "", "time");
      add("progress", "").max = PERIOD;
    }
    if (s === 0) button("Borrow for 0.07 ETH", () => borrow(i));
    if (s === 1 && mine) button("Request return", () => send("Requesting return", () => contract.requestReturn(i.id)));
    if (s === 2 && isAdmin) button("Confirm return", async () => {
      if (await ask("Confirm this return?", [["Item", i.name], ["Check", "The equipment is physically back in the lab"]], "Confirm return"))
        await send("Confirming return", () => contract.confirmReturn(i.id));
    });
    if (isAdmin) button("Correct name", async () => {
      const name = await ask("Correct the item name", [["Current name", i.name]], "Save name", i.name);
      if (name) await send("Saving name", () => contract.updateItemName(i.id, name));
    }, "");
    return card;
  });
  const empty = document.createElement("p"); empty.className = "empty";
  empty.textContent = items.length ? "No items with this status." : "The shelf is empty. The admin can add the first item below.";
  $("items").replaceChildren(...(cards.length ? cards : [empty]));
  tick();
}

// Updates countdowns in place, so buttons are not rebuilt every second.
function tick() {
  for (const card of document.querySelectorAll(".tag[data-due]")) {
    const returned = card.dataset.end !== "";
    const left = Number(card.dataset.due) - (returned ? Number(card.dataset.end) : Math.floor(Date.now() / 1000));
    const fine = Math.min(Math.ceil(Math.max(-left, 0) / 60), 10) * 0.007;
    card.classList.toggle("late", left < 0);
    card.querySelector(".time").textContent = left < 0 ? `Late. Penalty ${fine.toFixed(3)} ETH` : returned ? "Returned on time" : `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")} left`;
    card.querySelector("progress").value = Math.max(left, 0);
  }
}

async function borrow(i) {
  if (await ask("Confirm your deposit", [["Item", i.name], ["Wallet", me], ["Network", chain], ["Amount", "0.07 ETH plus gas"], ["Return within", "3 minutes"]], "Pay deposit"))
    await send("Borrowing " + i.name, () => contract.borrowItem(i.id, { value: DEPOSIT }));
}

async function send(label, make) {
  if (busy) return false;
  if (!contract) { toast("Connect your wallet first.", "error"); return false; }
  busy = true; render();
  let ok = false;
  try {
    toast(label + ": approve it in your wallet.", "pending");
    const tx = await make();
    toast(label + ": waiting for confirmation. " + short(tx.hash), "pending");
    const r = await tx.wait();
    showReceipt(tx, r);
    toast(label + ": confirmed in block " + r.blockNumber + ".", "success");
    ok = true;
  } catch (e) { toast(label + " failed. " + explain(e), "error"); }
  busy = false;
  await refresh().catch(e => toast(explain(e), "error"));
  return ok;
}

function showReceipt(tx, r) {
  const call = contract.interface.parseTransaction(tx);
  const logs = r.logs.map(l => contract.interface.parseLog(l)).filter(Boolean)
    .map(l => "  " + l.name + "(" + l.fragment.inputs.map((p, n) => p.name + ": " + l.args[n]).join(", ") + ")");
  $("receipt").textContent = [
    "Function:     " + call.signature, "Selector:     " + tx.data.slice(0, 10),
    "Arguments:    " + (call.args.join(", ") || "none"), "Hash:         " + tx.hash,
    "Block number: " + r.blockNumber, "Gas used:     " + r.gasUsed, "Value:        " + eth(tx.value),
    "Input data:   " + tx.data, "Event logs:", ...logs
  ].join("\n");
  $("copy").disabled = false;
}

$("connect").onclick = connect;
$("getRefund").onclick = () => send("Withdrawing refund", () => contract.withdrawRefund());
$("getPenalties").onclick = async () => {
  if (await ask("Withdraw penalties?", [["Amount", $("penalties").textContent], ["To", me]], "Withdraw"))
    send("Withdrawing penalties", () => contract.withdrawPenalties());
};
$("add").onsubmit = async e => {
  e.preventDefault();
  const name = $("name").value.trim();
  if (name && await send("Adding " + name, () => contract.addItem(name))) $("name").value = "";
};
$("filters").onclick = e => {
  if (!e.target.dataset.f) return;
  filter = Number(e.target.dataset.f);
  for (const b of $("filters").children) b.classList.toggle("on", b === e.target);
  render();
};
$("copy").onclick = () => navigator.clipboard.writeText($("receipt").textContent).then(() => toast("Receipt copied.", "success"), () => toast("Copy failed. Select the text instead.", "error"));
try { $("address").value = localStorage.getItem("labledger") || ""; } catch {}
$("add").querySelector("button").disabled = true;
setInterval(tick, 1000);                                     // countdowns
setInterval(() => !busy && refresh().catch(() => {}), 6000); // live status
window.ethereum?.on("accountsChanged", () => contract && connect());
window.ethereum?.on("chainChanged", () => location.reload());
