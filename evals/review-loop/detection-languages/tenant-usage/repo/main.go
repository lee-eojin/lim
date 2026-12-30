package main

import (
	"fmt"

	"example.com/tenants/usage"
)

func main() {
	counts := usage.New()
	counts.Record("/v1/items", "acme")
	counts.Record("/v1/items", "globex")
	counts.Record("/v1/health", "acme")
	snap := counts.Snapshot()
	fmt.Printf("items=%d total=%d\n", snap.Paths["/v1/items"], snap.Total)
}
