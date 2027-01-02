"""A small in-memory stand-in for the Supabase client, so db.py itself runs in tests: tables are lists of dicts,
with the filters db.py uses, the embedded joins it asks for, and the cascades schema.sql declares."""
import copy
import itertools
import re

from postgrest.exceptions import APIError

_EMBEDS = {  # (table, embedded name) -> (foreign key column, source table)
    ("interaction", "initiative"): ("initiative_id", "initiative"),
    ("task", "interaction"): ("interaction_id", "interaction"),
    ("task", "item_list"): ("list_id", "item_list"),
}


class _Result:
    def __init__(self, data):
        self.data = data


class _Query:
    def __init__(self, store, table):
        self.store, self.table = store, table
        self.filters, self.orders = [], []
        self.action, self.payload, self.columns = "select", None, "*"
        self._single = False
        self._limit = None
        self._range = None
        self.conflict = None

    # ---- verbs
    def select(self, columns="*", **_):
        self.columns = columns
        return self

    def insert(self, rows):
        self.action, self.payload = "insert", rows
        return self

    def upsert(self, rows, on_conflict=None, ignore_duplicates=False):
        self.keep_old = ignore_duplicates
        self.action, self.payload, self.conflict = "upsert", rows, (on_conflict or "id").split(",")
        return self

    def update(self, fields):
        self.action, self.payload = "update", fields
        return self

    def delete(self):
        self.action = "delete"
        return self

    # ---- filters
    def eq(self, k, v):
        self.filters.append(lambda r: r.get(k) == v)
        return self

    def in_(self, k, values):
        values = list(values)
        self.filters.append(lambda r: r.get(k) in values)
        return self

    def is_(self, k, v):
        assert v == "null"
        self.filters.append(lambda r: r.get(k) is None)
        return self

    def contains(self, k, values):
        want = set(",".join(values).split(","))                 # as the real client does it: it takes text only
        self.filters.append(lambda r: want <= {str(x) for x in r.get(k) or []})
        return self

    def gte(self, k, v):
        self.filters.append(lambda r: r.get(k) is not None and r[k] >= v)
        return self

    def gt(self, k, v):
        self.filters.append(lambda r: r.get(k) is not None and r[k] > v)
        return self

    def lte(self, k, v):
        self.filters.append(lambda r: r.get(k) is not None and r[k] <= v)
        return self

    def lt(self, k, v):
        self.filters.append(lambda r: r.get(k) is not None and r[k] < v)
        return self

    def or_(self, text):
        """Only what access.py asks for: "initiative_id.is.null,initiative_id.in.(1,2)"."""
        column, ids = re.fullmatch(r"(\w+)\.is\.null,\1\.in\.\(([\d,]+)\)", text).groups()
        allowed = {int(i) for i in ids.split(",")}
        self.filters.append(lambda r: r.get(column) is None or r[column] in allowed)
        return self

    def ilike(self, k, v):
        self.filters.append(lambda r: str(r.get(k) or "").lower() == v.lower())
        return self

    def order(self, k, desc=False, nullsfirst=None):
        self.orders.append((k, desc))
        return self

    def limit(self, n):
        self._limit = n
        return self

    def range(self, first, last):
        self._range = (first, last + 1)
        return self

    def single(self):
        self._single = True
        return self

    # ---- run
    def _matching(self):
        return [r for r in self.store.tables.setdefault(self.table, []) if all(f(r) for f in self.filters)]

    def execute(self):
        rows = self.store.tables.setdefault(self.table, [])
        if self.action in ("insert", "upsert"):
            given = self.payload if isinstance(self.payload, list) else [self.payload]
            made = []
            for row in given:
                old = None
                if self.action == "upsert":
                    old = next((r for r in rows if all(r.get(k) == row.get(k) for k in self.conflict)), None)
                if old is not None and self.keep_old:
                    continue
                if old is not None:
                    old.update(copy.deepcopy(row))
                    made.append(old)
                    continue
                if row.get("id") is not None and any(r["id"] == row["id"] for r in rows):
                    raise APIError({"code": "23505", "message": "duplicate key value violates unique constraint"})
                new = {"id": next(self.store.ids), "created_at": "2026-12-09T10:00:00+00:00", **copy.deepcopy(row)}
                if self.table == "space_invite":
                    new = {"used_at": None, "used_by": None, **new}
                if self.table == "task":
                    new.setdefault("status", "open")
                if self.table == "initiative":
                    new.setdefault("privacy", "smart")
                if self.table == "person_fact":
                    new.setdefault("valid_to", None)
                rows.append(new)
                made.append(new)
            return _Result(copy.deepcopy(made))
        if self.action == "update":
            hit = self._matching()
            for r in hit:
                r.update(copy.deepcopy(self.payload))
            return _Result(copy.deepcopy(hit))
        if self.action == "delete":
            hit = self._matching()
            self.store.remove(self.table, [r["id"] for r in hit])
            return _Result(copy.deepcopy(hit))
        out = copy.deepcopy(self._matching())
        for key, desc in reversed(self.orders):
            out.sort(key=lambda r: (r.get(key) is None, r.get(key) or 0), reverse=desc)
        for r in out:
            for (table, name), (fk, source) in _EMBEDS.items():
                if table == self.table and f"{name}(" in self.columns:
                    r[name] = self.store.embed(source, r.get(fk))
        if self._range is not None:
            out = out[self._range[0]: self._range[1]]
        out = out[: min(self._limit or 1000, 1000)]   # Supabase never returns more than 1,000 rows for one request
        if self._single:
            if len(out) != 1:
                raise RuntimeError("no single row")
            return _Result(out[0])
        return _Result(out)


