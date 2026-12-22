package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"hash/crc32"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"
)

const launchVersion = 16

type launcher struct {
	base, directory, port, instance, project string
}

type serviceHealth struct {
	App, Mode, Instance string
	Version             int
}

func runLauncher(args []string) error {
	if len(args) < 2 || len(args) > 3 || (len(args) == 3 && (args[0] != "launch-docker" || args[2] != "--stop")) {
		return errors.New("请使用压缩包内的启动脚本")
	}
	base, err := filepath.Abs(args[1])
	if err != nil {
		return err
	}
	directory := envOr("FUND_DESK_DATA_DIR", "../data")
	if !filepath.IsAbs(directory) {
		directory = filepath.Join(base, directory)
	}
	identity := directory
	if runtime.GOOS == "windows" {
		identity = strings.ToLower(identity)
	}
	id := fmt.Sprintf("%08x", crc32.ChecksumIEEE([]byte(identity)))
	l := launcher{base: base, directory: directory, port: envOr("FUND_DESK_PORT", "8765"),
		instance: id, project: envOr("FUND_DESK_PROJECT", "fund-desk-"+id)}
	if !validPort(l.port) || l.port[0] == '0' {
		return errors.New("FUND_DESK_PORT 无效")
	}

	mode := strings.TrimPrefix(args[0], "launch-")
	if len(args) == 3 {
		return l.runDocker(true)
	}
	if l.running(mode) {
		l.announce()
		return nil
	}

	connection, err := net.DialTimeout("tcp", "127.0.0.1:"+l.port, 500*time.Millisecond)
	if err == nil {
		_ = connection.Close()
		return fmt.Errorf("端口 %s 已被占用。若另一种方式正在运行，请先关闭它", l.port)
	}
	if mode == "docker" {
		return l.runDocker(false)
	}
	fmt.Println("保留此窗口即可继续使用。按 Ctrl+C 停止本地服务。")
	return serveDashboard(serverConfig{host: "127.0.0.1", port: l.port, directory: l.directory,
		mode: "local", instance: l.instance}, l.announce)
}

func (l launcher) address() string {
	return "http://127.0.0.1:" + l.port
}

func (l launcher) running(mode string) bool {
	client := &http.Client{Timeout: time.Second, Transport: &http.Transport{DisableKeepAlives: true}}
	response, err := client.Get(l.address() + "/api/health")
	if err != nil {
		return false
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return false
	}
	var h serviceHealth
	return json.NewDecoder(response.Body).Decode(&h) == nil &&
		h.App == "fund-desk" && h.Version == launchVersion && h.Mode == mode && h.Instance == l.instance
}

func (l launcher) announce() {
	fmt.Println("基金持仓台已启动", l.address())
	if os.Getenv("FUND_DESK_NO_BROWSER") == "1" {
		return
	}

	var open *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		// The only variable in the PowerShell expression is a validated numeric port.
		open = exec.Command("powershell.exe", "-NoProfile", "-NonInteractive", "-Command", "Start-Process '"+l.address()+"'")
	case "darwin":
		open = exec.Command("/usr/bin/open", l.address())
	default:
		if os.Getenv("DISPLAY") == "" && os.Getenv("WAYLAND_DISPLAY") == "" {
			return
		}
		if _, err := exec.LookPath("xdg-open"); err == nil {
			open = exec.Command("xdg-open", l.address())
		} else {
			open = exec.Command("gio", "open", l.address())
		}
	}
	if err := open.Run(); err != nil {
		fmt.Println("浏览器未自动打开，请手动访问", l.address())
	}
}

func findDocker() (string, error) {
	if cli, err := exec.LookPath("docker"); err == nil {
		return cli, nil
	}
	var candidates []string
	if runtime.GOOS == "windows" {
		candidates = append(candidates, filepath.Join(envOr("ProgramFiles", `C:\Program Files`),
			"Docker", "Docker", "resources", "bin", "docker.exe"))
	} else if home, err := os.UserHomeDir(); err == nil {
		candidates = append(candidates, filepath.Join(home, ".docker", "bin", "docker"))
	}
	if runtime.GOOS == "darwin" {
		candidates = append(candidates, "/usr/local/bin/docker", "/opt/homebrew/bin/docker",
			"/Applications/Docker.app/Contents/Resources/bin/docker")
	}
	for _, path := range candidates {
		if cli, err := exec.LookPath(path); err == nil {
			return cli, nil
		}
	}
	return "", errors.New("找不到 Docker。请先安装 Docker，并启用 Docker Compose")
}

