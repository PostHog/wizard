//go:build !windows

package main

import (
	"io"
	"os"
)

func openChannel() (io.ReadWriteCloser, error) { return os.NewFile(3, "rpc"), nil }
