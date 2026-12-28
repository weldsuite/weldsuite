package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestOnlyTheCopyThatStaysCountsAsInstalled(t *testing.T) {
	download := filepath.Join(t.TempDir(), "weldvpn")
	if err := os.WriteFile(download, nil, 0o755); err != nil {
		t.Fatal(err)
	}
	if installed(download) {
		t.Fatal("a download isn't the installed program")
	}
}
