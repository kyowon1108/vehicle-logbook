package api

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"log"
	"mime/multipart"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/kyowon1108/breakhackathon/server/internal/ai"
	"github.com/kyowon1108/breakhackathon/server/internal/domain"
	"github.com/kyowon1108/breakhackathon/server/internal/exif"
	"github.com/kyowon1108/breakhackathon/server/internal/imgutil"
	"github.com/kyowon1108/breakhackathon/server/internal/rules"
	"github.com/kyowon1108/breakhackathon/server/internal/store"
)

const maxPhotoBytes = 10 << 20

func newPhotoID() string {
	b := make([]byte, 6)
	rand.Read(b)
	return "PH" + strings.ToUpper(hex.EncodeToString(b))
}

func extFor(ct string) string {
	switch ct {
	case "image/png":
		return ".png"
	case "image/heic":
		return ".heic"
	}
	return ".jpg"
}

// readPart reads one uploaded file, enforcing size and type.
func readPart(fh *multipart.FileHeader) ([]byte, string, error) {
	if fh.Size > maxPhotoBytes {
		return nil, "", errf(http.StatusRequestEntityTooLarge, "PHOTO_TOO_LARGE", "사진은 10MB 이하")
	}
	f, err := fh.Open()
	if err != nil {
		return nil, "", err
	}
	defer f.Close()
	b, err := io.ReadAll(io.LimitReader(f, maxPhotoBytes+1))
	if err != nil {
		return nil, "", err
	}
	if len(b) > maxPhotoBytes {
		return nil, "", errf(http.StatusRequestEntityTooLarge, "PHOTO_TOO_LARGE", "사진은 10MB 이하")
	}
	ct := imgutil.Sniff(b)
	if ct == "" {
		return nil, "", errf(http.StatusUnsupportedMediaType, "PHOTO_TYPE", "jpeg/png/heic만 받습니다")
	}
	if err := imgutil.CheckDimensions(b, ct); err != nil {
		if errors.Is(err, imgutil.ErrTooManyPixels) {
			return nil, "", errf(http.StatusRequestEntityTooLarge, "PHOTO_TOO_LARGE", "이미지 해상도가 너무 큽니다(4,000만 화소 이하)")
		}
		return nil, "", errf(http.StatusBadRequest, "PHOTO_INVALID", "손상되었거나 읽을 수 없는 이미지입니다")
	}
	return b, ct, nil
}

// ---------- readings apart from the request (NFR-407) ----------

// odoEvalMeta carries transient timing/token/model metadata for cmd/odo-eval
// when POST /api/odometer/extract is called with eval=1. Never stored.
type odoEvalMeta struct {
	Provider      string `json:"provider"`
	Model         string `json:"model"`
	PromptVersion string `json:"promptVersion"`
	LatencyMs     int    `json:"latencyMs"`
	InputTokens   int    `json:"inputTokens"`
	OutputTokens  int    `json:"outputTokens"`
	OK            bool   `json:"ok"`
	Result        string `json:"result"`
	ErrorCode     string `json:"errorCode"`
	Value         *int   `json:"value"`
	Confidence    string `json:"confidence"`
	DisplayRead   string `json:"displayRead"`
}

// readJob is one odometer reading. done closes once the photo and the trips
// using the photo (FR-109) are updated.
type readJob struct {
	cancel context.CancelFunc
	done   chan struct{}
	dup    *string // set before the reading starts; out and eval only after done
	out    domain.OdoExtract
	eval   *odoEvalMeta
}

type readings struct {
	mu   sync.Mutex
	jobs map[string]*readJob
	wg   sync.WaitGroup
}

func newReadings() *readings {
	return &readings{jobs: map[string]*readJob{}}
}

func (r *readings) get(id string) *readJob {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.jobs[id]
}

// WaitReadings blocks until every running reading has finished (shutdown,
// tests).
func (s *Server) WaitReadings() { s.readings.wg.Wait() }

// ReadingMaxDuration is the longest one reading can run: the model's own
// timeout plus the guard. Shutdown gives readings this long (main).
func ReadingMaxDuration() time.Duration { return ai.Timeout() + readingGuard }

