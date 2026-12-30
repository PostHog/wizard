package main

import (
	"strings"
	"unicode"

	"charm.land/lipgloss/v2"
	"github.com/charmbracelet/x/ansi"
)

// run is text in one style.
type run struct {
	text  string
	style lipgloss.Style
}

// cell is one character of a line and the run its style comes from.
type cell struct {
	text  string
	width int
	run   int
}

func cellsWidth(cells []cell) int {
	total := 0
	for _, c := range cells {
		total += c.width
	}
	return total
}

// clean drops escape sequences and control characters, so text from outside
// the Wizard can't move the cursor or restyle the screen. Newlines stay.
func clean(s string) string {
	return strings.Map(func(r rune) rune {
		if r != '\n' && unicode.IsControl(r) {
			return -1
		}
		return r
	}, ansi.Strip(s))
}

// wrap breaks runs into lines at most width cells wide, at spaces where it
// can. It keeps every space, as the Ink TUI's wrapping does, so a line that
// breaks after one starts or ends with it.
func wrap(runs []run, width int) []string {
	width = max(1, width)
	var lines []string
	var line []cell
	flush := func() {
		for _, row := range wrapLine(line, width) {
			lines = append(lines, render(row, runs))
		}
		line = nil
	}
	for i, r := range runs {
		for text := clean(r.text); text != ""; {
			char, size := ansi.FirstGraphemeCluster(text, ansi.GraphemeWidth)
			text = text[len(char):]
			if char == "\n" {
				flush()
				continue
			}
			line = append(line, cell{char, size, i})
		}
	}
	flush()
	return lines
}

func wrapLine(line []cell, width int) [][]cell {
	rows := [][]cell{nil}
	last := func() *[]cell { return &rows[len(rows)-1] }
	for _, word := range splitWords(line) {
		used := cellsWidth(*last())
		if word.space != nil {
			if used >= width {
				rows = append(rows, nil)
				used = 0
			}
			*last() = append(*last(), *word.space)
			used++
		}
		size := cellsWidth(word.cells)
		switch {
		case size > width:
			// Too long for any line: start where it breaks the fewest times.
			here := 1 + floorDiv(size-(width-used)-1, width)
			if floorDiv(size-1, width) < here {
				rows = append(rows, nil)
			}
			for _, c := range word.cells {
				if cellsWidth(*last())+c.width > width {
					rows = append(rows, nil)
				}
				*last() = append(*last(), c)
			}
		case used+size > width && used > 0 && size > 0:
			rows = append(rows, word.cells)
		default:
			*last() = append(*last(), word.cells...)
		}
	}
	return rows
}

func floorDiv(a, b int) int {
	if a < 0 {
		return -((-a + b - 1) / b)
	}
	return a / b
}

// word is the characters between two spaces, with the space before it.
type word struct {
	space *cell
	cells []cell
}

func splitWords(line []cell) []word {
	words := []word{{}}
	for i := range line {
		if line[i].text == " " {
			words = append(words, word{space: &line[i]})
			continue
		}
		w := &words[len(words)-1]
		w.cells = append(w.cells, line[i])
	}
	return words
}

// render joins cells into a string, styling each stretch of one run together.
func render(cells []cell, runs []run) string {
	var out strings.Builder
	for start := 0; start < len(cells); {
		end := start
		var text strings.Builder
		for end < len(cells) && cells[end].run == cells[start].run {
			text.WriteString(cells[end].text)
			end++
		}
		out.WriteString(runs[cells[start].run].style.Render(text.String()))
		start = end
	}
	return out.String()
}