func dockerOutput(cli string, args ...string) (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, cli, args...).Output()
	return strings.TrimSpace(string(out)), err
}

func localDockerEndpoint(endpoint string) bool {
	endpoint = strings.ToLower(endpoint)
	return strings.HasPrefix(endpoint, "unix://") || strings.HasPrefix(endpoint, "npipe:////./pipe/")
}

func startDockerDesktop() error {
	switch runtime.GOOS {
	case "windows":
		exe := filepath.Join(envOr("ProgramFiles", `C:\Program Files`), "Docker", "Docker", "Docker Desktop.exe")
		app := exec.Command(exe)
		if err := app.Start(); err != nil {
			return err
		}
		return app.Process.Release()
	case "darwin":
		return exec.Command("/usr/bin/open", "-a", "Docker").Run()
	default:
		return errors.New("请启动本机 Docker 服务")
	}
}

func userID(number int) string {
	if number < 0 {
		return "1000"
	}
	return strconv.Itoa(number)
}

func (l launcher) runDocker(stop bool) error {
	cli, err := findDocker()
	if err != nil {
		return err
	}
	endpoint := os.Getenv("DOCKER_HOST")
	if endpoint == "" || os.Getenv("DOCKER_CONTEXT") != "" {
		endpoint, err = dockerOutput(cli, "context", "inspect", "--format", "{{.Endpoints.docker.Host}}")
		if err != nil {
			return errors.New("无法识别当前 Docker 环境，请先检查 Docker context")
		}
	}
	if !localDockerEndpoint(endpoint) {
		return errors.New("一键脚本使用本机 Docker，请先切换至本机 Docker 环境")
	}
	engine, err := dockerOutput(cli, "info", "--format", "{{.OSType}}")
	if err != nil && !stop && (runtime.GOOS == "windows" || runtime.GOOS == "darwin") {
		if startDockerDesktop() == nil {
			fmt.Println("正在打开 Docker Desktop，首次使用时请完成 Docker 的设置。")
			deadline := time.Now().Add(100 * time.Second)
			for time.Now().Before(deadline) {
				time.Sleep(2 * time.Second)
				engine, err = dockerOutput(cli, "info", "--format", "{{.OSType}}")
				if err == nil {
					break
				}
			}
		}
	}
	if err != nil {
		return errors.New("本机 Docker 尚未就绪。请先启动 Docker 并确认当前用户能运行 docker info")
	}
	if engine != "linux" {
		return errors.New("此镜像需要 Linux 容器。请先把 Docker Desktop 切换到 Linux 容器模式")
	}

	compose := []string{"compose", "--project-directory", l.base, "--project-name", l.project}
	if stop {
		compose = append(compose, "stop", "fund-desk")
	} else {
		if err := os.MkdirAll(l.directory, 0o700); err != nil {
			return err
		}
		compose = append(compose, "up", "-d", "--build", "--wait", "--wait-timeout", "90")
	}
	command := exec.Command(cli, compose...)
	command.Dir = l.base
	command.Env = append(command.Environ(),
		"FUND_DESK_PORT="+l.port,
		"FUND_DESK_DATA_DIR="+l.directory,
		"FUND_INSTANCE="+l.instance,
		"FUND_UID="+envOr("FUND_UID", userID(os.Getuid())),
		"FUND_GID="+envOr("FUND_GID", userID(os.Getgid())))
	command.Stdin, command.Stdout, command.Stderr = os.Stdin, os.Stdout, os.Stderr
	if err := command.Run(); err != nil {
		return fmt.Errorf("Docker 操作失败，请查看上方日志: %w", err)
	}
	if stop {
		fmt.Println("Docker 服务已停止，持仓数据已保留。")
		return nil
	}
	for i := 0; i < 12; i++ {
		if l.running("docker") {
			l.announce()
			fmt.Println("容器在后台运行。可在 Docker 界面停止它，或为启动脚本加 --stop。")
			return nil
		}
		time.Sleep(250 * time.Millisecond)
	}
	return errors.New("容器已启动，但尚未确认对应的基金持仓台。请检查端口和 Docker 日志")
}
