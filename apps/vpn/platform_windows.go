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

func programFile() string {
	return filepath.Join(os.Getenv("PROGRAMFILES"), "WeldVPN", "weldvpn.exe")
}

// makeStateDir gives the folder to administrators and the system alone: what
// is under PROGRAMDATA is otherwise readable by everyone on the computer.
func makeStateDir() error {
	if err := os.MkdirAll(stateDir(), 0o700); err != nil {
		return err
	}
	rules, err := windows.SecurityDescriptorFromString("O:BAD:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)")
	if err != nil {
		return err
	}
	owner, _, err := rules.Owner()
	if err != nil {
		return err
	}
	access, _, err := rules.DACL()
	if err != nil {
		return err
	}
	return windows.SetNamedSecurityInfo(stateDir(), windows.SE_FILE_OBJECT,
		windows.OWNER_SECURITY_INFORMATION|windows.DACL_SECURITY_INFORMATION|windows.PROTECTED_DACL_SECURITY_INFORMATION,
		owner, nil, access, nil)
}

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
