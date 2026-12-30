// Command wizard-tui draws the Wizard's screens. The Wizard starts it on the
// terminal and owns everything else; the two talk over a private channel.
package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"os/signal"
	"sync"
	"syscall"

	tea "charm.land/bubbletea/v2"
)

func main() {
	if err := start(); err != nil {
		fmt.Fprintln(os.Stderr, "wizard-tui:", err)
		os.Exit(1)
	}
}

func start() error {
	channel, err := openChannel()
	if err != nil {
		return err
	}
	defer channel.Close()

	// The Wizard ends this process by closing the channel, never by a signal.
	signal.Ignore(os.Interrupt, syscall.SIGTERM, syscall.SIGHUP)

	program := tea.NewProgram(newModel(sender(channel)), tea.WithoutSignalHandler())
	go receive(channel, program.Send)
	_, err = program.Run()
	return err
}

// sender writes messages to the Wizard, one per line.
func sender(w io.Writer) func(message) {
	var mu sync.Mutex
	encoder := json.NewEncoder(w)
	return func(m message) {
		mu.Lock()
		defer mu.Unlock()
		// A failed write means the Wizard is gone, which receive sees too.
		_ = encoder.Encode(m)
	}
}

// receive hands each of the Wizard's messages to the program, and quits it when the Wizard closes the channel or dies.
func receive(r io.Reader, send func(tea.Msg)) {
	lines := bufio.NewReader(r)
	for {
		line, err := lines.ReadBytes('\n')
		if err != nil {
			send(tea.QuitMsg{})
			return
		}
		var m struct{ Type, Data string }
		if err := json.Unmarshal(line, &m); err != nil {
			fmt.Fprintln(os.Stderr, "unreadable message:", err)
			continue
		}
		switch m.Type {
		case "frame":
			var f frame
			if err := json.Unmarshal(line, &f); err != nil {
				fmt.Fprintln(os.Stderr, "unreadable frame:", err)
				continue
			}
			send(f)
		case "raw":
			send(tea.RawMsg{Msg: m.Data})
		case "close":
			send(tea.QuitMsg{})
		}
	}
}
