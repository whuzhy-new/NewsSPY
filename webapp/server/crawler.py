"""WebApp crawler CLI: no import side effects, no webhook dispatch."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import importlib.util
import json
import os
from pathlib import Path
import sys
import time

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
REQUIRED = ['requests', 'certifi', 'bs4', 'dotenv', 'pytz', 'jieba', 'Levenshtein', 'zhconv']


def probe(main, selected=None):
    """Live source-only verification: no news writes and no paid translation."""
    from utils.translate_utils import defer_translations
    from utils.resources_utils import is_valid_publish_time
    sources = selected or main.SOURCES + ['FT', 'POLITICO', 'ai_tech']
    active = set(main.SOURCES)

    def run(name):
        started = time.monotonic()
        try:
            with defer_translations():
                rows = main.fetch_source(name)
            if not isinstance(rows, list) or (not rows and name not in main.ai_digest.SOURCES):
                raise ValueError('未返回新闻')
            for row in rows:
                if set(row) != set(main.FIELDS) or not all(isinstance(value, str) for value in row.values()):
                    raise ValueError('新闻字段不完整或类型不符')
                if not row['title'] or not row['url'].startswith('http') or not is_valid_publish_time(row):
                    raise ValueError('标题、地址或发布时间无效')
            if len({row['newsID'] for row in rows}) != len(rows) or len({row['url'] for row in rows}) != len(rows):
                raise ValueError('单源存在重复 ID / URL')
            result = {'source': name, 'active': name in active, 'ok': True, 'count': len(rows),
                      'latest': max((row['publish_time'] for row in rows), default=None),
                      'summaries': sum(bool(row['body']) for row in rows),
                      'indexedOnly': bool(rows) and all('news.google.com' in row['url'] for row in rows)}
        except Exception as exc:
            result = {'source': name, 'active': name in active, 'ok': False, 'error': str(exc)}
        result['seconds'] = round(time.monotonic() - started, 1)
        print(json.dumps(result, ensure_ascii=False), flush=True)
        return result

    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(run, sources))
    report = {'checkedAt': datetime.now(timezone.utc).isoformat(), 'translation': 'deferred; no API requests', 'sources': results}
    destination = ROOT / 'webapp' / '.runtime' / ('crawler-probe-selected.json' if selected else 'crawler-health.json')
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    print(f"验证完成：{sum(row['ok'] for row in results)}/{len(results)} 来源可用；报告 {destination}")
    return 0 if all(row['ok'] for row in results) else 1


def cli():
    parser = argparse.ArgumentParser()
    parser.add_argument('action', nargs='?', choices=['all'], default='all')
    parser.add_argument('--check', action='store_true')
    parser.add_argument('--probe', action='store_true')
    parser.add_argument('--init-db', '--migrate', action='store_true', help='只初始化或升级 SQLite 新闻库')
    parser.add_argument('--classify', action='store_true', help='只重试统一池待分类新闻')
    parser.add_argument('--classification-limit', type=int)
    parser.add_argument('--sources', nargs='+', help='按来源进行小批量采集验证，不决定栏目')
    parser.add_argument('--limit', type=int, help='每个来源最多保存的新增条数，用于小批量验证')
    parser.add_argument('--web-status', action='store_true', help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.init_db:
        from utils import news_pool
        print(json.dumps((getattr(news_pool, 'initialize', None) or news_pool.migrate)(), ensure_ascii=False))
        return 0
    missing = [name for name in REQUIRED if importlib.util.find_spec(name) is None]
    if args.check:
        if not missing:
            from utils.translate_utils import _model
        print(json.dumps({'ready': not missing, 'missing': missing, 'translationProvider': 'DeepSeek',
                          'translationConfigured': bool(os.getenv('DEEPSEEK_API_KEY')), 'translationModel': _model() if not missing else None}))
        return 0
    if missing:
        print('缺少采集依赖：' + ', '.join(missing) + '；请运行 npm run setup:crawler')
        return 1
    if args.limit is not None and args.limit < 1:
        parser.error('--limit 必须为正整数')
    from utils.news_pool import data_root, backup_database
    from utils import news_pool
    os.chdir(ROOT)
    import main
    if args.probe:
        if args.sources and any(source not in main.SOURCES + ['FT', 'POLITICO', 'ai_tech'] for source in args.sources):
            parser.error('--sources 包含未知来源')
        return probe(main, args.sources)
    if args.classification_limit is not None and args.classification_limit < 1:
        parser.error('--classification-limit 必须为正整数')
    if args.sources and any(source not in main.SOURCES for source in args.sources):
        parser.error('--sources 包含未知来源')
    (getattr(news_pool, 'initialize', None) or news_pool.migrate)()
    backup_database()
    def progress(phase, **counts):
        print('NEWSSPY_CRAWLER_PROGRESS ' + json.dumps({'phase': phase, **counts}, ensure_ascii=False), flush=True)

    callback = progress if args.web_status else None
    if args.classify:
        from utils.classification import classify_pending
        result = classify_pending(limit=args.classification_limit, progress=callback)
        result['failures'] = result['errors']
    else:
        result = main.collect_news(args.sources, limit_per_source=args.limit, progress=callback)
    destination = data_root() / 'webapp/.runtime/crawler-last-run.json'
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(json.dumps({'completedAt': datetime.now(timezone.utc).isoformat(), 'pool': result}, ensure_ascii=False, indent=2), encoding='utf-8')
    if args.web_status:
        classification = result if args.classify else result['classification']
        print('NEWSSPY_CRAWLER_RESULT ' + json.dumps({
            'sourcesSucceeded': sum(source['ok'] for source in result.get('sources', [])),
            'sourcesFailed': sum(not source['ok'] for source in result.get('sources', [])),
            'translationFailed': result.get('translation', {}).get('failed', 0),
            'classificationFailed': classification['failed'],
            'added': result.get('newCount'), 'logTime': result.get('logTime'),
        }), flush=True)
    return 1 if result['failures'] else 0


if __name__ == '__main__':
    sys.exit(cli())
