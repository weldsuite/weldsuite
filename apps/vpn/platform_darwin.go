package main

import (
	"errors"
	"os"
	"os/exec"
)

const (
	daemonAddress = "unix:///var/run/weldvpn.sock"
	// macOS only takes utun followed by a number.
	interfaceName = "utun130"
)

func stateDir() string { return "/var/db/weldvpn" }

// programFile isn't in /usr/local/bin, which Homebrew gives to a person: the
// service runs as root.
func programFile() string { return "/Library/WeldVPN/weldvpn" }

func makeStateDir() error { return os.MkdirAll(stateDir(), 0o700) }

func logFile() string { return "/var/log/weldvpn/weldvpn.log" }

func needAdministrator() error {
	if os.Geteuid() != 0 {
		return errors.New("WeldVPN changes this computer's network. Run it with sudo.")
	}
	return nil
}

func openBrowser(page string) { _ = exec.Command("open", page).Start() }

func holdWindow() {}
