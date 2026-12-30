package main

import (
	"reflect"
	"strings"
	"testing"

	tea "charm.land/bubbletea/v2"
)

func pickerFrame(id, mode string, values ...string) frame {
	b := block{Type: "picker", Mode: mode, Action: "pick"}
	for _, v := range values {
		b.Options = append(b.Options, option{Label: v, Value: v})
	}
	return frame{Version: "0", View: view{ID: id, Blocks: []block{b}, Keys: []key{{Key: "escape", Action: "leave"}}}}
}

// drive shows the frames and types the keys, a string for keys and a frame to show, and returns what the Wizard hears.
func drive(steps ...any) []message {
	var heard []message
	m := newModel(func(out message) { heard = append(heard, out) })
	for _, step := range steps {
		switch step := step.(type) {
		case frame:
			m.Update(step)
		case string:
			for _, k := range strings.Fields(step) {
				m.Update(tea.KeyPressMsg{Code: keys[k]})
			}
		case tea.Msg:
			m.Update(step)
		}
	}
	return heard
}

func TestTellsTheWizardWhatWasChosen(t *testing.T) {
	act := func(view, action string, values ...string) message {
		return message{Type: "act", View: view, Action: action, Values: values}
	}
	for name, c := range map[string]struct {
		steps []any
		want  []message
	}{
		"the focused option":            {[]any{pickerFrame("a", "single", "x", "y", "z"), "down enter"}, []message{act("a", "pick", "y")}},
		"wrapping past the first":       {[]any{pickerFrame("a", "single", "x", "y", "z"), "up enter"}, []message{act("a", "pick", "z")}},
		"every tick, in order":          {[]any{pickerFrame("a", "multi", "x", "y", "z"), "down down enter up up enter up enter"}, []message{act("a", "pick", "x", "z")}},
		"no ticks":                      {[]any{pickerFrame("a", "multi", "x"), "down enter"}, []message{{Type: "act", View: "a", Action: "pick", Values: []string{}}}},
		"a bound key":                   {[]any{pickerFrame("a", "single", "x"), "esc"}, []message{act("a", "leave")}},
		"the cursor kept on a redraw":   {[]any{pickerFrame("a", "single", "x", "y"), "down", pickerFrame("a", "single", "x", "y"), "enter"}, []message{act("a", "pick", "y")}},
		"the cursor reset on a new one": {[]any{pickerFrame("a", "single", "x", "y"), "down", pickerFrame("b", "single", "x", "y"), "enter"}, []message{act("b", "pick", "x")}},
		"ctrl+c and ctrl+t": {[]any{
			tea.KeyPressMsg{Code: 'c', Mod: tea.ModCtrl}, tea.KeyPressMsg{Code: 't', Mod: tea.ModCtrl},
		}, []message{{Type: "interrupt"}, {Type: "toggle-hud"}}},
	} {
		t.Run(name, func(t *testing.T) {
			if got := drive(c.steps...); !reflect.DeepEqual(got, c.want) {
				t.Errorf("got %+v, want %+v", got, c.want)
			}
		})
	}
}

func TestReadsTheWizardsMessages(t *testing.T) {
	var got []tea.Msg
	receive(strings.NewReader(`{"type":"frame","version":"1","hud":null,"view":{"id":"a","blocks":[{"type":"gap"}],"keys":[]}}
{"type":"raw","data":"\u001b]2;t\u001b\\"}
{"type":"close"}
`), func(m tea.Msg) { got = append(got, m) })
	want := []tea.Msg{
		frame{Version: "1", View: view{ID: "a", Blocks: []block{{Type: "gap"}}, Keys: []key{}}},
		tea.RawMsg{Msg: "\x1b]2;t\x1b\\"},
		tea.QuitMsg{},
		tea.QuitMsg{}, // the end of the channel
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("got %+v, want %+v", got, want)
	}
}

func TestTextCannotControlTheTerminal(t *testing.T) {
	got := wrap([]run{{"a\x1b[2Jb\x1b]0;title\x07c\r\bd", plain}}, 20)
	if want := []string{"abcd"}; !reflect.DeepEqual(got, want) {
		t.Errorf("got %q, want %q", got, want)
	}
}
