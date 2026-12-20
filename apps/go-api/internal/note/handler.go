package note

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"strconv"
	"unicode/utf8"

	"github.com/bennett1412/do-note-ts/apps/go-api/internal/auth"
)

const (
	MaxRequestBodyBytes = 512 * 1024 // 512 KB max JSON payload
	MaxTitleRunes       = 500
	MaxContentBytes     = 400 * 1024
	MinColorID          = 1
	MaxColorID          = 6
	DefaultColorID      = 6
)

// NoteStore defines the persistence operations required by Handler.
// "Accept interfaces, return structs" — Store in note.go satisfies this implicitly,
// while unit tests can pass an in-memory mock without needing a live database.
type NoteStore interface {
	List(ctx context.Context, userID string) ([]Note, error)
	GetByID(ctx context.Context, id int64, userID string) (*Note, error)
	Create(ctx context.Context, userID string, input CreateNote) (*Note, error)
	Update(ctx context.Context, id int64, userID string, input UpdateNote) (*Note, error)
	Delete(ctx context.Context, id int64, userID string) error
}

type Handler struct {
	store NoteStore
}

func NewHandler(store NoteStore) *Handler {
	return &Handler{store: store}
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(v); err != nil {
		log.Printf("encode json: %v", err)
	}
}

func writeError(w http.ResponseWriter, status int, message string) {
	writeJSON(w, status, map[string]string{"error": message})
}

func decodeJSON(w http.ResponseWriter, r *http.Request, dst any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, MaxRequestBodyBytes)
	dec := json.NewDecoder(r.Body)
	if err := dec.Decode(dst); err != nil {
		var maxBytesErr *http.MaxBytesError
		if errors.As(err, &maxBytesErr) {
			writeError(w, http.StatusRequestEntityTooLarge, "request body too large")
			return false
		}
		if errors.Is(err, io.EOF) {
			writeError(w, http.StatusBadRequest, "empty request body")
			return false
		}
		writeError(w, http.StatusBadRequest, "invalid JSON")
		return false
	}
	return true
}

func isValidColor(color int) bool {
	return color >= MinColorID && color <= MaxColorID
}

func (h *Handler) HandleList(w http.ResponseWriter, r *http.Request) {
	userID := auth.UserIDFromContext(r.Context())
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

func (h *Handler) HandleGet(w http.ResponseWriter, r *http.Request) {
	userID := auth.UserIDFromContext(r.Context())
	if userID == "" {
		writeError(w, http.StatusUnauthorized, "missing user")
		return
	}

	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeError(w, http.StatusBadRequest, "invalid note id")
		return
	}

	n, err := h.store.GetByID(r.Context(), id, userID)
	if err != nil {
		log.Printf("get note %d: %v", id, err)
		writeError(w, http.StatusInternalServerError, "failed to get note")
		return
	}
	if n == nil {
		writeError(w, http.StatusNotFound, "note not found")
		return
	}

	writeJSON(w, http.StatusOK, n)
}

func (h *Handler) HandleCreate(w http.ResponseWriter, r *http.Request) {
	userID := auth.UserIDFromContext(r.Context())
	if userID == "" {
		writeError(w, http.StatusUnauthorized, "missing user")
		return
	}

	var input CreateNote
	if !decodeJSON(w, r, &input) {
		return
	}

	if input.Color == 0 {
		input.Color = DefaultColorID
	}
	if !isValidColor(input.Color) {
		writeError(w, http.StatusBadRequest, "color must be between 1 and 6")
		return
	}
	if utf8.RuneCountInString(input.Title) > MaxTitleRunes {
		writeError(w, http.StatusBadRequest, "title exceeds maximum length")
		return
	}
	if len(input.Content) > MaxContentBytes {
		writeError(w, http.StatusBadRequest, "content exceeds maximum size")
		return
	}

	n, err := h.store.Create(r.Context(), userID, input)
	if err != nil {
		log.Printf("create note: %v", err)
		writeError(w, http.StatusInternalServerError, "failed to create note")
		return
	}

	writeJSON(w, http.StatusCreated, n)
}

func (h *Handler) HandleUpdate(w http.ResponseWriter, r *http.Request) {
	userID := auth.UserIDFromContext(r.Context())
	if userID == "" {
		writeError(w, http.StatusUnauthorized, "missing user")
		return
	}

	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeError(w, http.StatusBadRequest, "invalid note id")
		return
	}

	var input UpdateNote
	if !decodeJSON(w, r, &input) {
		return
	}

	if input.Title == nil && input.Content == nil && input.Color == nil {
		writeError(w, http.StatusBadRequest, "at least one field must be provided")
		return
	}
	if input.Title != nil && utf8.RuneCountInString(*input.Title) > MaxTitleRunes {
		writeError(w, http.StatusBadRequest, "title exceeds maximum length")
		return
	}
	if input.Content != nil && len(*input.Content) > MaxContentBytes {
		writeError(w, http.StatusBadRequest, "content exceeds maximum size")
		return
	}
	if input.Color != nil && !isValidColor(*input.Color) {
		writeError(w, http.StatusBadRequest, "color must be between 1 and 6")
		return
	}

	n, err := h.store.Update(r.Context(), id, userID, input)
	if err != nil {
		log.Printf("update note %d: %v", id, err)
		writeError(w, http.StatusInternalServerError, "failed to update note")
		return
	}
	if n == nil {
		writeError(w, http.StatusNotFound, "note not found")
		return
	}

	writeJSON(w, http.StatusOK, n)
}

func (h *Handler) HandleDelete(w http.ResponseWriter, r *http.Request) {
	userID := auth.UserIDFromContext(r.Context())
	if userID == "" {
		writeError(w, http.StatusUnauthorized, "missing user")
		return
	}

	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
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

func (h *Handler) RegisterRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/notes", h.HandleList)
	mux.HandleFunc("GET /api/notes/{id}", h.HandleGet)
	mux.HandleFunc("POST /api/notes", h.HandleCreate)
	mux.HandleFunc("PATCH /api/notes/{id}", h.HandleUpdate)
	mux.HandleFunc("DELETE /api/notes/{id}", h.HandleDelete)
}
