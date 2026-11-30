## Plan

- A token bucket per API key: 60 requests, refilled at 1 per second.
- Anonymous callers share one bucket per IP address.
- Over the limit: `429` with a `Retry-After` header.
