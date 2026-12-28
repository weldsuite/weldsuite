# WeldVPN

The program that connects a computer to its office network, for Windows, macOS
and Linux. The same program is the gateway inside the office: WeldSuite decides
which of the two it is when someone confirms the computer.

- The tunnel is NetBird's client (`NOTICE`), unmodified, run by this program
  under names of its own, so a NetBird on the same computer keeps working.
- A computer joins through WeldSuite (`rust/modules/vpn`): it shows a code, a
  person confirms it, and it gets a key that works once.
- It copies itself to where it stays (`programFile`) and runs in the background
  from there. `weldvpn leave` takes all of it away.
- On a Linux gateway, `translate_linux.go` gives the office a second range of
  addresses, for people whose own network has the same ones.

```sh
go test ./...
go build -ldflags "-X main.version=0.1.0" .
sudo WELDVPN_SERVER=http://localhost:3000 ./weldvpn
```

`WELDVPN_SERVER` is the WeldSuite to join: https, or http on this computer.
The downloads are built and published by `.github/workflows/release-weldvpn.yml`.
