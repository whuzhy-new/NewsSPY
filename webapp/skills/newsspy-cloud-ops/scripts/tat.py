#!/usr/bin/env python3
"""Submit one Tencent TAT shell script or fetch the status of its invocation."""
from argparse import ArgumentParser
from base64 import b64decode, b64encode
import json
import os
from pathlib import Path
import re
import subprocess


def invoke(args):
    cli = [args.cli, "tat"]
    flags = ["--profile", args.profile, "--region", args.region, "--output", "json"]

    def call(command, *options):
        return json.loads(subprocess.check_output(cli + [command] + flags + list(options)))

    if args.action == "run":
        if not re.fullmatch(r"(?:lhins|ins)-[a-z0-9]+", args.instance):
            raise ValueError("Invalid Tencent instance ID")
        script = args.script.read_bytes()
        if not script or len(script) > 45000:
            raise ValueError("Use a nonempty script of at most 45,000 bytes. Transfer larger packages in separately verified chunks.")
        data = call("RunCommand", "--InstanceIds", json.dumps([args.instance]), "--Username", args.user,
                    "--WorkingDirectory", args.cwd, "--Timeout", str(args.timeout),
                    "--Content", b64encode(script).decode("ascii"))
        print(data["InvocationId"])
    else:
        if not re.fullmatch(r"inv-[a-z0-9]+", args.invocation):
            raise ValueError("Invalid TAT invocation ID")
        data = call("DescribeInvocationTasks", "--Filters",
                    json.dumps([{"Name": "invocation-id", "Values": [args.invocation]}]))
        rows = data["InvocationTaskSet"]
        for row in rows:
            result = row.get("TaskResult") or {}
            print(row["TaskStatus"], result.get("ExitCode", row.get("ExitCode", "")))
            if result.get("Output"):
                print(b64decode(result["Output"]).decode("utf-8", errors="replace"), end="")
        if not rows:
            print("No execution record yet")


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--cli", default=os.environ.get("NEWSSPY_TCCLI", "tccli"))
    parser.add_argument("--profile", required=True)
    parser.add_argument("--region", required=True)
    actions = parser.add_subparsers(dest="action", required=True)
    run = actions.add_parser("run")
    run.add_argument("--instance", required=True)
    run.add_argument("--user", default="ubuntu")
    run.add_argument("--cwd", default="/home/ubuntu")
    run.add_argument("--timeout", default=90, type=int)
    run.add_argument("script", type=Path)
    actions.add_parser("status").add_argument("invocation")
    invoke(parser.parse_args())
