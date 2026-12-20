package main

import (
	"context"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/bennett1412/do-note-ts/apps/go-api/internal/auth"
	"github.com/bennett1412/do-note-ts/apps/go-api/internal/config"
	"github.com/bennett1412/do-note-ts/apps/go-api/internal/database"
	"github.com/bennett1412/do-note-ts/apps/go-api/internal/note"
	"github.com/joho/godotenv"
)

func runHealthcheck(port string) int {
	client := &http.Client{Timeout: 3 * time.Second}
	resp, err := client.Get("http://127.0.0.1:" + port + "/health")
	if err != nil {
		return 1
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return 1
	}
	return 0
}

func main() {
	if len(os.Args) > 1 && os.Args[1] == "-healthcheck" {
		port := os.Getenv("PORT")
		if port == "" {
			port = "8080"
		}
		os.Exit(runHealthcheck(port))
	}

	if err := godotenv.Load(); err != nil {
		log.Println("no .env file found, relying on system env vars")
	}

	cfg := config.Load()
	ctx := context.Background()

	db, err := database.Connect(ctx, cfg.DatabaseURL)
	if err != nil {
		log.Fatalf("database: %v", err)
	}
	defer db.Close()

	// Protected API mux: requires valid Supabase JWT + per-user rate limit
	apiMux := http.NewServeMux()
	noteStore := note.NewStore(db.PgPool())
	noteHandler := note.NewHandler(noteStore)
	noteHandler.RegisterRoutes(apiMux)

	verifier := auth.NewVerifier(cfg.SupabaseURL, cfg.SupabaseJWTSecret)
	limiter := auth.NewRateLimiter(5, 20) // 5 req/s steady, burst 20 per user
	protectedAPI := auth.Middleware(verifier)(limiter.Middleware(apiMux))

	// Root mux separates unauthenticated health checks from protected /api/ routes
	rootMux := http.NewServeMux()
	rootMux.HandleFunc("GET /health", func(w http.ResponseWriter, r *http.Request) {
		pingCtx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()
		w.Header().Set("Content-Type", "application/json")
		if err := db.PgPool().Ping(pingCtx); err != nil {
			w.WriteHeader(http.StatusServiceUnavailable)
			_, _ = w.Write([]byte(`{"status":"degraded"}`))
			return
		}
		_, _ = w.Write([]byte(`{"status":"ok"}`))
	})
	rootMux.Handle("/api/", protectedAPI)

	handler := auth.SecurityHeaders(auth.CORS(cfg.AllowedOrigins)(rootMux))

	srv := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           handler,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       60 * time.Second,
		MaxHeaderBytes:    1 << 16, // 64 KB
	}

	go func() {
		sigCh := make(chan os.Signal, 1)
		signal.Notify(sigCh, syscall.SIGINT, syscall.SIGTERM)
		<-sigCh
		log.Println("shutting down...")

		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := srv.Shutdown(shutdownCtx); err != nil {
			log.Printf("graceful shutdown error: %v", err)
		}
	}()

	log.Printf("listening on :%s", cfg.Port)
	if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
		log.Fatalf("server: %v", err)
	}
	log.Println("stopped")
}
