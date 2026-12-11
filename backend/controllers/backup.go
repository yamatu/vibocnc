package controllers

import (
	"archive/zip"
	"bufio"
	"bytes"
	"compress/flate"
	"compress/gzip"
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"fanuc-backend/config"
	"fanuc-backend/models"
	"fanuc-backend/services"

	"github.com/gin-gonic/gin"
)

// BackupController provides admin-only DB/media backup + restore endpoints.
// Design goals:
// - Stream DB dumps and media archives directly to HTTP response (zero /tmp bloat,
//   instant TTFB so Cloudflare/Nginx never 524-timeout on multi-GB sites).
// - Avoid re-compressing already-compressed images/videos/PDFs (zip.Store = 5-10x faster).
// - Use atomic same-filesystem staging + rollback on media restore (zero data loss).
// - Support single-use short-lived download tickets so the browser's native download
//   manager streams straight to disk with 0 MB browser JS heap usage.
type BackupController struct{}

var (
	dbRestoreMu      sync.Mutex
	mediaRestoreMu   sync.Mutex
	dbBackupSem      = make(chan struct{}, 1)
	mediaBackupSem   = make(chan struct{}, 1)
	catalogExportSem = make(chan struct{}, 1)
)

const (
	maxZipEntries    = 200000
	maxZipFileBytes  = int64(512) << 20 // 512 MiB per file
	maxZipTotalBytes = int64(10) << 30  // 10 GiB total extracted
)

// Disposable / regenerable high-volume log & audit tables whose DATA can be skipped
// in ?mode=slim DB backups (their CREATE TABLE schemas are still dumped so restore is 100% valid).
var slimExcludedLogTables = []string{
	"visitor_logs",
	"ai_agent_seo_job_items",
	"product_classification_audits",
	"analytics_events",
	"analytics_sessions",
	"ebay_import_json_task_items",
}

// Extensions that are already compressed; using zip.Store avoids wasting CPU for ~0% savings.
var precompressedMediaExts = map[string]bool{
	".jpg": true, ".jpeg": true, ".png": true, ".webp": true, ".gif": true,
	".avif": true, ".ico": true, ".bmp": false,
	".mp4": true, ".webm": true, ".mov": true, ".mkv": true, ".avi": true,
	".mp3": true, ".aac": true, ".ogg": true, ".m4a": true,
	".pdf": true, ".zip": true, ".gz": true, ".tgz": true, ".bz2": true,
	".xz": true, ".7z": true, ".rar": true, ".woff": true, ".woff2": true,
}

type backupDownloadTicket struct {
	Target    string // db | media | products
	Mode      string // full | slim (db only)
	ExpiresAt time.Time
}

var (
	backupTicketsMu sync.Mutex
	backupTickets   = map[string]backupDownloadTicket{}
)

type dbConfig struct {
	Host string
	Port string
	User string
	Pass string
	Name string
}

func getDBConfig() dbConfig {
	return dbConfig{
		Host: strings.TrimSpace(os.Getenv("DB_HOST")),
		Port: strings.TrimSpace(os.Getenv("DB_PORT")),
		User: strings.TrimSpace(os.Getenv("DB_USER")),
		Pass: os.Getenv("DB_PASSWORD"),
		Name: strings.TrimSpace(os.Getenv("DB_NAME")),
	}
}

func (c dbConfig) validate() error {
	if c.Host == "" || c.Port == "" || c.User == "" || c.Name == "" {
		return errors.New("missing DB_* env vars (DB_HOST/DB_PORT/DB_USER/DB_NAME)")
	}
	if _, err := strconv.Atoi(c.Port); err != nil {
		return fmt.Errorf("invalid DB_PORT: %w", err)
	}
	return nil
}

func backupSiteSlug() string {
	raw := strings.ToLower(strings.TrimSpace(os.Getenv("SITE_NAME")))
	if raw == "" {
		raw = strings.ToLower(strings.TrimSpace(os.Getenv("DB_NAME")))
	}
	if strings.Contains(raw, "vcocnc") || strings.Contains(raw, "vco") {
		return "vcocncspare"
	}
	if strings.Contains(raw, "vibo") {
		return "vibocnc"
	}
	var b strings.Builder
	for _, r := range raw {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
		}
	}
	if b.Len() > 0 {
		return b.String()
	}
	return "site"
}

func findBinary(candidates ...string) (string, error) {
	for _, name := range candidates {
		if name == "" {
			continue
		}
		if _, err := exec.LookPath(name); err == nil {
			return name, nil
		}
	}
	return "", fmt.Errorf("missing required binary (install mysql client tools in the backend container): tried %s", strings.Join(candidates, ", "))
}

