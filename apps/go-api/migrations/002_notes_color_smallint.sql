-- Backfill legacy free-form color strings to numeric note color IDs,
-- then switch the column to the fixed small-int color reference.
UPDATE notes SET color = 1 WHERE color::text = 'var(--note-bg-light-1)';
UPDATE notes SET color = 2 WHERE color::text = 'var(--note-bg-light-2)';
UPDATE notes SET color = 3 WHERE color::text = 'var(--note-bg-dark-1)';
UPDATE notes SET color = 4 WHERE color::text = 'var(--note-bg-dark-2)';
UPDATE notes SET color = 5 WHERE color::text = 'var(--note-bg-dark-3)';
UPDATE notes SET color = 6 WHERE color::text = 'var(--note-bg-dark-4)';

ALTER TABLE notes ALTER COLUMN color TYPE SMALLINT USING color::smallint;
