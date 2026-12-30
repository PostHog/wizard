package main

import (
	"fmt"

	tea "charm.land/bubbletea/v2"
)

// picker is the cursor and the ticks of the picker on screen. The Wizard hears
// only the choice.
type picker struct {
	block     block
	focused   int
	onConfirm bool
	ticked    map[int]bool
}

func newPicker(b block) *picker {
	return &picker{block: b, ticked: map[int]bool{}}
}

// press moves the cursor or ticks an option, and returns the chosen values once there is a choice.
func (p *picker) press(k tea.Key) (values []string, chose bool) {
	count := len(p.block.Options)
	multi := p.block.Mode == "multi"
	switch {
	case count == 0:
	case k.Code == tea.KeyUp || k.Code == tea.KeyDown:
		step := 1
		if k.Code == tea.KeyUp {
			step = -1
		}
		p.move(step, count, multi)
	case multi && (k.Code == tea.KeyEnter || k.Code == tea.KeySpace):
		if !p.onConfirm {
			p.ticked[p.focused] = !p.ticked[p.focused]
			return nil, false
		}
		values = []string{}
		for i, o := range p.block.Options {
			if p.ticked[i] {
				values = append(values, o.Value)
			}
		}
		return values, true
	case k.Code == tea.KeyEnter:
		return []string{p.block.Options[p.focused].Value}, true
	}
	return nil, false
}

// move steps the cursor, wrapping round. In a multi-select the confirm button sits between the last option and the first.
func (p *picker) move(step, count int, multi bool) {
	if !multi {
		p.focused = (p.focused + step + count) % count
		return
	}
	if p.onConfirm {
		p.onConfirm = false
		p.focused = 0
		if step < 0 {
			p.focused = count - 1
		}
		return
	}
	if next := p.focused + step; next >= 0 && next < count {
		p.focused = next
	} else {
		p.onConfirm = true
	}
}

func (p *picker) lines(width int) []string {
	var lines []string
	add := func(runs ...run) { lines = append(lines, wrap(runs, width)...) }
	if p.block.Message != "" {
		add(run{" " + p.block.Message, focusStyle})
	}
	if p.block.Mode != "multi" {
		for i, o := range p.block.Options {
			if o.Spaced {
				lines = append(lines, "")
			}
			add(singleRow(o, i == p.focused)...)
		}
		return lines
	}
	if p.block.Message != "" {
		lines = append(lines, "")
	}
	ticks := 0
	for i, o := range p.block.Options {
		focused := !p.onConfirm && i == p.focused
		box := run{unchecked, mutedStyle.Faint(!focused)}
		if p.ticked[i] {
			ticks++
			box = run{checked, plain.Foreground(white)}
		}
		style := faint
		if focused {
			style = focusStyle
		}
		add(run{"  ", plain}, box, run{" " + o.Label + hint(o), style})
	}
	confirm := "Confirm"
	if ticks > 0 {
		confirm = fmt.Sprintf("Confirm (%d)", ticks)
	}
	lines = append(lines, "")
	if p.onConfirm {
		add(run{"  ", plain}, run{pointer + " " + confirm, focusStyle})
	} else {
		add(run{"    " + confirm, faint})
	}
	return lines
}

func singleRow(o option, focused bool) []run {
	mark, label := run{"  ", faint}, faint
	if focused {
		mark, label = run{pointer + " ", accentStyle}, focusStyle
	}
	if !o.Prominent {
		return []run{mark, {o.Label + hint(o), label}}
	}
	if !focused {
		label = plain
	}
	return []run{mark, {o.Label, label}, {hint(o), label.Faint(true)}}
}

func hint(o option) string {
	if o.Hint == "" {
		return ""
	}
	return " (" + o.Hint + ")"
}
