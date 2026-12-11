# Deploying Edigator (hosted)

One container runs everything: the website, the web editor, the REST API, and the MCP endpoint that Claude connects to. Data lives in one folder, `/data`: the accounts database plus each user's projects. Back it up.

## What the server needs

- **CPU and RAM.** Rendering runs headless Chromium plus FFmpeg, and transcription runs Whisper on the CPU.
  - Plan on 2 vCPU and 4 GB RAM for a few users at a time.
  - Each extra export slot needs about 1 vCPU and 1.5 GB.
- **Disk.** The image is about 3 GB including models. On top of that, allow for user storage: Free accounts get 2 GB each, Pro accounts 50 GB.
- **An x86-64 (amd64) server, not ARM.** On x86 the image renders with Google's pinned headless Chrome, which HyperFrames is built and tested on. Google publishes no Linux ARM build, so an ARM server (Hetzner CAX, AWS Graviton, Ampere) falls back to Debian's Chromium. In testing (Dec 2026), that Chromium froze on the first frame of a text-only title card, and the export failed after 5 minutes. Scenes with pictures rendered fine. The same card rendered correctly on x86. On an ARM build machine (such as an Apple Silicon Mac), build with `docker build --platform linux/amd64 .`.
- **HTTPS in front.** Claude's connector and the login cookie both need it. Fly, Render and Railway terminate TLS for you. On a VPS, put Caddy in front (`edigator.example.com { reverse_proxy 127.0.0.1:8080 }`).

## Hosts that work (pick one, nothing is set up yet)

| Host | Why | Notes |
|---|---|---|
| **A VPS** (Hetzner CX32 or similar x86 plan, not the ARM CAX line, about €7/month) | Cheapest for CPU-heavy rendering, with a disk you control | Install Docker and Caddy, then `docker compose up -d`. Set `EDIGATOR_TRUST_PROXY=1`. |
| **Fly.io** | Simple deploys, volumes, TLS | Run `fly launch` with the Dockerfile and add a volume mounted at `/data`. Use a `performance-2x` machine or bigger; shared CPUs render slowly. One machine only (see Limits). |
| **Render / Railway** | A dashboard instead of SSH | Use a Docker service with a persistent disk at `/data`. Pick a 2 GB+ plan; free tiers sleep and have no disk. |

Serverless platforms (Vercel, Lambda, Cloud Run with scale-to-zero) don't fit. Exports run for minutes and need a disk.

## Build and run

```sh
docker build -t edigator .                  # add --build-arg MODELS=0 to skip the Whisper/Kokoro models (captions and voice then don't work)
docker run -d --name edigator -p 127.0.0.1:8080:8080 -v edigator-data:/data \
  -e EDIGATOR_PUBLIC_URL=https://edigator.example.com \
  -e EDIGATOR_TRUST_PROXY=1 \
  -e EDIGATOR_WEBHOOK_SECRET=... \
  edigator
curl -s http://127.0.0.1:8080/healthz      # {"ok":true,"checks":{...}}
```

To try it locally, run `docker compose up --build` and open http://localhost:8344.

## Environment variables

| Variable | Default in the image | What it does |
|---|---|---|
| `EDIGATOR_PUBLIC_URL` | (required) | The address people use, e.g. `https://edigator.example.com`. It sets the allowed Host, the links in emails, and the OAuth issuer for Claude connectors. It must be `https` unless it's localhost. |
| `EDIGATOR_ALLOWED_HOSTS` | the host from `EDIGATOR_PUBLIC_URL` | Comma-separated Host headers to accept (protection against DNS rebinding). |
| `EDIGATOR_TRUST_PROXY` | `0` | Set to `1` behind exactly one proxy (Caddy, Fly, Render), so that rate limits see the real client IP. |
| `EDIGATOR_WEBHOOK_SECRET` | unset (billing off: the webhook returns 503) | The signing secret from your payment provider's webhook settings. |
| `EDIGATOR_EXPORT_CONCURRENCY` | `2` | How many exports render at once across all users. Each user gets at most one running job; the rest wait their turn. |
| `EDIGATOR_HOME` | `/data/projects` | Where projects live. |
| `EDIGATOR_DB` | `$EDIGATOR_HOME/edigator.db` | The accounts database (SQLite). |
| `EDIGATOR_ACCOUNTS` | `1` | Sign-up and login. Leave it on for hosting. |
| `PORT`, `EDIGATOR_HOST` | `8080`, `0.0.0.0` | Where the server listens inside the container. |
| `EDIGATOR_PYTHON`, `EDIGATOR_KOKORO`, `HF_HOME`, `EDIGATOR_WHISPER_MODEL` | set by the image | The speech-to-text and voice setup. |
| `HYPERFRAMES_BROWSER_PATH` | `/usr/bin/chromium` | The browser used for rendering. |

Never commit secrets. Set them in the host's secret store (`fly secrets set`, Render or Railway environment settings, or an `.env` file next to `docker-compose.yml` that stays out of git).

## Things to set up by hand

1. **Payments (Lemon Squeezy, which handles sales tax as merchant of record).**
   - Create a store and a "Pro" subscription product at the price in `apps/web/public/site-config.js` (`priceMonthly`).
   - Paste its checkout link into `checkoutMonthly`. The app adds `checkout[custom][user_id]` and the user's email to the link.
   - In Settings → Webhooks, add `https://<your host>/api/billing/webhook` with these events: `order_created`, `subscription_created`, `subscription_updated`, `subscription_resumed`, `subscription_unpaused`, `subscription_expired` and `order_refunded`.
   - Choose a signing secret and put it in `EDIGATOR_WEBHOOK_SECRET`.
   - Stripe or Gumroad would need their own signature check in `apps/mcp-api/src/billing.ts`.
   - To change a plan by hand: `node apps/mcp-api/src/admin.ts plan someone@example.com pro`.
2. **Email.**
   - Password-reset emails are only logged (`[mail] to=…`) until you connect a provider. That log contains a working reset link, so treat the logs as secret.
   - To connect one, call `setMailer()` in `apps/mcp-api/src/mailer.ts` with your provider's API (for example Postmark, Resend or SES). Read its key from an environment variable.
3. **Legal.** Fill in every `[BRACKET]` in `terms.html`, `privacy.html` and the pricing FAQ (company, address, refund policy, backup retention). Then have them reviewed.
4. **Backups.** Snapshot the `/data` volume daily. The privacy policy should say how long backups are kept.

## Connecting Claude (what users do)

- **claude.ai or Claude Desktop.** Go to Settings → Connectors → Add custom connector and enter `https://<your host>/mcp`. Claude registers itself (OAuth dynamic client registration), the user signs in to Edigator and clicks Allow, and Claude gets a token that only opens that user's projects. Users can disconnect every app under Settings → Connect Claude.
- **Claude Code.** Create a personal key in Settings, then run `claude mcp add --transport http edigator https://<your host>/mcp --header "Authorization: Bearer <key>"`.

## Limits of this setup

- **One server.**
  - Login throttles and the export queue live in memory.
  - The database is SQLite on the volume.
  - Running two copies behind a load balancer would double the export slots and split the rate limits. Scale up (a bigger machine) rather than out.
- **Storage use is added up from disk** on each upload. That's fine for thousands of files per user; past that, keep a running total.
- **Exports render on the web server.** A long 1080p export keeps one export slot and about one CPU busy for its whole length. Other users' exports wait in the queue; they don't slow down each other's renders.
