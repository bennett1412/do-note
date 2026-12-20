package config

import (
	"os"
	"strings"
)

type Config struct {
	Port              string
	DatabaseURL       string
	SupabaseURL       string
	SupabaseJWTSecret string
	AllowedOrigins    []string
}

func Load() *Config {
	supabaseURL := strings.TrimRight(strings.TrimSpace(os.Getenv("SUPABASE_URL")), "/")
	jwtSecret := strings.TrimSpace(os.Getenv("SUPABASE_JWT_SECRET"))

	if supabaseURL == "" && jwtSecret == "" {
		panic("missing required auth config: set SUPABASE_URL and/or SUPABASE_JWT_SECRET")
	}

	rawOrigins := getEnv("ALLOWED_ORIGINS", "http://localhost:3000,http://localhost:3001")
	var origins []string
	for _, o := range strings.Split(rawOrigins, ",") {
		trimmed := strings.TrimRight(strings.TrimSpace(o), "/")
		if trimmed != "" && trimmed != "*" {
			origins = append(origins, trimmed)
		}
	}

	return &Config{
		Port:              getEnv("PORT", "8080"),
		DatabaseURL:       requireEnv("DATABASE_URL"),
		SupabaseURL:       supabaseURL,
		SupabaseJWTSecret: jwtSecret,
		AllowedOrigins:    origins,
	}
}

func getEnv(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func requireEnv(key string) string {
	v := strings.TrimSpace(os.Getenv(key))
	if v == "" {
		panic("missing required env: " + key)
	}
	return v
}
