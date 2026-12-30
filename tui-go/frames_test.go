package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"testing"

	tea "charm.land/bubbletea/v2"
	"github.com/charmbracelet/x/ansi"
)

// Each testdata/frames pair is a frame and what the Ink TUI draws for it, as
// recorded by src/tui/__tests__/go-frames.test.tsx.
func TestDrawsWhatInkDraws(t *testing.T) {
	inputs, _ := filepath.Glob("testdata/frames/*.json")
	if len(inputs) == 0 {
		t.Fatal("no recorded frames")
	}
	for _, path := range inputs {
		name := strings.TrimSuffix(path, ".json")
		t.Run(filepath.Base(name), func(t *testing.T) {
			var in struct {
				Size  struct{ Columns, Rows int }
				Keys  []string
				Frame frame
			}
			raw, err := os.ReadFile(path)
			if err != nil {
				t.Fatal(err)
			}
			if err := json.Unmarshal(raw, &in); err != nil {
				t.Fatal(err)
			}
			ink, err := os.ReadFile(name + ".ansi")
			if err != nil {
				t.Fatal(err)
			}
			m := newModel(func(message) {})
			m.Update(tea.WindowSizeMsg{Width: in.Size.Columns, Height: in.Size.Rows})
			m.Update(in.Frame)
			for _, k := range in.Keys {
				m.Update(tea.KeyPressMsg{Code: keys[k]})
			}
			compare(t, grid(string(ink)), grid(m.View().Content))
		})
	}
}

var keys = map[string]rune{
	"enter": tea.KeyEnter,
	"esc":   tea.KeyEscape,
	"up":    tea.KeyUp,
	"down":  tea.KeyDown,
}

func compare(t *testing.T, want, got [][]glyph) {
	t.Helper()
	for y := range max(len(want), len(got)) {
		var a, b []glyph
		if y < len(want) {
			a = want[y]
		}
		if y < len(got) {
			b = got[y]
		}
		if fmt.Sprint(a) != fmt.Sprint(b) {
			t.Errorf("row %d\n ink %s\n  go %s", y, describe(a), describe(b))
		}
	}
}

// glyph is one drawn character and its look.
type glyph struct {
	text      string
	fg, bg    string
	bold, dim bool
}

func describe(row []glyph) string {
	var text strings.Builder
	var looks []string
	for _, g := range row {
		text.WriteString(g.text)
		look := fmt.Sprintf("fg=%s bg=%s bold=%t dim=%t", g.fg, g.bg, g.bold, g.dim)
		if g.text != " " && (len(looks) == 0 || looks[len(looks)-1] != look) {
			looks = append(looks, look)
		}
	}
	return fmt.Sprintf("%q %v", text.String(), looks)
}

var sgr = regexp.MustCompile(`^\x1b\[([0-9;]*)m`)

// grid reads styled text into rows of glyphs. A space with no background looks
// the same in any style, so its style is dropped, as are the ones ending a row.
func grid(s string) [][]glyph {
	var rows [][]glyph
	var pen glyph
	for _, line := range strings.Split(s, "\n") {
		var row []glyph
		for line != "" {
			if m := sgr.FindStringSubmatch(line); m != nil {
				pen.apply(strings.Split(m[1], ";"))
				line = line[len(m[0]):]
				continue
			}
			char, _ := ansi.FirstGraphemeCluster(line, ansi.GraphemeWidth)
			line = line[len(char):]
			g := pen
			g.text = char
			if strings.Contains(strings.Join(spinnerFrames, ""), char) {
				g.text = spinnerFrames[0]
			}
			if char == " " && pen.bg == "" {
				g = glyph{text: " "}
			}
			row = append(row, g)
		}
		for len(row) > 0 && row[len(row)-1] == (glyph{text: " "}) {
			row = row[:len(row)-1]
		}
		rows = append(rows, row)
	}
	for len(rows) > 0 && len(rows[len(rows)-1]) == 0 {
		rows = rows[:len(rows)-1]
	}
	return rows
}

func (g *glyph) apply(codes []string) {
	for i := 0; i < len(codes); i++ {
		n, _ := strconv.Atoi(codes[i])
		switch {
		case n == 0:
			*g = glyph{}
		case n == 1:
			g.bold = true
		case n == 2:
			g.dim = true
		case n == 22:
			g.bold, g.dim = false, false
		case n == 38 || n == 48:
			value := strings.Join(codes[i+2:i+5], ",")
			if n == 38 {
				g.fg = value
			} else {
				g.bg = value
			}
			i += 4
		case n == 39:
			g.fg = ""
		case n == 49:
			g.bg = ""
		case n >= 30 && n <= 37, n >= 90 && n <= 97:
			g.fg = codes[i]
		}
	}
}
