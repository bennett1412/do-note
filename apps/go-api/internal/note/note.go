package note

import (
	"context"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Store struct {
	db *pgxpool.Pool
}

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

type CreateNote struct {
	Title   string `json:"title"`
	Content string `json:"content"`
	Color   int    `json:"color"`
}

type UpdateNote struct {
	Title   *string `json:"title"`
	Content *string `json:"content"`
	Color   *int    `json:"color"`
}

func NewStore(db *pgxpool.Pool) *Store {
	return &Store{db: db}
}

func (s *Store) List(ctx context.Context, userID string) ([]Note, error) {
	query := `
		SELECT id, user_id, title, content, color, is_active, created_at, updated_at
		from notes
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

	if notes == nil {
		notes = []Note{}
	}

	return notes, nil
}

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
			return nil, nil
		}
		return nil, fmt.Errorf("get note: %w", err)
	}
	return &n, nil
}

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
