"""News collection entry point. Importing this module performs no work."""
import csv
import importlib
import io
import json
import os
import re
from datetime import datetime, timedelta
from pathlib import Path
import tempfile
import time
from unicodedata import normalize

import pytz

from loaders import ai_digest, google_news, scmp, xinhua
from utils.logging_utils import log_crawler_summary
from utils.file_lock import file_lock
from utils.resources_utils import is_valid_publish_time
from utils.text_utils import filter_news_duplicates
from utils.translate_utils import acknowledge_translations, defer_translations, pending_translation_pairs, translate_news_batch

FIELDS = ['newsID', 'title', 'translated_title', 'media', 'publish_time', 'body', 'translated_body', 'news_img', 'url']
JUNE_FOUR_REFERENCE = re.compile(
    r'(?:六[\s·・‧.]*四|(?<!\d)6[·・‧.]4)\s*(?:事件|民[运運]|学[运運]|屠[杀殺]|[镇鎮][压壓])'
    r'|(?:八九|1989\s*年?)\s*(?:民[运運]|学[运運]|民主[运運][动動])'
    r'|1989\s*年?\s*(?:北京)?天安[门門](?:[广廣][场場])?\s*(?:事件|学[运運]|屠[杀殺]|[镇鎮][压壓])'
    r'|\bTiananmen(?:\s+Square)?\s+(?:massacre|crackdown)\b'
    r'|\b1989\s+Tiananmen(?:\s+Square)?\s+protests?\b'
    r'|\b(?:massacre|crackdown)\s+(?:at|in)\s+Tiananmen(?:\s+Square)?\b',
    re.IGNORECASE,
)


def references_june_four(row):
    return any(JUNE_FOUR_REFERENCE.search(normalize('NFKC', str(row.get(field) or '')))
               for field in ('title', 'body', 'translated_title', 'translated_body'))


def _save_atomic(path, rows, fieldnames):
    """Keep the original header/order and invalid historical rows intact."""
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(mode='w', newline='', encoding='utf-8', dir=path.parent, delete=False) as handle:
            temporary = Path(handle.name)
            writer = csv.DictWriter(handle, fieldnames=fieldnames)
            writer.writeheader()
            writer.writerows(rows)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary, path)
    finally:
        if temporary and temporary.exists():
            temporary.unlink()


