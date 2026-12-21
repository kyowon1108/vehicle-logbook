// Package erp reads the company ERP API (docs/archive/hackathon/planning/erp-api.md).
//
// Every call: X-API-Key header, 5s timeout. A successful response is kept in
// memory (fresh for 10 min) and as a last-good copy under DATA_DIR/erp-cache.
// When the call fails the last-good copy is used (source "cache"); with no
// copy, or when ERP_BASE_URL / ERP_API_KEY are unset, callers fall back to
// fixtures (source "fixture").
//
// The org chart holds real employee names: it is only kept at runtime (memory
// and DATA_DIR), never written to the repository.
package erp

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
)

type Source string

const (
	SourceERP     Source = "erp"
	SourceCache   Source = "cache"
	SourceFixture Source = "fixture"

	Timeout = 5 * time.Second
	TTL     = 10 * time.Minute
)

type Client struct {
	base, key string
	cacheDir  string
	http      *http.Client

	mu        sync.Mutex
	mem       map[string]entry
	lastOK    time.Time
	lastErr   string
	lastErrAt time.Time
}

type entry struct {
	body []byte
	at   time.Time
}

// New returns a client; base/key empty → disabled (always fixture).
func New(base, key, dataDir string) *Client {
	return &Client{
		base:     strings.TrimRight(strings.TrimSpace(base), "/"),
		key:      strings.TrimSpace(key),
		cacheDir: filepath.Join(dataDir, "erp-cache"),
		http:     &http.Client{Timeout: Timeout},
		mem:      map[string]entry{},
	}
}

func (c *Client) Enabled() bool { return c != nil && c.base != "" && c.key != "" }

// Status is reported by /api/health and /api/admin/settings.
type Status struct {
	Enabled    bool    `json:"enabled"`
	State      string  `json:"state"` // connected | error | disabled
	LastSyncAt *string `json:"lastSyncAt"`
	LastError  string  `json:"lastError,omitempty"`
}