func safeZipPath(name string) (string, bool) {
	// ZIP spec uses forward slashes.
	n := strings.ReplaceAll(name, "\\", "/")
	n = strings.TrimPrefix(n, "/")
	n = filepath.Clean(n)
	if n == "." || n == "" {
		return "", false
	}
	if strings.HasPrefix(n, "..") || strings.Contains(n, "/..") {
		return "", false
	}
	// Disallow absolute paths after Clean on some platforms.
	if filepath.IsAbs(n) {
		return "", false
	}
	return n, true
}

func managedUploadsDir() (string, error) {
	configured := strings.TrimSpace(os.Getenv("UPLOAD_PATH"))
	if configured == "" {
		configured = "./uploads"
	}
	absolute, err := filepath.Abs(configured)
	if err != nil {
		return "", err
	}
	resolved, err := filepath.EvalSymlinks(absolute)
	if err != nil {
		return "", errors.New("uploads directory not found")
	}
	volumeRoot := filepath.VolumeName(resolved) + string(os.PathSeparator)
	if resolved == volumeRoot {
		return "", errors.New("UPLOAD_PATH cannot be a filesystem root")
	}
	workingDirectory, err := os.Getwd()
	if err == nil {
		workingAbsolute, absErr := filepath.Abs(workingDirectory)
		if absErr == nil {
			workingResolved, resolveErr := filepath.EvalSymlinks(workingAbsolute)
			if resolveErr == nil && resolved == workingResolved {
				return "", errors.New("UPLOAD_PATH cannot be the application working directory")
			}
		}
	}
	// #nosec G703 -- resolved is server configuration and broad destructive roots were rejected above.
	info, err := os.Stat(resolved)
	if err != nil || !info.IsDir() {
		return "", errors.New("uploads directory not found")
	}
	return resolved, nil
}

func isInternalUploadEntry(name string) bool {
	return name == ".imports" ||
		name == ".gitkeep" ||
		name == "__MACOSX" ||
		name == ".DS_Store" ||
		strings.HasPrefix(name, ".restore-staging-") ||
		strings.HasPrefix(name, ".restore-old-")
}

func registerFastDeflate(zw *zip.Writer) {
	zw.RegisterCompressor(zip.Deflate, func(out io.Writer) (io.WriteCloser, error) {
		return flate.NewWriter(out, flate.BestSpeed)
	})
}

func extractZipToDir(zipPath string, destDir string) error {
	r, err := zip.OpenReader(zipPath)
	if err != nil {
		return err
	}
	defer r.Close()

	if len(r.File) > maxZipEntries {
		return fmt.Errorf("zip contains too many entries (%d > %d)", len(r.File), maxZipEntries)
	}
	var totalExtracted int64
	copyBuf := make([]byte, 128*1024)

	for _, f := range r.File {
		if f.FileInfo().IsDir() {
			continue
		}

		rel, ok := safeZipPath(f.Name)
		if !ok {
			return fmt.Errorf("unsafe path in zip: %q", f.Name)
		}
		if strings.HasPrefix(rel, "__MACOSX/") || filepath.Base(rel) == ".DS_Store" {
			continue
		}
		outPath := filepath.Join(destDir, rel)
		if !strings.HasPrefix(outPath, destDir+string(os.PathSeparator)) && outPath != destDir {
			return fmt.Errorf("zip entry escapes dest: %q", f.Name)
		}

		if err := os.MkdirAll(filepath.Dir(outPath), 0o755); err != nil {
			return err
		}

		rc, err := f.Open()
		if err != nil {
			return err
		}

		out, err := os.OpenFile(outPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o644)
		if err != nil {
			rc.Close()
			return err
		}
		written, err := io.CopyBuffer(out, io.LimitReader(rc, maxZipFileBytes+1), copyBuf)
		if err != nil {
			out.Close()
			rc.Close()
			return err
		}
		if written > maxZipFileBytes {
			out.Close()
			rc.Close()
			_ = os.Remove(outPath)
			return fmt.Errorf("zip entry %q exceeds max file size", f.Name)
		}
		totalExtracted += written
		if totalExtracted > maxZipTotalBytes {
			out.Close()
			rc.Close()
			_ = os.Remove(outPath)
			return fmt.Errorf("zip archive exceeds max total extracted size")
		}
		out.Close()
		rc.Close()
	}
	return nil
}

func clearDir(dir string) error {
	ents, err := os.ReadDir(dir)
	if err != nil {
		return err
	}
	for _, ent := range ents {
		if isInternalUploadEntry(ent.Name()) {
			continue
		}
		p := filepath.Join(dir, ent.Name())
		// #nosec G703 -- ent.Name comes from os.ReadDir within the validated managed directory.
		if err := os.RemoveAll(p); err != nil {
			return err
		}
	}
	return nil
}