def fetch_news_by_category(file_path, media_list, *, limit_per_source=None, write_log=True):
    path = Path(file_path)
    if path.exists():
        original_bytes = path.read_bytes()
        with io.StringIO(original_bytes.decode('utf-8-sig'), newline='') as handle:
            reader = csv.DictReader(handle)
            raw_existing = list(reader)
            fieldnames = reader.fieldnames or FIELDS
        existing_news = sorted((row for row in raw_existing if is_valid_publish_time(row)), key=lambda row: row['publish_time'], reverse=True)
    else:
        original_bytes = None
        path.parent.mkdir(parents=True, exist_ok=True)
        raw_existing, existing_news, fieldnames = [], [], FIELDS
    if not set(FIELDS).issubset(fieldnames):
        raise ValueError('新闻文件缺少必要列，采集未写入。')
    existing = {
        'existing_ids': [row.get('newsID', '') for row in existing_news],
        'existing_titles': [row.get('title', '') for row in existing_news][:1000],
        'existing_bodies': [row.get('body', '') for row in existing_news][:1000],
        'existing_urls': [row.get('url', '') for row in existing_news],
    }
    new_news, failures, sources = [], [], []
    with defer_translations() as requested:
        for name in media_list:
            print(f'开始采集 {name}', flush=True)
            try:
                module = importlib.import_module(f'loaders.{name}')
                rows = getattr(module, name)(**existing)
                if not isinstance(rows, list):
                    raise ValueError('采集器返回格式无效')
                rows = [row for row in rows if not references_june_four(row)]
                if limit_per_source is not None:
                    rows = rows[:limit_per_source]
                new_news.extend(rows)
                sources.append({'source': name, 'ok': True, 'newCount': len(rows)})
                print(f'{name} 完成，新增 {len(rows)} 条', flush=True)
            except Exception as exc:
                detail = str(exc)
                failures.append((name, detail))
                sources.append({'source': name, 'ok': False, 'error': detail})
                print(f'{name} 采集失败：{detail}', flush=True)
    filtered = filter_news_duplicates(new_news, ['newsID', 'url', 'title'], similarity_threshold=0.7) if new_news else []
    print(f'去重：{len(new_news)} → {len(filtered)} 条', flush=True)

    # Failed translations are retained as original news and repaired on later runs,
    # even if the source now filters them out as already collected.
    pending = pending_translation_pairs()
    retry_indices = [index for index, row in enumerate(raw_existing)
                     if (str(row.get('title') or '').strip(), str(row.get('body') or '').strip()) in pending]
    retry_rows = [raw_existing[index] for index in retry_indices]
    translated, translation = translate_news_batch(retry_rows + filtered, requested | pending, acknowledge=False)
    for index, row in zip(retry_indices, translated[:len(retry_rows)]):
        raw_existing[index] = row
    fresh = [row for row in translated[len(retry_rows):] if not references_june_four(row)]
    if fresh or retry_rows:
        try:
            with file_lock(path):
                current_bytes = path.read_bytes() if path.exists() else None
                if current_bytes != original_bytes:
                    raise RuntimeError('新闻文件在采集期间已被更新，未覆盖现有数据。')
                _save_atomic(path, raw_existing + fresh, fieldnames)
        except Exception:
            draft_dir = Path(os.getenv('NEWSSPY_DATA_ROOT') or Path(__file__).resolve().parent / 'webapp' / '.runtime') / 'crawler-conflicts'
            draft_dir.mkdir(parents=True, exist_ok=True)
            draft = draft_dir / f'{path.stem}-{time.time_ns()}.json'
            draft.write_text(json.dumps({'target': str(path), 'new': fresh, 'retries': translated[:len(retry_rows)]}, ensure_ascii=False, indent=2), encoding='utf-8')
            print(f'未写入新闻已保留草稿：{draft}', flush=True)
            raise
    if translated:
        acknowledge_translations(translated)
    if translation['failed']:
        failures.append(('DeepSeek翻译', f"{translation['failed']} 条保留原文，下次采集重试：" + '; '.join(translation['errors'])))
    if translation['attempted']:
        print(f"DeepSeek 翻译：成功 {translation['succeeded']} 条（缓存 {translation['cached']}），待重试 {translation['failed']} 条", flush=True)
    print(f'已保存新增 {len(fresh)} 条新闻', flush=True)
    if write_log:
        timestamp = datetime.now(pytz.timezone('Asia/Shanghai')).strftime('%Y-%m-%d %H:%M')
        log_crawler_summary(timestamp, str(file_path), len(fresh), failures)
    return {'newCount': len(fresh), 'sources': sources, 'failures': failures,
            'translation': translation, 'retriedTranslations': len(retry_rows)}


SOURCES = ['bbc', 'bloomberg', 'cna', 'hk01', 'Reuters', 'scmp', 'udn', 'zaobao', 'wp', 'ap', 'CNN',
           'caixin', 'cls_headlines', 'cls_telegraph', 'jiemian', 'tonghuashun', 'wallstreetcn_global',
           'cna_tw', 'udn_tw', 'yahoo_tw', 'udn_china', 'hk01_china', 'cna_china', 'cna_latest', 'nyt_cn',
           *google_news.SOURCES, *ai_digest.SOURCES, *scmp.SECTION_FEEDS, *xinhua.FEEDS]


def fetch_source(source, **existing):
    if source in google_news.SOURCES:
        return google_news.collect_source(source, **existing)
    if source in xinhua.FEEDS:
        return xinhua.collect_source(source, **existing)
    if source in scmp.SECTION_FEEDS:
        return scmp.collect_rss(*scmp.SECTION_FEEDS[source], **existing, limit=50)
    if source in ai_digest.SOURCES:
        return ai_digest.collect_source(source, **existing)
    return getattr(importlib.import_module('loaders.' + source), source)(**existing)


def indexed_headline(row):
    title = normalize('NFKC', row['title']).casefold().replace('’', "'").replace('‘', "'")
    return row['media'], ' '.join(title.split())


