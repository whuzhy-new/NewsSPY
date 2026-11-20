"""Collector integration against temporary news files and a mocked DeepSeek API."""

import csv
import importlib
import json
import os
from pathlib import Path
import sys
import tempfile
import types
import unittest
from unittest.mock import Mock, patch

with patch.dict(os.environ, {'DEEPSEEK_API_KEY': 'test-placeholder'}):
    import main
    from utils import translate_utils as translation


def response(title='中文标题', body='中文摘要', finish='stop'):
    return Mock(json=Mock(return_value={'choices': [{
        'finish_reason': finish,
        'message': {'content': json.dumps({'translations': [{'id': '0', 'title': title, 'body': body}]}, ensure_ascii=False)},
    }]}))


class CrawlerPipelineTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory(prefix='newsspy-pipeline-test-')
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.path = self.root / 'news.csv'
        for context in (
            patch.dict(os.environ, {
                'DEEPSEEK_API_KEY': 'test-placeholder', 'NEWSSPY_DATA_ROOT': str(self.root),
                'DEEPSEEK_TRANSLATION_MODEL': 'pipeline-test-model',
            }),
            patch.object(translation, 'ROOT', self.root),
            patch('requests.sessions.Session.request', side_effect=AssertionError('Real network is forbidden')),
        ):
            context.start()
            self.addCleanup(context.stop)
        for name, target in (
            ('request', 'utils.translate_utils.post'),
            ('webhook', 'utils.logging_utils.send_webhook'),
            ('log', 'main.log_crawler_summary'),
        ):
            context = patch(target)
            setattr(self, name, context.start())
            self.addCleanup(context.stop)
        self.request.side_effect = AssertionError('Unexpected translation request')

    def record(self, **changes):
        return {
            'newsID': 'fixture-1', 'title': 'Original headline', 'translated_title': 'Original headline',
            'media': 'Fixture', 'publish_time': '2026-11-07 23:00',
            'body': 'Original summary', 'translated_body': 'Original summary',
            'news_img': '', 'url': 'https://example.com/news/fixture-1', **changes,
        }

    def write_rows(self, rows, fields=None):
        with self.path.open('w', encoding='utf-8-sig', newline='') as handle:
            writer = csv.DictWriter(handle, fieldnames=fields or main.FIELDS)
            writer.writeheader()
            writer.writerows(rows)

    def read_rows(self):
        with self.path.open(encoding='utf-8-sig', newline='') as handle:
            reader = csv.DictReader(handle)
            return reader.fieldnames, list(reader)

    def install_source(self, name, fetcher):
        context = patch.dict(sys.modules, {'loaders.' + name: types.SimpleNamespace(**{name: fetcher})})
        context.start()
        self.addCleanup(context.stop)

    def translated_source(self, **existing):
        if 'fixture-1' in existing.get('existing_ids', []):
            return []
        text = translation.tencent_translate('Original headline', 'Original summary')
        title, body = text.split('|', 1)
        return [self.record(translated_title=title, translated_body=body)]

    def allow_translation(self, **kwargs):
        self.request.side_effect = None
        self.request.return_value = response(**kwargs)

    def test_cross_source_duplicates_translate_once_after_collection(self):
        self.install_source('fixture_a', self.translated_source)
        self.install_source('fixture_b', self.translated_source)
        self.allow_translation()
        result = main.fetch_news_by_category(self.path, ['fixture_a', 'fixture_b'], write_log=False)
        self.assertEqual(result['newCount'], 1)
        self.assertEqual(result['translation']['attempted'], 1)
        self.request.assert_called_once()
        payload = self.request.call_args.kwargs['json']
        self.assertEqual(len(json.loads(payload['messages'][1]['content'])['items']), 1)
        _, rows = self.read_rows()
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]['translated_title'], '中文标题')
        self.webhook.assert_not_called()
        self.log.assert_not_called()

    def test_source_limit_drops_extra_translation_requests_before_api_call(self):
        def source(**_):
            first = self.translated_source()[0]
            translation.tencent_translate('Another headline', 'Another summary')
            return [first, self.record(newsID='fixture-2', title='Another headline', body='Another summary',
                                       url='https://example.com/news/fixture-2')]
        self.install_source('limited_fixture', source)
        self.allow_translation()
        result = main.fetch_news_by_category(self.path, ['limited_fixture'], limit_per_source=1, write_log=False)
        self.assertEqual(result['newCount'], 1)
        self.assertEqual(result['translation']['attempted'], 1)
        items = json.loads(self.request.call_args.kwargs['json']['messages'][1]['content'])['items']
        self.assertEqual([item['title'] for item in items], ['Original headline'])

    def test_pending_original_is_repaired_on_a_later_run_without_new_news(self):
        self.install_source('retry_fixture', self.translated_source)
        self.allow_translation(finish='length')
        first = main.fetch_news_by_category(self.path, ['retry_fixture'], write_log=False)
        self.assertEqual((first['newCount'], first['translation']['failed']), (1, 1))
        _, rows = self.read_rows()
        self.assertEqual(rows[0]['translated_title'], rows[0]['title'])
        self.assertEqual(rows[0]['translated_body'], rows[0]['body'])
        self.assertTrue(any(name == 'DeepSeek翻译' for name, _ in first['failures']))
        self.assertEqual(translation.pending_translation_pairs(), {('Original headline', 'Original summary')})
        self.allow_translation()
        second = main.fetch_news_by_category(self.path, ['retry_fixture'], write_log=False)
        self.assertEqual((second['newCount'], second['retriedTranslations']), (0, 1))
        self.assertEqual(second['sources'][0]['newCount'], 0)
        _, rows = self.read_rows()
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]['translated_title'], '中文标题')
        self.assertEqual(translation.pending_translation_pairs(), set())
        self.assertEqual(self.request.call_count, 2)
        self.webhook.assert_not_called()

    def test_atomic_append_preserves_reordered_header_extra_fields_and_invalid_history(self):
        fields = ['editor_note'] + list(reversed(main.FIELDS))
        historical = self.record(newsID='old-1', title='历史有效记录', body='历史摘要',
                                 url='https://example.com/old-1', editor_note='保留备注,逗号\n换行')
        invalid = self.record(newsID='broken-1', title='历史无效时间记录', publish_time='invalid historical value',
                              url='https://example.com/broken-1', editor_note='不要清理这条历史行')
        self.write_rows([historical, invalid], fields)
        self.install_source('append_fixture', self.translated_source)
        self.allow_translation()
        result = main.fetch_news_by_category(self.path, ['append_fixture'], write_log=False)
        actual_fields, actual_rows = self.read_rows()
        self.assertEqual(result['newCount'], 1)
        self.assertEqual(actual_fields, fields)
        self.assertEqual(actual_rows[:2], [historical, invalid])
        self.assertEqual(actual_rows[2]['editor_note'], '')
        self.assertEqual(actual_rows[2]['translated_body'], '中文摘要')
        self.assertEqual({p.name for p in self.root.iterdir()}, {'news.csv', 'translation-cache.sqlite'})

    def test_failed_atomic_replace_keeps_original_bytes_and_cleans_temporary_file(self):
        self.write_rows([self.record(title='历史记录')])
        original = self.path.read_bytes()
        with patch.object(main.os, 'replace', side_effect=OSError('fixture disk failure')):
            with self.assertRaisesRegex(OSError, 'fixture disk failure'):
                main._save_atomic(self.path, [self.record(title='新记录')], main.FIELDS)
        self.assertEqual(self.path.read_bytes(), original)
        self.assertEqual([p.name for p in self.root.iterdir()], ['news.csv'])

    def test_pending_retry_is_acknowledged_only_after_csv_save_and_cache_repairs_it_later(self):
        self.install_source('retry_save_fixture', self.translated_source)
        self.allow_translation(finish='length')
        main.fetch_news_by_category(self.path, ['retry_save_fixture'], write_log=False)
        original = self.path.read_bytes()
        self.assertEqual(translation.pending_translation_pairs(), {('Original headline', 'Original summary')})

        self.allow_translation()
        with patch.object(main, '_save_atomic', side_effect=OSError('fixture CSV save failure')):
            with self.assertRaisesRegex(OSError, 'fixture CSV save failure'):
                main.fetch_news_by_category(self.path, ['retry_save_fixture'], write_log=False)
        self.assertEqual(self.path.read_bytes(), original)
        self.assertEqual(translation.pending_translation_pairs(), {('Original headline', 'Original summary')})
        self.assertEqual(self.request.call_count, 2)

        # The valid translation remains cached even though its CSV commit failed.
        self.request.side_effect = AssertionError('A cached retry must not call DeepSeek')
        result = main.fetch_news_by_category(self.path, ['retry_save_fixture'], write_log=False)
        self.assertEqual((result['newCount'], result['retriedTranslations']), (0, 1))
        self.assertEqual(result['translation']['cached'], 1)
        _, rows = self.read_rows()
        self.assertEqual(rows[0]['translated_title'], '中文标题')
        self.assertEqual(translation.pending_translation_pairs(), set())
        self.assertEqual(self.request.call_count, 2)
        self.webhook.assert_not_called()

    def test_concurrent_csv_edit_is_preserved_and_uncommitted_news_are_recoverable(self):
        historical = self.record(newsID='history-1', title='已有历史新闻', body='已有摘要',
                                 url='https://example.com/news/history-1')
        externally_added = self.record(newsID='external-1', title='采集中其他操作新增的新闻', body='外部新增摘要',
                                       url='https://example.com/news/external-1')
        queued = self.record(newsID='queued-1', title='这次采集待保存的中文新闻', body='采集产生的新摘要',
                             url='https://example.com/news/queued-1',
                             translated_title='这次采集待保存的中文新闻', translated_body='采集产生的新摘要')
        self.write_rows([historical])
        edited_bytes = []

        def source(**_):
            self.write_rows([historical, externally_added])
            edited_bytes.append(self.path.read_bytes())
            return [queued]

        self.install_source('conflict_fixture', source)
        with self.assertRaises(RuntimeError):
            main.fetch_news_by_category(self.path, ['conflict_fixture'], write_log=False)
        self.assertEqual(self.path.read_bytes(), edited_bytes[0])
        _, rows = self.read_rows()
        self.assertEqual(rows, [historical, externally_added])
        draft_files = [file for file in self.root.rglob('*')
                       if file.is_file() and file != self.path and file.suffix != '.sqlite'
                       and b'queued-1' in file.read_bytes()]
        self.assertTrue(draft_files, 'Conflicting collected news must remain in a recoverable draft')
        self.assertFalse(Path(str(self.path) + '.lock').exists(), 'Collector lock must be released on conflict')
        self.request.assert_not_called()
        self.webhook.assert_not_called()

    def test_no_news_and_no_pending_leaves_csv_byte_identical(self):
        self.write_rows([self.record()])
        original = self.path.read_bytes()
        self.install_source('empty_fixture', lambda **_: [])
        result = main.fetch_news_by_category(self.path, ['empty_fixture'], write_log=False)
        self.assertEqual((result['newCount'], result['retriedTranslations']), (0, 0))
        self.assertEqual(self.path.read_bytes(), original)
        self.request.assert_not_called()
        self.webhook.assert_not_called()

    def test_source_failure_is_reported_and_does_not_hide_other_news(self):
        def broken(**_):
            raise RuntimeError('fixture source changed its schema')
        self.install_source('broken_fixture', broken)
        self.install_source('native_fixture', lambda **_: [self.record(title='中文原生新闻', body='中文原生摘要',
                                                                      translated_title='中文原生新闻', translated_body='中文原生摘要')])
        result = main.fetch_news_by_category(self.path, ['broken_fixture', 'native_fixture'], write_log=False)
        self.assertEqual(result['newCount'], 1)
        self.assertEqual([source['ok'] for source in result['sources']], [False, True])
        self.assertEqual(result['failures'], [('broken_fixture', 'fixture source changed its schema')])
        self.request.assert_not_called()
        self.webhook.assert_not_called()

    def test_invalid_header_is_rejected_without_rewriting_file(self):
        self.path.write_text('title,publish_time\nlegacy,bad-date\n', encoding='utf-8')
        original = self.path.read_bytes()
        with self.assertRaisesRegex(ValueError, '缺少必要列'):
            main.fetch_news_by_category(self.path, [], write_log=False)
        self.assertEqual(self.path.read_bytes(), original)
        self.request.assert_not_called()

    def test_importing_main_neither_collects_nor_sends_notifications(self):
        with patch.object(main, 'fetch_news_by_category', side_effect=AssertionError('Import started collection')):
            importlib.reload(main)
        self.assertFalse(self.path.exists())
        self.request.assert_not_called()
        self.webhook.assert_not_called()


if __name__ == '__main__':
    unittest.main()
