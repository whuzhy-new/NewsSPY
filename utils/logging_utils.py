import requests
import csv
import os


def send_webhook(webhook, title, content_list):
    """
    发送消息到飞书机器人 Webhook。

    参数说明：
    - webhook: 字符串类型，飞书机器人的 Webhook URL。
    - title: 字符串类型，消息的标题内容。
    - content_list: 列表类型，包含多行文本内容的消息主体。

    返回值：
    - 无

    算法说明：
    - 构造符合飞书机器人 API 的 JSON 数据格式。
    - 使用 requests.post 方法发送 HTTP POST 请求，超时时间为 5 秒。
    - 如果发送失败，捕获异常并打印错误信息。
    """
    data = {
        "msg_type": "post",
        "content": {
            "post": {
                "zh-CN": {
                    "title": title,
                    "content": [
                        [{"tag": "text", "text": line}] for line in content_list
                    ]
                }
            }
        }
    }
    try:
        requests.post(webhook, json=data, timeout=5)
    except Exception as e:
        print(f"飞书推送失败：{e}")


def log_success(media_name):
    """
    记录爬虫成功日志并发送通知到飞书机器人。

    参数说明：
    - media_name: 字符串类型，表示成功爬取的媒体名称。

    返回值：
    - 无

    算法说明：
    - 构造成功通知的标题和内容。
    - 调用 send_webhook 函数发送成功通知到指定的飞书机器人 Webhook。
    """
    title = f"✅ {media_name} 爬取成功"
    content = ['']
    webhook = os.getenv('NEWSSPY_SUCCESS_WEBHOOK')
    if webhook:
        send_webhook(webhook, title, content)


def log_failure(media_name, error_detail):
    """
    记录爬虫失败日志并发送通知到飞书机器人。

    参数说明：
    - media_name: 字符串类型，表示失败爬取的媒体名称。
    - error_detail: 字符串类型，表示失败的具体错误信息。

    返回值：
    - 无

    算法说明：
    - 构造失败通知的标题和内容（包括错误详情）。
    - 调用 send_webhook 函数发送失败通知到指定的飞书机器人 Webhook。
    """
    title = f"❌ {media_name} 爬取失败"
    content = [f"错误信息：{error_detail}"]
    webhook = os.getenv('NEWSSPY_FAILURE_WEBHOOK')
    if webhook:
        send_webhook(webhook, title, content)


def log_crawler_summary(timestamp, file_path, amount, failed_crawlers):
    """
    保存爬虫运行总结到 CSV 日志文件，并记录成功与失败的爬虫状态。

    参数说明：
    - timestamp: 字符串类型，表示爬虫运行的时间戳。
    - file_path: 字符串类型，表示生成的文件路径。
    - amount: 整数类型，表示爬取的数据总量。
    - successful_crawlers: 列表类型，包含成功爬取的媒体名称。
    - failed_crawlers: 列表类型，包含失败爬取的媒体名称及其对应的错误信息。

    返回值：
    - 无

    算法说明：
    - 检查日志文件是否存在，若不存在则创建文件并写入表头。
    - 构造成功和失败爬虫的状态消息。
    - 使用 csv.writer 将时间戳、文件路径、数据总量及状态消息追加写入 CSV 文件。
    """
    log_file = './logging/crawler_log.csv'
    file_exists = os.path.isfile(log_file)

    # 构建状态消息
    failure_msg = f"失败爬虫: {', '.join(f'{media} ({error})' for media, error in failed_crawlers)}" if failed_crawlers else "无失败爬虫"
    status = f"{failure_msg}"

    with open(log_file, 'a', newline='', encoding='utf-8') as f:
        writer = csv.writer(f)
        if not file_exists:
            writer.writerow(['time', 'file', 'amount', 'status'])
        writer.writerow([timestamp, file_path, amount, status])