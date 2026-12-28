package main

import (
	_ "embed"
	"fmt"

	netbird "github.com/netbirdio/netbird/version"
)

//go:embed NOTICE
var notice string

func printVersion() {
	fmt.Printf("WeldVPN %s (NetBird client %s)\n\n%s", version, netbird.NetbirdVersion(), notice)
}