class _Rpc:
    def __init__(self, data):
        self.data = data

    def execute(self):
        return _Result(self.data)


class _Bucket:
    def __init__(self, files):
        self.files = files

    def upload(self, path, data, file_options=None):
        self.files[path] = data

    def download(self, path):
        return self.files[path]

    def remove(self, paths):
        for p in paths:
            self.files.pop(p, None)


class _Storage:
    """Private files, in memory. `files` is what someone with access to the storage would see."""

    def __init__(self):
        self.files: dict = {}

    def get_bucket(self, _name):
        return True

    def from_(self, _name):
        return _Bucket(self.files)


class FakeSupabase:
    def __init__(self):
        self.storage = _Storage()
        self.tables: dict = {}
        self.ids = itertools.count(1)

    def table(self, name):
        return _Query(self, name)

    def rpc(self, name, params):
        if name == "match_search_chunks":
            who = params.get("filter_person_id")
            rows = [r for r in self.tables.get("search_chunk", [])
                    if r["user_id"] == params["filter_user_id"]
                    and (not params.get("filter_kinds") or r["kind"] in params["filter_kinds"])
                    and (who is None or who in (r.get("person_ids") or []))]
            return _Rpc([{"id": r["id"], "kind": r["kind"], "entity_id": r["entity_id"]} for r in rows])
        if name in ("add_usage", "increment_usage_counter"):
            rows = self.tables.setdefault("usage_counter", [])
            key = {"user_id": params["p_user_id"], "resource": params["p_resource"], "period": params["p_period"]}
            row = next((r for r in rows if all(r[k] == v for k, v in key.items())), None)
            if row is None:
                rows.append(row := {"id": len(rows) + 1, **key, "count": 0})
            row["count"] += params.get("p_amount", 1)
            return _Rpc(row["count"])
        return _Rpc([])

    def embed(self, source, row_id):
        row = next((r for r in self.tables.get(source, []) if r["id"] == row_id), None)
        if row is None:
            return None
        row = copy.deepcopy(row)
        if source == "interaction":
            row["initiative"] = self.embed("initiative", row.get("initiative_id"))
        return row

    def remove(self, table, ids):
        """Delete rows and what hangs off them, as the foreign keys in schema.sql do."""
        if not ids:
            return
        self.tables[table] = [r for r in self.tables.get(table, []) if r["id"] not in ids]

        def ids_where(name, key):
            return [r["id"] for r in self.tables.get(name, []) if r.get(key) in ids]

        if table == "interaction":
            self.remove("task", ids_where("task", "interaction_id"))
            self.remove("interaction", ids_where("interaction", "source_id"))
            self.remove("interaction_person", ids_where("interaction_person", "interaction_id"))
        if table == "meeting":
            self.remove("meeting_piece", ids_where("meeting_piece", "meeting_id"))
        if table == "widget":
            self.remove("item_log", ids_where("item_log", "widget_id"))
        if table == "initiative":
            self.remove("widget", ids_where("widget", "initiative_id"))
        if table == "task":
            self.remove("task_person", ids_where("task_person", "task_id"))
