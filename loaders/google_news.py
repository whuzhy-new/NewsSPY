"""Publisher-attributed Google News RSS searches."""
from utils.translate_utils import tencent_translate
from utils.western_feeds import collect_news, fetch_google_news

AFP_PUBLICATIONS = ('AFP.com', 'AFP Fact Check')
REUTERS_HOSTS = ('reuters.com',)
REUTERS_SECTIONS = ('world', 'technology', 'business', 'markets', 'legal')


def reuters_query(section):
    if section not in REUTERS_SECTIONS:
        raise ValueError('未知 Reuters 栏目')
    return f'when:2d site:reuters.com/{section}/'


SOURCES = {
    'cnn_china_rss': ('CNN', 'China site:cnn.com when:7d', ('cnn.com',), 'CNN'),
    'afp_china_rss': ('AFP', 'China site:afp.com when:7d', ('afp.com',), AFP_PUBLICATIONS),
    'afp_rss': ('AFP', 'site:afp.com when:7d', ('afp.com',), AFP_PUBLICATIONS),
    **{f'reuters_{section}_rss': ('Reuters', reuters_query(section), REUTERS_HOSTS, 'Reuters')
       for section in REUTERS_SECTIONS[2:]},
}
PUBLISHERS = {source[0] for source in SOURCES.values()} | {'UDN', 'Yahoo奇摩'}


def fetch_reuters_section(section):
    return fetch_google_news(reuters_query(section), 'Reuters', REUTERS_HOSTS, 'Reuters')


def collect_source(source, **existing):
    media, query, hosts, publications = SOURCES[source]
    rows = fetch_google_news(query, media, hosts, publications)
    limit = 40 if media == 'Reuters' else 100
    return collect_news(rows, media, tencent_translate, limit=limit, **existing)
