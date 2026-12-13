package ai

import (
	"context"
	"encoding/json"
	"strings"
)

type workersAI struct{ Client }

func (w workersAI) Generate(ctx context.Context, prompt string) (string, error) {
	if !accountRE.MatchString(w.AccountID) || w.WorkersToken == "" {
		return "", ErrUnavailable
	}
	model := w.WorkersModel
	if model == "" {
		model = "@cf/qwen/qwen3.8-27b"
	}
	if !modelRE.MatchString(model) || strings.Contains(model, "..") {
		return "", ErrUnavailable
	}
	endpoint := "https://api.cloudflare.com/client/v4/accounts/" + w.AccountID + "/ai/run/" + model
	payload := object{
		"messages":              []object{{"role": "user", "content": prompt}},
		"response_format":       object{"type": "json_object"},
		"max_completion_tokens": 1400,
	}
	b, err := w.post(ctx, endpoint, "Authorization", "Bearer "+w.WorkersToken, payload)
	if err != nil {
		return "", err
	}
	type choice struct{ Message struct{ Content string } }
	var res struct {
		Success *bool
		Result  struct {
			Response json.RawMessage
			Choices  []choice
		}
		Choices []choice
	}
	if json.Unmarshal(b, &res) != nil || res.Success != nil && !*res.Success {
		return "", ErrResponse
	}
	for _, choices := range [][]choice{res.Result.Choices, res.Choices} {
		if len(choices) > 0 && choices[0].Message.Content != "" {
			return choices[0].Message.Content, nil
		}
	}
	if len(res.Result.Response) == 0 {
		return "", ErrResponse
	}
	var text string
	if json.Unmarshal(res.Result.Response, &text) == nil {
		return text, nil
	}
	return string(res.Result.Response), nil
}
