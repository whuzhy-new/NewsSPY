"""DeepSeek translation contracts. All responses and credentials are test fixtures."""

import json
from contextlib import redirect_stdout
from io import StringIO
import os
from pathlib import Path
import tempfile
from threading import Barrier
import unittest
from unittest.mock import Mock, patch

import requests

with patch.dict(os.environ, {'DEEPSEEK_API_KEY': 'test-placeholder'}):
    from utils import translate_utils as translation


def completion(items, finish='stop'):
    response = Mock()
    response.json.return_value = {'choices': [{
        'finish_reason': finish,
        'message': {'content': json.dumps({'translations': items}, ensure_ascii=False)},
    }]}
    return response


class TranslationTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory(prefix='newsspy-translation-test-')
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        (self.root / 'resources').mkdir()
        self.dictionary = self.root / 'resources' / 'replacement_for_translation.csv'
        self.dictionary.write_text('Traditional,Simplified\n旧称,标准名称\n', encoding='utf-8')
        for context in (
            patch.dict(os.environ, {
                'DEEPSEEK_API_KEY': 'test-placeholder', 'NEWSSPY_DATA_ROOT': str(self.root),
                'DEEPSEEK_TRANSLATION_MODEL': 'test-translation-model',
            }),
            patch.object(translation, 'ROOT', self.root),
            patch('requests.sessions.Session.request', side_effect=AssertionError('Real network is forbidden')),
        ):
            context.start()
            self.addCleanup(context.stop)
        self.request_patcher = patch.object(translation, 'post', side_effect=AssertionError('Unexpected translation request'))
        self.request = self.request_patcher.start()
        self.addCleanup(self.request_patcher.stop)

    def respond(self, items, finish='stop'):
        self.request.side_effect = None
        self.request.return_value = completion(items, finish)

    def test_unordered_response_ids_rejoin_the_correct_news(self):
        self.respond([
            {'id': '1', 'title': '第二标题', 'body': ''},
            {'id': '0', 'title': '第一标题', 'body': '第一摘要'},
        ])
        result = translation._request_translations([('Title one', 'Body one'), ('Title two', '')], 'test-model')
        self.assertEqual(result, [('第一标题', '第一摘要'), ('第二标题', '')])
        self.assertEqual(self.request.call_args.args[0], 'https://api.deepseek.com/chat/completions')
        payload = self.request.call_args.kwargs['json']
        self.assertEqual(payload['model'], 'test-model')
        self.assertEqual(payload['thinking'], {'type': 'disabled'})
        self.assertFalse(payload['stream'])
        self.assertEqual(json.loads(payload['messages'][1]['content'])['items'][1]['body'], '')

    def test_incomplete_generation_is_never_adopted(self):
        for finish in ('length', 'content_filter', None):
            with self.subTest(finish=finish):
                self.respond([{'id': '0', 'title': '标题', 'body': '摘要'}], finish)
                with self.assertRaises(translation.TranslationError):
                    translation._request_translations([('Title', 'Body')], 'test-model')

    def test_missing_duplicate_unknown_or_wrong_type_ids_are_rejected(self):
        invalid = (
            [{'id': '0', 'title': '标题', 'body': '摘要'}],
            [{'id': '0', 'title': '标题', 'body': '摘要'}, {'id': '0', 'title': '重复', 'body': '摘要'}],
            [{'id': '0', 'title': '标题', 'body': '摘要'}, {'id': '2', 'title': '未知', 'body': '摘要'}],
            [{'id': 0, 'title': '标题', 'body': '摘要'}, {'id': '1', 'title': '标题', 'body': '摘要'}],
        )
        for rows in invalid:
            with self.subTest(rows=rows):
                self.respond(rows)
                with self.assertRaises(translation.TranslationError):
                    translation._request_translations([('First', 'Body'), ('Second', 'Body')], 'test-model')

    def test_invalid_json_and_missing_fields_are_rejected(self):
        payloads = (
            {}, {'choices': []},
            {'choices': [{'finish_reason': 'stop', 'message': {'content': '```json\n{}\n```'}}]},
            {'choices': [{'finish_reason': 'stop', 'message': {'content': '{"translations":null}'}}]},
        )
        self.request.side_effect = None
        for payload in payloads:
            with self.subTest(payload=payload):
                self.request.return_value = Mock(json=Mock(return_value=payload))
                with self.assertRaises(translation.TranslationError):
                    translation._request_translations([('Title', 'Body')], 'test-model')

    def test_empty_body_cannot_be_invented_and_nonempty_body_cannot_disappear(self):
        for source_body, target_body in (('', '虚构摘要'), ('Original summary', ''), ('Original summary', None)):
            with self.subTest(source=source_body, target=target_body):
                self.respond([{'id': '0', 'title': '中文标题', 'body': target_body}])
                with self.assertRaises(translation.TranslationError):
                    translation._request_translations([('Title', source_body)], 'test-model')
        self.respond([{'id': '0', 'title': '中文标题', 'body': ''}])
        self.assertEqual(translation._request_translations([('Title', '')], 'test-model'), [('中文标题', '')])

    def test_legacy_pipe_separator_does_not_split_source_fields(self):
        with translation.defer_translations() as pairs:
            result = translation.tencent_translate('A|B title', 'A|B summary')
        self.assertEqual(pairs, {('A|B title', 'A|B summary')})
        self.assertEqual(result.split('|'), ['A｜B title', 'A｜B summary'])
        self.request.assert_not_called()
        self.respond([{'id': '0', 'title': '甲|乙', 'body': '丙|丁'}])
        self.assertEqual(translation.deepseek_translate('A|B title', 'A|B summary'), '甲｜乙|丙｜丁')

    def test_deferred_context_resets_after_an_exception(self):
        with self.assertRaisesRegex(ValueError, 'interrupted'):
            with translation.defer_translations() as pairs:
                translation.deepseek_translate('Deferred title', '')
                raise ValueError('interrupted')
        self.assertEqual(pairs, {('Deferred title', '')})
        self.respond([{'id': '0', 'title': '立即翻译', 'body': ''}])
        self.assertEqual(translation.deepseek_translate('Next title', ''), '立即翻译|')
        self.request.assert_called_once()

    def test_cache_applies_current_dictionary_and_respects_model_changes(self):
        news = [{'title': 'Original title', 'body': 'Original body'}]
        self.respond([{'id': '0', 'title': '旧称标题', 'body': '旧称摘要'}])
        first, report = translation.translate_news_batch(news)
        self.assertEqual(first[0]['translated_title'], '标准名称标题')
        self.assertEqual((report['succeeded'], report['cached']), (1, 0))
        self.dictionary.write_text('Traditional,Simplified\n旧称,新版名称\n', encoding='utf-8')
        second, report = translation.translate_news_batch(news)
        self.assertEqual(second[0]['translated_body'], '新版名称摘要')
        self.assertEqual((report['succeeded'], report['cached']), (1, 1))
        self.request.assert_called_once()
        self.assertNotIn('translated_title', news[0])
        with patch.dict(os.environ, {'DEEPSEEK_TRANSLATION_MODEL': 'another-test-model'}):
            translation.translate_news_batch(news)
        self.assertEqual(self.request.call_count, 2)

    def test_duplicate_news_share_one_translation_and_nonrequested_news_are_untouched(self):
        self.respond([{'id': '0', 'title': '中文标题', 'body': '中文摘要'}])
        items = [
            {'title': 'Title', 'body': 'Body', 'newsID': 'a'},
            {'title': 'Title', 'body': 'Body', 'newsID': 'b'},
            {'title': '中文原生标题', 'body': '中文原生摘要', 'translated_title': '中文原生标题'},
        ]
        result, report = translation.translate_news_batch(items, {('Title', 'Body')})
        self.assertEqual(report['attempted'], 1)
        self.assertEqual([row['translated_title'] for row in result], ['中文标题', '中文标题', '中文原生标题'])
        self.request.assert_called_once()

    def test_failed_batch_retains_original_and_pending_retries_clear_after_success(self):
        news = [{'title': 'Title', 'body': 'Body', 'translated_title': 'Title', 'translated_body': 'Body'}]
        self.respond([{'id': '0', 'title': '截断标题', 'body': '截断摘要'}], 'length')
        result, failed = translation.translate_news_batch(news)
        self.assertEqual(result, news)
        self.assertEqual((failed['failed'], failed['succeeded']), (1, 0))
        self.assertEqual(translation.pending_translation_pairs(), {('Title', 'Body')})
        self.respond([{'id': '0', 'title': '完整标题', 'body': '完整摘要'}])
        result, retried = translation.translate_news_batch(news)
        self.assertEqual(result[0]['translated_title'], '完整标题')
        self.assertEqual((retried['failed'], retried['cached']), (0, 0))
        self.assertEqual(translation.pending_translation_pairs(), set())

    def test_parallel_batches_preserve_article_order_and_progress(self):
        news = [{'title': f'Title {index}', 'body': ''} for index in range(96)]
        workers = Barrier(3, timeout=3)
        updates = []

        def translate(batch, _model):
            workers.wait()
            return [(f'译文 {title}', body) for title, body in batch]

        with patch.object(translation, '_request_translations', side_effect=translate):
            result, report = translation.translate_news_batch(news, progress=lambda phase, **counts: updates.append((phase, counts['done'])))
        self.assertEqual([item['translated_title'] for item in result], [f"译文 {item['title']}" for item in news])
        self.assertEqual(report['succeeded'], 96)
        self.assertEqual(updates, [('translating', count) for count in (0, 32, 64, 96)])

    def test_truncated_large_batch_splits_and_reassembles_in_order(self):
        calls = []
        def translate(batch, _model):
            calls.append(len(batch))
            if len(batch) > 4:
                raise translation.TranslationBatchError('incomplete')
            return [(f'译文 {title}', body) for title, body in batch]
        news = [{'title': f'Title {index}', 'body': ''} for index in range(8)]
        with patch.object(translation, '_request_translations', side_effect=translate):
            result, report = translation.translate_news_batch(news)
        self.assertEqual(calls, [8, 4, 4])
        self.assertEqual([item['translated_title'] for item in result], [f"译文 {item['title']}" for item in news])
        self.assertEqual(report['failed'], 0)

    def test_rate_limit_retries_once_but_auth_failure_has_no_secret_details(self):
        rate_limited = requests.HTTPError(response=Mock(status_code=429))
        self.request.side_effect = [rate_limited, completion([{'id': '0', 'title': '成功', 'body': ''}])]
        with patch.object(translation.time, 'sleep'):
            self.assertEqual(translation._request_translations([('Title', '')], 'test-model'), [('成功', '')])
        self.assertEqual(self.request.call_count, 2)
        self.request.reset_mock()
        self.request.side_effect = requests.HTTPError('private upstream content', response=Mock(status_code=401))
        with self.assertRaisesRegex(translation.TranslationError, 'API Key 无效') as caught:
            translation._request_translations([('Title', '')], 'test-model')
        self.assertNotIn('private upstream content', str(caught.exception))
        self.assertNotIn('test-placeholder', str(caught.exception))
        self.request.assert_called_once()

    def test_each_retry_records_real_usage_or_unknown(self):
        response = completion([{'id': '0', 'title': '成功', 'body': ''}])
        response.json.return_value['usage'] = {'prompt_tokens': 100, 'completion_tokens': 20, 'total_tokens': 120}
        self.request.side_effect = [requests.Timeout(), response]
        output = StringIO()
        with patch.dict(os.environ, {'NEWSSPY_USAGE_EVENTS': '1'}), patch.object(translation.time, 'sleep'), redirect_stdout(output):
            translation._request_translations([('Title', '')], 'test-model')
        frames = [json.loads(line.split(' ', 1)[1]) for line in output.getvalue().splitlines()]
        self.assertEqual([frame['phase'] for frame in frames], ['start', 'end', 'start', 'end'])
        self.assertEqual(frames[0]['requestId'], frames[1]['requestId'])
        self.assertNotEqual(frames[1]['requestId'], frames[2]['requestId'])
        self.assertIsNone(frames[1]['usage'])
        self.assertEqual(frames[3]['usage']['total_tokens'], 120)

    def test_missing_credentials_queue_original_without_network(self):
        with patch.dict(os.environ, {'DEEPSEEK_API_KEY': ''}):
            result, report = translation.translate_news_batch([{'title': 'Title', 'body': ''}])
        self.assertEqual(result, [{'title': 'Title', 'body': ''}])
        self.assertEqual(report['failed'], 1)
        self.assertEqual(translation.pending_translation_pairs(), {('Title', '')})
        self.request.assert_not_called()


if __name__ == '__main__':
    unittest.main()
