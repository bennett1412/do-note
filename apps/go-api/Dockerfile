# Stage 1: Build static Go binaries
FROM golang:1.25-alpine AS builder

WORKDIR /src

# Cache module downloads separately from source changes
COPY go.mod go.sum ./
RUN go mod download

COPY . .

RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/go-api . \
 && CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/migrate-supabase ./cmd/migrate-supabase

# Stage 2: Minimal distroless runtime (nonroot UID 65532, includes CA certs, no shell)
FROM gcr.io/distroless/static-debian12:nonroot

COPY --from=builder /out/go-api /go-api
COPY --from=builder /out/migrate-supabase /migrate-supabase

EXPOSE 8080
USER nonroot:nonroot

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD ["/go-api", "-healthcheck"]

ENTRYPOINT ["/go-api"]
