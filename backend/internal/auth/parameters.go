package auth

import (
	"context"
	"errors"
	"os"
	"strings"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/service/ssm"
)

// LoadParameters is for cold start, before any requests or other goroutines
// use the environment. Never turn arbitrary SSM parameter names into env vars.
func LoadParameters(ctx context.Context) error {
	prefix := strings.TrimRight(os.Getenv("SSM_PREFIX"), "/")
	if prefix == "" {
		return nil
	}
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	cfg, err := config.LoadDefaultConfig(ctx)
	if err != nil {
		return errors.New("SSM configuration unavailable")
	}
	return loadParameters(ctx, prefix, ssm.NewFromConfig(cfg))
}

type parameters interface {
	GetParameters(context.Context, *ssm.GetParametersInput, ...func(*ssm.Options)) (*ssm.GetParametersOutput, error)
}

func loadParameters(ctx context.Context, prefix string, client parameters) error {
	names := []string{}
	env := map[string]string{}
	for _, name := range []string{"ORIGIN_VERIFY", "AES_KEY", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "WORKERS_AI_TOKEN", "PEXELS_API_KEY"} {
		if os.Getenv(name) == "" {
			full := prefix + "/" + name
			names = append(names, full)
			env[full] = name
		}
	}
	if len(names) == 0 {
		return nil
	}
	res, err := client.GetParameters(ctx, &ssm.GetParametersInput{Names: names, WithDecryption: aws.Bool(true)})
	if err != nil {
		return errors.New("SSM parameters unavailable")
	}
	// Optional integrations need not have parameters; required credentials
	// and guards are validated by the appropriate client at construction.
	for _, p := range res.Parameters {
		if name, ok := env[aws.ToString(p.Name)]; ok && p.Value != nil && os.Getenv(name) == "" {
			if err := os.Setenv(name, *p.Value); err != nil {
				return errors.New("invalid SSM parameter")
			}
		}
	}
	return nil
}
