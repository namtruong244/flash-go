// Scalar FSRS-6 inference. Equations, bounds and constants based on the
// Open Spaced Repetition fsrs 6.6.2 crate (BSD-3-Clause; see LICENSE.fsrs-rs).
// Keep float32 intermediates: the Rust model rounds *after*, not before,
// choosing the interval. The stored memory is rounded separately.
package study

import (
	"math"
	"slices"

	legacy "github.com/open-spaced-repetition/go-fsrs/v3"
)

var defaultWeights = []float64{
	0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194,
	0.001, 1.8722, 0.1666, 0.796, 1.4835, 0.0614, 0.2629,
	1.6483, 0.6014, 1.8729, 0.5425, 0.0912, 0.0658, 0.1542,
}

// The stock Flash Go Everyday preset materialized the v3 library defaults, even when
// no parameters had been specified. Upgrade only that exact built-in vector. Other
// 19-weight presets are evaluated using the upstream FSRS-5 compatibility
// transform (zero stability exponent; legacy 0.5 decay). Never rewrite them.
func (p Preset) Effective(builtin bool) Preset {
	old := legacy.DefaultWeights()
	if p.Weights == nil || (builtin && slices.Equal(p.Weights, old[:])) {
		p.Weights = slices.Clone(defaultWeights)
	}
	return p
}

type model [21]float32

func (p Preset) model() model {
	var w model
	for i, v := range p.Effective(false).Weights {
		w[i] = float32(v)
	}
	if len(p.Weights) == 19 && w[20] == 0 {
		w[20] = .5
	}
	bounds := [21][2]float32{
		{.001, 100}, {.001, 100}, {.001, 100}, {.001, 100}, {1, 10},
		{.001, 4}, {.001, 4}, {.001, .75}, {0, 4.5}, {0, .8}, {.001, 3.5},
		{.001, 5}, {.001, .25}, {.001, .9}, {0, 4}, {0, 1}, {1, 6}, {0, 2}, {0, 2}, {0, .8}, {.1, .8},
	}
	for i, b := range bounds {
		w[i] = max(b[0], min(b[1], w[i]))
	}
	return w
}

func exp(x float32) float32     { return float32(math.Exp(float64(x))) }
func pow(x, y float32) float32  { return float32(math.Pow(float64(x), float64(y))) }
func (w model) factor() float32 { return exp(float32(math.Log(float64(float32(.9))))/-w[20]) - 1 }
func (w model) interval(stability, retention float32) float32 {
	return stability / w.factor() * (pow(retention, -1/w[20]) - 1)
}
func (w model) initialD(grade int) float32 { return w[4] - exp(w[5]*float32(grade-1)) + 1 }

type memory struct{ s, d float32 }

func (w model) update(prev State, elapsed, grade int) memory {
	if prev.State == "new" {
		return memory{w[grade-1], min(10, max(1, w.initialD(grade)))}
	}
	s := max(float32(.001), min(36500, float32(prev.Stability)))
	d := max(float32(1), min(10, float32(prev.Difficulty)))
	delta := float32(grade - 3)
	difficulty := d + (10-d)*(-w[6]*delta)/9
	difficulty += w[7] * (w.initialD(4) - difficulty)
	var stability float32
	if elapsed == 0 {
		// Same scheduler day, including a lapse repeated within minutes.
		scale := exp(w[17]*(delta+w[18])) * pow(s, -w[19])
		if grade != 1 {
			scale = max(1, scale)
		}
		stability = s * scale
	} else {
		recall := pow(1+float32(elapsed)/s*w.factor(), -w[20])
		if grade == 1 {
			afterFailure := w[11] * pow(d, -w[12]) * (pow(s+1, w[13]) - 1) * exp((1-recall)*w[14])
			stability = min(afterFailure, s/exp(w[17]*w[18]))
		} else {
			gain := exp(w[8]) * (11 - d) * pow(s, -w[9]) * (exp((1-recall)*w[10]) - 1)
			if grade == 2 {
				gain *= w[15]
			} else if grade == 4 {
				gain *= w[16]
			}
			stability = s * (1 + gain)
		}
	}
	return memory{min(36500, max(.001, stability)), min(10, max(1, difficulty))}
}

func stored(value, precision float32) float64 {
	return math.Round(float64(value*precision)) / float64(precision)
}
