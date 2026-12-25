# ADR-0003: Premium Has an End Date and Payments Must Match Their Plan

**Status:** Accepted
**Date:** 2026-12-24
**Deciders:** Core Engineering Team
**Applies-To:** `apps/api/src/premium-plans.ts`, `apps/api/src/bot/handlers/payments.ts`, `apps/api/src/bot/handlers/commands.ts`, `apps/api/src/routes/payments.ts`, `services/sessions/src/**`, `infra/db/migrations/**`
**Supersedes:** None
**Overrides-Global:** None

## Y-Summary
In the context of Telegram Stars payments, facing 30-day and yearly plans that never ended and payments credited without checking what was paid, we decided for `users.paid_until` evaluated on read plus one price table that issues and checks invoices, and neglected a scheduled downgrade job, to achieve access that matches the payment, accepting that premium users from before this change stay unlimited until the owner decides.

## Context and Problem Statement
A payment set `plan = 'premium'` forever. Amount and currency were stored but not compared with the plan, `/pro` and the Mini App had separate prices, and the "buy" button under a bot message issued an invoice in the name of the bot itself.

## Decision Drivers
- A paid period ends when it was sold to end; an early renewal loses no days
- Money already taken is never dropped silently
- Exactly one credit per charge (idempotency)

## Imperative Constraints for AI Agents (MUST / MUST NOT)
- **MUST:** Read the plan through `getEffectivePlan` (all `User` objects do). `plan = 'premium'` with `paid_until` in the past means free.
- **MUST:** Extend from the later of now and the current end, in the transaction that stores the charge, with the user row locked.
- **MUST:** Take prices and periods from `PREMIUM_PLANS`; check currency and amount at `pre_checkout_query` and again at `successful_payment`.
- **MUST:** Log a payment that does not match as an error with its charge id, and tell the payer.
- **MUST:** Refuse at `pre_checkout_query` a payer who is not the person named in the invoice, a user whose access is already unlimited, and any payment while the database cannot store it.
- **MUST:** If a payment by someone else completes anyway, credit the person named in the invoice, tell the payer that they did not get Pro, and log an error. The invoice is the only record of whom the period was sold for, and the credit must not depend on who opened the link.
- **MUST:** Look whether the payment schema exists before any DDL: `IF NOT EXISTS` fails for a role that does not own the tables.
- **MUST NOT:** Put an end date on premium with `paid_until IS NULL`, or remove early access, as a side effect of a payment or a migration.
- **MUST NOT:** Take the buyer from `msg.from` of a message under a button: its sender is the bot.

## Considered Options & Rejected Alternatives
1. **Option 1 (Chosen): End date evaluated on read**
   - *Why chosen:* Exact to the second, with no job that can stop running.
2. **Option 2 (Rejected — DO NOT PROPOSE): Scheduled job that sets `plan = 'free'`**
   - *Why rejected:* Access depends on the job running, and a job racing a renewal can remove paid access.
3. **Option 3 (Rejected — DO NOT PROPOSE): Migration that gives existing premium users an end date**
   - *Why rejected:* Takes something from paying users without a decision by the owner. Options are in `docs/runbook.md`.

## Consequences & Trade-offs
- **Positive:** Access follows the payment; both invoice sources share one price.
- **Negative / Cost:** After a price change, invoices issued earlier are refused and must be opened again.

## Verification Gate
- **Check Command:** `pnpm test`
