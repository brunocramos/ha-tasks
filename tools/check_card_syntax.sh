#!/bin/sh
# Guard for www/my-cards/*.js.
#
# WHY: these cards keep all their CSS in a template literal, and a BACKTICK
# inside a CSS comment silently ENDS that literal — everything after it is then
# parsed as JavaScript. `node --check` catches it, but reports something like
# "Unexpected identifier 'border'" hundreds of lines from the real cause, which
# is why this has now cost three round trips. So: look for the backtick first
# and say exactly where it is, then fall back to the parser.
set -eu
fail=0
for f in /config/www/my-cards/*.js; do
    [ -f "$f" ] || continue
    name=$(basename "$f")

    # Backticks inside the styles template literal.
    python3 - "$f" "$name" <<'PY' || fail=1
import sys, re
path, name = sys.argv[1], sys.argv[2]
src = open(path).read()
m = re.search(r'\.styles\s*=\s*`', src)
if m:
    start = m.end()
    end = src.find('\n`;', start)
    body = src[start:end if end != -1 else len(src)]
    if '`' in body:
        line = src[:start].count('\n') + body[:body.index('`')].count('\n') + 1
        print("  ✗ %s:%d backtick inside the CSS template literal — it ends the"
              " string and the rest parses as JavaScript." % (name, line), file=sys.stderr)
        sys.exit(1)
PY

    if ! node --check "$f" 2>/tmp/cardsyn.$$; then
        echo "  ✗ $name: $(head -3 /tmp/cardsyn.$$ | tail -1)" >&2
        fail=1
    fi
done
rm -f /tmp/cardsyn.$$
[ "$fail" = 0 ] && echo "  ✓ custom cards parse cleanly"
exit $fail
