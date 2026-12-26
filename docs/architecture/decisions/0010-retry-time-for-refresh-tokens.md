# ADR 0010: A replaced refresh token works for two more minutes

- **Status:** Accepted
- **Date:** 2026-12

## Context

[ADR 0008](0008-sessions-with-rotating-refresh-tokens.md) treats every second use of a refresh token as theft and ends all sessions of the account. Two honest cases look the same:

- A phone sends a renewal and loses its connection before the reply. It only has the old token. The next try signed the person out on every device.
- Two tabs of the portal renew at the same moment with the same token.

Renewals happen every 15 minutes on phones in the street, so this is not rare.

## Decision

The token replaced by the last renewal is accepted for 120 seconds after that renewal, a little longer than the app's own time-out of 90 seconds. Asking again does not extend the time. Older tokens still end every session. The token that a repeated renewal replaces counts as copied from then on.

Renewals of one session are done one after another under a row lock.

## Alternatives considered

- No retry time (as before): strictest, but signs honest people out.
- Accept the old token until the new one has been used: covers longer outages, but leaves a stolen token valid for up to 15 minutes.
- Return the same new token again: only its hash is stored, and that should stay so.

## Consequences

Someone who steals a refresh token and uses it within two minutes of the owner's renewal is not noticed at once. The owner's next renewal, at most 15 minutes of use later, presents a replaced token and ends every session, the thief's included (`hardening.test.js`).
