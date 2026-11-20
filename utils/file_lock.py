"""Short cross-process CSV write lock, shared with the WebApp Node server."""
from contextlib import contextmanager
import json
import os
from pathlib import Path
import shutil


@contextmanager
def file_lock(target):
    directory = Path(str(target) + '.lock')
    acquired = False
    identity = None
    try:
        for attempt in range(2):
            try:
                directory.mkdir(mode=0o700)
                acquired = True
                identity = directory.stat()
                (directory / 'owner.json').write_text(json.dumps({'pid': os.getpid()}))
                break
            except FileExistsError:
                if attempt:
                    raise RuntimeError('文件正在更新，请稍后重试。') from None
                try:
                    stale_identity = directory.stat()
                    owner = json.loads((directory / 'owner.json').read_text())
                    pid = owner['pid']
                    if not isinstance(pid, int) or pid <= 0:
                        raise ValueError('invalid lock owner')
                    try:
                        os.kill(pid, 0)
                    except ProcessLookupError:
                        pass
                    else:
                        raise RuntimeError('文件正在更新，请稍后重试。')
                    # Only one contender may reclaim a dead owner's directory.
                    with (directory / '.reclaim').open('x') as marker:
                        marker.write(json.dumps({'pid': os.getpid()}))
                        current = json.loads((directory / 'owner.json').read_text())
                        current_identity = directory.stat()
                        if current != owner or (current_identity.st_dev, current_identity.st_ino) != (stale_identity.st_dev, stale_identity.st_ino):
                            raise RuntimeError('文件正在更新，请稍后重试。')
                        try:
                            os.kill(pid, 0)
                        except ProcessLookupError:
                            shutil.rmtree(directory)
                        else:
                            raise RuntimeError('文件正在更新，请稍后重试。')
                except (OSError, ValueError, KeyError, TypeError):
                    raise RuntimeError('文件正在更新，请稍后重试。') from None
        yield
    finally:
        if acquired:
            try:
                current = directory.stat()
                if identity and (identity.st_dev, identity.st_ino) == (current.st_dev, current.st_ino):
                    shutil.rmtree(directory)
            except FileNotFoundError:
                pass