func detectSingleDirRoot(dir string) string {
	ents, err := os.ReadDir(dir)
	if err != nil {
		return dir
	}
	if len(ents) != 1 || !ents[0].IsDir() {
		return dir
	}
	return filepath.Join(dir, ents[0].Name())
}

func copyDir(src, dst string) error {
	copyBuf := make([]byte, 128*1024)
	return filepath.Walk(src, func(path string, info os.FileInfo, err error) error {
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(src, path)
		if err != nil {
			return err
		}
		if rel == "." {
			return nil
		}
		target := filepath.Join(dst, rel)
		if info.IsDir() {
			return os.MkdirAll(target, 0o755)
		}
		if !info.Mode().IsRegular() {
			return nil
		}
		if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
			return err
		}
		in, err := os.Open(path)
		if err != nil {
			return err
		}
		defer in.Close()
		out, err := os.OpenFile(target, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o644)
		if err != nil {
			return err
		}
		if _, err := io.CopyBuffer(out, in, copyBuf); err != nil {
			out.Close()
			return err
		}
		return out.Close()
	})
}

func streamDirToZipWriter(srcDir string, zw *zip.Writer, prefix string) error {
	prefix = strings.Trim(prefix, "/")
	registerFastDeflate(zw)
	copyBuf := make([]byte, 128*1024)

	// #nosec G703 -- srcDir is the server-controlled uploads directory.
	return filepath.Walk(srcDir, func(path string, info os.FileInfo, err error) error {
		if err != nil {
			if os.IsNotExist(err) {
				return nil
			}
			return err
		}
		rel, err := filepath.Rel(srcDir, path)
		if err != nil {
			return err
		}
		if rel == "." {
			return nil
		}
		rel = filepath.ToSlash(rel)
		top := strings.SplitN(rel, "/", 2)[0]
		if isInternalUploadEntry(top) {
			if info.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}

		zipName := rel
		if prefix != "" {
			zipName = prefix + "/" + rel
		}
		if info.IsDir() {
			_, err := zw.Create(zipName + "/")
			return err
		}
		if !info.Mode().IsRegular() {
			return nil
		}

		hdr, err := zip.FileInfoHeader(info)
		if err != nil {
			return err
		}
		hdr.Name = zipName
		if precompressedMediaExts[strings.ToLower(filepath.Ext(info.Name()))] {
			hdr.Method = zip.Store
		} else {
			hdr.Method = zip.Deflate
		}

		fw, err := zw.CreateHeader(hdr)
		if err != nil {
			return err
		}
		in, err := os.Open(path)
		if err != nil {
			if os.IsNotExist(err) {
				return nil
			}
			return err
		}
		defer in.Close()
		_, err = io.CopyBuffer(fw, in, copyBuf)
		return err
	})
}

func zipDirToFile(srcDir string, zipPath string) error {
	out, err := os.Create(zipPath)
	if err != nil {
		return err
	}
	defer out.Close()

	zw := zip.NewWriter(out)
	if err := streamDirToZipWriter(srcDir, zw, ""); err != nil {
		_ = zw.Close()
		return err
	}
	return zw.Close()
}

func zipDirToFilePrefixed(srcDir string, zipPath string, prefix string) error {
	out, err := os.Create(zipPath)
	if err != nil {
		return err
	}
	defer out.Close()

	zw := zip.NewWriter(out)
	if err := streamDirToZipWriter(srcDir, zw, prefix); err != nil {
		_ = zw.Close()
		return err
	}
	return zw.Close()
}

// stripMariaDBSandboxWriter strips MariaDB 11.4+ `/*!999999\- enable the sandbox mode */`
// from the very start of a SQL stream so dumps remain 100% compatible with MySQL 8 and
// older MariaDB clients during restore.
func copySQLSanitized(dst io.Writer, src io.Reader) (int64, error) {
	br := bufio.NewReaderSize(src, 256*1024)
	firstLine, err := br.ReadBytes('\n')
	var total int64
	if len(firstLine) > 0 {
		trimmed := strings.TrimSpace(string(firstLine))
		if !(strings.HasPrefix(trimmed, "/*!999999") && strings.Contains(trimmed, "sandbox mode")) {
			n, werr := dst.Write(firstLine)
			total += int64(n)
			if werr != nil {
				return total, werr
			}
		}
	}
	if err != nil && err != io.EOF {
		return total, err
	}
	if err == io.EOF {
		return total, nil
	}
	buf := make([]byte, 256*1024)
	n, cerr := io.CopyBuffer(dst, br, buf)
	return total + n, cerr
}

func existingSlimTables(dbName string) []string {
	db := config.GetDB()
	if db == nil {
		return nil
	}
	var found []string
	_ = db.Raw(`SELECT table_name FROM information_schema.tables
		WHERE table_schema = ? AND table_name IN ?`, dbName, slimExcludedLogTables).Scan(&found).Error
	return found
}

