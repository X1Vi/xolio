# Security

Xolio reads documents in the browser and has no application backend. Optional AI
requests send the selected passage and question directly to the configured provider
or endpoint. Never publish a shared API key in this frontend or in a `VITE_*`
environment variable; bundled frontend values are public.

API credentials are held in memory for the current page session by default. **Save
key securely** (Reader AI settings) and **Save keys to vault** (Lab → Settings) store
only an AES-256-GCM encrypted vault in localStorage. One password can protect the AI
provider API key and the Meko API key together; legacy provider-only vaults still
unlock with an empty Meko key. The encryption key is derived from a user-supplied vault
password with PBKDF2-HMAC-SHA-256, a random 16-byte salt, and 600,000 iterations. Each
encryption uses a random 12-byte IV. The derived key, the vault password, and the
plaintext API keys are never persisted: after reopening Xolio, unlock the vault with
the password for that browser session from either the Reader or Lab. Unlocking applies
the saved provider identity and base URL, so a vault saved for DeepSeek works even if
the current provider preference changed while it was locked. Encrypted storage requires
a secure context such as HTTPS or localhost. Legacy plaintext saved keys and passphrases
are removed from storage on load and are not restored.

The encrypted vault protects a locked key copied from browser storage, but it does
not protect a key after unlock from same-origin malicious script, an XSS
vulnerability, or a privileged browser extension. Host Xolio on a dedicated origin,
keep its CSP restrictive, use restricted provider keys, and do not save keys on
shared devices. **Lock now** clears the in-memory key; **Forget saved key** and
**Clear AI settings** remove the encrypted vault and saved preferences. A forgotten
vault password cannot be recovered; reset the vault and enter the provider key again.

Lab key overrides, vault-loaded Lab keys, and Meko keys are kept in tab-scoped
sessionStorage (never localStorage), and Lab preferences store only non-secret
provider/model/endpoint fields. Locking or forgetting the vault in Lab clears the
vault-loaded keys from the tab. Lab chats, source text, clusters, and traces may be written to the plain
`xolio-lab.json` snapshot you explicitly choose in a Desktop folder; API keys are
never included, so treat that folder like any other document backup. Same-origin
checks protect the link-fetch and OpenCode proxy routes, and the link fetcher blocks
private/loopback hosts (including IPv4-mapped IPv6).

The production build includes a Content Security Policy in HTML and emits an
`_headers` file. Hosts that do not support that file must configure the equivalent
HTTP headers themselves. `frame-ancestors` and anti-framing protection require
HTTP headers. Remote images in Markdown and AI answers are not loaded. EPUB scripts
are disabled; the production policy also restricts embedded resources. Do not weaken
the policy to make an untrusted document work.

Before a release, run `npm run check` and `npm audit --audit-level=high`. The secret
check detects common token formats and credential files, not every possible secret
or kind of personal data. Review the staged files as well. A failed registry request
does not constitute a clean dependency audit.

If you discover a vulnerability, report it privately to the repository maintainer
or use GitHub's **Report a vulnerability** option when enabled. Do not post active
keys, private books, or personal data in a public issue. If a key was exposed, revoke
or rotate it at the provider; deleting it from the working tree does not revoke it
or remove previous Git history.
