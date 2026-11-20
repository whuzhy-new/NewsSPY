"""Local digest collection contracts, without network or API credentials."""
from datetime import datetime, timedelta, timezone
import unittest
from unittest.mock import patch

import main
from loaders import ai_digest as digest
from utils.translate_utils import defer_translations


class DigestTests(unittest.TestCase):
    def setUp(self):
        self.now = datetime.now(digest.BEIJING).replace(second=0, microsecond=0)
        self.source = 'kr36_news'

    def article(self, id='1', **updates):
        return {
            'newsID': id, 'title': '新产品正式发布', 'body': '<p>公开摘要</p>',
            'url': f'https://36kr.com/p/{id}', 'news_img': '',
            'publish_time': self.now.astimezone(timezone.utc).isoformat(), **updates,
        }

    def fetch(self, rows):
        return patch.dict(digest.SOURCES, {self.source: ('36氪', lambda: rows)})

    def test_all_public_sources_are_registered_without_csv_or_x(self):
        self.assertEqual(len(digest.SOURCES), 14)
        self.assertTrue(set(digest.SOURCES).issubset(main.SOURCES))
        self.assertNotIn('ai_digest', main.SOURCES)
        self.assertNotIn('x_tweets', main.SOURCES)

    def test_live_dispatch_preserves_id_original_fields_and_publication_time(self):
        with self.fetch([self.article(url='https://36kr.com/p/1?utm_source=feed',
                                      news_img={'uri': 'https://img.example.com/1.jpg'})]):
            rows = main.fetch_source(self.source)
        self.assertEqual(rows[0]['newsID'], 'aidigest:kr36_news|1')
        self.assertEqual(rows[0]['media'], '36氪')
        self.assertEqual(rows[0]['url'], 'https://36kr.com/p/1')
        self.assertEqual(rows[0]['body'], '公开摘要')
        self.assertEqual(rows[0]['news_img'], 'https://img.example.com/1.jpg')
        self.assertEqual(rows[0]['publish_time'], self.now.strftime('%Y-%m-%d %H:%M'))

    def test_invalid_and_stale_timestamps_are_skipped(self):
        candidates = [
            self.article(), self.article('old', publish_time=(self.now - timedelta(days=8)).isoformat()),
            self.article('future', publish_time=(self.now + timedelta(hours=1)).isoformat()),
            self.article('missing', publish_time=''), self.article('date-only', publish_time='2026-11-13'),
            self.article('unsafe', url='javascript:alert(1)'),
        ]
        with self.fetch(candidates):
            rows = main.fetch_source(self.source)
        self.assertEqual([row['newsID'] for row in rows], ['aidigest:kr36_news|1'])

    def test_dedupe_precedes_deferred_translation_and_preserves_distinct_urls(self):
        title = 'A company releases a tool'
        rows = [self.article('duplicate', title='Duplicate headline'), self.article('2', title=title),
                self.article('3', title=title, body='不同的摘要')]
        with self.fetch(rows), defer_translations() as pending:
            result = main.fetch_source(self.source, existing_urls=['https://36kr.com/p/duplicate?utm_source=feed'])
        self.assertEqual(len(result), 2)
        self.assertEqual(pending, {(title, '公开摘要'), (title, '不同的摘要')})

    def test_failed_source_is_distinct_from_no_new_records(self):
        with self.fetch([self.article(publish_time='')]):
            with self.assertRaisesRegex(ValueError, '未返回具有有效'):
                main.fetch_source(self.source)
        with self.fetch([self.article()]):
            self.assertEqual(main.fetch_source(self.source, existing_ids=['aidigest:kr36_news|1']), [])
