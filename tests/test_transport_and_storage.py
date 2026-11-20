"""Transport retries and cross-process CSV lock regressions; no real network."""
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch

import certifi
import requests

from utils.file_lock import file_lock
from utils.http_utils import get, post
from utils.time_utils import iso_to_beijing


class TransportTests(unittest.TestCase):
    def test_verified_tls_and_finite_timeout_are_defaults(self):
        with patch('utils.http_utils.requests.request', return_value=Mock()) as request:
            get('https://example.com/news')
        self.assertEqual(request.call_args.kwargs['verify'], certifi.where())
        self.assertEqual(request.call_args.kwargs['timeout'], (8, 20))

    def test_transient_get_is_retried_once(self):
        with patch('utils.http_utils.requests.request', side_effect=[requests.exceptions.SSLError(), Mock()]) as request, patch('utils.http_utils.time.sleep'):
            get('https://example.com/news')
        self.assertEqual(request.call_count, 2)

    def test_auth_failure_is_not_retried(self):
        response = Mock(status_code=401)
        error = requests.HTTPError(response=response)
        with patch('utils.http_utils.requests.request', side_effect=error) as request, self.assertRaises(requests.HTTPError):
            get('https://example.com/news')
        self.assertEqual(request.call_count, 1)

    def test_post_retry_policy_remains_with_the_caller(self):
        with patch('utils.http_utils.requests.request', side_effect=requests.Timeout()) as request, self.assertRaises(requests.Timeout):
            post('https://example.com/api')
        self.assertEqual(request.call_count, 1)

    def test_tls_cannot_be_disabled(self):
        with patch('utils.http_utils.requests.request') as request, self.assertRaises(ValueError):
            get('https://example.com/news', verify=False)
        request.assert_not_called()

    def test_iso_offsets_are_not_discarded(self):
        self.assertEqual(iso_to_beijing('2026-11-08T00:35:00.123+08:00'), '2026-11-08 00:35')
        self.assertEqual(iso_to_beijing('2026-11-07T11:35:00-05:00'), '2026-11-08 00:35')
        self.assertEqual(iso_to_beijing('2026-11-07T16:35:00Z'), '2026-11-08 00:35')


class StorageLockTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.target = Path(self.temp.name) / 'news.csv'
        self.lock = Path(str(self.target) + '.lock')

    def test_active_owner_is_not_stolen_and_failure_releases_lock(self):
        with self.assertRaisesRegex(ValueError, 'write failure'):
            with file_lock(self.target):
                self.assertEqual(json.loads((self.lock / 'owner.json').read_text()), {'pid': os.getpid()})
                with self.assertRaisesRegex(RuntimeError, '正在更新'):
                    with file_lock(self.target):
                        self.fail('stolen active lock')
                raise ValueError('write failure')
        self.assertFalse(self.lock.exists())

    def test_dead_owner_is_recovered(self):
        self.lock.mkdir()
        (self.lock / 'owner.json').write_text(json.dumps({'pid': 2147483647}))
        with file_lock(self.target):
            self.assertEqual(json.loads((self.lock / 'owner.json').read_text())['pid'], os.getpid())
        self.assertFalse(self.lock.exists())

    def test_unfinished_owner_is_not_recovered(self):
        self.lock.mkdir()
        with self.assertRaisesRegex(RuntimeError, '正在更新'):
            with file_lock(self.target):
                self.fail('stolen unfinished lock')
        self.assertTrue(self.lock.exists())


if __name__ == '__main__':
    unittest.main()
