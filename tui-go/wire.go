package main

// protocol is the version of the messages below. Change it, and PROTOCOL in
// src/tui/go/protocol.ts, whenever either side stops understanding the other.
const protocol = 1

// message is any message but a frame, in either direction.
type message struct {
	Type string `json:"type"`
	// ready
	Protocol int `json:"protocol,omitempty"`
	// raw
	Data string `json:"data,omitempty"`
	// act
	View   string   `json:"view,omitempty"`
	Action string   `json:"action,omitempty"`
	Values []string `json:"values,omitempty"`
}

// frame is everything on screen.
type frame struct {
	Version string `json:"version"`
	HUD     *hud   `json:"hud"`
	View    view   `json:"view"`
}

type hud struct {
	Cost      string `json:"cost"`
	Breakdown string `json:"breakdown"`
}

// view is a ScreenView from src/tui/screen-view.ts.
type view struct {
	ID     string  `json:"id"`
	Blocks []block `json:"blocks"`
	Keys   []key   `json:"keys"`
}

type block struct {
	Type string `json:"type"`
	// text
	Spans []span `json:"spans"`
	// picker
	Mode    string   `json:"mode"`
	Message string   `json:"message"`
	Options []option `json:"options"`
	Action  string   `json:"action"`
}

type span struct {
	Text    string `json:"text"`
	Tone    string `json:"tone"`
	Bold    bool   `json:"bold"`
	Dim     bool   `json:"dim"`
	Spinner bool   `json:"spinner"`
}

type option struct {
	Label     string `json:"label"`
	Value     string `json:"value"`
	Hint      string `json:"hint"`
	Prominent bool   `json:"prominent"`
	Spaced    bool   `json:"spaced"`
}

type key struct {
	Key    string `json:"key"`
	Action string `json:"action"`
	Hint   string `json:"hint"`
}
