// Gin benchmark server for the todo CRUD RPC contract.
// Build from this directory with `go build -o ../../.build/gin-server .`.
package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"sync"

	"github.com/gin-gonic/gin"
)

const (
	port      = "127.0.0.1:4106"
	seedCount = 100
	maxTodos  = 200
)

type Todo struct {
	ID    uint64 `json:"id"`
	Title string `json:"title"`
	Done  bool   `json:"done"`
}

type NewTodo struct {
	Title string `json:"title" binding:"required,min=1,max=100"`
}

type ByID struct {
	ID *uint64 `json:"id"`
}

type FilterInput struct {
	Done *bool `json:"done"`
}

type Store struct {
	mu     sync.Mutex
	todos  []Todo
	nextID uint64
}

func seedTodos() []Todo {
	todos := make([]Todo, 0, seedCount)
	for i := 1; i <= seedCount; i++ {
		id := uint64(i)
		todos = append(todos, Todo{ID: id, Title: fmt.Sprintf("todo %d", id), Done: i%2 == 0})
	}
	return todos
}

func newStore() *Store {
	return &Store{todos: seedTodos(), nextID: 101}
}

func (s *Store) list(done *bool) []Todo {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]Todo, 0, len(s.todos))
	for _, todo := range s.todos {
		if done == nil || todo.Done == *done {
			out = append(out, todo)
		}
	}
	return out
}

func (s *Store) get(id uint64) (Todo, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, todo := range s.todos {
		if todo.ID == id {
			return todo, true
		}
	}
	return Todo{}, false
}

func (s *Store) add(title string) Todo {
	s.mu.Lock()
	defer s.mu.Unlock()
	id := s.nextID
	s.nextID++
	todo := Todo{ID: id, Title: title, Done: false}
	if len(s.todos) < maxTodos {
		s.todos = append(s.todos, todo)
	} else {
		s.todos[(id-1)%maxTodos] = todo
	}
	return todo
}

func (s *Store) finish(id uint64) (Todo, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range s.todos {
		if s.todos[i].ID == id {
			s.todos[i].Done = true
			return s.todos[i], true
		}
	}
	return Todo{}, false
}

func (s *Store) reset() uint64 {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.todos = seedTodos()
	s.nextID = 101
	return seedCount
}

func decodeObject(raw string, out any) bool {
	trimmed := strings.TrimSpace(raw)
	if !strings.HasPrefix(trimmed, "{") {
		return false
	}
	return json.Unmarshal([]byte(trimmed), out) == nil
}

func main() {
	store := newStore()
	gin.SetMode(gin.ReleaseMode)
	router := gin.New()

	router.GET("/rpc/todos.list", func(c *gin.Context) {
		var input FilterInput
		if !decodeObject(c.Query("input"), &input) {
			c.JSON(http.StatusUnprocessableEntity, gin.H{"error": "invalid input"})
			return
		}
		c.JSON(http.StatusOK, store.list(input.Done))
	})

	router.GET("/rpc/todos.get", func(c *gin.Context) {
		var input ByID
		if !decodeObject(c.Query("input"), &input) || input.ID == nil {
			c.JSON(http.StatusUnprocessableEntity, gin.H{"error": "invalid input"})
			return
		}
		todo, ok := store.get(*input.ID)
		if !ok {
			c.JSON(http.StatusNotFound, gin.H{"error": "not found"})
			return
		}
		c.JSON(http.StatusOK, todo)
	})

	router.POST("/rpc/todos.watch", func(c *gin.Context) {
		var input FilterInput
		if err := c.ShouldBindJSON(&input); err != nil {
			c.JSON(http.StatusUnprocessableEntity, gin.H{"error": "invalid input"})
			return
		}
		c.Header("Content-Type", "text/event-stream; charset=utf-8")
		c.Header("Cache-Control", "no-cache")
		c.Status(http.StatusOK)
		for _, todo := range store.list(input.Done) {
			data, err := json.Marshal(todo)
			if err != nil {
				continue
			}
			fmt.Fprintf(c.Writer, "event: item\ndata: %s\n\n", data)
			c.Writer.Flush()
		}
	})

	router.POST("/rpc/todos.add", func(c *gin.Context) {
		var input NewTodo
		if err := c.ShouldBindJSON(&input); err != nil {
			c.JSON(http.StatusUnprocessableEntity, gin.H{"error": "invalid input"})
			return
		}
		c.JSON(http.StatusOK, store.add(input.Title))
	})

	router.POST("/rpc/todos.finish", func(c *gin.Context) {
		var input ByID
		if err := c.ShouldBindJSON(&input); err != nil || input.ID == nil {
			c.JSON(http.StatusUnprocessableEntity, gin.H{"error": "invalid input"})
			return
		}
		todo, ok := store.finish(*input.ID)
		if !ok {
			c.JSON(http.StatusNotFound, gin.H{"error": "not found"})
			return
		}
		c.JSON(http.StatusOK, todo)
	})

	router.POST("/rpc/todos.reset", func(c *gin.Context) {
		c.JSON(http.StatusOK, gin.H{"count": store.reset()})
	})

	if err := router.Run(port); err != nil {
		panic(err)
	}
}
