package main

import (
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"mime"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

//go:embed index.html
var dashboard []byte

//go:embed logo.png
var logoPNG []byte

type dashboardHandler struct {
	store           *portfolioStore
	navClient       *http.Client
	overviewRefresh sync.Mutex
	mode            string
	instance        string
}

func (app *dashboardHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	header := w.Header()
	header.Set("Cache-Control", "no-store")
	header.Set("X-Content-Type-Options", "nosniff")
	header.Set("X-Frame-Options", "DENY")
	header.Set("Cross-Origin-Resource-Policy", "same-origin")

	fetchSite := r.Header.Get("Sec-Fetch-Site")
	if !loopbackHost(r.Host) || fetchSite == "cross-site" {
		sendError(w, http.StatusForbidden, "请从本机工具页面访问")
		return
	}
	if r.Method == http.MethodPut || r.Method == http.MethodPost || r.Method == http.MethodPatch || r.Method == http.MethodDelete {
		origin := r.Header.Get("Origin")
		if (fetchSite != "" && fetchSite != "same-origin") || (origin != "" && origin != "http://"+r.Host) {
			sendError(w, http.StatusForbidden, "仅允许本机工具页面保存")
			return
		}
	}

	switch {
	case r.Method == http.MethodGet && (r.URL.Path == "/" || r.URL.Path == "/index.html"):
		header.Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write(dashboard)
	case r.Method == http.MethodGet && r.URL.Path == "/logo.png":
		header.Set("Content-Type", "image/png")
		_, _ = w.Write(logoPNG)
	case r.Method == http.MethodGet && r.URL.Path == "/api/health":
		sendJSON(w, http.StatusOK, map[string]any{
			"app": "fund-desk", "version": launchVersion, "backend": "go", "mode": app.mode, "instance": app.instance,
		})
	case r.Method == http.MethodGet && r.URL.Path == "/api/holdings":
		app.getHoldings(w, accountID(r))
	case r.Method == http.MethodPut && r.URL.Path == "/api/holdings":
		app.putHoldings(w, r)
	case r.Method == http.MethodGet && r.URL.Path == "/api/backup":
		app.getBackup(w)
	case r.Method == http.MethodPut && r.URL.Path == "/api/backup":
		app.putBackup(w, r)
	case r.Method == http.MethodGet && r.URL.Path == "/api/overview":
		app.getOverview(w)
	case r.Method == http.MethodPost && r.URL.Path == "/api/overview/refresh":
		app.refreshOverview(w, r)
	case (r.Method == http.MethodPost || r.Method == http.MethodPatch) && r.URL.Path == "/api/accounts":
		app.saveAccount(w, r)
	case r.Method == http.MethodDelete && r.URL.Path == "/api/accounts":
		app.deleteAccount(w, r)
	case r.Method == http.MethodGet && strings.HasPrefix(r.URL.Path, "/api/nav/"):
		code := strings.TrimPrefix(r.URL.Path, "/api/nav/")
		if !validCode(code) {
			sendError(w, http.StatusNotFound, "基金代码无效")
			return
		}
		app.getNAV(w, r, code)
	default:
		sendError(w, http.StatusNotFound, "页面或接口不存在")
	}
}

func loopbackHost(host string) bool {
	switch strings.ToLower(host) {
	case "localhost", "127.0.0.1":
		return true
	}
	hostname, port, err := net.SplitHostPort(host)
	return err == nil && (strings.EqualFold(hostname, "localhost") || hostname == "127.0.0.1") &&
		validPort(port)
}

func validPort(port string) bool {
	if port == "" || len(port) > 5 {
		return false
	}
	for _, c := range port {
		if c < '0' || c > '9' {
			return false
		}
	}
	number, err := strconv.Atoi(port)
	return err == nil && number > 0 && number <= 65535
}

func accountID(r *http.Request) string {
	if id := r.URL.Query().Get("account"); id != "" {
		return id
	}
	return defaultAccountID
}

func (app *dashboardHandler) getHoldings(w http.ResponseWriter, id string) {
	snapshot, err := app.store.read(id)
	if err != nil {
		sendStorageError(w, err)
		return
	}
	sendJSON(w, http.StatusOK, snapshot)
}

func readJSON(w http.ResponseWriter, r *http.Request, limit int64, out any) bool {
	mediaType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || mediaType != "application/json" {
		sendError(w, http.StatusUnsupportedMediaType, "请提交 JSON 数据")
		return false
	}
	defer r.Body.Close()
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, limit))
	var tooLarge *http.MaxBytesError
	if errors.As(err, &tooLarge) || len(body) == 0 && err == nil {
		sendError(w, http.StatusRequestEntityTooLarge, "提交为空或超出大小限制")
		return false
	}
	if err != nil || json.Unmarshal(body, out) != nil {
		sendError(w, http.StatusBadRequest, "提交的 JSON 格式无效")
		return false
	}
	return true
}

func (app *dashboardHandler) putHoldings(w http.ResponseWriter, r *http.Request) {
	var request portfolio
	if !readJSON(w, r, maxPortfolioBytes, &request) {
		return
	}
	saved, err := app.store.write(accountID(r), request)
	if err != nil {
		sendStorageError(w, err)
		return
	}
	sendJSON(w, http.StatusOK, summarizePortfolio(saved))
}

func (app *dashboardHandler) saveAccount(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Name string `json:"name"`
	}
	if !readJSON(w, r, 4096, &request) {
		return
	}
	id, status := "", http.StatusCreated
	if r.Method == http.MethodPatch {
		id, status = accountID(r), http.StatusOK
	}
	account, err := app.store.saveAccount(id, request.Name)
	if err != nil {
		sendStorageError(w, err)
		return
	}
	sendJSON(w, status, account)
}

