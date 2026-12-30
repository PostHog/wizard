package main

import (
	"time"

	tea "charm.land/bubbletea/v2"
)

const spinnerInterval = 80 * time.Millisecond

type spinMsg struct{}

type model struct {
	width, height int
	frame         frame
	picker        *picker
	spinner       int
	spinning      bool
	send          func(message)
}

func newModel(send func(message)) *model { return &model{send: send} }

func (m *model) Init() tea.Cmd {
	m.send(message{Type: "ready", Protocol: protocol})
	return nil
}

func (m *model) Update(msg tea.Msg) (tea.Model, tea.Cmd) {
	switch msg := msg.(type) {
	case tea.WindowSizeMsg:
		m.width, m.height = msg.Width, msg.Height
	case frame:
		return m, m.show(msg)
	case spinMsg:
		m.spinner++
		return m, m.spin()
	case tea.KeyPressMsg:
		m.press(msg.Key())
	}
	return m, nil
}

// show takes the next frame. The cursor and ticks carry over only while the view is the same one.
func (m *model) show(f frame) tea.Cmd {
	same := f.View.ID == m.frame.View.ID
	m.frame = f
	current := m.picker
	m.picker = nil
	for _, b := range f.View.Blocks {
		if b.Type != "picker" {
			continue
		}
		if same && current != nil {
			current.block = b
			m.picker = current
		} else {
			m.picker = newPicker(b)
		}
	}
	if m.spinning {
		return nil
	}
	return m.spin()
}

// spin schedules the next spinner frame while one is on screen.
func (m *model) spin() tea.Cmd {
	m.spinning = false
	for _, b := range m.frame.View.Blocks {
		for _, s := range b.Spans {
			m.spinning = m.spinning || s.Spinner
		}
	}
	if !m.spinning {
		return nil
	}
	return tea.Tick(spinnerInterval, func(time.Time) tea.Msg { return spinMsg{} })
}

func (m *model) press(k tea.Key) {
	if k.Mod.Contains(tea.ModCtrl) {
		switch k.Code {
		case 'c':
			m.send(message{Type: "interrupt"})
		case 't':
			m.send(message{Type: "toggle-hud"})
		}
		return
	}
	if m.picker != nil {
		if values, chose := m.picker.press(k); chose {
			m.act(m.picker.block.Action, values)
			return
		}
	}
	for _, bound := range m.frame.View.Keys {
		if (bound.Key == "enter" && k.Code == tea.KeyEnter) || (bound.Key == "escape" && k.Code == tea.KeyEscape) {
			m.act(bound.Action, nil)
			return
		}
	}
}

func (m *model) act(action string, values []string) {
	m.send(message{Type: "act", View: m.frame.View.ID, Action: action, Values: values})
}
