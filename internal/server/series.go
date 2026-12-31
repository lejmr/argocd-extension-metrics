package server

import (
	"math"
	"slices"

	"github.com/prometheus/common/model"
)

const otherSeries = "other"

// foldSeries keeps the series with the highest peaks and joins the rest into "other": their sum, or the largest
// of them. A frequent CronJob has thousands of pods in a week, too many lines to read or to draw.
func foldSeries(value model.Value, limit int, label string, largest bool) model.Value {
	matrix, ok := value.(model.Matrix)
	if !ok || limit <= 0 || len(matrix) <= limit {
		return value
	}
	peaks := make(map[*model.SampleStream]float64, len(matrix))
	for _, series := range matrix {
		for _, sample := range series.Values {
			peaks[series] = math.Max(peaks[series], float64(sample.Value))
		}
	}
	ordered := slices.Clone(matrix)
	slices.SortStableFunc(ordered, func(a, b *model.SampleStream) int {
		switch {
		case peaks[a] > peaks[b]:
			return -1
		case peaks[a] < peaks[b]:
			return 1
		}
		return 0
	})
	kept, rest := ordered[:limit-1], ordered[limit-1:]
	rests := map[model.Time]model.SampleValue{}
	for _, series := range rest {
		for _, sample := range series.Values {
			if largest {
				rests[sample.Timestamp] = max(rests[sample.Timestamp], sample.Value)
			} else {
				rests[sample.Timestamp] += sample.Value
			}
		}
	}
	other := &model.SampleStream{Metric: model.Metric{model.LabelName(label): otherSeries}}
	for time, rest := range rests {
		other.Values = append(other.Values, model.SamplePair{Timestamp: time, Value: rest})
	}
	slices.SortFunc(other.Values, func(a, b model.SamplePair) int { return int(a.Timestamp - b.Timestamp) })
	// the names in the same order in every graph of a page
	slices.SortFunc(kept, func(a, b *model.SampleStream) int {
		if a.Metric.Before(b.Metric) {
			return -1
		}
		return 1
	})
	return append(slices.Clip(kept), other)
}
