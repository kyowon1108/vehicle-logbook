// Command app is the company-car driving-log server: JSON API under /api,
// uploaded photos under /uploads and /api/photos, and the built React app
// (WEB_DIR, default /app/web) for every other path.
package main

import (
	"context"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/kyowon1108/breakhackathon/server/internal/ai"
	"github.com/kyowon1108/breakhackathon/server/internal/api"
	"github.com/kyowon1108/breakhackathon/server/internal/erp"
	"github.com/kyowon1108/breakhackathon/server/internal/geo"
	"github.com/kyowon1108/breakhackathon/server/internal/store"
)

func env(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

func main() {
	dataDir := env("DATA_DIR", "./.data")
	uploadDir := env("UPLOAD_DIR", "./.uploads")
	if err := os.MkdirAll(uploadDir, 0o755); err != nil {
		log.Fatalf("upload dir: %v", err)
	}

	st, err := store.Open(dataDir)
	if err != nil {
		log.Fatalf("store: %v", err)
	}
	defer st.Close()
	reset := os.Getenv("RESET_DATA") == "true" || os.Getenv("RESET_DATA") == "1"
	// SEED_DATA: "worksite" = demo of the admin/employee mockups
	// (fixtures/worksite.json, dates moved to today, put on the ERP people and
	// cars when ERP is on; default for APP_ENV=dev), "fixtures" = the test
	// fixtures plus the v2 scenarios (default elsewhere).
	dataset := os.Getenv("SEED_DATA")
	if dataset == "" {
		dataset = "fixtures"
		if env("APP_ENV", "local") == "dev" {
			dataset = "worksite"
		}
	}
	if dataset == "worksite" {
		if reset {
			if err := st.Clear(); err != nil {
				log.Fatalf("reset: %v", err)
			}
		}
	} else {
		if seeded, err := st.SeedIfEmpty(reset); err != nil {
			log.Fatalf("seed: %v", err)
		} else if seeded {
			log.Printf("seeded fixtures into %s", dataDir)
		}
		if err := st.SeedFleetIfMissing(); err != nil {
			log.Fatalf("seed fleet: %v", err)
		}
	}

	extractor := ai.FromEnv()
	erpClient := erp.New(os.Getenv("ERP_BASE_URL"), os.Getenv("ERP_API_KEY"), dataDir)
	srv := api.New(st, extractor, erpClient, api.Config{
		Env:       env("APP_ENV", "local"),
		UploadDir: uploadDir,
		WebDir:    env("WEB_DIR", "/app/web"),
		KakaoKey:  os.Getenv("KAKAO_REST_KEY"),
		Geo:       geo.New(os.Getenv("KAKAO_REST_KEY")),
	})
	// v2 demo trips (docs/plan/09-api.md §12): on by default outside prod.
	if sc := os.Getenv("SEED_SCENARIOS"); dataset != "worksite" && (sc == "true" || sc == "1" || (sc == "" && env("APP_ENV", "local") != "prod")) {
		if ok, err := srv.SeedScenarios(time.Now()); err != nil {
			log.Printf("seed scenarios: %v", err)
		} else if ok {
			log.Printf("seeded v2 demo trips")
		}
	}

	addr := ":" + env("PORT", "8080")
	hs := &http.Server{
		Addr:              addr,
		Handler:           srv.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
	}
	syncCtx, stopSync := context.WithCancel(context.Background())
	defer stopSync()
	// First ERP sync before listening (each ERP call has its own 5s timeout;
	// on failure the fixtures/cache stay as before).
	srv.SyncERP(syncCtx)
	if dataset == "worksite" {
		if ok, err := srv.SeedWorksite(time.Now()); err != nil {
			log.Printf("seed worksite: %v", err)
		} else if ok {
			log.Printf("seeded worksite demo data")
		}
	}
	go srv.RunERPSync(syncCtx)

	go func() {
		log.Printf("listening on %s (env=%s, ai=%s, erp=%v, data=%s, uploads=%s)", addr, env("APP_ENV", "local"), extractor.Name(), erpClient.Enabled(), dataDir, uploadDir)
		if err := hs.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatal(err)
		}
	}()

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, syscall.SIGINT, syscall.SIGTERM)
	<-stop
	// Readings nobody can use any more (photo in no trip) stop now before the
	// store closes.
	srv.StopLooseReadings()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	hs.Shutdown(ctx)
	cancel()
	srv.StopLooseReadings() // uploads that came in while closing
	// Readings of photos already in a trip finish (NFR-407). They get their
	// own time, up to one whole reading, not what the HTTP shutdown left.
	// The container's stop grace period still bounds it.
	done := make(chan struct{})
	go func() { srv.WaitReadings(); close(done) }()
	select {
	case <-done:
	case <-time.After(api.ReadingMaxDuration()):
		log.Printf("shutdown: readings still running after %s", api.ReadingMaxDuration())
	}
}