// StopLooseReadings (shutdown) stops at once the readings whose photo is in
// no trip: nobody can use them once the server is down. Readings of photos
// already in a trip go on (NFR-407); WaitReadings waits for them. The check
// and the cancel share one store transaction, as in cancelReading.
func (s *Server) StopLooseReadings() {
	if err := s.st.Do(func(tx *store.Tx) error {
		wd, err := s.loadWorld(tx)
		if err != nil {
			return err
		}
		s.readings.mu.Lock()
		defer s.readings.mu.Unlock()
		for id, job := range s.readings.jobs {
			if !wd.photoKept(id) {
				job.cancel()
			}
		}
		return nil
	}); err != nil {
		log.Printf("stop readings: %v", err)
	}
}

// readingGuard bounds a job whose provider ignores its own timeout.
const readingGuard = 5 * time.Second

// storePhoto saves the original and its record (readStatus pending, or
// skipped for HEIC, which is never sent to the model) and returns the hint
// for the model and the live trip already using the same picture.
func (s *Server) storePhoto(b []byte, ct, vehicleID, side, clientTakenAt string) (domain.Photo, *string, ai.Hint, error) {
	sum := sha256.Sum256(b)
	hash := hex.EncodeToString(sum[:])
	id := newPhotoID()
	rel := filepath.Join("photos", id+extFor(ct))
	abs := filepath.Join(s.cfg.UploadDir, rel)
	if err := os.MkdirAll(filepath.Dir(abs), 0o755); err != nil {
		return domain.Photo{}, nil, ai.Hint{}, err
	}
	if err := os.WriteFile(abs, b, 0o644); err != nil {
		return domain.Photo{}, nil, ai.Hint{}, err
	}

	// EXIF in the file wins; else the client's pre-resize reading.
	var takenAt *string
	if t, ok := exif.TakenAt(b); ok {
		takenAt = domain.Ptr(domain.FormatTime(t))
	} else if clientTakenAt != "" {
		takenAt = domain.NormTime(&clientTakenAt)
	}

	ph := domain.Photo{ID: id, Hash: hash, Path: rel, ContentType: ct, TakenAt: takenAt,
		VehicleID: vehicleID, Side: side, CreatedAt: domain.FormatTime(s.now()), ReadStatus: domain.PhotoPending}
	if ct == "image/heic" {
		ph.ReadStatus = domain.PhotoSkipped
		ph.OdoAi = &domain.OdoAi{Confidence: "low", DisplayRead: "NONE"}
		ph.RetakeReason = "HEIC 사진은 자동으로 읽지 못했습니다. 숫자를 직접 입력하거나 JPEG로 다시 올려 주세요."
	}
	hint := ai.Hint{Side: side}
	var dupTrip *string
	err := s.st.Do(func(tx *store.Tx) error {
		wd, err := s.loadWorld(tx)
		if err != nil {
			return err
		}
		dupTrip = wd.duplicateOf(hash, "")
		if v, ok := wd.vehicles[vehicleID]; ok {
			view := wd.vehicleView(v)
			hint.ExpectedKm = view.LastOdo
			if side == "end" {
				if o := wd.openTripOf(vehicleID, ""); o != nil && o.StartOdo != nil {
					hint.ExpectedKm = domain.Ptr(*o.StartOdo)
				}
			}
		}
		return tx.PutPhoto(&ph)
	})
	return ph, dupTrip, hint, err
}

// duplicateOf: a live trip already using a photo with this hash (note 8),
// other than one that uses the photo itself.
func (w *world) duplicateOf(hash, photoID string) *string {
	self := ""
	if photoID != "" {
		self = "/api/photos/" + photoID
	}
	for _, t := range w.trips {
		if t.Cancelled() {
			continue
		}
		if (t.StartPhotoHash != nil && *t.StartPhotoHash == hash && deref(t.StartPhotoURL) != self) ||
			(t.EndPhotoHash != nil && *t.EndPhotoHash == hash && deref(t.EndPhotoURL) != self) {
			return domain.Ptr(t.ID)
		}
	}
	return nil
}

// photoKept: the photo is attached to a live trip, so its reading goes on
// even when the screen gives up (NFR-407).
func (w *world) photoKept(id string) bool {
	url := "/api/photos/" + id
	for _, t := range w.trips {
		if !t.Cancelled() && (deref(t.StartPhotoURL) == url || deref(t.EndPhotoURL) == url) {
			return true
		}
	}
	return false
}

