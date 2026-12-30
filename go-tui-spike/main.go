package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"os"
	"strings"
	"time"

	tea "charm.land/bubbletea/v2"
	"charm.land/lipgloss/v2"
)

type wire struct {
	Method string          `json:"method"`
	Params json.RawMessage `json:"params"`
}
type option struct{ Label, Value string }
type ask struct {
	V       int      `json:"v"`
	Source  string   `json:"source"`
	Prompt  string   `json:"prompt"`
	Options []option `json:"options"`
}
type eof struct{}
type snap ask

type model struct {
	w, h, cur int
	a         ask
	out       *json.Encoder
}

func (m model) Init() tea.Cmd { return nil }
func (m model) Update(msg tea.Msg) (tea.Model, tea.Cmd) {
	switch msg := msg.(type) {
	case tea.WindowSizeMsg:
		m.w, m.h = msg.Width, msg.Height
		_ = m.out.Encode(map[string]any{"method": "size", "params": map[string]any{"w": m.w, "h": m.h}})
	case snap:
		m.a = ask(msg)
	case eof:
		return m, tea.Quit
	case tea.KeyPressMsg:
		switch msg.String() {
		case "ctrl+c":
			_ = m.out.Encode(map[string]any{"method": "interrupt"})
		case "down":
			if m.cur < len(m.a.Options)-1 {
				m.cur++
			}
		case "up":
			if m.cur > 0 {
				m.cur--
			}
		case "enter":
			if len(m.a.Options) > 0 {
				_ = m.out.Encode(map[string]any{"method": "intent", "params": map[string]any{"v": m.a.V, "value": m.a.Options[m.cur].Value}})
			}
		}
	}
	return m, nil
}
func (m model) View() tea.View {
	accent := lipgloss.NewStyle().Foreground(lipgloss.Color("#DC9300")).Bold(true)
	var rows []string
	rows = append(rows, "", lipgloss.PlaceHorizontal(64, lipgloss.Center, accent.Render("◆ "+m.a.Source)), "", m.a.Prompt, "")
	for i, o := range m.a.Options {
		p := "  "
		if i == m.cur {
			p = "▸ "
		}
		rows = append(rows, p+o.Label)
	}
	rows = append(rows, "", "ESC skip", "")
	box := lipgloss.NewStyle().Border(lipgloss.RoundedBorder()).Padding(0, 3).Width(72).Render(strings.Join(rows, "\n"))
	v := tea.NewView(lipgloss.Place(m.w, m.h, lipgloss.Center, lipgloss.Center, box))
	v.AltScreen = true
	v.BackgroundColor = lipgloss.Color("#000000")
	return v
}

func main() {
	start := time.Now()
	ch, err := openChannel()
	if err != nil {
		fmt.Fprintln(os.Stderr, "channel:", err)
		os.Exit(1)
	}
	enc := json.NewEncoder(ch)
	p := tea.NewProgram(model{out: enc})
	go func() {
		sc := bufio.NewScanner(ch)
		for sc.Scan() {
			var w wire
			if json.Unmarshal(sc.Bytes(), &w) == nil && w.Method == "snapshot" {
				var s snap
				_ = json.Unmarshal(w.Params, &s)
				p.Send(s)
			}
			if w.Method == "shutdown" {
				p.Send(eof{})
			}
		}
		p.Send(eof{})
	}()
	_ = enc.Encode(map[string]any{"method": "ready", "ms": time.Since(start).Microseconds()})
	if _, err := p.Run(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	_ = enc.Encode(map[string]any{"method": "closed"})
}
