package main

import (
	"net/http"

	"github.com/gin-gonic/gin"
)

func search(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{"q": c.Query("q"), "hits": []string{}})
}

func main() {
	r := gin.Default()
	r.GET("/search", search)
	r.Run(":8080")
}
