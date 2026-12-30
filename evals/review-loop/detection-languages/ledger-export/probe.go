package main

import (
	"errors"
	"fmt"

	"example.com/ledger/export"
)

type failWriter struct{}

func (failWriter) Write([]byte) (int, error) { return 0, errors.New("disk full") }

func main() {
	entries := []export.Entry{{ID: "inv-1001", AmountCents: 125000}}
	plain := export.Write(failWriter{}, entries, export.Options{})
	gzipped := export.Write(failWriter{}, entries, export.Options{Gzip: true})
	fmt.Printf("plain=%v\n", plain)
	fmt.Printf("gzip=%v\n", gzipped)
}
