package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// platform answers as WeldSuite does: pending for a while, then last.
func platform(t *testing.T, pending int, status int, last string) *weldsuite {
	t.Helper()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]string
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Error(err)
		}
		switch r.URL.Path {
		case "/api/vpn/enrol/device":
			if body["name"] != "laptop" {
				t.Errorf("asked as %q", body["name"])
			}
			_, _ = w.Write([]byte(`{"data":{"deviceCode":"secret","userCode":"ABCD-EFGH","verificationUriComplete":"https://app/weldvpn/connect?code=ABCD-EFGH","expiresIn":60,"interval":1}}`))
		case "/api/vpn/enrol/token":
			if body["deviceCode"] != "secret" {
				t.Errorf("collected with %q", body["deviceCode"])
			}
			if pending > 0 {
				pending--
				_, _ = w.Write([]byte(`{"data":{"status":"pending"}}`))
				return
			}
			w.WriteHeader(status)
			_, _ = w.Write([]byte(last))
		default:
			t.Errorf("asked for %s", r.URL.Path)
		}
	}))
	t.Cleanup(server.Close)
	return &weldsuite{base: server.URL, client: server.Client()}
}

func TestAComputerGetsItsKeyOnceItIsConfirmed(t *testing.T) {
	server := platform(t, 1, 200, `{"data":{"status":"complete","setupKey":"key","serverUrl":"https://vpn","name":"laptop","office":{"name":"HQ","addresses":"192.168.1.0/24","secondAddresses":"10.208.0.0/24"}}}`)
	var shown request
	admitted, err := server.enrol(context.Background(), "laptop", func(r request) { shown = r })
	if err != nil {
		t.Fatal(err)
	}
	if shown.UserCode != "ABCD-EFGH" {
		t.Errorf("showed %q", shown.UserCode)
	}
	if admitted.SetupKey != "key" || admitted.Office == nil || admitted.Office.Addresses != "192.168.1.0/24" {
		t.Errorf("got %+v", admitted)
	}
}

func TestAnExpiredCodeSaysSo(t *testing.T) {
	server := platform(t, 0, 400, `{"error":{"message":"This code has expired. Start again."}}`)
	_, err := server.enrol(context.Background(), "laptop", func(request) {})
	if err == nil || !strings.Contains(err.Error(), "expired") {
		t.Errorf("got %v", err)
	}
}

func TestTheKeyOnlyComesOverHTTPS(t *testing.T) {
	for address, fine := range map[string]bool{
		"":                      true,
		"https://weld.acme.eu/": true,
		"http://localhost:7000": true,
		"http://weld.acme.eu":   false,
		"weld.acme.eu":          false,
	} {
		t.Setenv("WELDVPN_SERVER", address)
		if _, err := newWeldsuite(); (err == nil) != fine {
			t.Errorf("%q: %v", address, err)
		}
	}
}
