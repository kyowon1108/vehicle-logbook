package api

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"log"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/kyowon1108/breakhackathon/server/internal/store"
)

// Idempotency (ui-conventions 14장 "두 번 눌러도 한 번만 저장", NFR-405): a
// repeated X-Request-Id (or body "requestId") with the same request payload on
// the same endpoint gets the first successful response again. Kept in memory
// and in the store for idemTTL, so a retry after a server restart is answered too.
const idemTTL = 24 * time.Hour

type idemEntry struct {
	done   chan struct{}
	status int // 0 = first attempt failed; retry runs again
	ctype  string
	body   []byte
	at     time.Time
}

type idemStore struct {
	mu sync.Mutex
	m  map[string]*idemEntry
}

func newIdemStore() *idemStore { return &idemStore{m: map[string]*idemEntry{}} }

// captureWriter writes through and keeps a copy of status and body.
type captureWriter struct {
	http.ResponseWriter
	status int
	buf    bytes.Buffer
}

func (c *captureWriter) WriteHeader(s int) { c.status = s; c.ResponseWriter.WriteHeader(s) }
func (c *captureWriter) Write(b []byte) (int, error) {
	if c.status == 0 {
		c.status = http.StatusOK
	}
	c.buf.Write(b)
	return c.ResponseWriter.Write(b)
}

func requestIDAndBodyHash(r *http.Request) (string, string) {
	headerID := strings.TrimSpace(r.Header.Get("X-Request-Id"))
	var raw []byte
	if r.Body != nil {
		b, err := io.ReadAll(io.LimitReader(r.Body, 2<<20))
		r.Body = io.NopCloser(bytes.NewReader(b))
		if err == nil {
			raw = b
		}
	}
	id := headerID
	if id == "" && len(raw) > 0 {
		var probe struct {
			RequestID string `json:"requestId"`
		}
		_ = json.Unmarshal(raw, &probe)
		id = strings.TrimSpace(probe.RequestID)
	}
	if id == "" {
		return "", ""
	}
	hashBytes := bytes.TrimSpace(raw)
	var obj map[string]any
	if len(hashBytes) > 0 && json.Unmarshal(hashBytes, &obj) == nil {
		if canon, err := json.Marshal(obj); err == nil {
			hashBytes = canon
		}
	}
	sum := sha256.Sum256(hashBytes)
	return id, hex.EncodeToString(sum[:16])
}

// idempotent wraps f for one scope (endpoint). Path values and canonical
// request payload hash (including employeeId) are part of the key so different
// users or different bodies never collide or leak responses.
func (s *Server) idempotent(scope string, f handlerFunc) handlerFunc {
	return func(w http.ResponseWriter, r *http.Request) error {
		id, bodyHash := requestIDAndBodyHash(r)
		if id == "" {
			return f(w, r)
		}
		key := scope + "|" + r.URL.Path + "|" + id + "|" + bodyHash
		st := s.idem
		var e *idemEntry
		for e == nil {
			st.mu.Lock()
			for k, old := range st.m { // cheap sweep; the map stays small
				if old.status != 0 && time.Since(old.at) > idemTTL {
					delete(st.m, k)
				}
			}
			if prev, ok := st.m[key]; ok {
				st.mu.Unlock()
				<-prev.done
				if prev.status != 0 {
					replay(w, prev.status, prev.ctype, prev.body)
					return nil
				}
				continue
			}
			e = &idemEntry{done: make(chan struct{})}
			st.m[key] = e
			st.mu.Unlock()
		}

		finished := false
		defer func() {
			if !finished {
				st.mu.Lock()
				delete(st.m, key)
				st.mu.Unlock()
				close(e.done)
			}
		}()

		var saved *store.IdemRecord
		if err := s.st.Do(func(tx *store.Tx) error {
			var err error
			saved, err = tx.Idem(key)
			return err
		}); err == nil && saved != nil && time.Since(time.Unix(saved.AtUnix, 0)) <= idemTTL {
			st.mu.Lock()
			e.status, e.ctype, e.body, e.at = saved.Status, saved.ContentType, saved.Body, time.Unix(saved.AtUnix, 0)
			st.mu.Unlock()
			finished = true
			close(e.done)
			replay(w, e.status, e.ctype, e.body)
			return nil
		}

		cw := &captureWriter{ResponseWriter: w}
		err := f(cw, r)
		st.mu.Lock()
		ok := err == nil && cw.status >= 200 && cw.status < 300
		if ok {
			e.status, e.body, e.at = cw.status, cw.buf.Bytes(), time.Now()
			e.ctype = cw.Header().Get("Content-Type")
		} else {
			delete(st.m, key)
		}
		st.mu.Unlock()
		if ok {
			rec := store.IdemRecord{Status: e.status, ContentType: e.ctype, Body: e.body, AtUnix: e.at.Unix()}
			if perr := s.st.Do(func(tx *store.Tx) error {
				return tx.PutIdem(key, rec, e.at.Add(-idemTTL).Unix())
			}); perr != nil {
				log.Printf("idempotency record %s: %v", key, perr)
			}
		}
		finished = true
		close(e.done)
		return err
	}
}

func replay(w http.ResponseWriter, status int, ctype string, body []byte) {
	w.Header().Set("Content-Type", ctype)
	w.Header().Set("Idempotent-Replay", "true")
	w.WriteHeader(status)
	w.Write(body)
}
