// Gin benchmark server for the todo CRUD JSON-RPC 2.0 contract.
// Build from this directory with `go build -o ../../.build/gin-server .`.
package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"sync"

	"github.com/gin-gonic/gin"
)

const (
	port      = "127.0.0.1:4106"
	seedCount = 100
	maxTodos  = 200

	parseError     = -32700
	invalidRequest = -32600
	methodNotFound = -32601
	invalidParams  = -32602
	notFound       = -32004
)

type Todo struct {
	ID    uint64 `json:"id"`
	Title string `json:"title"`
	Done  bool   `json:"done"`
}

type RPCEnvelope struct {
	JSONRPC json.RawMessage `json:"jsonrpc"`
	Method  json.RawMessage `json:"method"`
	Params  json.RawMessage `json:"params"`
	ID      json.RawMessage `json:"id"`
}

type RPCError struct {
	Code    int64  `json:"code"`
	Message string `json:"message"`
}

type RPCSuccess struct {
	JSONRPC string          `json:"jsonrpc"`
	Result  any             `json:"result"`
	ID      json.RawMessage `json:"id"`
}

type RPCFailure struct {
	JSONRPC string          `json:"jsonrpc"`
	Error   RPCError        `json:"error"`
	ID      json.RawMessage `json:"id"`
}

var nullID = json.RawMessage("null")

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

func parseJSONString(raw json.RawMessage) (string, bool) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || trimmed[0] != '"' {
		return "", false
	}
	var s string
	if json.Unmarshal(trimmed, &s) != nil {
		return "", false
	}
	return s, true
}

func parseJSONObject(raw json.RawMessage) (map[string]json.RawMessage, bool) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || trimmed[0] != '{' {
		return nil, false
	}
	var obj map[string]json.RawMessage
	if json.Unmarshal(trimmed, &obj) != nil {
		return nil, false
	}
	return obj, true
}

func validRPCID(raw json.RawMessage) bool {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 {
		return false
	}
	if trimmed[0] == '"' {
		_, ok := parseJSONString(trimmed)
		return ok
	}
	if bytes.Equal(trimmed, []byte("null")) {
		return true
	}
	if trimmed[0] == '-' || (trimmed[0] >= '0' && trimmed[0] <= '9') {
		var n json.Number
		return json.Unmarshal(trimmed, &n) == nil
	}
	return false
}

func parseFilter(params map[string]json.RawMessage) (*bool, bool) {
	raw, exists := params["done"]
	if !exists {
		return nil, true
	}
	trimmed := bytes.TrimSpace(raw)
	if bytes.Equal(trimmed, []byte("null")) {
		return nil, true
	}
	if bytes.Equal(trimmed, []byte("true")) {
		value := true
		return &value, true
	}
	if bytes.Equal(trimmed, []byte("false")) {
		value := false
		return &value, true
	}
	return nil, false
}

func parseID(params map[string]json.RawMessage) (uint64, bool) {
	raw, exists := params["id"]
	if !exists {
		return 0, false
	}
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || trimmed[0] < '0' || trimmed[0] > '9' {
		return 0, false
	}
	var number json.Number
	if json.Unmarshal(trimmed, &number) != nil {
		return 0, false
	}
	id, err := strconv.ParseUint(string(number), 10, 64)
	if err != nil {
		return 0, false
	}
	return id, true
}

func parseTitle(params map[string]json.RawMessage) (string, bool) {
	raw, exists := params["title"]
	if !exists {
		return "", false
	}
	title, ok := parseJSONString(raw)
	if !ok || len(title) < 1 || len(title) > 100 {
		return "", false
	}
	return title, true
}

type outcome struct {
	ok      bool
	code    int64
	message string
	result  any
	items   []Todo
	stream  bool
}

func failure(code int64, message string) outcome {
	return outcome{ok: false, code: code, message: message}
}

func success(result any) outcome {
	return outcome{ok: true, result: result}
}

