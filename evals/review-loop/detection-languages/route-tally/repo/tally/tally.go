package tally

import "sync"

type Tally struct {
	mu      sync.Mutex
	total   int
	byRoute map[string]int
}

func New() *Tally {
	return &Tally{byRoute: make(map[string]int)}
}

func (t *Tally) Record(route string, status int) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.total++
	t.byRoute[route]++
}

func (t *Tally) Route(route string) int {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.byRoute[route]
}

func (t *Tally) Total() int {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.total
}
