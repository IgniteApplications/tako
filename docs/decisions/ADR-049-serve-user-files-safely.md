# ADR-049: Serve user files safely — E18 shows an image only by its bytes and sends everything else as a download; every answer with user or repository bytes carries nosniff and CSP sandbox

Status: accepted 2026-12-10. A security fix found by the Files constraint
check ([files-panel-constraints.md](../notes/files-panel-constraints.md),
finding 5); it follows the rule ADR-048 set for E92.

## Context

E18 sent an attachment with a type from its file name: an `.html` as
`text/html`, an `.svg` as `image/svg+xml`. Opened in the browser, its
script ran at Tako's origin, which Tako's API trusts, so it could start
runs. The web UI only shows images inline (`<img>` in the chat view); every
other attachment is a name.

## Decision

- **E18:** an image only when its first bytes say PNG, JPEG, GIF or WebP
  (`image-kind`, as E92), with that type, inline. Anything else (HTML, SVG,
  XML, PDF, text, unknown) as `application/octet-stream` with
  `Content-Disposition: attachment` — a download, whatever its name says.
- **Every answer that carries a user's or a repository's bytes** — E9, E10,
  E18, E19, E47 — has `X-Content-Type-Options: nosniff` and
  `Content-Security-Policy: sandbox`; E18 also on its errors. E90 to E94
  already had them (ADR-048).
- The built web app (static files) keeps its types: they are Tako's own.
  So only its own: a path part that decodes to a `/` (`assets%2F..%2F..`)
  falls back to index.html, as `..` already did; before, it served any file
  on the disk, an `.html` as `text/html` at Tako's origin.

## Consequences

- A `.png` that holds HTML downloads instead of showing; a real image
  named `.txt` shows as the image it is.
- Text attachments no longer open as text in a browser tab; the UI never
  did that.
- No event, no API shape change; only headers and E18's types.

## Revisit when

The UI wants to show a non-image attachment inline (then as `text/plain`
with the same two headers, or as JSON like E91).