func streamOutcome(items []Todo) outcome {
	return outcome{ok: true, stream: true, items: items}
}

func dispatch(store *Store, method string, params map[string]json.RawMessage) outcome {
	switch method {
	case "todos.list":
		done, ok := parseFilter(params)
		if !ok {
			return failure(invalidParams, "Invalid params")
		}
		return success(store.list(done))
	case "todos.get":
		id, ok := parseID(params)
		if !ok {
			return failure(invalidParams, "Invalid params")
		}
		todo, found := store.get(id)
		if !found {
			return failure(notFound, "Not found")
		}
		return success(todo)
	case "todos.add":
		title, ok := parseTitle(params)
		if !ok {
			return failure(invalidParams, "Invalid params")
		}
		return success(store.add(title))
	case "todos.finish":
		id, ok := parseID(params)
		if !ok {
			return failure(invalidParams, "Invalid params")
		}
		todo, found := store.finish(id)
		if !found {
			return failure(notFound, "Not found")
		}
		return success(todo)
	case "todos.reset":
		return success(gin.H{"count": store.reset()})
	case "todos.watch":
		done, ok := parseFilter(params)
		if !ok {
			return failure(invalidParams, "Invalid params")
		}
		return streamOutcome(store.list(done))
	default:
		return failure(methodNotFound, "Method not found")
	}
}

func writeFailure(c *gin.Context, id json.RawMessage, code int64, message string) {
	if id == nil {
		id = nullID
	}
	c.JSON(http.StatusOK, RPCFailure{
		JSONRPC: "2.0",
		Error:   RPCError{Code: code, Message: message},
		ID:      id,
	})
}

func main() {
	store := newStore()
	gin.SetMode(gin.ReleaseMode)
	router := gin.New()

	router.POST("/rpc", func(c *gin.Context) {
		var envelope RPCEnvelope
		if err := c.ShouldBindJSON(&envelope); err != nil {
			var syntaxErr *json.SyntaxError
			if errors.As(err, &syntaxErr) || errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) {
				writeFailure(c, nil, parseError, "Parse error")
			} else {
				writeFailure(c, nil, invalidRequest, "Invalid Request")
			}
			return
		}

		version, ok := parseJSONString(envelope.JSONRPC)
		if !ok || version != "2.0" {
			writeFailure(c, nil, invalidRequest, "Invalid Request")
			return
		}
		method, ok := parseJSONString(envelope.Method)
		if !ok {
			writeFailure(c, nil, invalidRequest, "Invalid Request")
			return
		}

		params := map[string]json.RawMessage{}
		if len(bytes.TrimSpace(envelope.Params)) > 0 {
			params, ok = parseJSONObject(envelope.Params)
			if !ok {
				writeFailure(c, nil, invalidRequest, "Invalid Request")
				return
			}
		}

		hasID := len(bytes.TrimSpace(envelope.ID)) > 0
		if hasID && !validRPCID(envelope.ID) {
			writeFailure(c, nil, invalidRequest, "Invalid Request")
			return
		}

		result := dispatch(store, method, params)

		if !hasID {
			c.Status(http.StatusNoContent)
			return
		}

		id := json.RawMessage(bytes.TrimSpace(envelope.ID))
		if !result.ok {
			writeFailure(c, id, result.code, result.message)
			return
		}
		if result.stream {
			c.Header("Content-Type", "text/event-stream; charset=utf-8")
			c.Header("Cache-Control", "no-cache")
			c.Status(http.StatusOK)
			for _, todo := range result.items {
				data, err := json.Marshal(todo)
				if err != nil {
					continue
				}
				fmt.Fprintf(c.Writer, "event: item\ndata: %s\n\n", data)
				c.Writer.Flush()
			}
			return
		}
		c.JSON(http.StatusOK, RPCSuccess{
			JSONRPC: "2.0",
			Result:  result.result,
			ID:      id,
		})
	})

	if err := router.Run(port); err != nil {
		panic(err)
	}
}
