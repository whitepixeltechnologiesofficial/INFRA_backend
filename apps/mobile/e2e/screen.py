"""Prints what is on the screen of the virtual phone, once per line it reads.
Android's own `uiautomator dump` waits until nothing moves, and a screen with a
running clock never stands still."""
import json
import sys

import uiautomator2

device = uiautomator2.connect()
for _ in sys.stdin:
    try:
        xml = device.dump_hierarchy()
    except Exception as error:  # the phone is busy: the test asks again
        print(f"screen: {error}"[:300], file=sys.stderr, flush=True)
        xml = ""
    print(json.dumps(xml), flush=True)
