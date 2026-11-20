"""Shared, verified HTTPS transport for public news endpoints."""
import certifi
import os
import requests
import time

TIMEOUT = (8, 20)
USER_AGENT = 'Mozilla/5.0 (compatible; NewsSPY/3.0)'


def request(method, url, *, use_news_proxy=True, **kwargs):
    if kwargs.get('verify') is False:
        raise ValueError('新闻采集必须启用 TLS 证书验证')
    kwargs.setdefault('verify', certifi.where())
    kwargs.setdefault('timeout', TIMEOUT)
    if use_news_proxy and (proxy := os.getenv('NEWSSPY_NEWS_PROXY')):
        kwargs.setdefault('proxies', {'http': proxy, 'https': proxy})
    headers = {'User-Agent': USER_AGENT, 'Accept': '*/*'}
    headers.update(kwargs.pop('headers', {}) or {})
    attempts = 2 if method.upper() == 'GET' else 1
    for attempt in range(attempts):
        try:
            response = requests.request(method, url, headers=headers, **kwargs)
            response.raise_for_status()
            return response
        except requests.RequestException as exc:
            status = getattr(getattr(exc, 'response', None), 'status_code', None)
            transient = isinstance(exc, (requests.Timeout, requests.ConnectionError)) or status in (429, 500, 502, 503, 504)
            if attempt + 1 == attempts or not transient:
                raise
            time.sleep(0.5)


def get(url, **kwargs):
    return request('GET', url, **kwargs)


def post(url, **kwargs):
    return request('POST', url, **kwargs)
