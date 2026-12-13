package ai

import (
	"context"
	"encoding/json"
	"strings"
)

type gemini struct{ Client }

func (g gemini) Generate(ctx context.Context, prompt string) (string, error) {
	if g.GeminiKey == "" {
		return "", ErrUnavailable
	}
	model := g.GeminiModel
	if model == "" {
		model = "gemini-3.5-flash-lite"
	}
	if !modelRE.MatchString(model) || strings.Contains(model, "/") {
		return "", ErrUnavailable
	}
	endpoint := "https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent"
	payload := object{
		"contents":         []object{{"role": "user", "parts": []object{{"text": prompt}}}},
		"generationConfig": object{"responseMimeType": "application/json", "maxOutputTokens": 1600},
	}
	b, err := g.post(ctx, endpoint, "x-goog-api-key", g.GeminiKey, payload)
	if err != nil {
		return "", err
	}
	var res struct {
		Candidates []struct {
			Content struct {
				Parts []struct {
					Text    string
					Thought bool
				}
			}
		}
	}
	if json.Unmarshal(b, &res) != nil || len(res.Candidates) == 0 {
		return "", ErrResponse
	}
	var text strings.Builder
	for _, p := range res.Candidates[0].Content.Parts {
		if !p.Thought {
			text.WriteString(p.Text)
		}
	}
	if text.Len() == 0 {
		return "", ErrResponse
	}
	return text.String(), nil
}
