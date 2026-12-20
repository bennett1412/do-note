package note

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/bennett1412/do-note-ts/apps/go-api/internal/auth"
)

type memoryStore struct {
	nextID int64
	notes  map[int64]Note
}

func newMemoryStore() *memoryStore {
	return &memoryStore{nextID: 1, notes: make(map[int64]Note)}
}

func (m *memoryStore) List(_ context.Context, userID string) ([]Note, error) {
	out := []Note{}
	for _, n := range m.notes {
		if n.UserID == userID && n.IsActive {
			out = append(out, n)
		}
	}
	return out, nil
}

func (m *memoryStore) GetByID(_ context.Context, id int64, userID string) (*Note, error) {
	n, ok := m.notes[id]
	if !ok || n.UserID != userID || !n.IsActive {
		return nil, nil
	}
	return &n, nil
}

func (m *memoryStore) Create(_ context.Context, userID string, input CreateNote) (*Note, error) {
	now := time.Now().UTC()
	n := Note{
		ID:        m.nextID,
		UserID:    userID,
		Title:     input.Title,
		Content:   input.Content,
		Color:     int64(input.Color),
		IsActive:  true,
		CreatedAt: now,
		UpdatedAt: now,
	}
	m.notes[n.ID] = n
	m.nextID++
	return &n, nil
}

func (m *memoryStore) Update(_ context.Context, id int64, userID string, input UpdateNote) (*Note, error) {
	n, ok := m.notes[id]
	if !ok || n.UserID != userID || !n.IsActive {
		return nil, nil
	}
	if input.Title != nil {
		n.Title = *input.Title
	}
	if input.Content != nil {
		n.Content = *input.Content
	}
	if input.Color != nil {
		n.Color = int64(*input.Color)
	}
	n.UpdatedAt = time.Now().UTC()
	m.notes[id] = n
	return &n, nil
}

func (m *memoryStore) Delete(_ context.Context, id int64, userID string) error {
	n, ok := m.notes[id]
	if ok && n.UserID == userID && n.IsActive {
		n.IsActive = false
		m.notes[id] = n
	}
	return nil
}

func authedReq(method, path, userID, body string) *http.Request {
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	return req.WithContext(auth.WithUserID(req.Context(), userID))
}

func TestNoteHandlerCRUDAndIsolation(t *testing.T) {
	const userA = "11111111-1111-1111-1111-111111111111"
	const userB = "22222222-2222-2222-2222-222222222222"

	mux := http.NewServeMux()
	NewHandler(newMemoryStore()).RegisterRoutes(mux)

	// 1. Create note (color omitted -> defaults to 6)
	recCreate := httptest.NewRecorder()
	mux.ServeHTTP(recCreate, authedReq(http.MethodPost, "/api/notes", userA, `{"title":"Scratchpad","content":"{\"type\":\"doc\"}"}`))
	if recCreate.Code != http.StatusCreated {
		t.Fatalf("create failed: %d %s", recCreate.Code, recCreate.Body.String())
	}
	var created Note
	if err := json.NewDecoder(recCreate.Body).Decode(&created); err != nil {
		t.Fatalf("decode created: %v", err)
	}
	if created.ID != 1 || created.Color != 6 {
		t.Fatalf("unexpected created note: %+v", created)
	}

	// 2. Reject invalid color ID
	recBadColor := httptest.NewRecorder()
	mux.ServeHTTP(recBadColor, authedReq(http.MethodPost, "/api/notes", userA, `{"title":"x","content":"y","color":99}`))
	if recBadColor.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for invalid color, got %d", recBadColor.Code)
	}

	// 3. Reject empty PATCH
	recEmptyPatch := httptest.NewRecorder()
	mux.ServeHTTP(recEmptyPatch, authedReq(http.MethodPatch, "/api/notes/1", userA, `{}`))
	if recEmptyPatch.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for empty patch, got %d", recEmptyPatch.Code)
	}

	// 4. Cross-user isolation: userB cannot access or update userA's note
	recCross := httptest.NewRecorder()
	mux.ServeHTTP(recCross, authedReq(http.MethodGet, "/api/notes/1", userB, ""))
	if recCross.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for cross-user access, got %d", recCross.Code)
	}

	// 5. Partial update by owner
	recPatch := httptest.NewRecorder()
	mux.ServeHTTP(recPatch, authedReq(http.MethodPatch, "/api/notes/1", userA, `{"title":"Updated","color":2}`))
	if recPatch.Code != http.StatusOK {
		t.Fatalf("patch failed: %d %s", recPatch.Code, recPatch.Body.String())
	}

	// 6. Oversized JSON payload -> 413
	hugeJSON := `{"title":"x","content":"` + strings.Repeat("a", MaxRequestBodyBytes+1024) + `"}`
	reqHuge := httptest.NewRequest(http.MethodPost, "/api/notes", bytes.NewReader([]byte(hugeJSON)))
	reqHuge = reqHuge.WithContext(auth.WithUserID(reqHuge.Context(), userA))
	recHuge := httptest.NewRecorder()
	mux.ServeHTTP(recHuge, reqHuge)
	if recHuge.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("expected 413 for oversized body, got %d", recHuge.Code)
	}

	// 7. Delete and confirm 404 afterward
	recDel := httptest.NewRecorder()
	mux.ServeHTTP(recDel, authedReq(http.MethodDelete, "/api/notes/1", userA, ""))
	if recDel.Code != http.StatusNoContent {
		t.Fatalf("expected 204 on delete, got %d", recDel.Code)
	}
	recAfter := httptest.NewRecorder()
	mux.ServeHTTP(recAfter, authedReq(http.MethodGet, "/api/notes/1", userA, ""))
	if recAfter.Code != http.StatusNotFound {
		t.Fatalf("expected 404 after delete, got %d", recAfter.Code)
	}
}
