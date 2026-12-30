# Go TUI

A [Bubble Tea](https://github.com/charmbracelet/bubbletea) program that draws
the Wizard's screens. It only draws: the Wizard's Node process keeps the store,
the router, the flows, the work and the analytics.

The Wizard starts it on the terminal and they exchange JSON, one object a line,
over a private channel: a socket on file descriptor 3, or a named pipe with a
one-time token on Windows. The Wizard sends frames; this program sends back the
user's choices. The messages are in [`wire.go`](wire.go) and
[`src/tui/go/protocol.ts`](../src/tui/go/protocol.ts).

When the channel closes, this program gives the terminal back and quits. If this
program dies, the Wizard restores the terminal and starts it once more; a second
death ends the run.

| File                     | Holds                                          |
| ------------------------ | ---------------------------------------------- |
| [`main.go`](main.go)     | The channel and the messages from the Wizard   |
| [`model.go`](model.go)   | The current frame, keys and the spinner        |
| [`screen.go`](screen.go) | The title bar, cost line, layout and key hints |
| [`picker.go`](picker.go) | The single and multi select                    |
| [`text.go`](text.go)     | Wrapping, and stripping control characters     |
| [`theme.go`](theme.go)   | Colours and glyphs                             |

## Run and test

```bash
pnpm try mcp add --tui=go                        # from the repo root; builds this first
cd tui-go && go test ./...                       # the drawing and the keys
npx tsx scripts/go-tui-check.no-jest.ts          # the real commands in a pseudo-terminal
```

`mcp add` changes your real editor configs; see
[Choosing the TUI](../docs/local-dev.md#choosing-the-tui) for a safe way to try
it.

`testdata/frames` pairs each frame with what the Ink TUI draws for it, colours
included. The TUI's tests record them and fail when they are out of date. After
changing a screen, record them again, then make the Go tests pass:

```bash
npx vitest run --project tui go-frames -u
```
