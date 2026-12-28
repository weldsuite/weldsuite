// WeldVPN connects a computer to its office network.
//
//	weldvpn             join, or connect again
//	weldvpn status      whether it is connected
//	weldvpn disconnect  stop until the next connect
//	weldvpn leave       disconnect and forget this computer
//
// The first time, it opens WeldSuite in the browser, where the person confirms
// the computer as theirs or as the gateway of an office. See README.md.
//
// The tunnel itself is NetBird's client, unmodified, run by this same program
// under WeldVPN's own names (engine.go).
package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/signal"
	"syscall"
)

// version is set by the release build.
var version = "dev"

const usage = `WeldVPN connects this computer to your office network.

  weldvpn             Connect this computer
  weldvpn status      Show whether it is connected
  weldvpn disconnect  Disconnect until you connect again
  weldvpn leave       Disconnect and remove WeldVPN's settings
  weldvpn version     Show the version and the licences of what's inside
`

func main() {
	args := os.Args[1:]
	// How the background service starts, and how this program runs the
	// client's own commands.
	if len(args) > 0 && args[0] == "service" {
		os.Exit(runEngine(args))
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	err := run(ctx, args)
	if err != nil && !errors.Is(err, context.Canceled) {
		fmt.Fprintln(os.Stderr, err)
	}
	// Double-clicked: the window would be gone before anyone reads it.
	if len(args) == 0 {
		holdWindow()
	}
	if err != nil {
		os.Exit(1)
	}
}

func run(ctx context.Context, args []string) error {
	command := "connect"
	if len(args) > 0 {
		command = args[0]
	}
	switch command {
	case "connect":
		return connect(ctx)
	case "status":
		return status(ctx)
	case "disconnect":
		return disconnect(ctx)
	case "leave":
		return leave(ctx)
	case "version", "--version":
		printVersion()
		return nil
	case "help", "--help", "-h":
		fmt.Print(usage)
		return nil
	default:
		return fmt.Errorf("unknown command %q\n\n%s", command, usage)
	}
}
