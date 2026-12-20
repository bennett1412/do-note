# Do-Note: Secure VPS Deployment, Data Migration & Go Walkthrough

## Architecture Overview

```mermaid
flowchart LR
    Browser["Browser / PWA"]
    Vercel["Vercel (Next.js)"]
    SupaAuth["Supabase Auth (Google OAuth)"]
    Caddy["Caddy 2 (:443 Auto-TLS)"]
    GoAPI["Go API (:8080, Distroless)"]
    PG[("Postgres 16 (127.0.0.1 / internal)")]
    Gemini["Gemini API (Future AI)"]

    Browser -->|"Static / Pages"| Vercel
    Browser <-->|"OAuth + Session JWT"| SupaAuth
    Browser -->|"HTTPS + Bearer JWT"| Caddy
    Caddy -->|"Internal Docker Net"| GoAPI
    GoAPI -->|"JWKS / HS256 Verify"| SupaAuth
    GoAPI -->|"pgxpool"| PG
    GoAPI -.->|"Server-side GEMINI_API_KEY"| Gemini
```

---

## 1. The ~60 Lines of New Go Idioms (Quick Walkthrough)

Since you already wrote the `pgxpool` and `Store` code by hand, here are the 4 key Go patterns added in the remaining files:

1. **Unexported struct context keys** — [`apps/go-api/internal/auth/middleware.go`](apps/go-api/internal/auth/middleware.go)
   - Instead of `context.WithValue(ctx, "user_id", sub)` (where any package could overwrite `"user_id"`), Go defines an unexported `type userIDKey struct{}`. Only `internal/auth` can construct `userIDKey{}`, and callers read it via `auth.UserIDFromContext(ctx)`.
2. **Consumer-defined interfaces ("Accept interfaces, return structs")** — [`apps/go-api/internal/note/handler.go`](apps/go-api/internal/note/handler.go)
   - `note.NewStore` returns a concrete `*Store`, while `note.NewHandler` accepts a `NoteStore` interface. Go satisfies interfaces implicitly (no `implements` keyword), allowing [`apps/go-api/internal/note/handler_test.go`](apps/go-api/internal/note/handler_test.go) to test every HTTP edge case in milliseconds using an in-memory map.
3. **Sub-mux routing & middleware chaining** — [`apps/go-api/main.go`](apps/go-api/main.go)
   - Wrapping the entire root mux in `auth.Middleware` would block unauthenticated `GET /health` probes from Docker and Caddy. Instead, `/api/` gets its own `apiMux` wrapped in `auth.Middleware` + `limiter.Middleware`, mounted onto `rootMux.Handle("/api/", protectedAPI)`, while `SecurityHeaders` and strict `CORS` wrap `rootMux`.
4. **Defense against Slowloris & OOM** — [`apps/go-api/main.go`](apps/go-api/main.go) & [`apps/go-api/internal/note/handler.go`](apps/go-api/internal/note/handler.go)
   - Go's default `http.ListenAndServe` has **infinite** read/write timeouts. Production Go servers always configure `http.Server` with `ReadHeaderTimeout`, `ReadTimeout`, `WriteTimeout`, and `IdleTimeout`, and wrap `r.Body` in `http.MaxBytesReader(w, r.Body, 512*1024)` before `json.NewDecoder`.

---

## 2. VPS Security Baseline (Ubuntu 24.04 / Debian 12)

> [!CAUTION]
> **Docker bypasses UFW on `0.0.0.0` port mappings.** Publishing `5432:5432` in Docker exposes Postgres to the public internet even when `ufw` denies port 5432. In [`docker-compose.yml`](docker-compose.yml), Postgres is bound strictly to `127.0.0.1:5432:5432` so it is reachable only inside Docker or via an authenticated SSH tunnel.

Run these baseline hardening commands on a fresh VPS as a sudo user (with your SSH key already verified!):

