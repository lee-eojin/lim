package main

import (
	"fmt"

	"example.com/routes/tally"
)

func main() {
	counts := tally.New()
	counts.Record("/health", 200)
	counts.Record("/health", 200)
	counts.Record("/orders", 500)
	fmt.Printf("health=%d orders=%d total=%d\n", counts.Route("/health"), counts.Route("/orders"), counts.Total())
}
