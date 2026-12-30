//go:build !windows

package main

import (
	"errors"
	"io"
	"os"
	"syscall"
)

// openChannel opens the socket the Wizard passes as file descriptor 3.
func openChannel() (io.ReadWriteCloser, error) {
	var stat syscall.Stat_t
	if syscall.Fstat(3, &stat) != nil || stat.Mode&syscall.S_IFMT != syscall.S_IFSOCK {
		return nil, errors.New("this program is started by the Wizard, not on its own")
	}
	return os.NewFile(3, "wizard"), nil
}
