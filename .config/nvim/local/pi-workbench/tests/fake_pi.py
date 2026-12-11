#!/usr/bin/env python3
"""Offline Pi RPC fixture: split JSONL, interleaved events, and a delayed ACK."""

import json
import os
import sys
import time

# These flags protect editor turns from loading local configuration or using
# tools. Check for those guarantees, not the whole argv or argument order.
required = {
    "--no-tools",
    "--no-extensions",
    "--no-mcp",
    "--no-skills",
    "--no-themes",
    "--no-prompt-templates",
    "--no-context-files",
    "--no-approve",
    "--no-session",
}
assert required <= set(sys.argv), sys.argv


def emit(data):
    wire = (json.dumps(data, ensure_ascii=False) + "\n").encode()
    if data["type"] == "message_end":
        cut = wire.index("é".encode()) + 1
        os.write(1, wire[:cut])
        time.sleep(0.03)
        os.write(1, wire[cut:])
    else:
        os.write(1, wire)


started = False
for line in sys.stdin:
    req = json.loads(line)
    kind = req["type"]
    envelope = {"type": "response", "command": kind, "id": req["id"], "success": True}
    if kind == "get_available_models":
        emit(dict(envelope, data={"models": [{"provider": "fake", "id": "test"}]}))
    elif kind == "set_model":
        assert req["provider"] == "fake" and req["modelId"] == "test"
        emit(envelope)
    elif kind == "get_state":
        emit(dict(envelope, id="not-our-id", success=False))
        emit(dict(envelope, data={"model": {"provider": "fake", "id": "test"}}))
    elif kind == "prompt":
        started = True
        emit({"type": "message_update", "assistantMessageEvent": {"type": "text_delta"}})
        emit(
            {
                "type": "message_end",
                "message": {
                    "role": "assistant",
                    "stopReason": "stop",
                    "content": [{"type": "text", "text": "héllo\u2028again"}],
                },
            }
        )
        emit({"type": "turn_end"})
        emit({"type": "agent_end"})
        time.sleep(0.05)
        emit({"type": "agent_settled", "aborted": False})
        emit(dict(envelope, data={"disposition": "started"}))
    elif kind == "get_session_stats":
        emit(
            dict(
                envelope,
                data={
                    "tokens": {"input": 25},
                    "cost": 0,
                    "contextUsage": {"percent": 76 if started else 60},
                },
            )
        )
    else:
        emit(envelope)
