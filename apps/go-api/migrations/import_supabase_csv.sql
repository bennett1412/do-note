-- Fallback migration via CSV exported from Supabase Dashboard -> Table Editor -> notes -> Export CSV.
-- Usage on the VPS (assuming notes_export.csv is in the current directory):
--   docker compose exec -T postgres psql -U donote -d donote < apps/go-api/migrations/001_create_notes.sql
--   { cat apps/go-api/migrations/import_supabase_csv.sql; } # see deploy guide for exact one-liner

BEGIN;

CREATE TEMP TABLE supabase_notes_staging (
    id           TEXT,
    note_title   TEXT,
    note_content TEXT,
    color        TEXT,
    "timestamp"  TIMESTAMPTZ,
    creator      UUID
);

-- Load CSV from stdin after the marker in psql, or via \copy:
-- \copy supabase_notes_staging (id, note_title, note_content, color, "timestamp", creator) FROM 'notes_export.csv' WITH (FORMAT csv, HEADER true);

-- Transform & insert function (call after \copy):
CREATE OR REPLACE FUNCTION pg_temp.import_staged_notes() RETURNS INTEGER AS $$
DECLARE
    inserted_count INTEGER;
BEGIN
    INSERT INTO notes (user_id, title, content, color, is_active, created_at, updated_at)
    SELECT
        s.creator,
        COALESCE(s.note_title, ''),
        COALESCE(s.note_content, ''),
        CASE TRIM(COALESCE(s.color, ''))
            WHEN 'var(--note-bg-light-1)' THEN 1
            WHEN '1' THEN 1
            WHEN 'var(--note-bg-light-2)' THEN 2
            WHEN '2' THEN 2
            WHEN 'var(--note-bg-dark-1)'  THEN 3
            WHEN '3' THEN 3
            WHEN 'var(--note-bg-dark-2)'  THEN 4
            WHEN '4' THEN 4
            WHEN 'var(--note-bg-dark-3)'  THEN 5
            WHEN '5' THEN 5
            ELSE 6
        END::SMALLINT,
        true,
        COALESCE(s."timestamp", now()),
        COALESCE(s."timestamp", now())
    FROM supabase_notes_staging s
    WHERE s.creator IS NOT NULL
      AND NOT EXISTS (
          SELECT 1 FROM notes n
          WHERE n.user_id = s.creator
            AND n.title = COALESCE(s.note_title, '')
            AND n.content = COALESCE(s.note_content, '')
            AND n.created_at = COALESCE(s."timestamp", n.created_at)
      );

    GET DIAGNOSTICS inserted_count = ROW_COUNT;
    RETURN inserted_count;
END;
$$ LANGUAGE plpgsql;

COMMIT;
