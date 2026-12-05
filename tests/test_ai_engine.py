import ai_engine


def test_tkinter_questions_receive_python_gui_reference(monkeypatch):
    captured = {}

    def fake_request(messages, **kwargs):
        captured["messages"] = messages
        return "review complete"

    monkeypatch.setattr(ai_engine, "_request", fake_request)
    answer = ai_engine.ask_codeai([
        {"role": "user", "content": "Review my Tkinter calculator code"}
    ])

    assert answer == "review complete"
    system_messages = [m["content"] for m in captured["messages"] if m["role"] == "system"]
    assert any("Python desktop GUI engineering reference" in m for m in system_messages)
    assert any("Do not use Python `eval()`" in m for m in system_messages)


def test_unrelated_questions_do_not_load_python_gui_reference(monkeypatch):
    captured = {}

    def fake_request(messages, **kwargs):
        captured["messages"] = messages
        return "answer"

    monkeypatch.setattr(ai_engine, "_request", fake_request)
    ai_engine.ask_codeai([
        {"role": "user", "content": "Explain a SQL join"}
    ])

    system_messages = [m["content"] for m in captured["messages"] if m["role"] == "system"]
    assert not any("Python desktop GUI engineering reference" in m for m in system_messages)


def test_project_generation_receives_python_gui_reference(monkeypatch):
    captured = {}

    def fake_request(messages, **kwargs):
        captured["messages"] = messages
        return '{"project_name":"tk-calculator","description":"A calculator","files":[{"path":"app.py","content":"print(1)"}]}'

    monkeypatch.setattr(ai_engine, "_request", fake_request)
    project = ai_engine.generate_project("Create a Tkinter calculator")

    assert project["project_name"] == "tk-calculator"
    assert "Python desktop GUI engineering reference" in captured["messages"][0]["content"]


def test_stream_surfaces_midstream_provider_error(monkeypatch):
    class FakeResponse:
        ok = True
        status_code = 200

        def iter_lines(self, decode_unicode=True):
            yield 'data: {"error":{"code":502,"message":"Provider disconnected"}}'
            yield "data: [DONE]"

        def close(self):
            pass

    monkeypatch.setattr(ai_engine, "_post_openrouter", lambda *args, **kwargs: FakeResponse())
    stream = ai_engine.stream_codeai([{"role": "user", "content": "Hello"}])
    import pytest
    with pytest.raises(RuntimeError, match="Provider disconnected"):
        list(stream)


def test_request_retries_credit_budget_with_smaller_token_limit(monkeypatch):
    class FakeResponse:
        def __init__(self, status, body):
            self.status_code = status
            self.ok = status == 200
            self._body = body
            self.headers = {}
            self.text = ""

        def json(self):
            return self._body

        def close(self):
            pass

    budgets = []
    responses = [
        FakeResponse(402, {"error": {"message": "You can only afford 999 tokens"}}),
        FakeResponse(200, {"choices": [{"finish_reason": "stop", "message": {"content": "Working answer"}}]})
    ]

    def fake_post(url, headers, json, stream, timeout):
        budgets.append(json["max_tokens"])
        return responses.pop(0)

    monkeypatch.setattr(ai_engine, "_api_key", lambda: "test-key")
    monkeypatch.setattr(ai_engine.requests, "post", fake_post)
    answer = ai_engine._request([{"role": "user", "content": "Hello"}], max_tokens=7000)

    assert answer == "Working answer"
    assert budgets == [7000, 3500]


def test_stream_rejects_truncated_output(monkeypatch):
    class FakeResponse:
        ok = True
        status_code = 200

        def iter_lines(self, decode_unicode=True):
            yield 'data: {"choices":[{"delta":{"content":"unfinished"},"finish_reason":null}]}'
            yield 'data: {"choices":[{"delta":{"content":""},"finish_reason":"length"}]}'
            yield "data: [DONE]"

        def close(self):
            pass

    monkeypatch.setattr(ai_engine, "_post_openrouter", lambda *args, **kwargs: FakeResponse())
    import pytest
    with pytest.raises(RuntimeError, match="output-token limit"):
        list(ai_engine.stream_codeai([{"role": "user", "content": "Write code"}]))
