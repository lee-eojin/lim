package main

import (
	"fmt"
	"os"

	"example.com/frames/seal"
)

func main() {
	payload := []byte("ping")
	frame := seal.Frame(payload)
	stamped := seal.Stamp(frame, 7)
	if !seal.Valid(frame) {
		fmt.Fprintln(os.Stderr, "original frame lost its checksum")
		os.Exit(1)
	}
	if !seal.ValidStamped(stamped) || seal.Sequence(stamped) != 7 {
		fmt.Fprintln(os.Stderr, "stamped frame is invalid")
		os.Exit(1)
	}
	fmt.Printf("seq=%d checksum=%d\n", seal.Sequence(stamped), stamped[len(stamped)-1])
}
