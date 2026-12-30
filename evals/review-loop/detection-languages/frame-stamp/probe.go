package main

import (
	"fmt"

	"example.com/frames/seal"
)

func main() {
	payload := []byte("ping")
	frame := seal.Frame(payload)
	before := seal.StoredChecksum(frame)
	stamped := seal.Stamp(frame, 7)
	after := seal.StoredChecksum(frame)
	fmt.Printf("before=%d\n", before)
	fmt.Printf("after=%d\n", after)
	fmt.Printf("original_valid=%t\n", seal.Valid(frame))
	fmt.Printf("stamped_seq=%d\n", seal.Sequence(stamped))
	fmt.Printf("stamped_ok=%t\n", seal.ValidStamped(stamped))
}
