package main

import (
	"fmt"
	"io"
	"os"

	"github.com/Microsoft/go-winio"
)

// openChannel dials the named pipe the parent listens on and proves who we are with its token.
func openChannel() (io.ReadWriteCloser, error) {
	conn, err := winio.DialPipe(os.Getenv("SPIKE_PIPE"), nil)
	if err != nil {
		return nil, err
	}
	_, err = fmt.Fprintln(conn, os.Getenv("SPIKE_TOKEN"))
	return conn, err
}