func (app *dashboardHandler) deleteAccount(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Name     string `json:"name"`
		Revision *int64 `json:"revision"`
	}
	if !readJSON(w, r, 4096, &request) {
		return
	}
	if request.Revision == nil || !validAccountName(request.Name) {
		sendError(w, http.StatusBadRequest, "缺少账户名称或持仓版本")
		return
	}
	if err := app.store.deleteAccount(accountID(r), request.Name, *request.Revision); err != nil {
		sendStorageError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func sendStorageError(w http.ResponseWriter, err error) {
	switch err := err.(type) {
	case *revisionConflict:
		sendJSON(w, http.StatusConflict, map[string]any{"error": err.Error(), "current": summarizePortfolio(err.current)})
	case inputError:
		sendError(w, http.StatusUnprocessableEntity, err.Error())
	default:
		switch {
		case errors.Is(err, errAccountMissing):
			sendError(w, http.StatusNotFound, err.Error())
		case errors.Is(err, errAccountChanged):
			sendError(w, http.StatusConflict, err.Error())
		case errors.Is(err, errWriteBusy):
			sendError(w, http.StatusServiceUnavailable, err.Error())
		default:
			log.Printf("访问持仓数据失败: %v", err)
			sendError(w, http.StatusInternalServerError, "无法访问 data/holdings.json，请检查挂载目录、文件格式和权限")
		}
	}
}

func requestNAVProvider(w http.ResponseWriter, r *http.Request) (navProvider, bool) {
	provider := navProvider(r.URL.Query().Get("source"))
	switch provider {
	case "", navAuto:
		return navAuto, true
	case navEastmoney, navSina:
		return provider, true
	default:
		sendError(w, http.StatusBadRequest, "净值来源选项无效")
		return "", false
	}
}

func (app *dashboardHandler) getNAV(w http.ResponseWriter, r *http.Request, code string) {
	provider, ok := requestNAVProvider(w, r)
	if !ok {
		return
	}
	fund, err := fetchFundNAV(r.Context(), app.navClient, code, provider)
	if err != nil {
		status := http.StatusUnprocessableEntity
		switch {
		case errors.Is(err, errFundNetwork), errors.Is(err, errFundUpstream):
			status = http.StatusBadGateway
		case errors.Is(err, errFundMissing):
			status = http.StatusNotFound
		}
		sendError(w, status, err.Error())
		return
	}
	sendJSON(w, http.StatusOK, fund)
}

func sendError(w http.ResponseWriter, status int, message string) {
	sendJSON(w, status, map[string]string{"error": message})
}

func sendJSON(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(data)
}

func envOr(name, fallback string) string {
	if value := os.Getenv(name); value != "" {
		return value
	}
	return fallback
}

func runHealthcheck(port string) error {
	client := &http.Client{Timeout: 2 * time.Second, Transport: &http.Transport{}}
	response, err := client.Get("http://127.0.0.1:" + port + "/api/holdings")
	if err != nil {
		return err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return fmt.Errorf("portfolio health check returned %d", response.StatusCode)
	}
	return nil
}

type serverConfig struct {
	host, port, directory, mode, instance string
}

func main() {
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func run(args []string) error {
	port := envOr("FUND_PORT", "8080")
	if len(args) > 0 {
		switch args[0] {
		case "launch-local", "launch-docker":
			return runLauncher(args)
		case "healthcheck":
			if len(args) != 1 || !validPort(port) {
				return errors.New("用法: fund-desk healthcheck")
			}
			return runHealthcheck(port)
		default:
			return errors.New("用法: fund-desk [healthcheck | launch-local | launch-docker]")
		}
	}
	if !validPort(port) {
		return errors.New("FUND_PORT 无效")
	}
	return serveDashboard(serverConfig{
		host: envOr("FUND_LISTEN", "127.0.0.1"), port: port, directory: envOr("FUND_DATA_DIR", "data"),
		mode: envOr("FUND_MODE", "local"), instance: os.Getenv("FUND_INSTANCE"),
	}, nil)
}

func serveDashboard(cfg serverConfig, ready func()) error {
	address := net.JoinHostPort(cfg.host, cfg.port)
	listener, err := net.Listen("tcp", address)
	if err != nil {
		return fmt.Errorf("端口 %s 不可用，请先停止旧服务: %w", cfg.port, err)
	}
	defer listener.Close()
	dataLock, err := lockDataDirectory(cfg.directory)
	if err != nil {
		return fmt.Errorf("基金持仓台未启动: %w", err)
	}
	defer dataLock.Close()
	store := &portfolioStore{path: filepath.Join(cfg.directory, "holdings.json")}
	if err := store.initialize(); err != nil {
		return fmt.Errorf("基金持仓台未启动: %w", err)
	}
	app := &dashboardHandler{
		store: store,
		mode:  cfg.mode, instance: cfg.instance,
		navClient: &http.Client{Timeout: 9 * time.Second, CheckRedirect: func(r *http.Request, via []*http.Request) error {
			if len(via) >= 4 || r.URL.Scheme != "https" || r.URL.Host != via[0].URL.Host {
				return http.ErrUseLastResponse
			}
			return nil
		}},
	}
	server := &http.Server{
		Addr:              address,
		Handler:           app,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       12 * time.Second,
		WriteTimeout:      15 * time.Second,
		IdleTimeout:       30 * time.Second,
		MaxHeaderBytes:    16 * 1024,
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	stopped := make(chan struct{})
	go func() {
		<-ctx.Done()
		defer close(stopped)
		shutdown, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = server.Shutdown(shutdown)
	}()
	log.Printf("基金持仓台监听 %s，数据文件 %s", address, store.path)
	if ready != nil {
		go ready()
	}
	if err := server.Serve(listener); !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	<-stopped
	return nil
}
