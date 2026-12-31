package server

import (
	"testing"

	"github.com/prometheus/common/model"
)

func TestFoldSeries(t *testing.T) {
	series := func(pod string, values ...model.SamplePair) *model.SampleStream {
		return &model.SampleStream{Metric: model.Metric{"pod": model.LabelValue(pod)}, Values: values}
	}
	matrix := model.Matrix{
		series("a", model.SamplePair{Timestamp: 1, Value: 1}, model.SamplePair{Timestamp: 2, Value: 2}),
		series("c", model.SamplePair{Timestamp: 1, Value: 9}),
		series("b", model.SamplePair{Timestamp: 2, Value: 3}, model.SamplePair{Timestamp: 3, Value: 1}),
		series("d", model.SamplePair{Timestamp: 3, Value: 8}),
	}
	if got := foldSeries(matrix, 4, "pod", false).String(); got != matrix.String() {
		t.Errorf("four series fit, got %s", got)
	}
	want := model.Matrix{
		matrix[1], matrix[3],
		series("other", model.SamplePair{Timestamp: 1, Value: 1}, model.SamplePair{Timestamp: 2, Value: 5}, model.SamplePair{Timestamp: 3, Value: 1}),
	}
	if got := foldSeries(matrix, 3, "pod", false); got.String() != want.String() {
		t.Errorf("got %s, want %s", got, want)
	}
	want[2].Values[1].Value = 3
	if got := foldSeries(matrix, 3, "pod", true); got.String() != want.String() {
		t.Errorf("the largest: got %s, want %s", got, want)
	}
}
