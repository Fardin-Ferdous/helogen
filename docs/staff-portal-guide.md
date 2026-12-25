# Helogen staff portals: a simple guide

This guide explains the four staff portals, page by page, in plain English.
It covers the four test accounts: admin1, finance1, compliance1 and support1 (one per team, since 13 December 2026).

Written 12 December 2026 from the real code. If a page changes later, the code is right and this guide may be old.

---

## Part 1. How the portals work

### Four portals, one for each job

| Portal | Address on your PC | Accounts | Their main job |
| --- | --- | --- | --- |
| Admin | http://admin.localhost:3100 | admin1 | Run the office: settings, prices, website text, staff; can also do every finance, compliance and support job |
| Finance | http://finance.localhost:3100 | finance1 | Money: deposits, withdrawals, payouts, pricing, reports |
| Compliance | http://compliance.localhost:3100 | compliance1 | Rules and safety: ID checks, money-laundering cases, partners |
| Support | http://support.localhost:3100 | support1 | Help customers: tickets, chat, phone checks |

To sign in, use the account email (for example `finance1@helogen.local`).
The password is the part before the @ (for example `finance1`).
This password sign-in works on your PC only. On the live site, staff will sign in with a security key.

On a portal, only that team's staff can sign in. If support1 tries the Finance portal, it says "Use your own portal".
The menu on the left shows only the pages that team may open. If someone types the address of another page, they see "no access".

The old address http://localhost:3100 still works. There, each person sees the pages for all the roles they have.

### One account per team, and the admin approves (updated 13 December 2026)

Each team has one account: admin1, finance1, compliance1 and support1.
There is no "second person" step any more. The old admin2, finance2 and compliance2 test accounts are switched off.

**The admin can do everything.** The Admin portal shows every page, including the finance, compliance and support pages.
When the admin makes a change, it happens at once. No one else has to approve it.

**Finance, compliance and support ask; the admin approves.**
When they make a big or sensitive change, it waits on the **Approvals** page.
Nothing changes until the admin presses **Approve**. If the admin presses **Reject**, nothing happens.
Only an active admin can approve. The database checks this too, so it cannot be skipped.

| What is changed | Who can do it | What happens |
| --- | --- | --- |
| Change a customer's balance by hand | Finance or admin | Finance: waits for the admin. Admin: done at once |
| Export a customer's data | Compliance or admin | Compliance: waits for the admin. Admin: done at once |
| Turn an emergency switch on or off | Finance, compliance or admin | Finance or compliance: waits for the admin. Admin: done at once |
| Invite staff or change their roles | Admin only | Done at once (nobody changes their own access) |
| Change the deposit wallet or payment providers | Finance or admin | Finance: waits for the admin. Admin: done at once |
| Change trading settings (account types, pricing, specs, hours, swaps, A/B book, limits, fees, message wording) | Finance or admin | Finance: waits for the admin. Admin: done at once |
| Change partner plans or partner level shares | Compliance or admin | Compliance: waits for the admin. Admin: done at once |
| Close a customer's open trade from the desk | Finance or admin | Finance: waits for the admin. Admin: done at once |
| API keys and launch sign-offs | Admin only | Done at once |
| Approve a legal text | Admin only | Compliance writes it; the admin approves and publishes it |
| Approve a withdrawal over 1,000 (or one marked risky) | Finance or admin | Finance can approve first, but the money moves only after the admin approves |
| Approve a bank deposit over 1,000 | Finance or admin | Finance can approve first, but the money is credited only after the admin approves |

Smaller withdrawals go out by themselves, and finance can still approve bank deposits up to 1,000 alone, as before.

### Safety rules that apply to everyone

- **Sign-in time:** you are signed out after 15 minutes with no activity, and after 8 hours in any case.
- **Everything is recorded:** every sign-in, search, opened document and decision goes into the audit log. The log cannot be edited or deleted.
- **Customer privacy:** customers are found by exact search only, so nobody can scroll through the whole customer list. Reports show customers by ID number, not by name.
- **Never ask a customer for** their password, 2-step code or full card number.

---

## Part 2. Pages every portal has

Every team sees these four pages.

### Overview
This is the home page after sign-in. It says hello and shows small cards:
- **Waiting for an admin:** for the admin, every request waiting for approval; for others, your own requests still waiting.
- **Withdrawals to approve** (finance only): how many withdrawals are waiting.
- **Open AML cases** (compliance only): how many money-laundering cases are open, and how many are blocking money.
- **Emergency switches:** "All normal", or which pauses are on and until when.
- **Audit log** (admin and compliance): a check that the log is complete and nobody has changed it ("Chain intact").

