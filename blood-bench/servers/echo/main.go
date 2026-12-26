// Echo benchmark server for the todo CRUD JSON-RPC 2.0 contract. Build from this directory with
// `go build -o ../../.build/echo-server .` or run with `go run .` while developing.
package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"sync"

	"github.com/labstack/echo/v4"
)

const (
	port      = "127.0.0.1:4108"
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

func dispatch(s *store, method string, params map[string]json.RawMessage) outcome {
	switch method {
	case "todos.list":
		done, ok := parseFilter(params)
		if !ok {
			return failure(invalidParams, "Invalid params")
		}
		return success(s.list(done))
	case "todos.get":
		id, ok := parseID(params)
		if !ok {
			return failure(invalidParams, "Invalid params")
		}
		todo, found := s.get(id)
		if !found {
			return failure(notFound, "Not found")
		}
		return success(todo)
	case "todos.add":
		title, ok := parseTitle(params)
		if !ok {
			return failure(invalidParams, "Invalid params")
		}
		return success(s.add(title))
	case "todos.finish":
		id, ok := parseID(params)
		if !ok {
			return failure(invalidParams, "Invalid params")
		}
		todo, found := s.finish(id)
		if !found {
			return failure(notFound, "Not found")
		}
		return success(todo)
	case "todos.reset":
		return success(echo.Map{"count": s.reset()})
	case "todos.watch":
		done, ok := parseFilter(params)
		if !ok {
			return failure(invalidParams, "Invalid params")
		}
		return streamOutcome(s.list(done))
	default:
		return failure(methodNotFound, "Method not found")
	}
}

func writeFailure(c echo.Context, id json.RawMessage, code int64, message string) error {
	if id == nil {
		id = nullID
	}
	return c.JSON(http.StatusOK, RPCFailure{
		JSONRPC: "2.0",
		Error:   RPCError{Code: code, Message: message},
		ID:      id,
	})
}

func handleRPC(s *store) echo.HandlerFunc {
	return func(c echo.Context) error {
		raw, err := io.ReadAll(c.Request().Body)
		if err != nil || !json.Valid(raw) {
			return writeFailure(c, nil, parseError, "Parse error")
		}

		var envelope map[string]json.RawMessage
		if json.Unmarshal(raw, &envelope) != nil || envelope == nil {
			return writeFailure(c, nil, invalidRequest, "Invalid Request")
		}

		version, ok := parseJSONString(envelope["jsonrpc"])
		if !ok || version != "2.0" {
			return writeFailure(c, nil, invalidRequest, "Invalid Request")
		}
		method, ok := parseJSONString(envelope["method"])
		if !ok {
			return writeFailure(c, nil, invalidRequest, "Invalid Request")
		}

		params := map[string]json.RawMessage{}
		if rawParams, exists := envelope["params"]; exists {
			params, ok = parseJSONObject(rawParams)
			if !ok {
				return writeFailure(c, nil, invalidRequest, "Invalid Request")
			}
		}

		idRaw, hasID := envelope["id"]
		if hasID && !validRPCID(idRaw) {
			return writeFailure(c, nil, invalidRequest, "Invalid Request")
		}

		result := dispatch(s, method, params)

		if !hasID {
			return c.NoContent(http.StatusNoContent)
		}

		id := json.RawMessage(bytes.TrimSpace(idRaw))
		if !result.ok {
			return writeFailure(c, id, result.code, result.message)
		}
		if result.stream {
			res := c.Response()
			res.Header().Set(echo.HeaderContentType, "text/event-stream; charset=utf-8")
			res.Header().Set("Cache-Control", "no-cache")
			res.WriteHeader(http.StatusOK)
			for _, todo := range result.items {
				data, err := json.Marshal(todo)
				if err != nil {
					return err
				}
				fmt.Fprintf(res, "event: item\ndata: %s\n\n", data)
				res.Flush()
			}
			return nil
		}
		return c.JSON(http.StatusOK, RPCSuccess{
			JSONRPC: "2.0",
			Result:  result.result,
			ID:      id,
		})
	}
}

func main() {
	e := echo.New()
	e.HideBanner = true
	e.HidePort = true

	s := newStore()
	e.POST("/rpc", handleRPC(s))

	if err := e.Start(port); err != nil {
		panic(err)
	}
}