// CreateDownloadTicket mints a single-use 120s token so the browser's native
// download manager can stream multi-GB backups straight to disk without loading
// them into JavaScript Blob memory or leaking JWTs in URLs.
// POST /api/v1/admin/backup/download-ticket
func (bc *BackupController) CreateDownloadTicket(c *gin.Context) {
	var req struct {
		Target string `json:"target" binding:"required"` // db | media | products
		Mode   string `json:"mode"`                    // full | slim
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: "Invalid download ticket request", Error: err.Error()})
		return
	}
	target := strings.ToLower(strings.TrimSpace(req.Target))
	if target != "db" && target != "media" && target != "products" {
		c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: "Unsupported backup target"})
		return
	}
	mode := strings.ToLower(strings.TrimSpace(req.Mode))
	if mode != "slim" {
		mode = "full"
	}

	raw := make([]byte, 24)
	if _, err := rand.Read(raw); err != nil {
		c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Failed to generate ticket"})
		return
	}
	token := hex.EncodeToString(raw)
	now := time.Now()

	backupTicketsMu.Lock()
	for k, v := range backupTickets {
		if now.After(v.ExpiresAt) {
			delete(backupTickets, k)
		}
	}
	backupTickets[token] = backupDownloadTicket{
		Target:    target,
		Mode:      mode,
		ExpiresAt: now.Add(2 * time.Minute),
	}
	backupTicketsMu.Unlock()

	c.JSON(http.StatusOK, models.APIResponse{
		Success: true,
		Message: "Download ticket ready",
		Data: gin.H{
			"ticket":     token,
			"url":        "/api/v1/public/backup/download/" + token,
			"expires_in": 120,
		},
	})
}

// DownloadByTicket consumes a single-use admin-minted ticket and streams the requested backup.
// GET /api/v1/public/backup/download/:ticket
func (bc *BackupController) DownloadByTicket(c *gin.Context) {
	token := strings.TrimSpace(c.Param("ticket"))
	if len(token) < 32 {
		c.JSON(http.StatusUnauthorized, models.APIResponse{Success: false, Message: "Invalid download ticket"})
		return
	}

	backupTicketsMu.Lock()
	tk, ok := backupTickets[token]
	if ok {
		delete(backupTickets, token)
	}
	backupTicketsMu.Unlock()

	if !ok || time.Now().After(tk.ExpiresAt) {
		c.JSON(http.StatusUnauthorized, models.APIResponse{Success: false, Message: "Download ticket expired or already used"})
		return
	}

	switch tk.Target {
	case "db":
		bc.streamDBBackup(c, tk.Mode)
	case "media":
		bc.DownloadMediaBackup(c)
	case "products":
		bc.DownloadProductCatalog(c)
	default:
		c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: "Unsupported target"})
	}
}

// GetBackupInfo returns live DB size, slim-mode savings, product count, and uploads size
// so admins can see estimated download size and pick full vs slim mode before downloading.
// GET /api/v1/admin/backup/info
func (bc *BackupController) GetBackupInfo(c *gin.Context) {
	db := config.GetDB()
	var dbTotalBytes, dbLogBytes int64
	var productCount int64
	if db != nil {
		_ = db.Raw(`SELECT COALESCE(SUM(data_length + index_length), 0) FROM information_schema.tables WHERE table_schema = DATABASE()`).Scan(&dbTotalBytes).Error
		_ = db.Raw(`SELECT COALESCE(SUM(data_length + index_length), 0) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name IN ?`, slimExcludedLogTables).Scan(&dbLogBytes).Error
		_ = db.Raw(`SELECT COUNT(*) FROM products`).Scan(&productCount).Error
	}

	var mediaBytes int64
	var mediaFiles int64
	if uploadsDir, err := managedUploadsDir(); err == nil {
		_ = filepath.Walk(uploadsDir, func(path string, info os.FileInfo, err error) error {
			if err != nil {
				return nil
			}
			rel, rerr := filepath.Rel(uploadsDir, path)
			if rerr != nil || rel == "." {
				return nil
			}
			top := strings.SplitN(filepath.ToSlash(rel), "/", 2)[0]
			if isInternalUploadEntry(top) {
				if info.IsDir() {
					return filepath.SkipDir
				}
				return nil
			}
			if info.Mode().IsRegular() {
				mediaBytes += info.Size()
				mediaFiles++
			}
			return nil
		})
	}

	dbSlimBytes := dbTotalBytes - dbLogBytes
	if dbSlimBytes < 0 {
		dbSlimBytes = 0
	}

	c.JSON(http.StatusOK, models.APIResponse{
		Success: true,
		Message: "OK",
		Data: gin.H{
			"db_total_bytes":   dbTotalBytes,
			"db_slim_bytes":    dbSlimBytes,
			"db_log_bytes":     dbLogBytes,
			"slim_skip_tables": slimExcludedLogTables,
			"product_count":    productCount,
			"media_bytes":      mediaBytes,
			"media_files":      mediaFiles,
			"db_backup_busy":   len(dbBackupSem) > 0,
			"media_busy":       len(mediaBackupSem) > 0,
			"catalog_busy":     len(catalogExportSem) > 0,
		},
	})
}

