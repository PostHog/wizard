package main

import (
	"fmt"
	"math"
	"strings"

	tea "charm.land/bubbletea/v2"
	"charm.land/lipgloss/v2"
	"github.com/charmbracelet/x/ansi"
)

const (
	minColumns = 80
	minRows    = 28
	maxWidth   = 120

	feedback      = "Feedback: wizard@posthog.com "
	feedbackShort = " wizard@posthog.com "
	hudHint       = "Ctrl+T to hide"
	tooSmall      = "The Wizard needs more room to display required text. Please make this terminal bigger."
)

func (m *model) View() tea.View {
	v := tea.NewView(m.draw())
	v.AltScreen = true
	return v
}

func (m *model) draw() string {
	if m.width == 0 || m.frame.Version == "" {
		return ""
	}
	if m.width < minColumns || m.height < minRows {
		return m.drawTooSmall()
	}
	width := min(maxWidth, m.width)
	lines := []string{titleBar(m.frame.Version, width), ""}
	lines = append(lines, m.hudLines(width-2)...)

	// The last row holds the key hints, after a blank one.
	body := m.body(width-2, m.height-len(lines)-3)
	for _, line := range append(body, "", m.hints()) {
		lines = append(lines, indent(line, 1))
	}
	// An odd leftover column goes on the left, as in the Ink TUI.
	left := (m.width - width + 1) / 2
	for i := range lines {
		lines[i] = indent(lines[i], left)
	}
	return strings.Join(lines, "\n")
}

func indent(line string, by int) string {
	if line == "" {
		return ""
	}
	return strings.Repeat(" ", by) + line
}

func titleBar(version string, width int) string {
	title, right := " PostHog Wizard v"+version, feedback
	if width < len(title)+len(right) {
		right = feedbackShort
		if len(title)+len(right) > width {
			title = " Wizard v" + version
		}
	}
	pad := strings.Repeat(" ", max(0, width-len(title)-len(right)))
	return titleStyle.Render(ansi.Truncate(title+pad+right, width, ""))
}

// hudLines is the cost line and the blank row below it. The hint moves to its own row when it doesn't fit beside the cost.
func (m *model) hudLines(width int) []string {
	h := m.frame.HUD
	if h == nil {
		return nil
	}
	used := ansi.StringWidth(h.Cost + h.Breakdown)
	line := accentStyle.Render(h.Cost) + faint.Render(h.Breakdown)
	gap := width - used - len(hudHint)
	if gap >= 2 {
		return []string{" " + line + strings.Repeat(" ", gap) + faint.Render(hudHint), ""}
	}
	return []string{" " + ansi.Truncate(line, width, "…"), " " + faint.Render(hudHint), ""}
}

// body lays the view's blocks out in exactly height rows. When they don't fit, the gaps share the squeeze, then the end is cut off.
func (m *model) body(width, height int) []string {
	type item struct {
		lines []string
		gap   bool
	}
	var items []item
	text, gaps := 0, 0
	for _, b := range m.frame.View.Blocks {
		switch b.Type {
		case "gap":
			items = append(items, item{gap: true})
			gaps++
			continue
		case "picker":
			items = append(items, item{lines: m.picker.lines(width)})
		default:
			items = append(items, item{lines: m.text(b, width)})
		}
		text += len(items[len(items)-1].lines)
	}
	gapHeight := 1.0
	if gaps > 0 && text+gaps > height {
		gapHeight = max(0, float64(height-text)/float64(gaps))
	}
	rows := make([]string, height)
	y := 0.0
	for _, it := range items {
		if it.gap {
			y += gapHeight
			continue
		}
		for _, line := range it.lines {
			if at := int(math.Round(y)); at < height {
				rows[at] = line
			}
			y++
		}
	}
	return rows
}

func (m *model) text(b block, width int) []string {
	runs := make([]run, len(b.Spans))
	for i, s := range b.Spans {
		if s.Spinner {
			runs[i] = run{spinnerFrames[m.spinner%len(spinnerFrames)], spinnerStyle}
		} else {
			runs[i] = run{s.Text, s.style()}
		}
	}
	return wrap(runs, width)
}

func (m *model) hints() string {
	var hints []string
	add := func(label, action string) {
		hints = append(hints, hintKeyStyle.Render(label)+faint.Render(" "+action))
	}
	// Enter goes last, except in a multi-select, where it also ticks.
	enterFirst := m.picker != nil && m.picker.block.Mode == "multi"
	if m.picker != nil {
		add("↑↓", "navigate")
	}
	if enterFirst {
		add("enter", "select")
	}
	for _, k := range m.frame.View.Keys {
		if k.Key == "escape" && k.Hint != "" {
			add("esc", k.Hint)
		}
	}
	if m.picker != nil && !enterFirst {
		add("enter", "select")
	}
	if len(hints) == 0 {
		return ""
	}
	return " " + strings.Join(hints, "  ")
}

func (m *model) drawTooSmall() string {
	width := max(20, m.width-2)
	size := fmt.Sprintf("Currently %d×%d, needs at least %d×%d.", m.width, m.height, minColumns, minRows)
	var lines []string
	for _, line := range words(tooSmall, width) {
		lines = append(lines, " "+noticeStyle.Render(line))
	}
	lines = append(lines, "")
	for _, line := range words(size, width) {
		lines = append(lines, " "+mutedStyle.Render(line))
	}
	above := max(0, (m.height-len(lines))/2)
	return strings.Repeat("\n", above) + strings.Join(lines, "\n")
}

// words wraps plain text at spaces, dropping the space it breaks at.
func words(text string, width int) []string {
	return strings.Split(lipgloss.Wrap(text, width, ""), "\n")
}
