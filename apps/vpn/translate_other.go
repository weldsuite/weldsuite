//go:build !linux

package main

import (
	"fmt"
	"os"
)

// startTranslation: only a Linux gateway serves an office's second addresses.
// Windows and macOS have no way to swap a whole range.
func startTranslation() {
	member, err := readMembership()
	if err == nil && member != nil && member.Office != nil {
		fmt.Fprintln(os.Stderr, "WeldVPN: this gateway serves the office's own addresses only; a Linux gateway serves the second ones too")
	}
}

func stopTranslation() error { return nil }
