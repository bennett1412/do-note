package main

import (
	"context"
	"flag"
	"fmt"
	"log"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

type legacyNote struct {
	UserID    string
	Title     string
	Content   string
	RawColor  string
	ColorID   int16
	Timestamp time.Time
}

func mapLegacyColor(raw string) int16 {
	trimmed := strings.TrimSpace(raw)
	switch trimmed {
	case "var(--note-bg-light-1)", "1":
		return 1
	case "var(--note-bg-light-2)", "2":
		return 2
	case "var(--note-bg-dark-1)", "3":
		return 3
	case "var(--note-bg-dark-2)", "4":
		return 4
	case "var(--note-bg-dark-3)", "5":
		return 5
	case "var(--note-bg-dark-4)", "6", "":
		return 6
	default:
		if n, err := strconv.Atoi(trimmed); err == nil && n >= 1 && n <= 6 {
			return int16(n)
		}
		return 6
	}
}

func main() {
	dryRun := flag.Bool("dry-run", false, "Read from Supabase and validate mapping without writing to target DB")
	flag.Parse()

	srcURL := strings.TrimSpace(os.Getenv("SOURCE_DATABASE_URL"))
	dstURL := strings.TrimSpace(os.Getenv("TARGET_DATABASE_URL"))
	if srcURL == "" {
		log.Fatal("missing SOURCE_DATABASE_URL (Supabase Postgres connection URI)")
	}
	if !*dryRun && dstURL == "" {
		log.Fatal("missing TARGET_DATABASE_URL (VPS Postgres connection URI)")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()

	// Use SimpleProtocol on source so Supabase transaction pooler (port 6543) works seamlessly.
	srcCfg, err := pgx.ParseConfig(srcURL)
	if err != nil {
		log.Fatalf("parse SOURCE_DATABASE_URL: %v", err)
	}
	srcCfg.DefaultQueryExecMode = pgx.QueryExecModeSimpleProtocol

	srcConn, err := pgx.ConnectConfig(ctx, srcCfg)
	if err != nil {
		log.Fatalf("connect to Supabase DB: %v", err)
	}
	defer srcConn.Close(ctx)

	rows, err := srcConn.Query(ctx, `
		SELECT
			creator::text,
			COALESCE(note_title, ''),
			COALESCE(note_content, ''),
			COALESCE(color::text, ''),
			COALESCE(timestamp, now())
		FROM public.notes
		ORDER BY timestamp ASC
	`)
	if err != nil {
		log.Fatalf("query Supabase public.notes: %v", err)
	}

	var notes []legacyNote
	for rows.Next() {
		var n legacyNote
		if err := rows.Scan(&n.UserID, &n.Title, &n.Content, &n.RawColor, &n.Timestamp); err != nil {
			rows.Close()
			log.Fatalf("scan source note: %v", err)
		}
		n.ColorID = mapLegacyColor(n.RawColor)
		notes = append(notes, n)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		log.Fatalf("iterate source notes: %v", err)
	}

	log.Printf("fetched %d notes from Supabase", len(notes))
	if *dryRun {
		for i, n := range notes {
			if i < 5 {
				fmt.Printf("  sample[%d]: user=%s title=%q color=%q->%d ts=%s\n",
					i, n.UserID, n.Title, n.RawColor, n.ColorID, n.Timestamp.Format(time.RFC3339))
			}
		}
		log.Println("dry-run complete; no changes written")
		return
	}

	dstConn, err := pgx.Connect(ctx, dstURL)
	if err != nil {
		log.Fatalf("connect to target VPS DB: %v", err)
	}
	defer dstConn.Close(ctx)

	tx, err := dstConn.Begin(ctx)
	if err != nil {
		log.Fatalf("begin target tx: %v", err)
	}
	defer tx.Rollback(ctx)

	_, err = tx.Exec(ctx, `
		CREATE TABLE IF NOT EXISTS notes (
			id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
			user_id     UUID NOT NULL,
			title       TEXT NOT NULL DEFAULT '',
			content     TEXT NOT NULL DEFAULT '',
			color       SMALLINT NOT NULL DEFAULT 6,
			is_active   BOOLEAN NOT NULL DEFAULT true,
			created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
			updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
		);
		CREATE INDEX IF NOT EXISTS idx_notes_user_active
			ON notes (user_id, is_active, updated_at DESC);
	`)
	if err != nil {
		log.Fatalf("ensure target schema: %v", err)
	}

	inserted, skipped := 0, 0
	for _, n := range notes {
		var exists bool
		err := tx.QueryRow(ctx, `
			SELECT EXISTS (
				SELECT 1 FROM notes
				WHERE user_id = $1::uuid AND title = $2 AND content = $3 AND created_at = $4
			)
		`, n.UserID, n.Title, n.Content, n.Timestamp).Scan(&exists)
		if err != nil {
			log.Fatalf("check duplicate note: %v", err)
		}
		if exists {
			skipped++
			continue
		}

		_, err = tx.Exec(ctx, `
			INSERT INTO notes (user_id, title, content, color, is_active, created_at, updated_at)
			VALUES ($1::uuid, $2, $3, $4, true, $5, $5)
		`, n.UserID, n.Title, n.Content, n.ColorID, n.Timestamp)
		if err != nil {
			log.Fatalf("insert note: %v", err)
		}
		inserted++
	}

	if err := tx.Commit(ctx); err != nil {
		log.Fatalf("commit migration: %v", err)
	}

	log.Printf("migration finished: %d inserted, %d already-present skipped", inserted, skipped)
}
