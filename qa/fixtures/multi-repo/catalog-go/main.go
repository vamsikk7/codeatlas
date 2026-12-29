package main

import "github.com/gin-gonic/gin"

func listProducts(c *gin.Context) { c.JSON(200, []string{}) }

func getProduct(c *gin.Context) { c.JSON(200, gin.H{"id": c.Param("id")}) }

func main() {
	r := gin.Default()
	r.GET("/products", listProducts)
	r.GET("/products/:id", getProduct)
	r.Run(":8080")
}
