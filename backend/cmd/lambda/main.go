package main

import (
	"context"
	"github.com/aws/aws-lambda-go/lambda"
	"github.com/awslabs/aws-lambda-go-api-proxy/httpadapter"
	"github.com/namtruong244/flash-go/backend/internal/httpapi"
	"log"
)

func main() {
	s, e := httpapi.FromEnv(context.Background(), true)
	if e != nil {
		log.Fatal(e)
	}
	lambda.Start(httpadapter.NewV2(s.Router()).ProxyWithContext)
}