// DownloadDBBackup streams a ZIP with db.sql directly from mysqldump without creating
// multi-GB temporary files on disk. Supports ?mode=slim to omit regenerable log table data.
// GET /api/v1/admin/backup/db
func (bc *BackupController) DownloadDBBackup(c *gin.Context) {
	mode := strings.ToLower(strings.TrimSpace(c.Query("mode")))
	if mode != "slim" {
		mode = "full"
	}
	bc.streamDBBackup(c, mode)
}

func (bc *BackupController) streamDBBackup(c *gin.Context, mode string) {
	select {
	case dbBackupSem <- struct{}{}:
		defer func() { <-dbBackupSem }()
	default:
		c.JSON(http.StatusConflict, models.APIResponse{Success: false, Message: "Another database backup is already running; please wait for it to finish"})
		return
	}

	cfg := getDBConfig()
	if err := cfg.validate(); err != nil {
		c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: "Invalid DB config", Error: err.Error()})
		return
	}
	dumpBin, err := findBinary("mariadb-dump", "mysqldump")
	if err != nil {
		c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Backup tool missing", Error: err.Error()})
		return
	}

	ctx, cancel := context.WithTimeout(c.Request.Context(), 30*time.Minute)
	defer cancel()

	slimTables := []string(nil)
	if mode == "slim" {
		slimTables = existingSlimTables(cfg.Name)
	}

	buildDumpArgs := func(noTablespaces bool, extra []string) []string {
		args := []string{
			"--single-transaction",
			"--quick",
			"--routines",
			"--events",
			"--triggers",
			"--add-drop-table",
			"--skip-lock-tables",
			"--max-allowed-packet=64M",
			"--hex-blob",
			"--default-character-set=utf8mb4",
		}
		if noTablespaces {
			args = append(args, "--no-tablespaces")
		}
		args = append(args, extra...)
		args = append(args, "-h", cfg.Host, "-P", cfg.Port, "-u", cfg.User, cfg.Name)
		return args
	}

	startMainDump := func(noTablespaces bool) (*exec.Cmd, io.ReadCloser, *bytes.Buffer, error) {
		var extra []string
		for _, t := range slimTables {
			extra = append(extra, "--ignore-table="+cfg.Name+"."+t)
		}
		cmd := exec.CommandContext(ctx, dumpBin, buildDumpArgs(noTablespaces, extra)...)
		cmd.Env = append(os.Environ(), "MYSQL_PWD="+cfg.Pass)
		stdout, err := cmd.StdoutPipe()
		if err != nil {
			return nil, nil, nil, err
		}
		var stderr bytes.Buffer
		cmd.Stderr = &stderr
		if err := cmd.Start(); err != nil {
			return nil, nil, &stderr, err
		}
		return cmd, stdout, &stderr, nil
	}

	// Start mysqldump and read the first chunk before sending HTTP 200 headers so
	// immediate startup errors (like unsupported --no-tablespaces or auth error) return JSON.
	noTablespaces := true
	cmd, stdout, stderr, err := startMainDump(noTablespaces)
	if err != nil {
		c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Failed to start mysqldump", Error: err.Error()})
		return
	}

	br := bufio.NewReaderSize(stdout, 256*1024)
	firstPeek, peekErr := br.Peek(64)
	if peekErr != nil && len(firstPeek) == 0 {
		_ = cmd.Wait()
		if strings.Contains(stderr.String(), "unknown option") && strings.Contains(stderr.String(), "no-tablespaces") {
			noTablespaces = false
			cmd, stdout, stderr, err = startMainDump(noTablespaces)
			if err != nil {
				c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Failed to start mysqldump", Error: err.Error()})
				return
			}
			br = bufio.NewReaderSize(stdout, 256*1024)
			firstPeek, peekErr = br.Peek(64)
			if peekErr != nil && len(firstPeek) == 0 {
				_ = cmd.Wait()
				c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "mysqldump failed", Error: strings.TrimSpace(stderr.String())})
				return
			}
		} else {
			c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "mysqldump failed", Error: strings.TrimSpace(stderr.String())})
			return
		}
	}

	suffix := ""
	if mode == "slim" {
		suffix = "-slim"
	}
	filename := fmt.Sprintf("%s-db-backup%s-%s.zip", backupSiteSlug(), suffix, time.Now().UTC().Format("20060102-150405"))
	c.Header("Content-Type", "application/zip")
	c.Header("Content-Disposition", fmt.Sprintf("attachment; filename=%q", filename))
	c.Header("Cache-Control", "no-store")
	c.Header("X-Accel-Buffering", "no")
	c.Status(http.StatusOK)

	zw := zip.NewWriter(c.Writer)
	registerFastDeflate(zw)

	hdr := &zip.FileHeader{
		Name:     "db.sql",
		Method:   zip.Deflate,
		Modified: time.Now().UTC(),
	}
	w, err := zw.CreateHeader(hdr)
	if err != nil {
		_ = cmd.Process.Kill()
		_ = cmd.Wait()
		return
	}

	if _, copyErr := copySQLSanitized(w, br); copyErr != nil {
		_ = cmd.Process.Kill()
		_ = cmd.Wait()
		c.Abort()
		return
	}
	if waitErr := cmd.Wait(); waitErr != nil {
		_ = c.Error(fmt.Errorf("mysqldump exited with error: %v (%s)", waitErr, strings.TrimSpace(stderr.String())))
		c.Abort()
		return
	}

	// In slim mode, append schema-only CREATE TABLE DDL for the skipped log tables so
	// restoring the slim dump never leaves missing tables!
	if len(slimTables) > 0 {
		schemaArgs := []string{"--no-data", "--add-drop-table", "--skip-lock-tables", "--default-character-set=utf8mb4"}
		if noTablespaces {
			schemaArgs = append(schemaArgs, "--no-tablespaces")
		}
		schemaArgs = append(schemaArgs, "-h", cfg.Host, "-P", cfg.Port, "-u", cfg.User, cfg.Name)
		schemaArgs = append(schemaArgs, slimTables...)
		scmd := exec.CommandContext(ctx, dumpBin, schemaArgs...)
		scmd.Env = append(os.Environ(), "MYSQL_PWD="+cfg.Pass)
		if sOut, sErr := scmd.StdoutPipe(); sErr == nil {
			if scmd.Start() == nil {
				_, _ = io.WriteString(w, "\n-- Schema-only definitions for skipped regenerable log tables (slim mode)\n")
				_, _ = copySQLSanitized(w, sOut)
				_ = scmd.Wait()
			}
		}
	}

	_ = zw.Close()
}

