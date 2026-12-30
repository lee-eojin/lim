package main

import (
	"fmt"
	"sync"

	"example.com/tenants/usage"
)

func main() {
	counts := usage.New()
	var wg sync.WaitGroup
	workers := 8
	each := 250
	for i := 0; i < workers; i++ {
		wg.Add(1)
		worker := i
		go func() {
			defer wg.Done()
			path := "/v1/items"
			tenant := "acme"
			if worker%2 == 1 {
				tenant = "globex"
			}
			for n := 0; n < each; n++ {
				counts.Record(path, tenant)
			}
		}()
	}
	wg.Wait()
	snap := counts.Snapshot()
	fmt.Printf("items=%d\n", snap.Paths["/v1/items"])
	fmt.Printf("acme=%d\n", snap.Tenants["acme"])
	fmt.Printf("globex=%d\n", snap.Tenants["globex"])
	fmt.Printf("total=%d\n", snap.Total)
}