func (c *Client) Status() Status {
	if !c.Enabled() {
		return Status{State: "disabled"}
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	st := Status{Enabled: true, State: "connected"}
	if !c.lastOK.IsZero() {
		s := c.lastOK.In(kst).Format("2006-01-02T15:04:05-07:00")
		st.LastSyncAt = &s
	}
	if c.lastOK.IsZero() || (!c.lastErrAt.IsZero() && c.lastErrAt.After(c.lastOK)) {
		st.State = "error"
		st.LastError = c.lastErr
	}
	return st
}

var kst = time.FixedZone("KST", 9*3600)

func (c *Client) cachePath(path string) string {
	sum := sha256.Sum256([]byte(path))
	return filepath.Join(c.cacheDir, hex.EncodeToString(sum[:8])+".json")
}

// get returns the body for path, trying memory (fresh), ERP, then any cached copy.
func (c *Client) get(ctx context.Context, path string) ([]byte, Source, error) {
	if !c.Enabled() {
		return nil, SourceFixture, nil
	}
	c.mu.Lock()
	if e, ok := c.mem[path]; ok && time.Since(e.at) < TTL {
		c.mu.Unlock()
		return e.body, SourceERP, nil
	}
	c.mu.Unlock()

	body, err := c.fetch(ctx, path)
	c.mu.Lock()
	defer c.mu.Unlock()
	if err == nil {
		c.mem[path] = entry{body: body, at: time.Now()}
		c.lastOK = time.Now()
		if mkErr := os.MkdirAll(c.cacheDir, 0o700); mkErr == nil {
			os.WriteFile(c.cachePath(path), body, 0o600)
		}
		return body, SourceERP, nil
	}
	c.lastErr, c.lastErrAt = err.Error(), time.Now()
	log.Printf("erp: %s: %v", strings.SplitN(path, "?", 2)[0], err)
	if e, ok := c.mem[path]; ok {
		return e.body, SourceCache, nil
	}
	if b, ferr := os.ReadFile(c.cachePath(path)); ferr == nil {
		c.mem[path] = entry{body: b, at: time.Time{}} // stale: retry next time
		return b, SourceCache, nil
	}
	return nil, SourceFixture, err
}

func (c *Client) fetch(ctx context.Context, path string) ([]byte, error) {
	ctx, cancel := context.WithTimeout(ctx, Timeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.base+path, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("X-API-Key", c.key)
	req.Header.Set("Accept", "application/json")
	resp, err := c.http.Do(req)
	if err != nil {
		// Drop the URL (base address is configuration, not for logs/health).
		var ue *url.Error
		if errors.As(err, &ue) {
			return nil, ue.Err
		}
		return nil, err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
	if err != nil {
		return nil, err
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	if !json.Valid(body) {
		return nil, fmt.Errorf("invalid JSON")
	}
	return body, nil
}

// ---------- typed calls ----------

type Vehicle struct {
	No           int     `json:"no"`
	PlateNumber  string  `json:"plate_number"`
	Manufacturer string  `json:"manufacturer"`
	Model        string  `json:"model"`
	VehicleType  string  `json:"vehicle_type"`
	Status       string  `json:"status"`
	Note         *string `json:"note"`
}

// Vehicles: GET /vehicles. nil + fixture source when unavailable.
func (c *Client) Vehicles(ctx context.Context) ([]Vehicle, Source) {
	b, src, err := c.get(ctx, "/vehicles")
	if err != nil || b == nil {
		return nil, SourceFixture
	}
	var out []Vehicle
	if err := json.Unmarshal(b, &out); err != nil {
		log.Printf("erp: vehicles decode: %v", err)
		return nil, SourceFixture
	}
	return out, src
}

type DeptNode struct {
	DeptSeq    int                        `json:"DeptSeq"`
	UppDeptSeq int                        `json:"UppDeptSeq"`
	DeptName   string                     `json:"DeptName"`
	Employees  []struct{ EmpName string } `json:"employees"`
	Children   []DeptNode                 `json:"children"`
}

// Employee is one person of the org chart, flattened.
type Employee struct {
	ID             string `json:"id"`
	Name           string `json:"name"`
	Department     string `json:"department"`
	DepartmentPath string `json:"departmentPath"`
}

// Employees: GET /org-chart flattened. id = D{DeptSeq}-{name} (no 사번 in
// ERP); department = the node the person belongs to; departmentPath joins the
// names below the company root with " > ".
func (c *Client) Employees(ctx context.Context) ([]Employee, Source) {
	b, src, err := c.get(ctx, "/org-chart")
	if err != nil || b == nil {
		return nil, SourceFixture
	}
	var roots []DeptNode
	if err := json.Unmarshal(b, &roots); err != nil {
		var one DeptNode
		if err2 := json.Unmarshal(b, &one); err2 != nil {
			log.Printf("erp: org-chart decode: %v", err)
			return nil, SourceFixture
		}
		roots = []DeptNode{one}
	}
	return Flatten(roots), src
}

// Flatten turns the department tree into employees (exported for tests).
func Flatten(roots []DeptNode) []Employee {
	var out []Employee
	seen := map[string]bool{}
	var walk func(n DeptNode, path []string, isRoot bool)
	walk = func(n DeptNode, path []string, isRoot bool) {
		if !isRoot || len(roots) > 1 {
			path = append(path, n.DeptName)
		}
		for _, e := range n.Employees {
			name := strings.TrimSpace(e.EmpName)
			if name == "" {
				continue
			}
			id := "D" + strconv.Itoa(n.DeptSeq) + "-" + name
			if seen[id] {
				continue
			}
			seen[id] = true
			dept := n.DeptName
			out = append(out, Employee{ID: id, Name: name, Department: dept, DepartmentPath: strings.Join(path, " > ")})
		}
		for _, ch := range n.Children {
			walk(ch, append([]string(nil), path...), false)
		}
	}
	for _, r := range roots {
		walk(r, nil, true)
	}
	return out
}

type Project struct {
	PJTNo      string `json:"PJTNo"`
	PJTName    string `json:"PJTName"`
	PJTTypeSeq int    `json:"PJTTypeSeq"`
	RegDate    string `json:"RegDate"`
	PlanFrDate string `json:"PlanFrDate"`
	PlanToDate string `json:"PlanToDate"`
	ISComplete string `json:"ISComplete"`
}

// Projects: GET /projects/search?q=&limit= (q 2–50 chars, limit 1–10).
func (c *Client) Projects(ctx context.Context, q string, limit int) ([]Project, Source) {
	if limit < 1 || limit > 10 {
		limit = 10
	}
	path := "/projects/search?" + url.Values{"q": {q}, "limit": {strconv.Itoa(limit)}}.Encode()
	b, src, err := c.get(ctx, path)
	if err != nil || b == nil {
		return nil, SourceFixture
	}
	var out struct {
		Items []Project `json:"items"`
	}
	if err := json.Unmarshal(b, &out); err != nil {
		log.Printf("erp: projects decode: %v", err)
		return nil, SourceFixture
	}
	if out.Items == nil {
		out.Items = []Project{}
	}
	return out.Items, src
}

type ExpenseCategory struct {
	Account     string   `json:"account"`
	SubAccounts []string `json:"sub_accounts"`
}

// ExpenseCategories: GET /expense-categories.
func (c *Client) ExpenseCategories(ctx context.Context) ([]ExpenseCategory, Source) {
	b, src, err := c.get(ctx, "/expense-categories")
	if err != nil || b == nil {
		return nil, SourceFixture
	}
	var out []ExpenseCategory
	if err := json.Unmarshal(b, &out); err != nil {
		log.Printf("erp: expense-categories decode: %v", err)
		return nil, SourceFixture
	}
	return out, src
}
