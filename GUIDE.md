# Building the Do-note Go Backend — A Guided Tutorial

## What we're building

A Go REST API for note CRUD. It lives at `apps/go-api/` inside the existing
`do-note-ts` monorepo. It authenticates requests using the **Supabase JWT**
your Next.js frontend already sends — your existing login flow stays unchanged.

```
do-note-ts/
├── apps/
│   ├── web/          # Next.js frontend (unchanged)
│   └── go-api/       # ← what we're building
│       ├── main.go
│       ├── internal/
│       │   ├── config/
│       │   ├── database/
│       │   ├── auth/
│       │   └── note/
│       ├── migrations/
│       ├── Dockerfile
│       └── go.mod
├── docker-compose.yml
├── Caddyfile
└── package.json         # Next.js (unchanged)
```

```
browser ──→ Next.js (unchanged) ──→ Go API (:8080) ──→ Postgres
                  │
            Supabase Auth
            (unchanged — we just validate the JWT)
```

## Why Go?

| Thing | Why it matters for a VPS backend |
|---|---|
| Single binary deploy | No runtime, no `node_modules`. One `scp` + `systemctl restart`. |
| Low memory | A Go API idle under load uses ~10-20 MB. Node starts at ~50+. |
| Explicit errors | No uncaught promise rejections. You handle every error path. |
| `net/http` is stdlib | You don't *need* a framework. Gin is just sugar on top. |

## How to use this guide

Each section builds on the last. **Type the code yourself** — don't copy-paste.

> **?** = "why" explanation.
> **⚠️** = gotcha / common mistake.

---

## Prerequisites

```bash
go version        # should say go1.25.x
docker --version
```

Start a local Postgres (needed from Part 3 onward):

```bash
docker run -d --name donote-pg \
  -e POSTGRES_USER=postgres \
  -e POSTGRES_PASSWORD=password \
  -e POSTGRES_DB=donote \
  -p 5432:5432 \
  postgres:16-alpine
```

---

## Part 1 — Skeleton and first endpoint

All paths are relative to the repo root (`do-note-ts/`).

```bash
mkdir -p apps/go-api && cd apps/go-api
go mod init github.com/yourname/do-note-ts/apps/go-api
```

### 1.1 — `apps/go-api/main.go`

```go
package main

import (
    "log"
    "net/http"
)

func main() {
    mux := http.NewServeMux()

    mux.HandleFunc("GET /health", func(w http.ResponseWriter, r *http.Request) {
        w.Header().Set("Content-Type", "application/json")
        w.Write([]byte(`{"status":"ok"}`))
    })

    log.Println("listening on :8080")
    log.Fatal(http.ListenAndServe(":8080", mux))
}
```

> **?** Why `net/http` instead of Gin right away? Go's stdlib HTTP server is
> production-grade. Gin is just a thin wrapper. Starting with `net/http` lets
> you understand what Gin is doing before you add the dependency.

Run it:

```bash
go run main.go
# In another terminal:
curl http://localhost:8080/health
```

### 1.2 — `apps/go-api/internal/config/config.go`

```go
package config

import "os"

type Config struct {
    Port        string
    DatabaseURL string
}

func Load() *Config {
    return &Config{
        Port:        getEnv("PORT", "8080"),
        DatabaseURL: requireEnv("DATABASE_URL"),
    }
}

func getEnv(key, fallback string) string {
    if v := os.Getenv(key); v != "" {
        return v
    }
    return fallback
}

func requireEnv(key string) string {
    v := os.Getenv(key)
    if v == "" {
        panic("missing required env: " + key)
    }
    return v
}
```

> **?** Why `internal/`? The Go compiler enforces that packages under `internal/`
> can only be imported by code in the same module. It's Go's equivalent of
> `private` at the module level.

> **?** Why `panic` for a missing env var? During startup, missing config means
> the server can't function — fail fast and loud. Request-time errors should
> never panic, but startup failures should.

Now update `main.go` to use config:

```go
package main

import (
    "log"
    "net/http"

    "github.com/yourname/do-note-ts/apps/go-api/internal/config"
)

func main() {
    cfg := config.Load()

    mux := http.NewServeMux()
    mux.HandleFunc("GET /health", func(w http.ResponseWriter, r *http.Request) {
        w.Header().Set("Content-Type", "application/json")
        w.Write([]byte(`{"status":"ok"}`))
    })

    log.Printf("listening on :%s", cfg.Port)
    log.Fatal(http.ListenAndServe(":"+cfg.Port, mux))
}
```

