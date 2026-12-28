package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
)

// installProgram puts a copy of this program where it stays, for the
// background service: the download it was started from gets tidied away.
// Starting a newer download replaces the copy.
func installProgram(ctx context.Context) error {
	self, err := os.Executable()
	if err != nil {
		return err
	}
	if installed(self) {
		return nil
	}
	if err := copyProgram(ctx, self); err != nil {
		return fmt.Errorf("WeldVPN couldn't copy itself to %s: %w", programFile(), err)
	}
	return nil
}

// installed reports whether self is the copy that stays.
func installed(self string) bool {
	here, err := os.Stat(self)
	if err != nil {
		return false
	}
	there, err := os.Stat(programFile())
	return err == nil && os.SameFile(here, there)
}

func copyProgram(ctx context.Context, self string) error {
	folder := filepath.Dir(programFile())
	if err := os.MkdirAll(folder, 0o755); err != nil {
		return err
	}
	source, err := os.Open(self)
	if err != nil {
		return err
	}
	defer source.Close()
	copied, err := os.CreateTemp(folder, "weldvpn-*")
	if err != nil {
		return err
	}
	defer os.Remove(copied.Name())
	_, err = io.Copy(copied, source)
	if err = errors.Join(err, copied.Close(), os.Chmod(copied.Name(), 0o755)); err != nil {
		return err
	}
	// Windows doesn't replace a program that runs, and elsewhere the service
	// would stay on the old one: installService starts it again.
	if _, err := os.Stat(programFile()); err == nil {
		_, _ = engine(ctx, "service", "stop", "--service", serviceName)
	}
	return os.Rename(copied.Name(), programFile())
}

// removeProgram takes the copy away. Windows can't while it is the one that
// runs; then it stays, and does nothing.
func removeProgram() error {
	err := os.Remove(programFile())
	if errors.Is(err, fs.ErrNotExist) || errors.Is(err, fs.ErrPermission) {
		return nil
	}
	return err
}
