# M-ID onion mirror

An optional Tor v3 hidden service so the sign-in UI is reachable without exposing
the server's IP. It mirrors the same Next.js app on `:3000` (which proxies to the
auth server), so no extra application code is required.

## Run

```bash
# Linux/macOS host with Tor installed
sudo mkdir -p /var/lib/tor/m-id && sudo chown tor /var/lib/tor/m-id
tor -f deploy/tor/torrc
cat /var/lib/tor/m-id/hostname   # your <address>.onion
```

Or in Docker, mount `deploy/tor/torrc` into any Tor image and expose the app's
`3000` port on the same network.

## Notes

- The `.onion` origin is `http://<address>.onion`, so cookies must not require
  `Secure` for the onion host (or serve it over `Onion-Location` from HTTPS).
- Keep `COOKIE_DOMAIN` unset for onion access; it is a different registrable name.
- Do not expose `/admin`, `/developer`, or the database through the hidden
  service. The torrc above only forwards the UI port.
- Add rate limiting in front of the service: onion clients can be anonymous, so
  abuse controls matter more, not less.
