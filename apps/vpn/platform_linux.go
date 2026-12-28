package main

import (
	"errors"
	"os"
)

const (
	daemonAddress = "unix:///run/weldvpn.sock"
	interfaceName = "weldvpn0"
)

func stateDir() string { return "/var/lib/weldvpn" }

// programFile is where the program stays; from there `sudo weldvpn` finds it.
func programFile() string { return "/usr/local/bin/weldvpn" }

func makeStateDir() error { return os.MkdirAll(stateDir(), 0o700) }

func logFile() string { return "/var/log/weldvpn/weldvpn.log" }

func needAdministrator() error {
	if os.Geteuid() != 0 {
		return errors.New("WeldVPN changes this computer's network. Run it with sudo.")
	}
	return nil
}

// openBrowser does nothing: under sudo there is no desktop to open one on, and
// a gateway often has none. The address is on the screen.
func openBrowser(string) {
	// See above.
}

func holdWindow() {
	// Only Windows closes the window with the program.
}
