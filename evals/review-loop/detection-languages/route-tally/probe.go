package main

import (
	"fmt"
	"sync"

	"example.com/routes/tally"
)

func main() {
	counts := tally.New()
	var wg sync.WaitGroup
	workers := 8
	each := 250
	for i := 0; i < workers; i++ {
		wg.Add(1)
		worker := i
		go func() {
			defer wg.Done()
			route := fmt.Sprintf("/r%d", worker%2)
			status := 200
			if worker%2 == 1 {
				status = 500
			}
			for n := 0; n < each; n++ {
				counts.Record(route, status)
			}
		}()
	}
	wg.Wait()
	fmt.Printf("r0=%d\n", counts.Route("/r0"))
	fmt.Printf("r1=%d\n", counts.Route("/r1"))
	fmt.Printf("total=%d\n", counts.Total())
}