// RestoreDBBackup restores the DB from a ZIP (containing .sql), raw .sql, or .sql.gz file.
// POST /api/v1/admin/backup/db/restore?force=1  multipart/form-data: file
func (bc *BackupController) RestoreDBBackup(c *gin.Context) {
	if c.Query("force") != "1" {
		c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: "Missing confirmation", Error: "Set ?force=1 to confirm restoring the database"})
		return
	}

	locked := dbRestoreMu.TryLock()
	if !locked {
		c.JSON(http.StatusConflict, models.APIResponse{Success: false, Message: "Restore already in progress"})
		return
	}
	defer dbRestoreMu.Unlock()

	cfg := getDBConfig()
	if err := cfg.validate(); err != nil {
		c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: "Invalid DB config", Error: err.Error()})
		return
	}
	mysqlBin, err := findBinary("mariadb", "mysql")
	if err != nil {
		c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Restore tool missing", Error: err.Error()})
		return
	}

	file, err := c.FormFile("file")
	if err != nil {
		c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: "Missing file", Error: err.Error()})
		return
	}
	if file.Size <= 0 {
		c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: "Empty file"})
		return
	}

	src, err := file.Open()
	if err != nil {
		c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Failed to read upload", Error: err.Error()})
		return
	}
	defer src.Close()

	lowerName := strings.ToLower(strings.TrimSpace(file.Filename))
	tmpFile, err := os.CreateTemp("", "db-restore-*")
	if err != nil {
		c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Failed to create temp file", Error: err.Error()})
		return
	}
	tmpPath := tmpFile.Name()
	defer func() { _ = os.Remove(tmpPath) }()
	copyBuf := make([]byte, 256*1024)
	if _, err := io.CopyBuffer(tmpFile, src, copyBuf); err != nil {
		tmpFile.Close()
		c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Failed to save upload", Error: err.Error()})
		return
	}
	tmpFile.Close()

	var sqlReader io.Reader
	var closers []io.Closer
	closeAll := func() {
		for i := len(closers) - 1; i >= 0; i-- {
			_ = closers[i].Close()
		}
	}
	defer closeAll()

	switch {
	case strings.HasSuffix(lowerName, ".sql"):
		f, oerr := os.Open(tmpPath)
		if oerr != nil {
			c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Failed to open uploaded SQL", Error: oerr.Error()})
			return
		}
		closers = append(closers, f)
		sqlReader = f
	case strings.HasSuffix(lowerName, ".sql.gz") || strings.HasSuffix(lowerName, ".gz"):
		f, oerr := os.Open(tmpPath)
		if oerr != nil {
			c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Failed to open uploaded gzip", Error: oerr.Error()})
			return
		}
		closers = append(closers, f)
		gz, gerr := gzip.NewReader(f)
		if gerr != nil {
			c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: "Invalid gzip file", Error: gerr.Error()})
			return
		}
		closers = append(closers, gz)
		sqlReader = gz
	default:
		zr, zerr := zip.OpenReader(tmpPath)
		if zerr != nil {
			c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: "Invalid zip (expected .zip, .sql, or .sql.gz)", Error: zerr.Error()})
			return
		}
		closers = append(closers, zr)
		var sqlFile *zip.File
		for _, f := range zr.File {
			if f.FileInfo().IsDir() {
				continue
			}
			n := strings.ToLower(f.Name)
			if strings.HasSuffix(n, ".sql") && !strings.HasPrefix(n, "__macosx/") {
				sqlFile = f
				break
			}
		}
		if sqlFile == nil {
			c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: "Invalid backup", Error: "zip must contain a .sql file"})
			return
		}
		rc, oerr := sqlFile.Open()
		if oerr != nil {
			c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Failed to open sql in zip", Error: oerr.Error()})
			return
		}
		closers = append(closers, rc)
		sqlReader = rc
	}

	ctx, cancel := context.WithTimeout(c.Request.Context(), 45*time.Minute)
	defer cancel()

	pr, pw := io.Pipe()
	go func() {
		_, err := copySQLSanitized(pw, sqlReader)
		_ = pw.CloseWithError(err)
	}()

	var stderr bytes.Buffer
	cmd := exec.CommandContext(ctx, mysqlBin,
		"--max-allowed-packet=64M",
		"--default-character-set=utf8mb4",
		"-h", cfg.Host,
		"-P", cfg.Port,
		"-u", cfg.User,
		cfg.Name,
	)
	cmd.Env = append(os.Environ(), "MYSQL_PWD="+cfg.Pass)
	cmd.Stdin = pr
	cmd.Stdout = io.Discard
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		_ = pr.Close()
		c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "mysql restore failed", Error: strings.TrimSpace(stderr.String())})
		return
	}

	// Flush stale cached entities after DB restore so storefront & admin reflect restored data immediately.
	services.InvalidateCategoryDescendantsCache()
	services.InvalidatePublicCaches(context.Background(), "backup:db:restore", nil)

	c.JSON(http.StatusOK, models.APIResponse{Success: true, Message: "Database restored successfully"})
}

