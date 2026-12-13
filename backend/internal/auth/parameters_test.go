package auth

import (
	"context"
	"os"
	"slices"
	"testing"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/ssm"
	"github.com/aws/aws-sdk-go-v2/service/ssm/types"
)

type fakeSSM struct{ t *testing.T }

func (p fakeSSM) GetParameters(_ context.Context, req *ssm.GetParametersInput, _ ...func(*ssm.Options)) (*ssm.GetParametersOutput, error) {
	if !aws.ToBool(req.WithDecryption) || !slices.Contains(req.Names, "/flash-go/ORIGIN_VERIFY") || slices.Contains(req.Names, "/flash-go/AES_KEY") {
		p.t.Fatal("wrong request for secret material")
	}
	return &ssm.GetParametersOutput{Parameters: []types.Parameter{
		{Name: aws.String("/flash-go/ORIGIN_VERIFY"), Value: aws.String("loaded")},
		{Name: aws.String("/flash-go/AES_KEY"), Value: aws.String("not-requested")},
		{Name: aws.String("/other/WORKERS_AI_TOKEN"), Value: aws.String("wrong-prefix")},
		{Name: aws.String("/flash-go/FLASH_GO_DEV_AUTH"), Value: aws.String("1")},
	}}, nil
}
func TestOnlyKnownParametersAreLoaded(t *testing.T) {
	t.Setenv("ORIGIN_VERIFY", "")
	t.Setenv("AES_KEY", "existing")
	t.Setenv("FLASH_GO_DEV_AUTH", "")
	t.Setenv("WORKERS_AI_TOKEN", "")
	if err := loadParameters(t.Context(), "/flash-go", fakeSSM{t}); err != nil {
		t.Fatal(err)
	}
	if os.Getenv("ORIGIN_VERIFY") != "loaded" || os.Getenv("AES_KEY") != "existing" || os.Getenv("WORKERS_AI_TOKEN") != "" || os.Getenv("FLASH_GO_DEV_AUTH") != "" {
		t.Fatal("unexpected parameters propagated")
	}
}
