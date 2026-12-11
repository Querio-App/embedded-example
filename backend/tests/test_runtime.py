from runtime import Turn, extract_sql, shape_cells, step_label, ui_element_ids


def test_extract_sql_triple_quoted_and_single_line() -> None:
    code = (
        "import code_execution_environment as cee\n"
        'df = cee.sql(\n    """\n    SELECT TOP 10 *\n\n    FROM orders\n    """,\n    datasource="warehouse",\n)\n'
        "other = cee.sql('SELECT 1', datasource='warehouse')\n"
    )
    assert extract_sql(code) == ["SELECT TOP 10 *\n    FROM orders", "SELECT 1"]


def test_extract_sql_ignores_code_without_queries() -> None:
    assert extract_sql("import altair as alt\nchart = alt.Chart(df)") == []
    assert extract_sql(None) == []


def test_shape_cells_keeps_renderable_presentations_with_sql() -> None:
    output = {
        "cells": [
            {"cellId": "a", "source": {"code": 'x = cee.sql("SELECT 2")'},
             "presentation": {"type": "table", "columns": ["n"], "rows": [["2"]], "totalRows": 1}},
            {"cellId": "b", "source": {"code": "chart"}, "presentation": {"type": "chart", "spec": {}}},
            {"cellId": "c", "source": None, "presentation": {"type": "text", "text": "hi"}},
            {"cellId": "d", "source": None, "presentation": None},
        ]
    }
    cells = shape_cells(output)
    assert [(cell["cellId"], cell["kind"], cell["sql"]) for cell in cells] == [
        ("a", "table", ["SELECT 2"]),
        ("b", "chart", []),
    ]
    assert shape_cells(None) == []


def test_step_labels() -> None:
    assert step_label({"tool_name": "bash", "args": {"command": "querio context --changeset main symbols"}}) == "Reading workspace context"
    assert step_label({"tool_name": "bash", "args": {"command": "querio code exec <<'PY'"}}) == "Running query"
    assert step_label({"tool_name": "custom"}) == "custom"


def test_turn_tokens_dedupe_by_entry() -> None:
    turn = Turn("q", "prompt")
    turn.usage["e1"] = {"input_tokens": 10, "output_tokens": 5, "cache_read_input_tokens": 100, "cache_creation_input_tokens": 1}
    turn.usage["e1"] = {"input_tokens": 10, "output_tokens": 5, "cache_read_input_tokens": 100, "cache_creation_input_tokens": 1}
    turn.usage["e2"] = {"input_tokens": 2, "output_tokens": 3}
    assert turn.tokens() == {"input": 113, "output": 8}


def test_turn_tokens_prefer_run_usage() -> None:
    turn = Turn("q", "prompt")
    turn.usage["e1"] = {"input_tokens": 1, "output_tokens": 1}
    turn.run_usage = {"inputTokens": 10, "outputTokens": 4, "cacheReadTokens": 100, "cacheWriteTokens": 5}
    assert turn.tokens() == {"input": 115, "output": 4}


def test_ui_element_ids() -> None:
    html = "<div><querio-ui-element object-id='a-1' x></querio-ui-element><querio-ui-element object-id=\"b-2\"></div>"
    assert ui_element_ids(html) == ["a-1", "b-2"]
