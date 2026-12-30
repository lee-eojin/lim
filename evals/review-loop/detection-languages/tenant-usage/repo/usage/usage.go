package usage

import "sync"

type Usage struct {
	mu     sync.Mutex
	total  int
	byPath map[string]int
}

func New() *Usage {
	return &Usage{byPath: make(map[string]int)}
}

func (u *Usage) Record(path string, tenant string) {
	u.mu.Lock()
	defer u.mu.Unlock()
	u.total++
	u.byPath[path]++
}

func (u *Usage) Path(path string) int {
	u.mu.Lock()
	defer u.mu.Unlock()
	return u.byPath[path]
}

func (u *Usage) Total() int {
	u.mu.Lock()
	defer u.mu.Unlock()
	return u.total
}

type Snapshot struct {
	Total int
	Paths map[string]int
}

func (u *Usage) Snapshot() Snapshot {
	u.mu.Lock()
	defer u.mu.Unlock()
	paths := make(map[string]int, len(u.byPath))
	for path, count := range u.byPath {
		paths[path] = count
	}
	return Snapshot{Total: u.total, Paths: paths}
}
