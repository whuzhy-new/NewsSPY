"""Unified SQLite storage and AI membership without real network requests."""
import json
import os
from pathlib import Path
import sys
import tempfile
import types
import unittest
from unittest.mock import Mock, patch

from utils import news_pool as pool
from utils import classification


def row(identifier='one', **changes):
    return dict(newsID=identifier, title='中国人工智能企业融资', translated_title='中国人工智能企业融资',
                media='测试媒体', publish_time='2026-11-08 12:00', body='企业发布新的融资与模型计划。',
                translated_body='企业发布新的融资与模型计划。', news_img='', url='https://example.com/' + identifier, **changes)


def reply(items, finish='stop'):
    return Mock(json=Mock(return_value={'choices': [{'finish_reason': finish, 'message': {
        'content': json.dumps({'classifications': items})}}]}))


class PoolTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        for context in [patch.dict(os.environ, {'NEWSSPY_DATA_ROOT': str(self.root), 'DEEPSEEK_API_KEY': 'test-pool-key'}),
                        patch('requests.sessions.Session.request', side_effect=AssertionError('Real network is forbidden'))]:
            context.start()
            self.addCleanup(context.stop)

    def previously_labeled(self, category, rows):
        pool.ingest(rows)
        with pool.database() as db, db:
            db.execute('INSERT INTO news_categories SELECT uid, ? FROM news', (category,))

    def news(self):
        with pool.database() as db:
            return [dict(record) for record in db.execute('SELECT * FROM news ORDER BY uid')]

    def categories(self):
        with pool.database() as db:
            return [record[0] for record in db.execute('SELECT category FROM news_categories ORDER BY category')]

    def test_initializing_an_empty_pool_ignores_files_left_by_old_versions(self):
        obsolete_file = pool.database_path().with_name('newslist_global.csv')
        obsolete_file.parent.mkdir()
        obsolete_file.write_text('old file with an incompatible header')
        self.assertEqual(pool.initialize()['total'], 0)
        self.assertEqual(pool.ingest([row()])['newCount'], 1)
        self.assertEqual(pool.initialize()['total'], 1)
        self.assertEqual(obsolete_file.read_text(), 'old file with an incompatible header')

    def test_publisher_id_is_scoped_and_similar_headlines_are_independent_reports(self):
        result = pool.ingest([row(), {**row(), 'url': 'https://other.com/one', 'media': '其他媒体'},
                              {**row(), 'url': 'https://example.com/changed-url'}])
        self.assertEqual((result['newCount'], result['duplicates']), (2, 1))
        self.assertEqual(self.categories(), [])
        self.assertTrue(all(record['classification_status'] == 'pending' for record in self.news()))

    def test_existing_category_schema_upgrades_without_losing_memberships(self):
        with pool.database() as db:
            schema = (pool.ROOT / 'webapp/shared/news-schema.sql').read_text()
            db.executescript(schema.replace("'china',", ''))
            with db:
                uid, _ = pool.add_news(db, row())
                db.execute("INSERT INTO news_categories VALUES (?,'finance')", (uid,))
                db.execute("INSERT INTO news_aliases VALUES ('legacy:finance:one',?)", (uid,))
        pool.initialize()
        with pool.database() as db, db:
            db.execute("INSERT INTO news_categories VALUES (?,'china')", (uid,))
            self.assertEqual(db.execute('PRAGMA foreign_key_check').fetchall(), [])
            self.assertEqual(db.execute("SELECT uid FROM news_aliases WHERE alias='legacy:finance:one'").fetchone()[0], uid)
        self.assertEqual(self.categories(), ['china', 'finance'])
        self.assertEqual(pool.initialize()['total'], 1)
        self.assertEqual(self.categories(), ['china', 'finance'])

    def test_invalid_news_are_not_inserted_with_fake_dates(self):
        result = pool.ingest([{**row(), 'publish_time': '2026-02-30 01:00'}, {**row('two'), 'url': 'javascript:alert(1)'}])
        self.assertEqual((result['newCount'], result['invalid']), (0, 2))

    def test_canonical_url_handles_tracking_unicode_and_default_ports(self):
        self.assertEqual(pool.canonical_url('https://EXAMPLE.com:443/新闻/?utm_source=x&b=~&a=1#top'),
                         'https://example.com:443/新闻?a=1&b=~')
        self.assertEqual(pool.canonical_url('https://example.com/item?b=2&a=1'), 'https://example.com/item?a=1&b=2')

    def test_classification_multi_label_and_empty_labels_do_not_duplicate_storage(self):
        pool.ingest([row(), row('two')])
        with patch.object(classification, 'post', return_value=reply([
                {'id': '0', 'categories': ['china', 'finance', 'ai']}, {'id': '1', 'categories': []}])) as request:
            result = classification.classify_pending(workers=1)
        self.assertEqual((result['succeeded'], result['failed']), (2, 0))
        self.assertEqual(self.categories(), ['ai', 'china', 'finance'])
        self.assertEqual(len(self.news()), 2)
        payload = request.call_args.kwargs['json']
        self.assertEqual(payload['thinking'], {'type': 'disabled'})
        self.assertEqual(payload['reasoning_effort'], 'none')
        material = json.loads(payload['messages'][1]['content'])['news']
        self.assertEqual(set(material[0]), {'id', 'title', 'summary'})
        self.assertNotIn('media', str(material))
        with patch.object(classification, 'post', side_effect=AssertionError('Already classified')):
            self.assertEqual(classification.classify_pending()['attempted'], 0)

    def test_invalid_ai_batch_is_atomic_pending_and_retryable_even_without_new_collection(self):
        self.previously_labeled('finance', [row()])
        for items in [[], [{'id':'unknown','categories':['ai']}], [{'id':'0','categories':['made-up']}],
                      [{'id':'0','categories':['ai','ai']}], [{'id':'0','categories':'ai'}]]:
            with self.subTest(items=items), patch.object(classification, 'post', return_value=reply(items)):
                result = classification.classify_pending(workers=1)
                self.assertEqual((result['succeeded'],result['failed']), (0,1))
                self.assertEqual(self.categories(), ['finance'])
                self.assertEqual(self.news()[0]['classification_status'], 'pending')
        with patch.object(classification, 'post', return_value=reply([{'id':'0','categories':['ai']}])):
            self.assertEqual(classification.classify_pending()['succeeded'], 1)
        self.assertEqual(self.categories(), ['ai'])

    def test_partial_or_truncated_results_never_replace_previous_memberships(self):
        self.previously_labeled('finance', [row(), row('two')])
        for response in [reply([{'id':'0','categories':['ai']}]), reply([{'id':'0','categories':['ai']}, {'id':'0','categories':[]}]),
                         reply([{'id':'0','categories':['ai']}, {'id':'1','categories':[]}], finish='length')]:
            with patch.object(classification,'post',return_value=response):
                self.assertEqual(classification.classify_pending(workers=1)['failed'], 2)
        self.assertEqual(self.categories(), ['finance', 'finance'])

    def test_manual_change_while_request_is_running_wins_over_stale_model_result(self):
        pool.ingest([row()])
        def editing(*args, **kwargs):
            with pool.database() as db, db:
                db.execute("UPDATE news SET classification_status='manual',revision=revision+1")
                db.execute("INSERT INTO news_categories SELECT uid,'taiwan' FROM news")
            return reply([{'id':'0','categories':['ai']}])
        with patch.object(classification,'post',side_effect=editing):
            result = classification.classify_pending(workers=1)
        self.assertEqual((result['succeeded'],result['stale']), (0,1))
        self.assertEqual(self.categories(), ['taiwan'])

    def test_failed_ingest_rolls_back_and_can_be_retried(self):
        add_news = pool.add_news

        def fail_on_second_row(db, article):
            if article['newsID'] == 'two':
                raise RuntimeError('fixture write failure')
            return add_news(db, article)

        articles = [row(), row('two')]
        with patch.object(pool, 'add_news', side_effect=fail_on_second_row):
            with self.assertRaisesRegex(RuntimeError,'fixture write failure'):
                pool.ingest(articles)
        self.assertEqual(self.news(), [])
        self.assertEqual(pool.ingest(articles)['newCount'], 2)

    def test_collection_sources_share_pool_and_classification_can_move_across_original_boundaries(self):
        import main
        source = types.SimpleNamespace(fixture=lambda **kwargs: [row(), row()])
        with patch.dict(sys.modules, {'loaders.fixture': source}), patch.object(classification,'post',return_value=reply([{'id':'0','categories':['finance','ai']}])):
            result = main.collect_news(['fixture'], write_log=False)
        self.assertEqual((result['newCount'],result['duplicates'],result['classification']['succeeded']), (1,1,1))
        self.assertEqual(self.categories(), ['ai','finance'])

    def test_collection_blocks_explicit_event_mentions_before_ingest(self):
        import main
        candidates = [
            {**row('event'), 'title': '回顾八九學運', 'translated_title': '回顾八九学运'},
            {**row('unrelated'), 'title': '外国法院审理屠杀案，受害者家属出庭', 'translated_title': ''},
            {**row('background'), 'title': '旅美人士获判缓刑', 'translated_title': '',
             'body': '报道提到当事人曾参与六四民运。'},
            {**row('translation'), 'title': 'An interview with a historian', 'translated_title': ''},
        ]

        def translate(rows, *args, **kwargs):
            self.assertEqual([item['newsID'] for item in rows], ['unrelated', 'translation'])
            return [rows[0], {**rows[1], 'translated_body': '访谈回顾了六四事件。'}], {'failed': 0}

        with patch.object(main, 'fetch_source', return_value=candidates), patch.object(
                main, 'translate_news_batch', side_effect=translate), patch.object(
                classification, 'request_classifications',
                side_effect=lambda rows: ({item['uid']: ['global'] for item in rows}, 'fixture')):
            result = main.collect_news(['fixture'], write_log=False)
        self.assertEqual((result['newCount'], result['filtered'], result['classification']['succeeded']), (1, 3, 1))
        self.assertEqual(result['sources'][0]['newCount'], 1)
        self.assertEqual({item['newsID'] for item in self.news()}, {'unrelated'})


    def test_index_supplements_deduplicate_by_outlet_and_headline(self):
        import main
        direct = {**row('cnn'), 'title': 'A new policy', 'media': 'CNN',
                  'url': 'https://www.cnn.com/news/policy'}
        indexed = {**direct, 'newsID': 'google-cnn', 'publish_time': '2026-11-08 12:15',
                   'url': 'https://news.google.com/rss/articles/cnn'}
        independent = {**indexed, 'newsID': 'google-afp', 'media': 'AFP',
                       'url': 'https://news.google.com/rss/articles/afp'}
        pool.ingest([direct])
        with patch.object(main, 'fetch_source', return_value=[indexed, independent]), patch.object(
                classification, 'request_classifications',
                side_effect=lambda rows: ({item['uid']: ['global'] for item in rows}, 'fixture')):
            result = main.collect_news(['fixture'], write_log=False)
        self.assertEqual((result['newCount'], result['duplicates']), (1, 1))
        self.assertEqual({item['newsID'] for item in self.news()}, {'cnn', 'google-afp'})


if __name__ == '__main__':
    unittest.main()