### Approvals
This is the list of requests waiting for the admin.
The admin can **Approve** or **Reject** each one. Others see their own requests here as "waiting for an admin".
**Recently decided** shows what was approved or rejected lately.
If an approved change failed to apply, **Try again** runs it again.

### Customers
This is where you find one customer. You must type an exact email, phone number or customer ID.
Every search is recorded.

On a customer's page you see:
- **Customer:** status, email, sign-up date and verification level.
- **Money accounts:** each wallet and trading account, with its balance.
- **Recent money activity:** latest deposits, withdrawals and transfers.
- **Verification:** where the customer is in the ID check.

What else you see depends on your team:
- **Support** sees personal data hidden (masked), and can do a **Caller check** (see the Support portal).
- **Compliance** sees the full **Profile** and **Documents**, and can **Ask for export** of the customer's data.
- **Finance** can **Ask for an adjustment** to a balance. The admin must approve it (an admin's own adjustment happens at once), and an adjustment can never be larger than 10,000.

### Copy trading
This page is read only. It shows traders who are being copied and the people copying them.
To stop all copying at once, use **Emergency switches**, then "Pause copy trading". The admin approves it (or does it directly).

---

## Part 3. Admin portal (admin1)

**What admins do:** run the office. They manage settings, prices, the website text, staff and the audit log.
Admins **cannot** approve withdrawals or check ID cards. This is on purpose: the person who sets things up should not also move money or judge customers.

The admin sees every page, and every change the admin makes happens at once.

### OVERVIEW group
- **Overview** and **Approvals:** see Part 2. Admins approve staff changes, data exports, emergency switches, payment settings and trading settings.

### MONEY group
- **Deposits:** a list of all customer deposits, with filters. Admins can **look** only. Approving a bank deposit is finance's job.
- **Withdrawal limits:** how much a customer may withdraw at once, in 24 hours, in 30 days, and how many times a day. Limits are set for each verification level, and can be set for one customer. Only fully verified customers can withdraw. Use **Ask to save limits**; a second person approves.
- **Withdrawal fees:** the fee for each withdrawal method. The fee comes out of the amount, and customers see it and confirm first. A rejected or cancelled withdrawal pays no fee. Use **Ask to save fee**.
- **Deposit wallet:** the company's public crypto address, where customers send USDT and USDC with MetaMask. Never type a private key or seed phrase here. Use **Ask to change**. The admin who approves must check the address letter by letter, and a small test payment should be sent after a change. With no address, MetaMask deposits are off.
- **Payment providers:** the company's bank accounts and e-wallets (bKash, Nagad and others) that customers pay into. Customers see a provider as soon as it is approved and switched on. Card payments need a card company (such as Stripe or SSLCommerz) to be connected by the team.

### TRADING group
These pages decide what customers pay to trade. Finance's changes wait for the admin; the admin's own changes happen at once. Open trades keep the terms they opened with.
- **Account types:** the account kinds customers can open (for example Standard or Raw), with their spread, commission and leverage. New trades use new values within 15 seconds of approval.
- **Pricing groups:** special terms for groups of customers. For a new trade the system uses, in order: the customer's own value, then their group's rule for that symbol, then the group's general rule, then the account type.
- **Contract specs:** for each symbol, how many units are in one lot, the smallest and largest lot, and the highest leverage. A customer's leverage is never higher than the symbol's maximum.
- **Trading hours:** when each market is open (in UTC), plus holidays. While a market is closed, no trade opens or closes, and pending orders, stop loss and take profit wait.
- **Swaps:** the overnight fee for keeping a trade open past the daily rollover. It is a yearly percent of the trade's value. You can also make an account type or a customer **swap-free**.

### DEALING group
- **Open trades:** every open customer trade, priced the way the customer sees it, including commission and swap. To close a trade for a customer, use **Ask to close trade** with a reason. When finance asks, it closes at the market price only after the admin approves; the admin can close it directly.
- **Exposure:** for each symbol, how much customers are buying minus selling (real trades only), and how close the house is to its limit. A "Near the limit" card warns early.
- **A/B book:** B book means Helogen takes the other side of the trade. A book means the trade is copied to an outside liquidity provider (LP). Rules can be set by customer, group or symbol, and finance's changes need the admin's approval. It also shows LP orders that need a look. No real LP is connected yet.
- **MT4/MT5 bridge:** each MT4/MT5 account gets a login on the MetaTrader server, and every money move is sent there in order. This page shows waiting and refused jobs, with **Try again**. Today it runs on a practice (sandbox) server, because no real MetaTrader server is connected.

### REPORTS group
All reports are read only, and customers appear only as numbers or IDs.
- **KPIs:** key numbers for a date range compared with the range before: sign-ups, first deposits, active traders, trades, money in and out, with simple bar charts.
- **Broker income:** what Helogen earned from real trades (spread, commission, swap), by symbol. It warns if the ledger does not match.
- **Income and risk:** income, how customers won or lost, the house result, partner costs, a net figure, and risk right now (how much volume the biggest accounts hold).
- **Money in and out:** deposits and withdrawals with filters and summaries. You can download it as CSV or Excel. Each download is recorded.
- **Regulator reports:** make official reports: a ledger check, client funds, large transactions and an AML summary. Each report is saved forever exactly as it was made, and can be downloaded again.

### CUSTOMERS group
- **Customers:** see Part 2.
- **Partners:** introducing brokers (IBs) who bring clients. Admins can **Approve**, **Reject**, **Suspend** or **Resume** a partner, and set their rate per lot (0 to 20 USD). Partner plans (per lot, a share of income, or a one-time CPA payment) and partner levels (uplines who earn a share on top) need the admin's approval when compliance asks. Partners see their clients only as numbers.
- **Materials:** banners and ad texts for partners. Active ones appear in each partner's Marketing tab. You can **Add banner**, **Add text** or **Archive**.
- **Campaigns:** partners' tracking links, with clicks and sign-ups. A sign-up counts when a new customer joins within an hour of clicking. No IP address is stored.
- **IB report:** for each partner and date range: their clients, new clients, traders, what Helogen earned from those clients, and what the partner earned and has on hold. You can download it as CSV.
- **Copy trading:** see Part 2.

### SYSTEM group
- **Emergency switches:** pause withdrawals, deposits, transfers or copy trading, or put the whole site into read-only mode. Finance or compliance ask to turn a switch on or off and the admin approves; the admin can do it directly. A pause ends by itself after 24 hours unless it is renewed. The customer site follows within 5 seconds.
- **Website content:** every text customers see, in English and Bangla, plus all help articles. Search for a text, edit it, and it goes live within seconds. `{company}`, `{site}` and `{admin}` insert the brand names.
- **Customer messages:** the emails and SMS the system sends. You see the queue and failed messages (**Send again**). Changes to the wording use **Ask to save wording** and need the admin's approval when finance asks.
- **Markets & prices:** the symbols customers can trade (for example BTCUSD, EURUSD, XAUUSD), where each price comes from, and whether each source is live. You can show or hide a symbol, set it to Open, Close only or Paused, and set your markup. **Pause all trading** stops everything at once (a reason is needed). **Price safety limits** decide when a price is too old to trade, and when a sudden jump is ignored.
- **Staff:** invite staff and change their roles. Only the admin changes staff access, at once, and nobody can change their own access. **Make key-registration link** creates a one-time link so a new person can register their security key.
- **Audit log:** a record of every important action by staff and the system: who, what, when. A fingerprint chain proves nothing was changed or deleted.

---

## Part 4. Finance portal (finance1)

**What finance does:** looks after money. Finance approves deposits and withdrawals, sends payouts, manages trading prices and reads the business reports.
Large or sensitive money actions by finance wait for the admin's approval.

### OVERVIEW group
- **Overview:** also shows **Withdrawals to approve**.
- **Approvals:** finance sees its own requests waiting for the admin. Only the admin approves.

### MONEY group
- **Deposits:** all deposits with filters, plus **Waiting for approval** for manual bank and e-wallet deposits. **Approve** a deposit only after you see the money on the company statement with the same pay code. Over 1,000, two finance people must approve. **Reject** if the money never arrived.
- **Withdrawals:** withdrawals waiting for a decision. The customer's money is already held, so it cannot be spent twice. **Approve** or **Reject**. Large or risky withdrawals need two different finance people.
- **Withdrawal history:** every withdrawal, newest first, with search, totals and a CSV download.
- **Payouts:** each approved withdrawal becomes one payout. The payout worker sends it to the provider (bank, bKash, Nagad, crypto) and checks the result. This page shows each provider and anything that needs a look, with **Try again**. Today the providers are practice (sandbox) ones, because no real payout company is connected.
- **Pay by hand:** for payouts no provider can send. **Make batch**, download its file, pay each person yourself, then **Mark paid** or **Mark failed** (or **Mark all paid**). The file has full account details, so keep it safe.
- **Withdrawal limits**, **Withdrawal fees**, **Deposit wallet** and **Payment providers:** the same as in the Admin portal (Part 3). Finance can ask, and the admin approves.

### TRADING group
**Account types**, **Pricing groups**, **Contract specs**, **Trading hours** and **Swaps:** the same as in the Admin portal (Part 3). Finance's changes need the admin's approval.

### DEALING group
**Open trades**, **Exposure**, **A/B book** and **MT4/MT5 bridge:** the same as in the Admin portal (Part 3). A desk close asked by finance needs the admin's approval.

### REPORTS group
**KPIs**, **Broker income**, **Income and risk**, **Money in and out** and **Regulator reports:** the same as in the Admin portal (Part 3).

### CUSTOMERS group
- **Customers:** see Part 2. Finance can also **Ask for an adjustment** to a customer's balance, which the admin must approve.
- **Copy trading:** see Part 2.

### SYSTEM group
- **Emergency switches:** ask to pause withdrawals, deposits, transfers or copy trading. The admin approves it.
- **Markets & prices:** finance can use **Pause all trading** in an emergency (with a reason). Editing symbols and markup is for admins.

---

## Part 5. Compliance portal (compliance1)

**What compliance does:** keeps Helogen within the law and safe from fraud. Compliance checks ID cards, works money-laundering (AML) cases, answers support, reviews partners and invite rewards, and is the only team that sees customers' full personal data.
A data export asked by compliance needs the admin's approval.

### OVERVIEW group
- **Overview:** also shows **Open AML cases** and the audit log check.
- **Approvals:** compliance sees its own requests waiting for the admin. Only the admin approves.

### MONEY group
- **Deposits:** the deposit list, to look at only. Compliance uses it to check suspicious activity.

### REPORTS group
- **Regulator reports:** make and download the official reports (ledger check, client funds, large transactions, AML summary).

### CUSTOMERS group
- **Customers:** see Part 2. Compliance sees the full **Profile** and **Documents**. Opening a document is recorded. Compliance can also **Ask for export** of a customer's data, which the admin approves.
- **Verifications (NID):** customers waiting for their national ID check. Open one to see the NID photos and the profile, side by side with a "How to check" guide. The name on the card must match the profile name exactly. **Approve NID** makes the customer fully verified, so they can deposit and trade. **Reject** with a reason; the customer sees the reason and can upload again.
- **Support:** the same ticket and chat inbox as the support team (see Part 6). Compliance can read and answer tickets.
- **AML cases:** cases opened by the money-laundering rules (for example many deposits and fast withdrawals). A **blocking** case stops all money movement for that customer until it is closed. Write what you checked, then **Close case**.
- **Invite rewards:** rewards that need a human check. Obvious cheating (same device, same card, same identity) is blocked automatically. Cases like "same network only" or "more than 20 rewards in 30 days" come here. **Approve** or **Block**. An approved reward is still held for 30 days.
- **Partners**, **Materials**, **Campaigns** and **IB report:** the same as in the Admin portal (Part 3). Compliance can approve, reject, suspend or resume partners.
- **Copy trading:** see Part 2.
- **Data exports:** your approved data exports. After the admin approves, you can download each one once, within 30 minutes.

### SYSTEM group
- **Emergency switches:** ask to pause money or copy trading if something looks wrong. An admin or finance person approves.
- **Audit log:** the full record of actions, to investigate who did what and when.

---

## Part 6. Support portal (support1)

**What support does:** helps customers. Support answers tickets and live chat, and confirms callers by phone.
Support sees customers' personal data **masked** (partly hidden), and can never move money or change settings. Support has one account, like every team.

### OVERVIEW group
- **Overview** and **Approvals:** support has nothing to approve, but can see the page.

### CUSTOMERS group
- **Customers:** find a customer by exact email, phone or ID. Name, phone and address are partly hidden. On the customer page:
  - **Caller check: support PIN.** When someone phones, ask for their 6-digit support PIN and type it in. You only learn "right" or "wrong", never the PIN itself. Three wrong tries lock it for 1 hour, and the customer is told. Every check is recorded.
- **Support:** the inbox of customer tickets and chats. Open a ticket to read it. **Assign to me** so colleagues know you are on it (or **Unassign me**). Write an **Answer** and **Send**. **Close ticket** when it is solved. Messages are stored encrypted, and opening a ticket is recorded.
  - Never ask for a password, 2-step code or full card number. To confirm who is calling, use the support PIN.
- **Copy trading:** see Part 2 (read only).

---

## Part 7. A short day plan for each account

| Account | Start of day | During the day |
| --- | --- | --- |
| admin1 | Check Overview: switches "All normal", audit chain intact | Approve what finance, compliance and support asked for; update prices, website text and staff when needed |
| finance1 | Approve deposits seen on the bank statement; check Withdrawals | Approve withdrawals (big ones also need the admin), check Payouts, do Pay by hand batches, read KPIs |
| compliance1 | Check Open AML cases and Verifications (NID) | Approve or reject ID cards, close AML cases, review invite rewards and partners, ask for data exports (the admin approves) |
| support1 | Open Support and assign new tickets | Answer tickets and chat, check callers with the support PIN |
