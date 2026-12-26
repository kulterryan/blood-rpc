// Echo benchmark server. Build from this directory with `go build -o ../../.build/echo-server .`
// or run with `go run .` while developing.
package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"sync"

	"github.com/labstack/echo/v4"
)

const (
	port      = "127.0.0.1:4108"
	seedCount = 100
	maxTodos  = 200
)

type Todo struct {
	ID    uint64 `json:"id"`
	Title string `json:"title"`
	Done  bool   `json:"done"`
}

type store struct {
	mu     sync.Mutex
	todos  []Todo
	nextID uint64
}

func seedTodos() []Todo {
	todos := make([]Todo, 0, seedCount)
	for id := uint64(1); id <= seedCount; id++ {
		todos = append(todos, Todo{
			ID:    id,
			Title: "todo " + strconv.FormatUint(id, 10),
			Done:  id%2 == 0,
		})
	}
	return todos
}

func newStore() *store {
	return &store{todos: seedTodos(), nextID: seedCount + 1}
}

func (s *store) reset() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.todos = seedTodos()
	s.nextID = seedCount + 1
	return len(s.todos)
}

func (s *store) list(done *bool) []Todo {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]Todo, 0, len(s.todos))
	for _, t := range s.todos {
		if done == nil || t.Done == *done {
			out = append(out, t)
		}
	}
	return out
}

func (s *store) get(id uint64) (Todo, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, t := range s.todos {
		if t.ID == id {
			return t, true
		}
	}
	return Todo{}, false
}

func (s *store) add(title string) Todo {
	s.mu.Lock()
	defer s.mu.Unlock()
	todo := Todo{ID: s.nextID, Title: title, Done: false}
	s.nextID++
	if len(s.todos) < maxTodos {
		s.todos = append(s.todos, todo)
	} else {
		s.todos[(todo.ID-1)%maxTodos] = todo
	}
	return todo
}

func (s *store) finish(id uint64) (Todo, bool) {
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

func validTitle(title string) bool {
	return len(title) >= 1 && len(title) <= 100
}

func parseID(input *json.Number) (uint64, bool) {
	if input == nil {
		return 0, false
	}
	id, err := strconv.ParseUint(string(*input), 10, 64)
	if err != nil {
		return 0, false
	}
	return id, true
}

func readInput(c echo.Context) []byte {
	return []byte(c.QueryParam("input"))
}

func invalidInput(c echo.Context) error {
	return c.JSON(http.StatusUnprocessableEntity, echo.Map{"error": "invalid input"})
}

func notFound(c echo.Context) error {
	return c.JSON(http.StatusNotFound, echo.Map{"error": "not found"})
}

func main() {
	e := echo.New()
	e.HideBanner = true
	e.HidePort = true

	s := newStore()

	e.POST("/rpc/todos.reset", func(c echo.Context) error {
		count := s.reset()
		return c.JSON(http.StatusOK, echo.Map{"count": count})
	})

	e.GET("/rpc/todos.list", func(c echo.Context) error {
		var req struct {
			Done *bool `json:"done"`
		}
		dec := json.NewDecoder(bytes.NewReader(readInput(c)))
		dec.UseNumber()
		if err := dec.Decode(&req); err != nil {
			return invalidInput(c)
		}
		return c.JSON(http.StatusOK, s.list(req.Done))
	})

	e.GET("/rpc/todos.get", func(c echo.Context) error {
		var req struct {
			ID *json.Number `json:"id"`
		}
		dec := json.NewDecoder(bytes.NewReader(readInput(c)))
		dec.UseNumber()
		if err := dec.Decode(&req); err != nil {
			return invalidInput(c)
		}
		id, ok := parseID(req.ID)
		if !ok {
			return invalidInput(c)
		}
		todo, ok := s.get(id)
		if !ok {
			return notFound(c)
		}
		return c.JSON(http.StatusOK, todo)
	})

	e.POST("/rpc/todos.watch", func(c echo.Context) error {
		var req struct {
			Done *bool `json:"done"`
		}
		if err := json.NewDecoder(c.Request().Body).Decode(&req); err != nil {
			return invalidInput(c)
		}
		res := c.Response()
		res.Header().Set(echo.HeaderContentType, "text/event-stream; charset=utf-8")
		res.Header().Set("Cache-Control", "no-cache")
		res.WriteHeader(http.StatusOK)
		for _, todo := range s.list(req.Done) {
			data, err := json.Marshal(todo)
			if err != nil {
				return err
			}
			fmt.Fprintf(res, "event: item\ndata: %s\n\n", data)
			res.Flush()
		}
		return nil
	})

	e.POST("/rpc/todos.add", func(c echo.Context) error {
		var req struct {
			Title *string `json:"title"`
		}
		if err := json.NewDecoder(c.Request().Body).Decode(&req); err != nil || req.Title == nil || !validTitle(*req.Title) {
			return invalidInput(c)
		}
		return c.JSON(http.StatusOK, s.add(*req.Title))
	})

	e.POST("/rpc/todos.finish", func(c echo.Context) error {
		var req struct {
			ID *json.Number `json:"id"`
		}
		dec := json.NewDecoder(c.Request().Body)
		dec.UseNumber()
		if err := dec.Decode(&req); err != nil {
			return invalidInput(c)
		}
		id, ok := parseID(req.ID)
		if !ok {
			return invalidInput(c)
		}
		todo, ok := s.finish(id)
		if !ok {
			return notFound(c)
		}
		return c.JSON(http.StatusOK, todo)
	})

	if err := e.Start(port); err != nil {
		panic(err)
	}
}