// DownloadMediaBackup streams a ZIP of the uploads directory directly to the HTTP client,
// skipping internal .imports/ staging folders and using zip.Store for pre-compressed media
// (5-10x faster, 0 MB /tmp disk usage, instant TTFB).
// GET /api/v1/admin/backup/media
func (bc *BackupController) DownloadMediaBackup(c *gin.Context) {
	select {
	case mediaBackupSem <- struct{}{}:
		defer func() { <-mediaBackupSem }()
	default:
		c.JSON(http.StatusConflict, models.APIResponse{Success: false, Message: "Another media backup is already running; please wait for it to finish"})
		return
	}

	uploadsDir, err := managedUploadsDir()
	if err != nil {
		c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Uploads directory not found", Error: err.Error()})
		return
	}

	filename := fmt.Sprintf("%s-media-backup-%s.zip", backupSiteSlug(), time.Now().UTC().Format("20060102-150405"))
	c.Header("Content-Type", "application/zip")
	c.Header("Content-Disposition", fmt.Sprintf("attachment; filename=%q", filename))
	c.Header("Cache-Control", "no-store")
	c.Header("X-Accel-Buffering", "no")
	c.Status(http.StatusOK)

	zw := zip.NewWriter(c.Writer)
	if err := streamDirToZipWriter(uploadsDir, zw, ""); err != nil {
		_ = c.Error(err)
		c.Abort()
		return
	}
	_ = zw.Close()
}

