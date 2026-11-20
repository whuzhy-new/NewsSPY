"""SQLite storage for the shared news pool."""
from contextlib import contextmanager
from datetime import datetime
import hashlib
import json
import os
from pathlib import Path
import sqlite3
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit
from zoneinfo import ZoneInfo

from utils.file_lock import file_lock

ROOT = Path(__file__).resolve().parents[1]
FIELDS = ['newsID', 'title', 'translated_title', 'media', 'publish_time', 'body', 'translated_body', 'news_img', 'url']
CATEGORIES = tuple(json.loads((ROOT / 'webapp/shared/categories.json').read_text(encoding='utf-8')))


def data_root():
    return Path(os.getenv('NEWSSPY_DATA_ROOT') or ROOT)


def database_path():
    return data_root() / 'newslist' / 'news.sqlite'


def now():
    return datetime.now(ZoneInfo('Asia/Shanghai')).strftime('%Y-%m-%d %H:%M:%S')


def canonical_url(value):
    try:
        parts = urlsplit(str(value or '').strip())
        if parts.scheme not in ('http', 'https') or not parts.hostname or parts.username or parts.password:
            return ''
        query = [(key, val) for key, val in parse_qsl(parts.query, keep_blank_values=True)
                 if not key.lower().startswith('utm_') and key.lower() not in ('fbclid', 'gclid', 'spm', 'ref_src')]
        return urlunsplit((parts.scheme.lower(), parts.netloc.lower(), parts.path.rstrip('/') or '/', urlencode(sorted(query)), ''))
    except ValueError:
        return ''


def valid_row(row):
    try:
        value = row.get('publish_time', '')
        return (datetime.strptime(value, '%Y-%m-%d %H:%M').strftime('%Y-%m-%d %H:%M') == value
                and bool(row.get('title', '').strip()) and bool(canonical_url(row.get('url'))))
    except (ValueError, TypeError):
        return False


@contextmanager
def database():
    target = database_path()
    target.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(target, timeout=20)
    connection.row_factory = sqlite3.Row
    connection.execute('PRAGMA foreign_keys=ON')
    connection.execute('PRAGMA busy_timeout=20000')
    try:
        yield connection
    finally:
        connection.close()


def source_alias(row):
    return 'source:' + json.dumps([row['media'].strip().lower(), row['newsID']], ensure_ascii=False, separators=(',', ':'))


def add_news(connection, row):
    """Deduplicate the same URL / publisher ID; never merge reports by fuzzy title."""
    row = {key: str(row.get(key) or '').strip() for key in FIELDS}
    canonical = canonical_url(row['url'])
    match = connection.execute('SELECT uid FROM news WHERE canonical_url=?', (canonical,)).fetchone()
    if not match and row['newsID']:
        match = connection.execute('SELECT uid FROM news_aliases WHERE alias=?', (source_alias(row),)).fetchone()
    fresh = not match
    uid = match['uid'] if match else hashlib.sha256(canonical.encode()).hexdigest()[:24]
    stamp = now()
    if fresh:
        connection.execute('INSERT INTO news (uid,' + ','.join(FIELDS) + ',canonical_url,created_at,updated_at) VALUES (' + ','.join('?' for _ in range(13)) + ')',
                           [uid, *[row[key] for key in FIELDS], canonical, stamp, stamp])
    if row['newsID']:
        connection.execute('INSERT OR IGNORE INTO news_aliases VALUES (?,?)', (source_alias(row), uid))
    return uid, fresh


def migrate_categories(connection):
    if connection.execute("SELECT 1 FROM pool_meta WHERE key='category_schema' AND value='2'").fetchone():
        return
    with connection:
        connection.execute('BEGIN IMMEDIATE')
        schema = connection.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name='news_categories'").fetchone()[0]
        if "'china'" not in schema:
            connection.execute('ALTER TABLE news_categories RENAME TO news_categories_v1')
            keys = ','.join(f"'{category}'" for category in CATEGORIES)
            connection.execute(f'''CREATE TABLE news_categories (
                uid TEXT NOT NULL REFERENCES news(uid) ON DELETE CASCADE,
                category TEXT NOT NULL CHECK(category IN ({keys})),
                PRIMARY KEY (uid, category)
            )''')
            connection.execute('INSERT INTO news_categories SELECT uid,category FROM news_categories_v1')
            connection.execute('DROP TABLE news_categories_v1')
            connection.execute('CREATE INDEX category_news ON news_categories(category, uid)')
        connection.execute("INSERT OR REPLACE INTO pool_meta VALUES ('category_schema','2')")


def initialize():
    """Create the news database or upgrade its category schema in place."""
    target = database_path()
    target.parent.mkdir(parents=True, exist_ok=True)
    with file_lock(target), database() as connection:
        connection.executescript((ROOT / 'webapp/shared/news-schema.sql').read_text())
        migrate_categories(connection)
        return stats(connection)


def stats(connection=None):
    if connection is None:
        with database() as connection:
            return stats(connection)
    counts = dict(connection.execute('SELECT classification_status,COUNT(*) FROM news GROUP BY classification_status'))
    return {'total': sum(counts.values()), 'pending': counts.get('pending', 0), 'classified': counts.get('classified', 0),
            'manual': counts.get('manual', 0), 'invalid': connection.execute('SELECT COUNT(*) FROM invalid_news').fetchone()[0],
            'multiCategory': connection.execute('SELECT COUNT(*) FROM (SELECT uid FROM news_categories GROUP BY uid HAVING COUNT(*)>1)').fetchone()[0]}


def backup_database():
    directory = data_root() / 'webapp/.runtime/pool-backups'
    directory.mkdir(parents=True, exist_ok=True)
    target = directory / f'news-{datetime.now().strftime("%Y%m%d-%H%M%S-%f")}.sqlite'
    with database() as source, sqlite3.connect(target) as destination:
        source.backup(destination)
    return target


def ingest(rows):
    initialize()
    result = {'newCount': 0, 'duplicates': 0, 'invalid': 0}
    with file_lock(database_path()), database() as connection, connection:
        for row in rows:
            if not valid_row(row):
                result['invalid'] += 1
                continue
            _, fresh = add_news(connection, row)
            result['newCount' if fresh else 'duplicates'] += 1
    return result