```bash
# 1. System updates + automatic security patches + fail2ban
sudo apt update && sudo apt upgrade -y
sudo apt install -y ufw fail2ban unattended-upgrades curl git
sudo dpkg-reconfigure -plow unattended-upgrades

# 2. Harden SSH (VERIFY key login works in a second terminal before closing!)
sudo sed -i 's/^#\?PermitRootLogin.*/PermitRootLogin no/' /etc/ssh/sshd_config
sudo sed -i 's/^#\?PasswordAuthentication.*/PasswordAuthentication no/' /etc/ssh/sshd_config
sudo systemctl reload ssh

# 3. Firewall: allow only SSH, HTTP (ACME redirect), and HTTPS (TCP + HTTP/3 UDP)
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow 22/tcp
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw allow 443/udp
sudo ufw enable

# 4. Install official Docker Engine + Compose plugin
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker "$USER"
# Log out and back in once so group membership takes effect
```

---

## 3. Deploying the Go API + Postgres + Caddy

1. **Point DNS:** Create an `A` (and optional `AAAA`) record for your API subdomain (e.g. `api.yourdomain.com`) pointing to your VPS IP. *(If using Cloudflare DNS, set it to **DNS Only / Grey Cloud** or SSL mode **Full (Strict)** so Caddy can issue Let's Encrypt certs cleanly.)*
2. **Untrack root `.env` locally and push your branch:**
   ```bash
   # On your Windows dev machine:
   git rm --cached .env
   git add .
   git commit -m "feat: complete hardened Go API, frontend wiring, migration tool, and VPS deploy"
   git push
   ```
3. **Clone & configure `.env` on the VPS:**
   ```bash
   sudo mkdir -p /opt/do-note-ts && sudo chown "$USER:$USER" /opt/do-note-ts
   git clone -b migrate-to-go <YOUR_GIT_REPO_URL> /opt/do-note-ts
   cd /opt/do-note-ts

   cp .env.production.example .env
   chmod 600 .env
   nano .env
   ```
   Fill in:
   - `API_DOMAIN=api.yourdomain.com`
   - `POSTGRES_PASSWORD=$(openssl rand -hex 24)`
   - `SUPABASE_URL=https://<project-ref>.supabase.co`
   - `SUPABASE_JWT_SECRET=<from Supabase Dashboard -> Settings -> API -> JWT Secret>` *(supports both legacy `HS256` and newer `ES256` JWKS automatically)*
   - `ALLOWED_ORIGINS=https://your-vercel-domain.vercel.app`
4. **Launch & verify:**
   ```bash
   docker compose up -d --build
   docker compose ps
   curl -i https://api.yourdomain.com/health
   # Expect: HTTP/2 200  {"status":"ok"}
   ```
5. **Enable automated daily backups (14-day retention):**
   ```bash
   chmod +x /opt/do-note-ts/deploy/backup-db.sh
   sudo mkdir -p /var/backups/donote && sudo chown "$USER:$USER" /var/backups/donote
   /opt/do-note-ts/deploy/backup-db.sh
   (crontab -l 2>/dev/null; echo "15 3 * * * /opt/do-note-ts/deploy/backup-db.sh >> /var/backups/donote/backup.log 2>&1") | crontab -
   ```

---

## 4. Migrating Your Existing Supabase Notes

Your old Supabase `notes` table used `(creator, note_title, note_content, color, timestamp)` with CSS variable strings (`var(--note-bg-dark-4)`), whereas the new VPS table uses `(user_id, title, content, color SMALLINT, is_active, created_at, updated_at)`.

The Docker image already compiles a dedicated migration binary ([`apps/go-api/cmd/migrate-supabase/main.go`](apps/go-api/cmd/migrate-supabase/main.go)) at `/migrate-supabase` that converts colors, preserves timestamps, runs in a single transaction, and skips duplicates if run twice.

### Option A: Direct one-command migration on the VPS (Recommended)
Grab your Supabase Postgres URI from **Supabase Dashboard → Connect → Session Pooler (IPv4 compatible)**, then run on the VPS:

```bash
cd /opt/do-note-ts
source .env

# 1. Dry-run first (reads Supabase, prints sample mappings, writes nothing)
docker compose run --rm \
  -e SOURCE_DATABASE_URL="postgres://postgres.<ref>:<db-password>@aws-0-<region>.pooler.supabase.com:5432/postgres" \
  --entrypoint /migrate-supabase api --dry-run

# 2. Live migration into VPS Postgres
docker compose run --rm \
  -e SOURCE_DATABASE_URL="postgres://postgres.<ref>:<db-password>@aws-0-<region>.pooler.supabase.com:5432/postgres" \
  -e TARGET_DATABASE_URL="postgres://${POSTGRES_USER}:${POSTGRES_PASSWORD}@postgres:5432/${POSTGRES_DB}?sslmode=disable" \
  --entrypoint /migrate-supabase api
```

### Option B: CSV Export Fallback (No Supabase DB Password Needed)
If you prefer exporting `notes.csv` from **Supabase Dashboard → Table Editor → `notes` → Export to CSV**, copy `notes_export.csv` to `/opt/do-note-ts/` on the VPS and use [`apps/go-api/migrations/import_supabase_csv.sql`](apps/go-api/migrations/import_supabase_csv.sql):

```bash
docker cp notes_export.csv "$(docker compose ps -q postgres)":/tmp/notes_export.csv
docker compose exec -T postgres psql -U donote -d donote < apps/go-api/migrations/import_supabase_csv.sql
docker compose exec -T postgres psql -U donote -d donote -c "\copy supabase_notes_staging (id, note_title, note_content, color, \"timestamp\", creator) FROM '/tmp/notes_export.csv' WITH (FORMAT csv, HEADER true); SELECT pg_temp.import_staged_notes();"
docker compose exec -T postgres rm -f /tmp/notes_export.csv
```

---

## 5. Cutting Vercel Over to the VPS API

In **Vercel Dashboard → Your Project → Settings → Environment Variables**:
1. Add `NEXT_PUBLIC_API_URL` = `https://api.yourdomain.com` (no trailing slash).
2. Keep `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` unchanged (still used for Google Sign-In).
3. Redeploy Vercel and create/edit a test note—[`utils/supabase/db_operations.ts`](utils/supabase/db_operations.ts) now sends all CRUD calls straight to your Go API with `Authorization: Bearer <access_token>`.
4. Once verified, you can revoke public access to the old Supabase `public.notes` table (or drop/archive it after keeping a backup) while continuing to use Supabase Auth for free!

---

## 6. Next Up: Adding AI Features on Google AI Pro for $0 Out-of-Pocket

> [!TIP]
> **Claim your Google AI Pro monthly API credits + keep notes private:**
> 1. Open **Google AI Studio** signed in with your Google AI Pro account and claim your **$10/month Google Developer Program Cloud credits** from the sidebar/billing menu.
> 2. Link the credit-backed Cloud Billing account to a dedicated AI Studio project and generate an API key.
> 3. Because the project is attached to a billing account (paid by your included $10/mo credits), **your private notes are covered by Paid Tier data privacy** (not human-reviewed or used to train Google models, unlike the unbilled Free Tier), and **Gemini Flash / Flash-Lite** costs fractions of a cent per 1,000 notes.
> 4. Set a **$10 budget alert** in Google Cloud Billing so you get an email before ever spending $0.01 beyond your free monthly credit.

When you're ready to build AI features:
- Put `GEMINI_API_KEY` **only** in `/opt/do-note-ts/.env` on the VPS (it is already wired into `api` in [`docker-compose.yml`](docker-compose.yml) — **never** put it in Vercel `NEXT_PUBLIC_*`).
- Add a tight per-user daily AI quota in Go (e.g., 50 AI requests/day via [`apps/go-api/internal/auth/ratelimit.go`](apps/go-api/internal/auth/ratelimit.go)) and an endpoint like `POST /api/notes/{id}/ai` (summarize scratchpad, turn messy thoughts into Tiptap task-list JSON, or auto-title untitled notes).
