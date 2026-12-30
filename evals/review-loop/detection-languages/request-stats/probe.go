package main

import (
	"fmt"
	"time"

	"example.com/gateway/stats"
)

func main() {
	defer func() {
		if recovered := recover(); recovered != nil {
			fmt.Printf("panic=%v\n", recovered)
		}
	}()
	counter := stats.New(time.Now())
	counter.Record("127.0.0.1", 200)
	fmt.Println("no panic")
}
