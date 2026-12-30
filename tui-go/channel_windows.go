package main

import (
	"errors"
	"fmt"
	"io"
	"os"

	"github.com/Microsoft/go-winio"
)

// openChannel dials the named pipe the Wizard listens on and proves who it is with the Wizard's one-time token.
func openChannel() (io.ReadWriteCloser, error) {
	pipe, token := os.Getenv("WIZARD_TUI_PIPE"), os.Getenv("WIZARD_TUI_TOKEN")
	if pipe == "" || token == "" {
		return nil, errors.New("this program is started by the Wizard, not on its own")
	}
	conn, err := winio.DialPipe(pipe, nil)
	if err != nil {
		return nil, err
	}
	_, err = fmt.Fprintln(conn, token)
	return conn, err
}
