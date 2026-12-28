package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strconv"
	"time"
)

const (
	serviceName = "weldvpn"
	// Not NetBird's own port, so both can run on one computer.
	listenPort = 51830
)

func configFile() string { return filepath.Join(stateDir(), "config.json") }

// memberFile is what WeldVPN remembers about this computer.
func memberFile() string { return filepath.Join(stateDir(), "weldvpn.json") }

// membership is that memory. The key isn't in it: it is used up.
type membership struct {
	Name      string  `json:"name"`
	ServerURL string  `json:"serverUrl"`
	Office    *office `json:"office,omitempty"`
}

// readMembership answers nil on a computer that hasn't joined.
func readMembership() (*membership, error) {
	text, err := os.ReadFile(memberFile())
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var member membership
	if err := json.Unmarshal(text, &member); err != nil {
		return nil, fmt.Errorf("WeldVPN's settings are damaged; run `weldvpn leave` and connect again: %w", err)
	}
	return &member, nil
}

func (m *membership) write() error {
	text, err := json.MarshalIndent(m, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(memberFile(), text, 0o600)
}

func connect(ctx context.Context) error {
	if err := needAdministrator(); err != nil {
		return err
	}
	// Only administrators read what is in it: this computer's private key.
	if err := makeStateDir(); err != nil {
		return err
	}
	member, err := readMembership()
	if err != nil {
		return err
	}
	if member != nil {
		if err := installService(ctx); err != nil {
			return err
		}
		if err := up(ctx, member, ""); err != nil {
			return err
		}
		return report(ctx, member)
	}

	server, err := newWeldsuite()
	if err != nil {
		return err
	}
	admitted, err := server.enrol(ctx, computerName(), func(asked request) {
		fmt.Printf("Confirm this computer in WeldSuite:\n\n  %s\n\nCheck that the code there is %s.\n\n", asked.PageCode, asked.UserCode)
		openBrowser(asked.PageCode)
		fmt.Println("Waiting for you to confirm…")
	})
	if err != nil {
		return err
	}
	member = &membership{Name: admitted.Name, ServerURL: admitted.ServerURL, Office: admitted.Office}
	// Before the service starts: a gateway reads its office from it.
	if err := member.write(); err != nil {
		return err
	}
	if err = installService(ctx); err == nil {
		err = up(ctx, member, admitted.SetupKey)
	}
	if err != nil {
		// The key is good for one computer and one hour; ask for a new one.
		_ = os.Remove(memberFile())
		return err
	}
	return report(ctx, member)
}

// daemonFlag says where the background service listens.
const daemonFlag = "--daemon-addr"

// up connects, joining first when there is a key.
func up(ctx context.Context, member *membership, key string) error {
	args := []string{
		"up",
		daemonFlag, daemonAddress,
		"--management-url", member.ServerURL,
		"--hostname", member.Name,
		"--interface-name", interfaceName,
		"--wireguard-port", strconv.Itoa(listenPort),
		// The office is reached by address; the computer keeps its own DNS.
		"--disable-dns",
	}
	if key != "" {
		// A file: anyone on the computer can read a program's arguments.
		file, err := os.CreateTemp(stateDir(), "key-*")
		if err != nil {
			return err
		}
		defer os.Remove(file.Name())
		_, err = file.WriteString(key)
		if err = errors.Join(err, file.Close()); err != nil {
			return err
		}
		args = append(args, "--setup-key-file", file.Name())
	}
	ctx, cancel := context.WithTimeout(ctx, 90*time.Second)
	defer cancel()
	// The service needs a moment before it listens.
	for {
		_, err := engine(ctx, args...)
		if err == nil {
			return nil
		}
		if !said(err, "connect to service") && !said(err, "connect to daemon") {
			return fmt.Errorf("WeldVPN couldn't connect: %w", err)
		}
		select {
		case <-ctx.Done():
			return fmt.Errorf("WeldVPN's background service doesn't answer: %w", err)
		case <-time.After(time.Second):
		}
	}
}

// engineStatus is the part of the client's status WeldVPN shows.
type engineStatus struct {
	IP         string `json:"netbirdIp"`
	Management struct {
		Connected bool `json:"connected"`
	} `json:"management"`
	Peers struct {
		Total     int `json:"total"`
		Connected int `json:"connected"`
	} `json:"peers"`
}

func readStatus(ctx context.Context) (*engineStatus, error) {
	text, err := engine(ctx, "status", "--json", daemonFlag, daemonAddress)
	if err != nil {
		return nil, err
	}
	var status engineStatus
	if err := json.Unmarshal([]byte(text), &status); err != nil {
		return nil, fmt.Errorf("WeldVPN's background service answered something else: %w", err)
	}
	return &status, nil
}

func report(ctx context.Context, member *membership) error {
	state, err := readStatus(ctx)
	if err != nil {
		return err
	}
	if !state.Management.Connected {
		return errors.New("Not connected. WeldVPN keeps trying in the background.")
	}
	if member.Office != nil {
		fmt.Printf("Connected. This computer is the gateway of %s (%s).\n", member.Office.Name, member.Office.Addresses)
		return nil
	}
	fmt.Println("Connected. Your offices are listed under WeldVPN in WeldSuite.")
	return nil
}

func status(ctx context.Context) error {
	if err := needAdministrator(); err != nil {
		return err
	}
	member, err := readMembership()
	if err != nil {
		return err
	}
	if member == nil {
		fmt.Println("This computer hasn't joined WeldVPN yet. Run `weldvpn` to connect it.")
		return nil
	}
	return report(ctx, member)
}

func disconnect(ctx context.Context) error {
	if err := needAdministrator(); err != nil {
		return err
	}
	if _, err := engine(ctx, "down", daemonFlag, daemonAddress); err != nil {
		return fmt.Errorf("WeldVPN couldn't disconnect: %w", err)
	}
	fmt.Println("Disconnected.")
	return nil
}

// leave takes this computer off the network and WeldVPN off this computer.
func leave(ctx context.Context) error {
	if err := needAdministrator(); err != nil {
		return err
	}
	member, err := readMembership()
	if err == nil && member == nil {
		fmt.Println("This computer hasn't joined WeldVPN.")
		return nil
	}
	// Best effort: what matters is that the service and the keys are gone. A
	// computer that couldn't sign off stays in WeldSuite's list, offline.
	_, signOff := engine(ctx, "logout", daemonFlag, daemonAddress)
	_, _ = engine(ctx, "service", "stop", "--service", serviceName)
	if _, err := engine(ctx, "service", "uninstall", "--service", serviceName); err != nil && !said(err, "not installed") {
		return fmt.Errorf("WeldVPN couldn't remove its background service: %w", err)
	}
	if err := stopTranslation(); err != nil {
		return err
	}
	for _, path := range []string{memberFile(), configFile(), filepath.Join(stateDir(), "state.json"), filepath.Join(stateDir(), "service.json")} {
		if err := os.Remove(path); err != nil && !errors.Is(err, fs.ErrNotExist) {
			return err
		}
	}
	if err := removeProgram(); err != nil {
		return err
	}
	if signOff != nil {
		fmt.Println("This computer left WeldVPN. Remove it from the list in WeldSuite too.")
		return nil
	}
	fmt.Println("This computer left WeldVPN.")
	return nil
}

func computerName() string {
	name, err := os.Hostname()
	if err != nil || name == "" {
		return "Computer"
	}
	return name
}