// extractOf is the answer for a photo in its current reading state.
func extractOf(ph domain.Photo, dup *string) domain.OdoExtract {
	out := domain.OdoExtract{PhotoID: ph.ID, PhotoHash: ph.Hash, DuplicateTripID: dup, TakenAt: ph.TakenAt, RetakeReason: ph.RetakeReason}
	switch ph.Status() {
	case domain.PhotoDone, domain.PhotoSkipped:
		if ph.OdoAi != nil {
			out.OdoAi = *ph.OdoAi
		}
	case domain.PhotoFailed, domain.PhotoCancelled:
		fail := ph.ReadError
		if fail == nil {
			fail = &domain.ExtractError{Code: "AI_FAILED", Message: "사진에서 숫자를 읽지 못했습니다. 숫자를 직접 입력해 주세요."}
		}
		out.OdoAi = domain.OdoAi{Confidence: "low", DisplayRead: "NONE"}
		out.ExtractError = fail
		if out.RetakeReason == "" {
			out.RetakeReason = fail.Message
		}
	}
	return out
}

// readingView is the answer of a no-wait upload and of the status query.
type readingView struct {
	domain.OdoExtract
	ReadStatus string `json:"readStatus"`
}

// startReading stores the photo and starts its reading apart from the
// request. A HEIC photo is marked skipped and its job is done at once.
func (s *Server) startReading(b []byte, ct, vehicleID, side, clientTakenAt string, isEval bool) (*readJob, domain.Photo, error) {
	ph, dup, hint, err := s.storePhoto(b, ct, vehicleID, side, clientTakenAt)
	if err != nil {
		return nil, domain.Photo{}, err
	}
	job := &readJob{done: make(chan struct{}), cancel: func() {}, dup: dup}
	if ph.ReadStatus == domain.PhotoSkipped {
		if isEval {
			job.eval = &odoEvalMeta{Provider: s.ai.Name(), Result: "skipped", ErrorCode: "NOT_READ"}
		}
		job.out = extractOf(ph, dup)
		close(job.done)
		return job, ph, nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), ai.Timeout()+readingGuard)
	job.cancel = cancel
	s.readings.mu.Lock()
	s.readings.jobs[ph.ID] = job
	s.readings.wg.Add(1)
	s.readings.mu.Unlock()
	img, mt := imgutil.ForModel(b, ct)
	go s.runReading(ctx, job, ph, dup, img, mt, hint, isEval)
	return job, ph, nil
}

func (s *Server) runReading(ctx context.Context, job *readJob, ph domain.Photo, dup *string, img []byte, mt string, hint ai.Hint, isEval bool) {
	defer func() {
		job.cancel()
		s.readings.mu.Lock()
		delete(s.readings.jobs, ph.ID)
		s.readings.mu.Unlock()
		close(job.done)
		s.readings.wg.Done()
	}()
	started := time.Now()
	res, err := s.ai.Extract(ctx, img, mt, hint)
	cancelled := err != nil && (errors.Is(ctx.Err(), context.Canceled) || errors.Is(err, context.Canceled))
	if isEval {
		ev := &odoEvalMeta{
			Provider:      res.Usage.Provider,
			Model:         res.Usage.Model,
			PromptVersion: ai.PromptVersion(),
			LatencyMs:     int(time.Since(started).Milliseconds()),
			InputTokens:   res.Usage.InputTokens,
			OutputTokens:  res.Usage.OutputTokens,
			OK:            err == nil,
		}
		if ev.Provider == "" {
			ev.Provider = s.ai.Name()
		}
		switch {
		case err == nil:
			ev.Result = "ok"
			ev.Value, ev.Confidence, ev.DisplayRead = res.OdoAi.Value, res.OdoAi.Confidence, res.OdoAi.DisplayRead
		case cancelled:
			ev.Result, ev.ErrorCode = "cancelled", "AI_CANCELLED"
		case errors.Is(err, ai.ErrTimeout):
			ev.Result, ev.ErrorCode = "timeout", "AI_TIMEOUT"
		default:
			ev.Result, ev.ErrorCode = "failed", "AI_FAILED"
		}
		job.eval = ev
	}
	if err != nil {
		// The photo stays: the driver types the value (judged as MANUAL_ODO
		// with a photo, not as a missing photo). Stored OdoAi stays nil.
		log.Printf("ai[%s] photo %s: %v", s.ai.Name(), ph.ID, err)
		fail := &domain.ExtractError{Code: "AI_FAILED", Message: "사진에서 숫자를 읽지 못했습니다. 숫자를 직접 입력해 주세요."}
		if errors.Is(err, ai.ErrTimeout) {
			fail = &domain.ExtractError{Code: "AI_TIMEOUT", Message: "인식 시간이 초과되었습니다. 숫자를 직접 입력해 주세요."}
		}
		ph.ReadStatus = domain.PhotoFailed
		if cancelled {
			ph.ReadStatus = domain.PhotoCancelled
		}
		ph.OdoAi, ph.ReadError, ph.RetakeReason = nil, fail, fail.Message
	} else {
		ph.OdoAi, ph.RetakeReason, ph.ReadStatus, ph.ReadError = &res.OdoAi, res.RetakeReason, domain.PhotoDone, nil
	}
	if serr := s.st.Do(func(tx *store.Tx) error {
		if err := tx.PutPhoto(&ph); err != nil {
			return err
		}
		if err := s.applyReading(tx, ph); err != nil {
			return err
		}
		// Another trip may have saved the same picture while this one was read.
		if wd, err := s.loadWorld(tx); err == nil {
			dup = wd.duplicateOf(ph.Hash, ph.ID)
		}
		return nil
	}); serr != nil {
		log.Printf("reading %s: %v", ph.ID, serr)
		// Nothing was stored: answer as the store still has the photo
		// (reading, no value), so the answer and readStatus agree.
		ph.ReadStatus, ph.OdoAi, ph.ReadError, ph.RetakeReason = domain.PhotoPending, nil, nil, ""
	}
	job.out = extractOf(ph, dup)
}

