package recovery

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"testing"
)

func TestSetupFailureAndRetryUnblockOnlyDependents(t *testing.T) {
	a := App{JSON: true, Out: io.Discard, ErrOut: io.Discard}
	installerFails := true
	childCalls, independentCalls := 0, 0
	tasks := []setupTask{
		{id: "install", phase: 1, run: func(context.Context, *report) error {
			if installerFails {
				return errors.New("fixture access denied")
			}
			return nil
		}},
		{id: "settings", phase: 2, needs: []string{"install"}, run: func(context.Context, *report) error { childCalls++; return nil }},
		{id: "independent", phase: 2, run: func(context.Context, *report) error { independentCalls++; return nil }},
	}
	var disk []byte
	run := func(phase int, retry string) map[string]checkpoint {
		t.Helper()
		state := map[string]checkpoint{}
		if len(disk) > 0 {
			if e := json.Unmarshal(disk, &state); e != nil {
				t.Fatal(e)
			}
		}
		e := a.runSetupTasks(context.Background(), tasks, phase, retry, state, func() error { var e error; disk, e = json.Marshal(state); return e }, &report{})
		if e != nil {
			t.Fatal(e)
		}
		return state
	}
	run(1, "")
	state := run(2, "")
	if childCalls != 0 || independentCalls != 1 || state["settings"].Status != "blocked" || state["independent"].Status != "complete" {
		t.Fatal("failure propagated past its dependents", state)
	}
	installerFails = false
	run(1, "install")
	state = run(2, "settings")
	if childCalls != 1 || independentCalls != 1 || state["settings"].Status != "complete" {
		t.Fatal("retry did not recover only the affected task", state)
	}
}
