"""Emit provider-reported usage without recording prompts or credentials."""
import json
import os
import threading
import uuid

_lock = threading.Lock()


def emit_usage(stage, model, usage, phase, request_id):
    if os.getenv('NEWSSPY_USAGE_EVENTS') != '1':
        return
    with _lock:
        print('NEWSSPY_CRAWLER_USAGE ' + json.dumps({
            'stage': stage, 'model': model, 'phase': phase, 'requestId': request_id, 'usage': usage if isinstance(usage, dict) else None,
        }, ensure_ascii=False), flush=True)


def post_with_usage(post, endpoint, *, stage, model, **kwargs):
    request_id = str(uuid.uuid4())
    emit_usage(stage, model, None, 'start', request_id)
    try:
        response = post(endpoint, **kwargs)
    except Exception:
        emit_usage(stage, model, None, 'end', request_id)
        raise
    try:
        usage = response.json().get('usage')
    except (ValueError, TypeError, AttributeError):
        usage = None
    emit_usage(stage, model, usage, 'end', request_id)
    return response
