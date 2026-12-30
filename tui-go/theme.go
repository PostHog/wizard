package main

import (
	"image/color"

	"charm.land/lipgloss/v2"
)

var (
	accent     = lipgloss.Color("#DC9300")
	titleColor = lipgloss.Color("#3D2800")
	muted      = lipgloss.BrightBlack
	white      = lipgloss.White

	tones = map[string]color.Color{
		"accent":  accent,
		"primary": lipgloss.Cyan,
		"success": lipgloss.Green,
		"error":   lipgloss.Red,
		"muted":   muted,
	}

	plain        = lipgloss.NewStyle()
	faint        = plain.Faint(true)
	titleStyle   = plain.Background(accent).Foreground(titleColor)
	accentStyle  = plain.Foreground(accent)
	focusStyle   = accentStyle.Bold(true)
	hintKeyStyle = plain.Foreground(muted).Bold(true)
	noticeStyle  = plain.Foreground(lipgloss.Red).Bold(true)
	mutedStyle   = plain.Foreground(muted)
	spinnerStyle = plain.Foreground(lipgloss.Blue)
)

const (
	pointer   = "▸"
	unchecked = "◻"
	checked   = "◼"
)

var spinnerFrames = []string{"⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"}

func (s span) style() lipgloss.Style {
	style := plain.Bold(s.Bold).Faint(s.Dim)
	if tone, ok := tones[s.Tone]; ok {
		style = style.Foreground(tone)
	}
	return style
}