// RestoreMediaBackup restores uploads from a ZIP using same-filesystem staging + atomic swap
// with automatic rollback on error, preserving internal .imports/ jobs.
// POST /api/v1/admin/backup/media/restore?force=1  multipart/form-data: file
func (bc *BackupController) RestoreMediaBackup(c *gin.Context) {
	if c.Query("force") != "1" {
		c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: "Missing confirmation", Error: "Set ?force=1 to confirm restoring the media library"})
		return
	}

	locked := mediaRestoreMu.TryLock()
	if !locked {
		c.JSON(http.StatusConflict, models.APIResponse{Success: false, Message: "Restore already in progress"})
		return
	}
	defer mediaRestoreMu.Unlock()

	uploadsDir, err := managedUploadsDir()
	if err != nil {
		c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Uploads directory not found", Error: err.Error()})
		return
	}

	file, err := c.FormFile("file")
	if err != nil {
		c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: "Missing file", Error: err.Error()})
		return
	}
	if file.Size <= 0 {
		c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: "Empty file"})
		return
	}

	src, err := file.Open()
	if err != nil {
		c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Failed to read upload", Error: err.Error()})
		return
	}
	defer src.Close()

	// Stage upload & extraction inside uploadsDir so final move is an instant same-FS os.Rename.
	stagingDir, err := os.MkdirTemp(uploadsDir, ".restore-staging-*")
	if err != nil {
		c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Failed to create staging dir", Error: err.Error()})
		return
	}
	defer func() { _ = os.RemoveAll(stagingDir) }()

	tmpZipPath := filepath.Join(stagingDir, "upload.zip")
	tmpZip, err := os.OpenFile(tmpZipPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Failed to create staging zip", Error: err.Error()})
		return
	}
	copyBuf := make([]byte, 256*1024)
	if _, err := io.CopyBuffer(tmpZip, src, copyBuf); err != nil {
		tmpZip.Close()
		c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Failed to save upload", Error: err.Error()})
		return
	}
	_ = tmpZip.Close()

	extractDir := filepath.Join(stagingDir, "extracted")
	if err := os.MkdirAll(extractDir, 0o755); err != nil {
		c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Failed to create extract dir", Error: err.Error()})
		return
	}
	if err := extractZipToDir(tmpZipPath, extractDir); err != nil {
		c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: "Failed to extract zip", Error: err.Error()})
		return
	}
	_ = os.Remove(tmpZipPath)
	_ = os.RemoveAll(filepath.Join(extractDir, "__MACOSX"))

	restoreRoot := detectSingleDirRoot(extractDir)
	if st, err := os.Stat(filepath.Join(restoreRoot, "uploads")); err == nil && st.IsDir() {
		restoreRoot = filepath.Join(restoreRoot, "uploads")
	}
	if st, err := os.Stat(filepath.Join(restoreRoot, "app", "uploads")); err == nil && st.IsDir() {
		restoreRoot = filepath.Join(restoreRoot, "app", "uploads")
	}

	// Move existing non-internal entries into a backup folder first so we can roll back cleanly on failure.
	oldBackupDir, err := os.MkdirTemp(uploadsDir, ".restore-old-*")
	if err != nil {
		c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Failed to prepare rollback dir", Error: err.Error()})
		return
	}
	rollback := func() {
		if oldEnts, rerr := os.ReadDir(oldBackupDir); rerr == nil {
			for _, ent := range oldEnts {
				_ = os.RemoveAll(filepath.Join(uploadsDir, ent.Name()))
				_ = os.Rename(filepath.Join(oldBackupDir, ent.Name()), filepath.Join(uploadsDir, ent.Name()))
			}
		}
		_ = os.RemoveAll(oldBackupDir)
	}

	existingEnts, err := os.ReadDir(uploadsDir)
	if err != nil {
		_ = os.RemoveAll(oldBackupDir)
		c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Failed to read uploads dir", Error: err.Error()})
		return
	}
	for _, ent := range existingEnts {
		if isInternalUploadEntry(ent.Name()) {
			continue
		}
		if err := os.Rename(filepath.Join(uploadsDir, ent.Name()), filepath.Join(oldBackupDir, ent.Name())); err != nil {
			rollback()
			c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Failed to stage existing media", Error: err.Error()})
			return
		}
	}

	newEnts, err := os.ReadDir(restoreRoot)
	if err != nil {
		rollback()
		c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Failed to read extracted media", Error: err.Error()})
		return
	}
	for _, ent := range newEnts {
		if isInternalUploadEntry(ent.Name()) {
			continue
		}
		srcPath := filepath.Join(restoreRoot, ent.Name())
		dstPath := filepath.Join(uploadsDir, ent.Name())
		if err := os.Rename(srcPath, dstPath); err != nil {
			// Fallback to copy if rename fails for any unexpected mount reason
			if info, serr := ent.Info(); serr == nil && info.IsDir() {
				if cerr := copyDir(srcPath, dstPath); cerr != nil {
					rollback()
					c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Failed to restore uploads", Error: cerr.Error()})
					return
				}
			} else {
				rollback()
				c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Failed to restore uploads", Error: err.Error()})
				return
			}
		}
	}

	// Swap succeeded — remove old backup folder.
	_ = os.RemoveAll(oldBackupDir)

	if db := config.GetDB(); db != nil {
		_, _ = services.SyncMediaAssetsFromDisk(db, uploadsDir)
	}
	services.InvalidatePublicCaches(context.Background(), "backup:media:restore", nil)

	c.JSON(http.StatusOK, models.APIResponse{Success: true, Message: "Media library restored successfully"})
}
