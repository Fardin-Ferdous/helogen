# MetaTrader 4/5 bridge: what we need from MetaQuotes and the bridge vendor

Step 10 built the Helogen side of the bridge (`packages/trading/src/bridge.ts`, tables `bridge_accounts` and
`bridge_sync`, admin page "MT4/MT5 bridge"). It runs against a sandbox server only. A real server needs the items
below. None of them may be pasted into chat or code: secrets go into the vault and reach the worker as environment
variables.

## How the Helogen side works
- The Helogen ledger is the master of every customer's money.
- Each MT4/MT5 account gets a login on the MetaTrader server. We ask for the Helogen account number as the login.
- Every change is sent in order, one account at a time: open account, leverage, trading password, demo balance,
  archive, reinstate, and every money move (deposit, transfer, withdrawal, adjustment, trade result).
- Each job has its own id (`hb-<number>`). The bridge must treat a repeated id as the same request.
- A job the server does not answer is tried again (waits grow to 5 minutes, 30 tries). A job the server refuses
  stops that account's queue; staff press "Try again" on the admin page after fixing the cause.
- The customer's trading password is sealed (AES-256-GCM) in the outbox, opened only to hand it to the server, then
  removed.

## From MetaQuotes (or the white-label provider)
1. A MetaTrader 5 server licence (trade server, history server, access servers) or a white label under a licensed
   broker. New MetaTrader 4 licences may not be available: confirm with MetaQuotes before promising MT4 to customers.
2. Server names for real and demo (we show them to customers; today `Helogen-Real` and `Helogen-Demo`, set in `packages/accounts/src/service.ts`).
3. A manager account with only the rights the bridge needs: create accounts, change leverage and passwords,
   balance operations, enable/disable, read balances and deals. No admin rights.
4. Manager API access for that account (MT5 Manager API or the MT5 Web API), with the API version and docs.
5. Groups on the server matching our account types (`standard`, `cent`, `pro`, `raw`, `zero`), real and demo, with
   the same currency, leverage limits, margin call and stop out levels as the Admin CMS.
6. Symbols on the server with the same names and contract specs as the Admin CMS (or a name map).
7. The login range we may use (our account numbers are 8 to 10 digits).
8. IP allow-listing for the worker's address, and the server's TLS details.

## From the bridge vendor (if a vendor bridge is used instead of our own adapter)
1. API or library documentation for: create account, change leverage, change password, balance operation
   (deposit and withdrawal with a comment), enable/disable account, read balance, read closed deals.
2. Idempotency: a repeated request id returns the first answer (or a way to look a request up by our id).
3. Error codes split into "try again" and "refused for good" (login taken, group missing, not enough money).
4. Timeouts and rate limits, and a test (sandbox) server with its own credentials.
5. A feed of closed deals with deal ticket, login, profit, commission and swap, so trades placed inside MetaTrader
   can be booked into the Helogen ledger. Not built yet: today trades happen in the Helogen Terminal and the server
   only receives the result.
6. Where it runs (their cloud or our server), and how its logs are protected (no passwords in logs).

## What we will add when these arrive
- One class that implements `TradingBridge` for the real server, plus its keys in the vault.
- Booking of closed MetaTrader deals into the ledger (one journal entry per deal ticket, never twice).
- The reconcile check (`BridgeDispatcher.reconcile`) on a schedule, with mismatches on the admin page.