// applyReading (FR-109): a finished reading fills the trips that use the
// photo. A value a person already put in is kept (odoAi still shows what
// was read, so AI_EDITED can say they differ). A start value filled here
// closes the previous trip as a start would (POL-202).
func (s *Server) applyReading(tx *store.Tx, ph domain.Photo) error {
	wd, err := s.loadWorld(tx)
	if err != nil {
		return err
	}
	now := s.now()
	url := "/api/photos/" + ph.ID
	val, reading := ph.OdoValue()
	var ids []string
	for _, t := range wd.trips {
		if !t.Cancelled() && (deref(t.StartPhotoURL) == url || deref(t.EndPhotoURL) == url) {
			ids = append(ids, t.ID)
		}
	}
	for _, id := range ids {
		var t domain.Trip
		for _, o := range wd.trips {
			if o.ID == id {
				t = o
			}
		}
		filledStart := false
		if deref(t.StartPhotoURL) == url {
			t.OdoAi.Start = ph.OdoAi
			t.StartReading = reading
			if t.StartOdo == nil && val != nil && *val > 0 {
				t.StartOdo, filledStart = domain.Ptr(*val), true
			}
		}
		if deref(t.EndPhotoURL) == url {
			t.OdoAi.End = ph.OdoAi
			t.EndReading = reading
			if t.EndOdo == nil && val != nil && *val > 0 && t.EndedAt != nil {
				t.EndOdo = domain.Ptr(*val)
			}
		}
		hadReversed := false
		for _, c := range t.Checks {
			hadReversed = hadReversed || c.Code == "ODO_REVERSED"
		}
		wd.replaceTrip(t)
		if filledStart {
			if err := wd.closePrevious(tx, &t, now); err != nil {
				return err
			}
		}
		wd.judge(&t, now)
		reversed := false
		for _, c := range t.Checks {
			reversed = reversed || c.Code == "ODO_REVERSED"
		}
		if reversed && !hadReversed {
			t.OrganizedAt = nil // back to the organize list (FR-109)
			t.OrganizeStatus = rules.OrganizeStatus(t)
		} else {
			markOrganized(&t, now)
		}
		reopenIfFlagged(&t)
		if err := tx.PutTrip(&t); err != nil {
			return err
		}
		wd.replaceTrip(t)
		if err := wd.rejudgeNext(tx, t, now); err != nil {
			return err
		}
	}
	return nil
}

