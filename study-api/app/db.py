"""Database helpers.

STUDY_DATABASE_URL (learn_db) and STUDY_LEGACY_DATABASE_URL (legacy_db) currently
point at the same topc_learn database after cutover. Prefer learn_db for new
user-mapping / DNA / egg / subscription code. profiles + sessions may still use
legacy_db (same URL) without behavioral difference.
"""

from __future__ import annotations

import os
from contextlib import contextmanager
from typing import Iterator

import psycopg
from psycopg.rows import dict_row

DATABASE_URL = os.environ.get(
    "STUDY_DATABASE_URL",
    # 不要在仓库里写死真实连接串；缺省指向本地占位，生产由 .env 注入。
    "postgresql://study:study@localhost:5432/topc_learn",
)
LEGACY_DATABASE_URL = os.environ.get("STUDY_LEGACY_DATABASE_URL", "")


@contextmanager
def learn_db() -> Iterator[psycopg.Connection]:
    conn = psycopg.connect(DATABASE_URL, row_factory=dict_row)
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


@contextmanager
def legacy_db() -> Iterator[psycopg.Connection]:
    if not LEGACY_DATABASE_URL:
        raise RuntimeError("STUDY_LEGACY_DATABASE_URL is not set")
    conn = psycopg.connect(LEGACY_DATABASE_URL, row_factory=dict_row)
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()
