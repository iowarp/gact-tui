package client

import "testing"

func TestEventStreamScopeEscapesScopedSessionAndWorkspaceIDs(t *testing.T) {
	if got, want := (EventStreamScope{SessionID: "ws1/live?run"}).path(), "/v1/sessions/ws1%2Flive%3Frun/events"; got != want {
		t.Fatalf("session stream path = %q, want %q", got, want)
	}
	if got, want := (EventStreamScope{WorkspaceID: "demo workspace/one"}).path(), "/v1/events?workspace_id=demo+workspace%2Fone"; got != want {
		t.Fatalf("workspace stream path = %q, want %q", got, want)
	}
}
