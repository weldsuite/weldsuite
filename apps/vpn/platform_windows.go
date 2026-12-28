package main

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"

	"golang.org/x/sys/windows"
)

const (
	daemonAddress = "npipe://weldvpn"
	interfaceName = "WeldVPN"
)

func stateDir() string { return filepath.Join(os.Getenv("PROGRAMDATA"), "WeldVPN") }

func logFile() string { return filepath.Join(stateDir(), "weldvpn.log") }

func needAdministrator() error {
	if !windows.GetCurrentProcessToken().IsElevated() {
		return errors.New("WeldVPN changes this computer's network. Right-click it and choose Run as administrator.")
	}
	return nil
}

func openBrowser(page string) {
	verb, _ := windows.UTF16PtrFromString("open")
	address, err := windows.UTF16PtrFromString(page)
	if err != nil {
		return
	}
	_ = windows.ShellExecute(0, verb, address, nil, nil, windows.SW_SHOWNORMAL)
}

func holdWindow() {
	fmt.Print("\nPress Enter to close this window.")
	_, _ = fmt.Scanln()
}