// cancelReading stops a reading the screen gave up on, unless the photo is
// already attached to a trip (then it goes on to the end). It waits a
// moment for the job to settle and reports the photo's state.
//
// The check and the cancel happen inside one store transaction. Every save
// that attaches a photo to a trip is a store transaction too, and those are
// serialized, so a trip saved while this runs is seen here (kept) or is
// saved after the reading was already stopped. It is never attached in
// between and then cancelled.
func (s *Server) cancelReading(id string) (status string, kept bool, err error) {
	var ph *domain.Photo
	var job *readJob
	err = s.st.Do(func(tx *store.Tx) error {
		var err error
		if ph, err = tx.Photo(id); err != nil || ph == nil {
			return err
		}
		wd, err := s.loadWorld(tx)
		if err != nil {
			return err
		}
		if kept = wd.photoKept(id); !kept {
			if job = s.readings.get(id); job != nil {
				job.cancel()
			}
		}
		return nil
	})
	if err != nil {
		return "", false, err
	}
	if ph == nil {
		return "", false, notFound("사진", id)
	}
	if job == nil {
		return ph.Status(), kept, nil
	}
	select {
	case <-job.done:
	case <-time.After(2 * time.Second):
	}
	_ = s.st.Do(func(tx *store.Tx) error {
		p, err := tx.Photo(id)
		if err == nil && p != nil {
			ph = p
		}
		return err
	})
	return ph.Status(), false, nil
}

// evalExtract is the extract answer for cmd/odo-eval (eval=1): the usual body
// plus transient call metadata (time, tokens, model). Normal uploads get OdoExtract.
type evalExtract struct {
	domain.OdoExtract
	Eval *odoEvalMeta `json:"eval"`
}

func isEvalUpload(r *http.Request) bool {
	v := strings.TrimSpace(r.FormValue("eval"))
	return v == "1" || strings.EqualFold(v, "true")
}

func parseUpload(w http.ResponseWriter, r *http.Request, limit int64) error {
	r.Body = http.MaxBytesReader(w, r.Body, limit)
	if err := r.ParseMultipartForm(32 << 20); err != nil {
		var mbe *http.MaxBytesError
		if errors.As(err, &mbe) {
			return errf(http.StatusRequestEntityTooLarge, "PHOTO_TOO_LARGE", "사진은 10MB 이하")
		}
		return badField("photo", "파일 업로드 형식이 올바르지 않습니다")
	}
	return nil
}

func (s *Server) extract(w http.ResponseWriter, r *http.Request) error {
	if err := parseUpload(w, r, maxPhotoBytes+(1<<20)); err != nil {
		return err
	}
	files := r.MultipartForm.File["photo"]
	if len(files) == 0 {
		return badField("photo", "photo 파일이 필요합니다")
	}
	vehicleID := strings.TrimSpace(r.FormValue("vehicleId"))
	if vehicleID == "" {
		return badField("vehicleId", "vehicleId 필요")
	}
	side := strings.TrimSpace(r.FormValue("side"))
	if side == "" {
		side = "start"
	}
	if side != "start" && side != "end" {
		return badField("side", "side는 start 또는 end")
	}
	wait := true
	switch v := strings.ToLower(strings.TrimSpace(r.FormValue("wait"))); v {
	case "", "1", "true":
	case "0", "false":
		wait = false
	default:
		return badField("wait", "wait는 true 또는 false")
	}
	isEval := isEvalUpload(r)
	b, ct, err := readPart(files[0])
	if err != nil {
		return err
	}
	// A retake in the same slot stops the reading of the photo it replaces.
	if old := strings.TrimSpace(r.FormValue("replaces")); old != "" {
		if _, _, err := s.cancelReading(old); err != nil {
			var ae *apiError
			if !errors.As(err, &ae) || ae.status != http.StatusNotFound {
				return err
			}
		}
	}
	job, ph, err := s.startReading(b, ct, vehicleID, side, strings.TrimSpace(r.FormValue("takenAt")), isEval)
	if err != nil {
		return err
	}
	if !wait {
		if r.Context().Err() != nil {
			// The screen dropped the request before this answer (and so the
			// photo id) could reach it: nobody can attach this photo now, so
			// its reading stops. cancelReading still keeps it if a trip uses
			// the photo.
			if _, _, err := s.cancelReading(ph.ID); err != nil {
				log.Printf("reading %s: request gone: %v", ph.ID, err)
			}
			return nil
		}
		select {
		case <-job.done:
			writeJSON(w, http.StatusOK, readingView{job.out, s.photoStatus(ph.ID)})
		default:
			writeJSON(w, http.StatusOK, readingView{extractOf(ph, job.dup), domain.PhotoPending})
		}
		return nil
	}
	out, ev := s.awaitReading(r.Context(), ph.ID, job)
	if isEval {
		writeJSON(w, http.StatusOK, evalExtract{OdoExtract: out, Eval: ev})
		return nil
	}
	writeJSON(w, http.StatusOK, out)
	return nil
}

