package main

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"strings"

	"github.com/netbirdio/netbird/client/cmd"
)

// engineCommand marks a run of this program as one of the client's own
// commands: `weldvpn service engine up …`.
const engineCommand = "engine"

// runEngine runs a command of the NetBird client inside this program. The
// client reads its folders from the environment as the program loads, so the
// caller has set them: engine() for a command, the service's own settings for
// the background service.
func runEngine(args []string) int {
	if len(args) > 1 && args[1] == engineCommand {
		args = args[2:]
	} else {
		startTranslation()
	}
	os.Args = append(os.Args[:1:1], args...)
	if err := cmd.Execute(); err != nil {
		return 1
	}
	return 0
}

// engine runs one of the client's commands and answers what it printed.
func engine(ctx context.Context, args ...string) (string, error) {
	self, err := engineProgram(args)
	if err != nil {
		return "", err
	}
	args = append([]string{"service", engineCommand}, args...)
	command := exec.CommandContext(ctx, self, args...)
	command.Env = append(os.Environ(), engineEnvironment()...)
	var out, problem bytes.Buffer
	command.Stdout, command.Stderr = &out, &problem
	if err := command.Run(); err != nil {
		if ctx.Err() != nil {
			return "", ctx.Err()
		}
		return "", &engineError{text: strings.TrimSpace(problem.String() + out.String()), err: err}
	}
	return out.String(), nil
}

// engineProgram is what runs a client command. The client registers its
// service under the program that asks, so that one is the copy that stays.
func engineProgram(args []string) (string, error) {
	if len(args) > 1 && args[0] == "service" && args[1] == "install" {
		return programFile(), nil
	}
	return os.Executable()
}

// engineError is a failed client command, with what it said.
type engineError struct {
	text string
	err  error
}

func (e *engineError) Error() string {
	if e.text == "" {
		return e.err.Error()
	}
	return e.text
}

func (e *engineError) Unwrap() error { return e.err }

// said reports whether err is a client command that failed saying text.
func said(err error, text string) bool {
	var failed *engineError
	return errors.As(err, &failed) && strings.Contains(strings.ToLower(failed.text), text)
}

// engineEnvironment keeps WeldVPN apart from a NetBird installed beside it,
// and quiet: it reports to nobody.
func engineEnvironment() []string {
	return []string{
		"NB_STATE_DIR=" + stateDir(),
		"NB_DAEMON_ADDR=" + daemonAddress,
		"NB_SERVICE=" + serviceName,
		"NB_METRICS_PUSH_ENABLED=false",
		"NB_DISABLE_SSH_CONFIG=true",
	}
}

// installService puts the program in its place, and registers and starts the
// background service from there.
func installService(ctx context.Context) error {
	if err := installProgram(ctx); err != nil {
		return err
	}
	args := []string{
		"service", "install",
		"--service", serviceName,
		"--daemon-addr", daemonAddress,
		"--config", configFile(),
		"--log-file", logFile(),
		"--disable-update-notifications",
	}
	for _, setting := range engineEnvironment() {
		args = append(args, "--service-env", setting)
	}
	if _, err := engine(ctx, args...); err != nil && !said(err, "already exists") {
		return fmt.Errorf("WeldVPN couldn't install its background service: %w", err)
	}
	return startService(ctx)
}

func startService(ctx context.Context) error {
	_, err := engine(ctx, "service", "start", "--service", serviceName)
	if err != nil && !said(err, "already") {
		return fmt.Errorf("WeldVPN couldn't start its background service: %w", err)
	}
	return nil
}