def collect_news(sources=None, *, limit_per_source=None, write_log=True, progress=None):
    """Every source feeds the same pool; only DeepSeek assigns section membership."""
    from utils.news_pool import (database, database_path, file_lock, ingest, now,
                                 valid_row, canonical_url, source_alias)
    from utils.classification import classify_pending
    from utils import news_pool
    (getattr(news_pool, 'initialize', None) or news_pool.migrate)()
    with database() as connection:
        existing_rows = [dict(row) for row in connection.execute('SELECT * FROM news ORDER BY publish_time DESC')]
        aliases = {row['alias'] for row in connection.execute("SELECT alias FROM news_aliases WHERE alias LIKE 'source:%'")}
    urls = {canonical_url(row['url']) for row in existing_rows}
    # Index links differ from publisher URLs, so also match the same outlet's
    # exact headline near the original publication time.
    headlines = {}
    for row in existing_rows:
        if row['media'] in google_news.PUBLISHERS and valid_row(row):
            headlines.setdefault(indexed_headline(row), []).append(
                (datetime.fromisoformat(row['publish_time']), row['url'].startswith('https://news.google.com/')))
    # IDs are publisher-scoped in the pool. Do not let one publisher's numeric ID
    # or a similar headline suppress another publisher's independent report.
    existing = {'existing_ids': [], 'existing_titles': [], 'existing_bodies': [],
                'existing_urls': [row['url'] for row in existing_rows]}
    fresh, fresh_reports, reports, failures = [], [], [], []
    duplicates = invalid = filtered = 0
    selected_sources = list(sources if sources is not None else SOURCES)
    with defer_translations() as requested:
        for source in selected_sources:
            if progress:
                progress('collecting', done=len(reports), total=len(selected_sources), failed=len(failures), source=source)
            print(f'开始采集 {source}', flush=True)
            try:
                rows = fetch_source(source, **existing)
                if not isinstance(rows, list):
                    raise ValueError('采集器返回格式无效')
                report = {'source': source, 'ok': True, 'newCount': 0}
                for row in rows:
                    if not valid_row(row):
                        invalid += 1
                        continue
                    if references_june_four(row):
                        filtered += 1
                        continue
                    url, alias = canonical_url(row['url']), source_alias(row)
                    if url in urls or (row['newsID'] and alias in aliases):
                        duplicates += 1
                        continue
                    if row['media'] in google_news.PUBLISHERS:
                        key = indexed_headline(row)
                        published = datetime.fromisoformat(row['publish_time'])
                        indexed = url.startswith('https://news.google.com/')
                        if any((indexed or previous_indexed) and abs(published - previous_time) <= timedelta(hours=36)
                               for previous_time, previous_indexed in headlines.get(key, ())):
                            duplicates += 1
                            continue
                    if limit_per_source is not None and report['newCount'] >= limit_per_source:
                        break
                    fresh.append(row)
                    fresh_reports.append(report)
                    urls.add(url)
                    aliases.add(alias)
                    if row['media'] in google_news.PUBLISHERS:
                        headlines.setdefault(key, []).append((published, indexed))
                    report['newCount'] += 1
                reports.append(report)
                print(f"{source} 完成，候选 {report['newCount']} 条", flush=True)
            except Exception as exc:
                failures.append((source, str(exc)))
                reports.append({'source': source, 'ok': False, 'error': str(exc)})
                print(f'{source} 采集失败：{exc}', flush=True)
    if progress:
        progress('collecting', done=len(reports), total=len(selected_sources), failed=len(failures))
    pending = pending_translation_pairs()
    retries = [row for row in existing_rows if (row['title'].strip(), row['body'].strip()) in pending]
    translated, translation = translate_news_batch(retries + fresh, requested | pending, acknowledge=False, progress=progress)
    translated_fresh = translated[len(retries):]
    accepted = []
    for row, report in zip(translated_fresh, fresh_reports):
        if references_june_four(row):
            filtered += 1
            report['newCount'] -= 1
        else:
            accepted.append(row)
    result = ingest(accepted)
    saved_retries = []
    with file_lock(database_path()), database() as connection, connection:
        for old, updated in zip(retries, translated[:len(retries)]):
            cursor = connection.execute("UPDATE news SET translated_title=?,translated_body=?,updated_at=?,classification_status=CASE WHEN classification_status='manual' THEN 'manual' ELSE 'pending' END,revision=revision+1 WHERE uid=? AND revision=?",
                                        (updated['translated_title'], updated['translated_body'], now(), old['uid'], old['revision']))
            if cursor.rowcount:
                saved_retries.append(updated)
    acknowledge_translations([*saved_retries, *translated_fresh])
    classification = classify_pending(progress=progress)
    if translation['failed']:
        failures.append(('DeepSeek翻译', f"{translation['failed']} 条待重试"))
    if classification['failed']:
        failures.append(('DeepSeek分类', f"{classification['failed']} 条待重试"))
    print(f"统一新闻池：新增 {result['newCount']} 条，去重 {duplicates} 条，无效 {invalid} 条，过滤 {filtered} 条", flush=True)
    timestamp = None
    if write_log:
        timestamp = datetime.now(pytz.timezone('Asia/Shanghai')).strftime('%Y-%m-%d %H:%M')
        log_crawler_summary(timestamp, './newslist/news.sqlite', result['newCount'], failures)
    return {**result, 'logTime': timestamp, 'duplicates': duplicates, 'invalid': invalid, 'filtered': filtered, 'sources': reports,
            'failures': failures, 'translation': translation, 'classification': classification}

if __name__ == '__main__':
    collect_news()