// awaitReading waits for the job; when the request goes away first (the
// screen gave up) the reading stops unless the photo is already in a trip.
func (s *Server) awaitReading(ctx context.Context, id string, job *readJob) (domain.OdoExtract, *odoEvalMeta) {
	select {
	case <-job.done:
	case <-ctx.Done():
		if _, kept, err := s.cancelReading(id); err != nil || kept {
			// Kept: answer at once; the reading fills the trip later.
			// Nobody reads this answer.
			select {
			case <-job.done:
			default:
				return domain.OdoExtract{PhotoID: id}, nil
			}
		}
		<-job.done
	}
	return job.out, job.eval
}

func (s *Server) photoStatus(id string) string {
	status := domain.PhotoPending
	_ = s.st.Do(func(tx *store.Tx) error {
		p, err := tx.Photo(id)
		if err == nil && p != nil {
			status = p.Status()
		}
		return err
	})
	return status
}

// GET /api/photos/{id}/reading
func (s *Server) getReading(w http.ResponseWriter, r *http.Request) error {
	id := r.PathValue("id")
	var out readingView
	err := s.st.Do(func(tx *store.Tx) error {
		ph, err := tx.Photo(id)
		if err != nil {
			return err
		}
		if ph == nil {
			return notFound("사진", id)
		}
		wd, err := s.loadWorld(tx)
		if err != nil {
			return err
		}
		out = readingView{extractOf(*ph, wd.duplicateOf(ph.Hash, ph.ID)), ph.Status()}
		return nil
	})
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, out)
	return nil
}

// POST /api/photos/{id}/reading/cancel
func (s *Server) cancelReadingHandler(w http.ResponseWriter, r *http.Request) error {
	id := r.PathValue("id")
	status, kept, err := s.cancelReading(id)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, map[string]any{"photoId": id, "readStatus": status, "kept": kept})
	return nil
}

// GET /api/config/reading — the one place for the reading times (NFR-407).
func (s *Server) readingConfig(w http.ResponseWriter, r *http.Request) error {
	writeJSON(w, http.StatusOK, map[string]int{
		"slowMs": 5000, "manualMs": 10000, "giveUpMs": 30000, "requestTimeoutMs": 35000,
		"serverTimeoutMs": int(ai.Timeout() / time.Millisecond), "pollMs": 1000,
	})
	return nil
}

func resolveWithinDir(baseDir, subPath string) (string, bool) {
	if strings.TrimSpace(subPath) == "" {
		return "", false
	}
	cleanSub := filepath.Clean(filepath.FromSlash(subPath))
	if cleanSub == "." || cleanSub == ".." || filepath.IsAbs(cleanSub) || strings.HasPrefix(cleanSub, ".."+string(filepath.Separator)) {
		return "", false
	}
	baseAbs, err := filepath.Abs(baseDir)
	if err != nil {
		return "", false
	}
	targetAbs, err := filepath.Abs(filepath.Join(baseAbs, cleanSub))
	if err != nil {
		return "", false
	}
	rel, err := filepath.Rel(baseAbs, targetAbs)
	if err != nil || rel == "." || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return "", false
	}
	return targetAbs, true
}

func (s *Server) getPhoto(w http.ResponseWriter, r *http.Request) error {
	id := r.PathValue("id")
	var ph *domain.Photo
	err := s.st.Do(func(tx *store.Tx) error {
		var err error
		ph, err = tx.Photo(id)
		return err
	})
	if err != nil {
		return err
	}
	if ph == nil {
		return notFound("사진", id)
	}
	abs, ok := resolveWithinDir(s.cfg.UploadDir, ph.Path)
	if !ok {
		return notFound("사진 파일", id)
	}
	if fi, err := os.Stat(abs); err != nil || fi.IsDir() {
		return notFound("사진 파일", id)
	}
	w.Header().Set("Content-Type", ph.ContentType)
	w.Header().Set("Cache-Control", "private, max-age=86400")
	http.ServeFile(w, r, abs)
	return nil
}
