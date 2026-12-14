package study

import (
	"crypto/sha256"
	"encoding/binary"
	"math"
	"strconv"
)

// One stable percentile per card/repetition. Flash Go uses ULIDs instead of
// Anki's integer IDs; the spread ranges match, individual draws need not.
func spread(cardID string, reps int) float64 {
	if cardID == "" {
		return -1
	}
	h := sha256.Sum256([]byte(cardID + ":" + strconv.Itoa(reps)))
	return float64(binary.BigEndian.Uint32(h[:4])) / (1 << 32)
}

func bounds(interval float32, minimum, maximum int) (int, int) {
	lo := min(maximum, max(1, minimum))
	x := max(float32(lo), min(interval, float32(maximum)))
	var radius float32
	if x >= 2.5 {
		// +/- one day plus 15%, 10%, then 5% of the portions from
		// 2.5–7, 7–20, and beyond 20 days respectively.
		radius = 1 + .15*(min(x, 7)-2.5) + .10*max(0, min(x, 20)-7) + .05*max(0, x-20)
	}
	clamp := func(x float32) int { return max(lo, min(maximum, int(math.Round(float64(x))))) }
	left, right := clamp(x-radius), clamp(x+radius)
	if left == right && left > 2 && right < maximum {
		right++
	}
	return left, right
}

func reviewFloor(days float32, previous, maximum int) int {
	if int(math.Round(float64(days))) > previous {
		return previous + 1
	}
	_, hi := bounds(days, 1, maximum)
	if previous <= hi {
		return previous
	}
	return 1 // A reduction from a different retention target is legitimate.
}

func reviewDays(days float32, minimum, maximum int, fuzz float64) int {
	if fuzz < 0 {
		return min(maximum, max(minimum, int(math.Round(float64(days)))))
	}
	lo, hi := bounds(days, minimum, maximum)
	return lo + int(fuzz*float64(hi-lo+1))
}
