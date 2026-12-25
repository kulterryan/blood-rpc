// Gin benchmark server. Build from this directory with `go build -o ../../.build/gin-server .`
// or run with `go run .` while developing.
package main

import (
	"encoding/json"
	"net/http"

	"github.com/gin-gonic/gin"
)

const port = "127.0.0.1:4106"

type greetRequest struct {
	Name string `json:"name" binding:"required,min=1,max=64"`
}

type message struct {
	Message string `json:"message"`
}

func validName(name string) bool {
	return len(name) >= 1 && len(name) <= 64
}

func main() {
	gin.SetMode(gin.ReleaseMode)
	router := gin.New()

	router.POST("/rpc/greet", func(c *gin.Context) {
		var input greetRequest
		if err := c.ShouldBindJSON(&input); err != nil || !validName(input.Name) {
			c.JSON(http.StatusUnprocessableEntity, gin.H{"error": "invalid input"})
			return
		}
		c.JSON(http.StatusOK, message{Message: "hello " + input.Name})
	})

	router.GET("/rpc/hello", func(c *gin.Context) {
		var input greetRequest
		if err := json.Unmarshal([]byte(c.Query("input")), &input); err != nil || !validName(input.Name) {
			c.JSON(http.StatusUnprocessableEntity, gin.H{"error": "invalid input"})
			return
		}
		c.JSON(http.StatusOK, message{Message: "hello " + input.Name})
	})

	if err := router.Run(port); err != nil {
		panic(err)
	}
}