Create `apps/go-api/.env` (don't commit it):

```env
PORT=8080
DATABASE_URL=postgres://postgres:password@localhost:5432/donote?sslmode=disable
```

Run with:

```bash
DATABASE_URL="postgres://postgres:password@localhost:5432/donote?sslmode=disable" go run .
```

> **?** Why a `Config` struct instead of a global variable? Global mutable state
> makes tests impossible to run in parallel and hides dependencies. Passing config
> explicitly makes it obvious which parts of your code need it.

---

## Part 2 — Connecting to Postgres (pgx)

### 2.1 — Add the dependency

```bash
cd apps/go-api
go get github.com/jackc/pgx/v5/pgxpool
```

> **?** Why pgx and not `database/sql` + `lib/pq`? `pgx` is the de-facto
> Postgres driver for Go. It's faster, supports Postgres-specific features
> (COPY, LISTEN/NOTIFY), and `pgxpool` gives you a production-grade connection
> pool out of the box.

### 2.2 — `apps/go-api/internal/database/db.go`

```go
package database

import (
    "context"
    "fmt"
    "log"
    "time"

    "github.com/jackc/pgx/v5/pgxpool"
)

// Pool wraps a pgxpool connection pool. We define our own type so callers
// don't need to import pgx directly — this keeps the database implementation
// swappable (for testing with mocks, for example).
type Pool struct {
    inner *pgxpool.Pool
}

func Connect(ctx context.Context, databaseURL string) (*Pool, error) {
    cfg, err := pgxpool.ParseConfig(databaseURL)
    if err != nil {
        return nil, fmt.Errorf("parse database URL: %w", err)
    }

    cfg.MaxConns = 10
    cfg.MinConns = 2
    cfg.MaxConnLifetime = 30 * time.Minute
    cfg.MaxConnIdleTime = 5 * time.Minute

    pool, err := pgxpool.NewWithConfig(ctx, cfg)
    if err != nil {
        return nil, fmt.Errorf("create connection pool: %w", err)
    }

    // Verify the connection actually works before returning
    if err := pool.Ping(ctx); err != nil {
        pool.Close()
        return nil, fmt.Errorf("ping database: %w", err)
    }

    log.Println("connected to Postgres")
    return &Pool{inner: pool}, nil
}

func (p *Pool) Close() {
    p.inner.Close()
}

// PgPool exposes the underlying pool for packages that need raw SQL.
// This is intentionally narrow — only the note package will use it.
func (p *Pool) PgPool() *pgxpool.Pool {
    return p.inner
}
```

> **?** Why wrap `pgxpool.Pool` in our own type? If we expose `*pgxpool.Pool`
> directly, every package that imports our database package also imports pgx.
> If we later want to switch drivers or add metrics/logging around queries,
> we'd have to change every caller. Wrapping gives us a single place.

> **?** What's `%w` in `fmt.Errorf`? It wraps the original error so callers
> can use `errors.Is()` or `errors.As()` to check the underlying cause.
> Always use `%w` when wrapping errors.

### 2.3 — `apps/go-api/main.go` (replacing the old version)

```go
package main

import (
    "context"
    "log"
    "net/http"
    "os"
    "os/signal"
    "syscall"
    "time"

    "github.com/yourname/do-note-ts/apps/go-api/internal/config"
    "github.com/yourname/do-note-ts/apps/go-api/internal/database"
)

func main() {
    cfg := config.Load()

    // context.Background() is the root context — it's never cancelled.
    // We use it for startup operations that must complete.
    ctx := context.Background()

    db, err := database.Connect(ctx, cfg.DatabaseURL)
    if err != nil {
        log.Fatalf("database: %v", err)
    }
    defer db.Close()

    mux := http.NewServeMux()
    mux.HandleFunc("GET /health", func(w http.ResponseWriter, r *http.Request) {
        w.Header().Set("Content-Type", "application/json")
        w.Write([]byte(`{"status":"ok"}`))
    })

    srv := &http.Server{
        Addr:    ":" + cfg.Port,
        Handler: mux,
    }

    // Graceful shutdown: catch SIGINT/SIGTERM, give in-flight requests
    // 10 seconds to finish, then exit.
    go func() {
        sigCh := make(chan os.Signal, 1)
        signal.Notify(sigCh, syscall.SIGINT, syscall.SIGTERM)
        <-sigCh
        log.Println("shutting down...")

        shutdownCtx, cancel := context.WithTimeout(
            context.Background(), 10*time.Second,
        )
        defer cancel()
        srv.Shutdown(shutdownCtx)
    }()

    log.Printf("listening on :%s", cfg.Port)
    if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
        log.Fatalf("server: %v", err)
    }
    log.Println("stopped")
}
```

> **?** What is `context.Context`? A context carries deadlines, cancellation
> signals, and request-scoped values across API boundaries. Every function that
> does I/O takes a context as its first parameter.
> **Rule: `ctx context.Context` is always the first parameter. Never store it
> in a struct.**

> **?** Why graceful shutdown? Without it, `Ctrl+C` kills in-flight requests
> mid-write. With it, the server stops accepting new connections and waits for
> existing ones to finish. Table stakes for production.

---

## Part 3 — The note model and database schema

### 3.1 — `apps/go-api/migrations/001_create_notes.sql`

```sql
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

CREATE TABLE notes (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id     UUID NOT NULL,
    title       TEXT NOT NULL DEFAULT '',
    content     TEXT NOT NULL DEFAULT '',
    color       SMALLINT NOT NULL DEFAULT 6,
    is_active   BOOLEAN NOT NULL DEFAULT true,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_notes_user_active
    ON notes (user_id, is_active, updated_at DESC);
```

Apply it:

```bash
docker exec -i donote-pg psql -U postgres -d donote \
  < apps/go-api/migrations/001_create_notes.sql
```

> **⚠️** `color` is no longer a free-form string. It's a small-int **note color ID**
> (`SMALLINT NOT NULL DEFAULT 6`) mapped 1:1 to a constant in the app
> (`NOTE_COLORS` in `utils/common/noteColors.ts` — 1–6). Clients send the numeric
> ID; the app resolves it to the CSS variable. Never persist arbitrary
> client-supplied color strings — validate against the constant list first.

> **?** Why `BIGINT` instead of UUID? Auto-incrementing integers are smaller
> (8 bytes vs 16), faster for B-tree indexes, and sort naturally by insertion
> order. UUIDs are for distributed systems — for a single Postgres instance,
> BIGINT is pragmatic.

> **?** Why `user_id UUID`? Because Supabase's `auth.users` uses UUIDs. We
> store the Supabase user ID directly — no mapping table needed.

### 3.2 — `apps/go-api/internal/note/note.go`

```go
package note

import "time"

// Note is the domain model — matches the database row exactly.
// JSON tags are snake_case because that's what the frontend already uses.
type Note struct {
    ID        int64     `json:"id"`
    UserID    string    `json:"user_id"`
    Title     string    `json:"title"`
    Content   string    `json:"content"`
    Color     int64     `json:"color"`
    IsActive  bool      `json:"is_active"`
    CreatedAt time.Time `json:"created_at"`
    UpdatedAt time.Time `json:"updated_at"`
}

// CreateNote is what the client sends when creating a note.
type CreateNote struct {
    Title   string `json:"title"`
    Content string `json:"content"`
    Color   int `json:"color"`
}

// UpdateNote is what the client sends for PATCH.
// Fields are *string (pointer) so we can distinguish
// "not provided" (nil) from "set to empty" (&"").
type UpdateNote struct {
    Title   *string `json:"title"`
    Content *string `json:"content"`
    Color   *int `json:"color"`
}
```

> **?** Why `*string` in `UpdateNote`? If the client sends `{"title": ""}`,
> we want to set the title to empty. If they send `{}`, we want to leave it
> alone. `*string` is `nil` when absent and `&""` when explicitly empty.
> This is the standard Go pattern for partial updates (PATCH).

---

## Part 4 — Database operations (the Store)

Add to `apps/go-api/internal/note/note.go` (below the types above):

```go
import (
    "context"
    "fmt"

    "github.com/jackc/pgx/v5"
    "github.com/jackc/pgx/v5/pgxpool"
)

// Store handles all database operations for notes.
// It's a plain struct with a pool dependency — no interfaces, no magic.
type Store struct {
    db *pgxpool.Pool
}

func NewStore(db *pgxpool.Pool) *Store {
    return &Store{db: db}
}
```

> **?** Why no interface for Store? Go idiom: "accept interfaces, return structs."
> The package that *uses* Store defines the interface it needs. The package that
> *provides* Store returns the concrete type. Premature interfaces are the #1
> source of over-engineering in Go.

### 4.1 — List notes

```go
// List returns all active notes for a user, newest first.
func (s *Store) List(ctx context.Context, userID string) ([]Note, error) {
    query := `
        SELECT id, user_id, title, content,
               color, is_active, created_at, updated_at
        FROM notes
        WHERE user_id = $1 AND is_active = true
        ORDER BY updated_at DESC
    `

    rows, err := s.db.Query(ctx, query, userID)
    if err != nil {
        return nil, fmt.Errorf("query notes: %w", err)
    }
    defer rows.Close()

    var notes []Note
    for rows.Next() {
        var n Note
        err := rows.Scan(
            &n.ID, &n.UserID, &n.Title, &n.Content,
            &n.Color, &n.IsActive, &n.CreatedAt, &n.UpdatedAt,
        )
        if err != nil {
            return nil, fmt.Errorf("scan note: %w", err)
        }
        notes = append(notes, n)
    }

    if err := rows.Err(); err != nil {
        return nil, fmt.Errorf("iterate notes: %w", err)
    }

    // Return an empty slice, not nil — so JSON is `[]` not `null`
    if notes == nil {
        notes = []Note{}
    }
    return notes, nil
}
```

> **?** Why `defer rows.Close()`? `rows` holds a database connection until
> you close it. `defer` guarantees cleanup even on error paths. Without it,
> you'd leak connections and exhaust the pool.

> **?** Why not `SELECT *`? Listing columns explicitly is self-documenting and
> survives schema changes. If someone drops a column, you get a failure at scan
> time instead of silent breakage.

### 4.2 — Get single note

```go
// GetByID returns a single note, scoped to the user.
// Returns nil, nil when the note doesn't exist (not an error).
func (s *Store) GetByID(ctx context.Context, id int64, userID string) (*Note, error) {
    query := `
        SELECT id, user_id, title, content,
               color, is_active, created_at, updated_at
        FROM notes
        WHERE id = $1 AND user_id = $2 AND is_active = true
    `

    var n Note
    err := s.db.QueryRow(ctx, query, id, userID).Scan(
        &n.ID, &n.UserID, &n.Title, &n.Content,
        &n.Color, &n.IsActive, &n.CreatedAt, &n.UpdatedAt,
    )
    if err != nil {
        if err == pgx.ErrNoRows {
            return nil, nil // not found — caller decides what to do
        }
        return nil, fmt.Errorf("get note: %w", err)
    }
    return &n, nil
}
```

> **?** Why return `nil, nil` for not-found instead of an error? Not finding
> a note isn't exceptional — it's a normal outcome of a GET. Returning `nil, nil`
> lets the HTTP handler choose between 404 and something else.

### 4.3 — Create

```go
// Create inserts a note and returns the full row (including generated fields).
func (s *Store) Create(ctx context.Context, userID string, input CreateNote) (*Note, error) {
    query := `
        INSERT INTO notes (user_id, title, content, color)
        VALUES ($1, $2, $3, $4)
        RETURNING id, user_id, title, content,
                  color, is_active, created_at, updated_at
    `

    var n Note
    err := s.db.QueryRow(
        ctx, query,
        userID, input.Title, input.Content, input.Color,
    ).Scan(
        &n.ID, &n.UserID, &n.Title, &n.Content,
        &n.Color, &n.IsActive, &n.CreatedAt, &n.UpdatedAt,
    )
    if err != nil {
        return nil, fmt.Errorf("create note: %w", err)
    }
    return &n, nil
}
```

> **?** Why `RETURNING`? One query instead of INSERT + SELECT. The database
> generates `id`, `created_at`, and `updated_at` — we get them back without
> a second round-trip.

### 4.4 — Update (PATCH)

```go
// Update applies a partial update. Only non-nil fields in input are changed.
func (s *Store) Update(ctx context.Context, id int64, userID string, input UpdateNote) (*Note, error) {
    // Build the query dynamically based on which fields are provided.
    // Safe because we use parameterized placeholders ($1, $2, ...),
    // NOT string interpolation for user values.
    query := `UPDATE notes SET updated_at = now()`
    args := []any{id, userID}
    argIdx := 3

    if input.Title != nil {
        query += fmt.Sprintf(", title = $%d", argIdx)
        args = append(args, *input.Title)
        argIdx++
    }
    if input.Content != nil {
        query += fmt.Sprintf(", content = $%d", argIdx)
        args = append(args, *input.Content)
        argIdx++
    }
    if input.Color != nil {
        query += fmt.Sprintf(", color = $%d", argIdx)
        args = append(args, *input.Color)
        argIdx++
    }

    query += `
        WHERE id = $1 AND user_id = $2 AND is_active = true
        RETURNING id, user_id, title, content,
                  color, is_active, created_at, updated_at
    `

    var n Note
    err := s.db.QueryRow(ctx, query, args...).Scan(
        &n.ID, &n.UserID, &n.Title, &n.Content,
        &n.Color, &n.IsActive, &n.CreatedAt, &n.UpdatedAt,
    )
    if err != nil {
        if err == pgx.ErrNoRows {
            return nil, nil
        }
        return nil, fmt.Errorf("update note: %w", err)
    }
    return &n, nil
}
```

> **⚠️** Dynamic SQL — isn't that injection? We're building the column names
> and placeholder numbers dynamically, but the VALUES come through `$1, $2`
> parameters. The `$3` in `title = $3` is a placeholder, not string interpolation.
> **Dangerous:** `"WHERE name = '" + userInput + "'"` — never do that.
> **Safe:** `fmt.Sprintf(", title = $%d", argIdx)` + passing the value as a parameter.

### 4.5 — Delete (soft)

```go
// Delete soft-deletes by setting is_active = false.
// Idempotent — calling twice does nothing.
func (s *Store) Delete(ctx context.Context, id int64, userID string) error {
    query := `
        UPDATE notes
        SET is_active = false, updated_at = now()
        WHERE id = $1 AND user_id = $2 AND is_active = true
    `

    tag, err := s.db.Exec(ctx, query, id, userID)
    if err != nil {
        return fmt.Errorf("delete note: %w", err)
    }
    if tag.RowsAffected() == 0 {
        return nil // already deleted or doesn't exist — fine
    }
    return nil
}
```

> **?** Why soft delete? `is_active = false` instead of `DELETE FROM`. This
> preserves referential integrity, enables undo, and makes a "trash" feature
> trivial later. Storage is cheap. Regret is expensive.

---

## Part 5 — HTTP handlers

### 5.1 — `apps/go-api/internal/note/handler.go`

```go
package note

import (
    "encoding/json"
    "log"
    "net/http"
    "strconv"
)

// Handler holds dependencies for HTTP handlers.
// The Store is injected — not imported as a global.
type Handler struct {
    store *Store
}

func NewHandler(store *Store) *Handler {
    return &Handler{store: store}
}
```

### 5.2 — Helpers

```go
// userIDFromContext extracts the authenticated user's Supabase UUID
// from the request context (put there by the auth middleware).
func userIDFromContext(r *http.Request) string {
    id, _ := r.Context().Value("user_id").(string)
    return id
}
```

> **?** `r.Context().Value("user_id").(string)` — what's happening?
> `context.Value()` returns `any` (Go's `interface{}`). The `.(string)` is a
> type assertion — "I believe this is a string." If it isn't, the second return
> value (discarded with `_`) is `false` and we get `""`. We skip the ok-check
> because if the middleware didn't set this, something is fundamentally broken.

```go
// writeJSON sends a JSON response with the given status code.
func writeJSON(w http.ResponseWriter, status int, v any) {
    w.Header().Set("Content-Type", "application/json")
    w.WriteHeader(status)
    if err := json.NewEncoder(w).Encode(v); err != nil {
        log.Printf("encode json: %v", err)
    }
}

// writeError sends a JSON error response.
func writeError(w http.ResponseWriter, status int, message string) {
    writeJSON(w, status, map[string]string{"error": message})
}
```

> **?** Why `json.NewEncoder(w).Encode(v)` instead of `json.Marshal` + `w.Write`?
> `json.Encoder` streams directly to the writer — no intermediate `[]byte`
> allocation. One fewer line. Just good habit.

### 5.3 — List

```go
// HandleList returns all notes for the authenticated user.
func (h *Handler) HandleList(w http.ResponseWriter, r *http.Request) {
    userID := userIDFromContext(r)
    if userID == "" {
        writeError(w, http.StatusUnauthorized, "missing user")
        return
    }

    notes, err := h.store.List(r.Context(), userID)
    if err != nil {
        log.Printf("list notes: %v", err)
        writeError(w, http.StatusInternalServerError, "failed to list notes")
        return
    }

    writeJSON(w, http.StatusOK, notes)
}
```

### 5.4 — Get by ID

```go
func (h *Handler) HandleGet(w http.ResponseWriter, r *http.Request) {
    userID := userIDFromContext(r)
    if userID == "" {
        writeError(w, http.StatusUnauthorized, "missing user")
        return
    }

    // Go 1.22+ supports path params natively via r.PathValue
    id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
    if err != nil {
        writeError(w, http.StatusBadRequest, "invalid note id")
        return
    }

    note, err := h.store.GetByID(r.Context(), id, userID)
    if err != nil {
        log.Printf("get note %d: %v", id, err)
        writeError(w, http.StatusInternalServerError, "failed to get note")
        return
    }
    if note == nil {
        writeError(w, http.StatusNotFound, "note not found")
        return
    }

    writeJSON(w, http.StatusOK, note)
}
```

### 5.5 — Create

```go
func (h *Handler) HandleCreate(w http.ResponseWriter, r *http.Request) {
    userID := userIDFromContext(r)
    if userID == "" {
        writeError(w, http.StatusUnauthorized, "missing user")
        return
    }

    var input CreateNote
    if err := json.NewDecoder(r.Body).Decode(&input); err != nil {
        writeError(w, http.StatusBadRequest, "invalid JSON")
        return
    }

    note, err := h.store.Create(r.Context(), userID, input)
    if err != nil {
        log.Printf("create note: %v", err)
        writeError(w, http.StatusInternalServerError, "failed to create note")
        return
    }

    writeJSON(w, http.StatusCreated, note)
}
```

### 5.6 — Update

```go
func (h *Handler) HandleUpdate(w http.ResponseWriter, r *http.Request) {
    userID := userIDFromContext(r)
    if userID == "" {
        writeError(w, http.StatusUnauthorized, "missing user")
        return
    }

    id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
    if err != nil {
        writeError(w, http.StatusBadRequest, "invalid note id")
        return
    }

    var input UpdateNote
    if err := json.NewDecoder(r.Body).Decode(&input); err != nil {
        writeError(w, http.StatusBadRequest, "invalid JSON")
        return
    }

    note, err := h.store.Update(r.Context(), id, userID, input)
    if err != nil {
        log.Printf("update note %d: %v", id, err)
        writeError(w, http.StatusInternalServerError, "failed to update note")
        return
    }
    if note == nil {
        writeError(w, http.StatusNotFound, "note not found")
        return
    }

    writeJSON(w, http.StatusOK, note)
}
```

### 5.7 — Delete

```go
func (h *Handler) HandleDelete(w http.ResponseWriter, r *http.Request) {
    userID := userIDFromContext(r)
    if userID == "" {
        writeError(w, http.StatusUnauthorized, "missing user")
        return
    }

    id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
    if err != nil {
        writeError(w, http.StatusBadRequest, "invalid note id")
        return
    }

    if err := h.store.Delete(r.Context(), id, userID); err != nil {
        log.Printf("delete note %d: %v", id, err)
        writeError(w, http.StatusInternalServerError, "failed to delete note")
        return
    }

    w.WriteHeader(http.StatusNoContent)
}
```

### 5.8 — Register routes

```go
func (h *Handler) RegisterRoutes(mux *http.ServeMux) {
    mux.HandleFunc("GET /api/notes", h.HandleList)
    mux.HandleFunc("GET /api/notes/{id}", h.HandleGet)
    mux.HandleFunc("POST /api/notes", h.HandleCreate)
    mux.HandleFunc("PATCH /api/notes/{id}", h.HandleUpdate)
    mux.HandleFunc("DELETE /api/notes/{id}", h.HandleDelete)
}
```

> **?** Where's the `/api` prefix? It's right in the route pattern. Go 1.22+
> matches `GET /api/notes` exactly. `{id}` is a wildcard path parameter,
> accessible via `r.PathValue("id")`.

---

## Part 6 — Auth middleware (Supabase JWT)

### 6.1 — Add the JWT library

```bash
cd apps/go-api
go get github.com/golang-jwt/jwt/v5
```

### 6.2 — `apps/go-api/internal/auth/middleware.go`

```go
package auth

import (
    "context"
    "fmt"
    "net/http"
    "strings"
    "time"

    "github.com/golang-jwt/jwt/v5"
)
```

#### Token extraction

```go
func extractBearer(r *http.Request) string {
    auth := r.Header.Get("Authorization")
    if auth == "" {
        return ""
    }
    parts := strings.SplitN(auth, " ", 2)
    if len(parts) != 2 || !strings.EqualFold(parts[0], "bearer") {
        return ""
    }
    return parts[1]
}
```

#### JWT validation

Supabase signs JWTs with **HMAC-SHA256 (HS256)** using your project's JWT secret.
We validate with the secret directly — no need for the JWKS endpoint since we
control the API server.

```go
func validateToken(tokenString, jwtSecret string) (*jwt.RegisteredClaims, error) {
    token, err := jwt.ParseWithClaims(
        tokenString,
        &jwt.RegisteredClaims{},
        func(token *jwt.Token) (any, error) {
            // Validate the algorithm is HMAC
            if _, ok := token.Method.(*jwt.SigningMethodHMAC); !ok {
                return nil, fmt.Errorf(
                    "unexpected signing method: %v",
                    token.Header["alg"],
                )
            }
            return []byte(jwtSecret), nil
        },
        jwt.WithValidMethods([]string{"HS256"}),
        jwt.WithLeeway(30*time.Second),
    )
    if err != nil {
        return nil, fmt.Errorf("parse token: %w", err)
    }

    claims, ok := token.Claims.(*jwt.RegisteredClaims)
    if !ok || !token.Valid {
        return nil, fmt.Errorf("invalid claims")
    }

    return claims, nil
}
```

> **⚠️** Your Supabase JWT secret is **not** the anon key or service_role key.
> Find it at: Supabase Dashboard → Settings → API → JWT Settings → JWT Secret.

#### The middleware

```go
// Middleware validates the Supabase JWT and injects user_id into the request
// context. Returns 401 for missing or invalid tokens.
func Middleware(jwtSecret string) func(http.Handler) http.Handler {
    return func(next http.Handler) http.Handler {
        return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
            token := extractBearer(r)
            if token == "" {
                writeAuthError(w, "missing authorization header")
                return
            }

            claims, err := validateToken(token, jwtSecret)
            if err != nil {
                writeAuthError(w, "invalid token")
                return
            }

            // Inject user_id into context for downstream handlers
            ctx := context.WithValue(r.Context(), "user_id", claims.Subject)
            next.ServeHTTP(w, r.WithContext(ctx))
        })
    }
}

func writeAuthError(w http.ResponseWriter, msg string) {
    w.Header().Set("Content-Type", "application/json")
    w.WriteHeader(http.StatusUnauthorized)
    w.Write([]byte(`{"error":"` + msg + `"}`))
}
```

### 6.3 — CORS

Your Next.js frontend runs on port 3000/3001 while the Go API is on 8080.
Browsers block cross-origin requests unless the server allows them:

```go
func CORS(next http.Handler) http.Handler {
    return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
        w.Header().Set("Access-Control-Allow-Origin", "*")
        w.Header().Set(
            "Access-Control-Allow-Methods",
            "GET, POST, PATCH, DELETE, OPTIONS",
        )
        w.Header().Set(
            "Access-Control-Allow-Headers",
            "Authorization, Content-Type",
        )

        if r.Method == "OPTIONS" {
            w.WriteHeader(http.StatusNoContent)
            return
        }

        next.ServeHTTP(w, r)
    })
}
```

---

## Part 7 — Wiring everything together

### 7.1 — Update `apps/go-api/internal/config/config.go`

Add the JWT secret field to the existing struct:

```go
type Config struct {
    Port              string
    DatabaseURL       string
    SupabaseJWTSecret string
}

func Load() *Config {
    return &Config{
        Port:              getEnv("PORT", "8080"),
        DatabaseURL:       requireEnv("DATABASE_URL"),
        SupabaseJWTSecret: requireEnv("SUPABASE_JWT_SECRET"),
    }
}
```

(The `getEnv` and `requireEnv` helpers stay the same.)

### 7.2 — Replace `apps/go-api/main.go`

```go
package main

import (
    "context"
    "log"
    "net/http"
    "os"
    "os/signal"
    "syscall"
    "time"

    "github.com/yourname/do-note-ts/apps/go-api/internal/auth"
    "github.com/yourname/do-note-ts/apps/go-api/internal/config"
    "github.com/yourname/do-note-ts/apps/go-api/internal/database"
    "github.com/yourname/do-note-ts/apps/go-api/internal/note"
)

func main() {
    cfg := config.Load()
    ctx := context.Background()

    // 1. Connect to database
    db, err := database.Connect(ctx, cfg.DatabaseURL)
    if err != nil {
        log.Fatalf("database: %v", err)
    }
    defer db.Close()

    // 2. Initialize the note store and handler
    noteStore := note.NewStore(db.PgPool())
    noteHandler := note.NewHandler(noteStore)

    // 3. Set up routes
    mux := http.NewServeMux()

    // Public
    mux.HandleFunc("GET /health", func(w http.ResponseWriter, r *http.Request) {
        w.Header().Set("Content-Type", "application/json")
        w.Write([]byte(`{"status":"ok"}`))
    })

    // Authenticated
    noteHandler.RegisterRoutes(mux)

    // 4. Apply middleware
    //
    // Middleware wraps from outside in. Order matters:
    //   Request → CORS → Auth → mux (your handlers)
    //
    // CORS runs first so OPTIONS preflight requests don't get blocked
    // by auth. Auth runs second, injecting user_id into the context.
    // Your handlers run last, already authenticated.
    handler := auth.CORS(
        auth.Middleware(cfg.SupabaseJWTSecret)(mux),
    )

    srv := &http.Server{
        Addr:    ":" + cfg.Port,
        Handler: handler,
    }

    // Graceful shutdown
    go func() {
        sigCh := make(chan os.Signal, 1)
        signal.Notify(sigCh, syscall.SIGINT, syscall.SIGTERM)
        <-sigCh
        log.Println("shutting down...")
        shutdownCtx, cancel := context.WithTimeout(
            context.Background(), 10*time.Second,
        )
        defer cancel()
        srv.Shutdown(shutdownCtx)
    }()

    log.Printf("listening on :%s", cfg.Port)
    if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
        log.Fatalf("server: %v", err)
    }
    log.Println("stopped")
}
```

### 7.3 — Update `apps/go-api/.env`

```env
PORT=8080
DATABASE_URL=postgres://postgres:password@localhost:5432/donote?sslmode=disable
SUPABASE_JWT_SECRET=your-supabase-jwt-secret-here
```

> **⚠️** Get your JWT secret: Supabase Dashboard → Settings → API →
> JWT Settings → JWT Secret. This is the HS256 signing key — NOT the anon
> key and NOT the service_role key.

---

## Part 8 — Running and testing

```bash
# Source the env file and run
cd apps/go-api
set -a && source .env && set +a
go run .

# In another terminal:
# ─── No auth (should fail) ───
curl -i http://localhost:8080/api/notes
# → 401

# ─── Create a note ───
curl -i -X POST http://localhost:8080/api/notes \
  -H "Authorization: Bearer YOUR_SUPABASE_JWT" \
  -H "Content-Type: application/json" \
  -d '{"title":"hello go","content":"first note","color":6}'
# → 201

# ─── List notes ───
curl -i http://localhost:8080/api/notes \
  -H "Authorization: Bearer YOUR_SUPABASE_JWT"
# → 200

# ─── Update ───
curl -i -X PATCH http://localhost:8080/api/notes/1 \
  -H "Authorization: Bearer YOUR_SUPABASE_JWT" \
  -H "Content-Type: application/json" \
  -d '{"title":"updated title"}'
# → 200

# ─── Delete ───
curl -i -X DELETE http://localhost:8080/api/notes/1 \
  -H "Authorization: Bearer YOUR_SUPABASE_JWT"
# → 204
```

> **?** How do I get a valid Supabase JWT? Log into your app in the browser,
> open DevTools → Application → Local Storage → look for `sb-*-auth-token`.
> The `access_token` field is your JWT.

---

## Part 9 — What next

| Step | What |
|---|---|
| Input validation | Title max length, content size limit, valid note color id |
| Rate limiting | Per-user limits using the `user_id` from the JWT |
| Structured logging | Request IDs, structured log fields (`log/slog`) |
| Dockerize | Multi-stage Go build → ~10 MB final image |
| Caddy reverse proxy | TLS termination, rate limiting, static files |
| Connect frontend | Swap `utils/supabase/db_operations.ts` to call `http://localhost:8080/api/notes` with the session's `access_token` in the `Authorization` header |
| Deploy to VPS | `scp` the binary, `systemctl enable donote-api` |

---

## Final project structure

```
do-note-ts/
├── apps/
│   ├── web/                       # Next.js frontend (unchanged)
│   │   ├── pages/
│   │   ├── components/
│   │   └── ...
│   └── go-api/                    # ← the new Go backend
│       ├── main.go
│       ├── go.mod
│       ├── go.sum
│       ├── .env                   # not committed
│       ├── internal/
│       │   ├── config/
│       │   │   └── config.go
│       │   ├── database/
│       │   │   └── db.go
│       │   ├── auth/
│       │   │   └── middleware.go
│       │   └── note/
│       │       ├── note.go        # model + store
│       │       └── handler.go     # HTTP handlers
│       ├── migrations/
│       │   └── 001_create_notes.sql
│       └── Dockerfile
├── docker-compose.yml
├── Caddyfile
└── package.json                   # Next.js (unchanged)
```

## Key Go concepts you'll internalize

| Concept | Where you used it |
|---|---|
| Explicit dependency injection | `main.go` creates deps, passes to handlers |
| Context for cancellation/deadlines | Every DB call takes `ctx` as first param |
| Error wrapping with `%w` | Every `fmt.Errorf("...: %w", err)` |
| "Accept interfaces, return structs" | Store is a concrete type, no interface |
| Pointers for optional fields | `UpdateNote` uses `*string` |
| Package organization by domain | `internal/note/` has model + store + handlers |
| Middleware pattern | Auth wraps the mux, injects `user_id` |
| Graceful shutdown | Signal handling + `srv.Shutdown()` |
| `defer` for cleanup | `rows.Close()`, `resp.Body.Close()` |