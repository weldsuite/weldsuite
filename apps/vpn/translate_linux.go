package main

import (
	"errors"
	"fmt"
	"net/netip"
	"os"

	"github.com/google/nftables"
	"github.com/google/nftables/binaryutil"
	"github.com/google/nftables/expr"
	"golang.org/x/sys/unix"
)

// translationTable holds WeldVPN's one rule, apart from everyone else's.
const translationTable = "weldvpn"

// startTranslation lets people reach the office under its second addresses:
// their own network may have the office's. The gateway swaps the range and
// keeps the last part, so 10.208.0.20 is 192.168.1.20.
//
// It runs as the background service starts, before the tunnel does. A gateway
// without it still serves the office's own addresses.
func startTranslation() {
	member, err := readMembership()
	if err == nil && member != nil && member.Office != nil {
		err = translate(member.Office)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "WeldVPN: the office's second addresses don't work:", err)
	}
}

func translate(o *office) error {
	from, err := netip.ParsePrefix(o.SecondAddresses)
	if err != nil {
		return err
	}
	to, err := netip.ParsePrefix(o.Addresses)
	if err != nil {
		return err
	}
	if !from.Addr().Is4() || !to.Addr().Is4() || from.Bits() != to.Bits() {
		return fmt.Errorf("%s and %s are not ranges of one size", from, to)
	}

	conn, err := nftables.New()
	if err != nil {
		return err
	}
	if err := removeTranslation(conn); err != nil {
		return err
	}
	table := conn.AddTable(&nftables.Table{Name: translationTable, Family: nftables.TableFamilyIPv4})
	chain := conn.AddChain(&nftables.Chain{
		Name:     "second-addresses",
		Table:    table,
		Type:     nftables.ChainTypeNAT,
		Hooknum:  nftables.ChainHookPrerouting,
		Priority: nftables.ChainPriorityRef(*nftables.ChainPriorityNATDest - 1),
	})
	network := func(prefix netip.Prefix) []byte {
		address := prefix.Masked().Addr().As4()
		return address[:]
	}
	netmask := binaryutil.BigEndian.PutUint32(^uint32(0) << (32 - from.Bits()))
	hostmask := binaryutil.BigEndian.PutUint32(1<<(32-from.Bits()) - 1)
	const address = 1 // the register the address is worked out in
	destination := &expr.Payload{DestRegister: address, Base: expr.PayloadBaseNetworkHeader, Offset: 16, Len: 4}
	name := make([]byte, unix.IFNAMSIZ)
	copy(name, interfaceName)
	conn.AddRule(&nftables.Rule{Table: table, Chain: chain, Exprs: []expr.Any{
		// Only what comes out of the tunnel.
		&expr.Meta{Key: expr.MetaKeyIIFNAME, Register: address},
		&expr.Cmp{Op: expr.CmpOpEq, Register: address, Data: name},
		destination,
		&expr.Bitwise{SourceRegister: address, DestRegister: address, Len: 4, Mask: netmask, Xor: make([]byte, 4)},
		&expr.Cmp{Op: expr.CmpOpEq, Register: address, Data: network(from)},
		destination,
		&expr.Bitwise{SourceRegister: address, DestRegister: address, Len: 4, Mask: hostmask, Xor: network(to)},
		&expr.NAT{Type: expr.NATTypeDestNAT, Family: unix.NFPROTO_IPV4, RegAddrMin: address},
	}})
	return conn.Flush()
}

// stopTranslation takes the rule away.
func stopTranslation() error {
	conn, err := nftables.New()
	if err != nil {
		return err
	}
	return removeTranslation(conn)
}

func removeTranslation(conn *nftables.Conn) error {
	table, err := conn.ListTableOfFamily(translationTable, nftables.TableFamilyIPv4)
	if errors.Is(err, unix.ENOENT) || (err == nil && table == nil) {
		return nil
	}
	if err != nil {
		return err
	}
	conn.DelTable(table)
	return conn.Flush()
}
