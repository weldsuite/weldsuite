package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"
)

// defaultServer is the WeldSuite this program joins. WELDVPN_SERVER names
// another install; the release build may set another default.
var defaultServer = "https://app.weldsuite.eu"

// office is what the gateway of an office passes traffic to.
type office struct {
	Name            string `json:"name"`
	Addresses       string `json:"addresses"`
	SecondAddresses string `json:"secondAddresses"`
}

// admission is what WeldSuite hands a computer its owner confirmed.
type admission struct {
	Status    string  `json:"status"`
	SetupKey  string  `json:"setupKey"`
	ServerURL string  `json:"serverUrl"`
	Name      string  `json:"name"`
	Office    *office `json:"office"`
}

// request is a computer waiting to be confirmed.
type request struct {
	DeviceCode string `json:"deviceCode"`
	UserCode   string `json:"userCode"`
	Page       string `json:"verificationUri"`
	PageCode   string `json:"verificationUriComplete"`
	ExpiresIn  int    `json:"expiresIn"`
	Interval   int    `json:"interval"`
}

// weldsuite is the install this computer joins.
type weldsuite struct {
	base   string
	client *http.Client
}

func newWeldsuite() (*weldsuite, error) {
	base := strings.TrimRight(strings.TrimSpace(os.Getenv("WELDVPN_SERVER")), "/")
	if base == "" {
		base = defaultServer
	}
	address, err := url.Parse(base)
	if err != nil || address.Host == "" {
		return nil, fmt.Errorf("WELDVPN_SERVER is not a web address: %s", base)
	}
	// The key that lets this computer in comes back over this connection.
	local := address.Hostname() == "localhost" || address.Hostname() == "127.0.0.1"
	if address.Scheme != "https" && !(address.Scheme == "http" && local) {
		return nil, fmt.Errorf("WELDVPN_SERVER must start with https://: %s", base)
	}
	return &weldsuite{base: base, client: &http.Client{Timeout: 30 * time.Second}}, nil
}

// refusal is WeldSuite saying no, in words for the person.
type refusal struct{ message string }

func (r *refusal) Error() string { return r.message }

func (w *weldsuite) post(ctx context.Context, path string, body, answer any) error {
	payload, err := json.Marshal(body)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, w.base+path, bytes.NewReader(payload))
	if err != nil {
		return err
	}
	req.Header.Set("content-type", "application/json")
	req.Header.Set("user-agent", "WeldVPN/"+version)
	res, err := w.client.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	text, err := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if err != nil {
		return err
	}
	var envelope struct {
		Data  json.RawMessage `json:"data"`
		Error struct {
			Message string `json:"message"`
		} `json:"error"`
	}
	readable := json.Unmarshal(text, &envelope) == nil
	switch {
	case res.StatusCode >= 500 || !readable:
		return fmt.Errorf("WeldSuite answered %s", res.Status)
	case res.StatusCode >= 400:
		message := envelope.Error.Message
		if message == "" {
			message = "WeldSuite answered " + res.Status
		}
		return &refusal{message}
	}
	return json.Unmarshal(envelope.Data, answer)
}

// enrol asks to join, shows the person where to confirm it, and waits.
func (w *weldsuite) enrol(ctx context.Context, name string, show func(request)) (*admission, error) {
	var asked request
	if err := w.post(ctx, "/api/vpn/enrol/device", map[string]string{"name": name}, &asked); err != nil {
		return nil, fmt.Errorf("WeldVPN can't reach WeldSuite: %w", err)
	}
	show(asked)

	ctx, cancel := context.WithTimeout(ctx, time.Duration(asked.ExpiresIn)*time.Second)
	defer cancel()
	ticker := time.NewTicker(time.Duration(max(asked.Interval, 1)) * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			if errors.Is(ctx.Err(), context.DeadlineExceeded) {
				return nil, errors.New("nobody confirmed this computer in time. Start WeldVPN again")
			}
			return nil, ctx.Err()
		case <-ticker.C:
		}
		var answer admission
		err := w.post(ctx, "/api/vpn/enrol/token", map[string]string{"deviceCode": asked.DeviceCode}, &answer)
		var refused *refusal
		if errors.As(err, &refused) {
			return nil, err
		}
		// Anything else is the connection; the next try may do.
		if err == nil && answer.Status == "complete" {
			if answer.SetupKey == "" || answer.ServerURL == "" {
				return nil, errors.New("WeldSuite confirmed this computer but sent no key")
			}
			return &answer, nil
		}
	}
}
