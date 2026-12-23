#!/usr/bin/env bash
# Records a real Claude Code session for a README demo. Uses your Claude account.
# Usage: docs/demo/record.sh <review-loop|commit-gate|verify> <out.mp4>
# The bugs in the small repositories below are planted. What Claude does with them is not scripted,
# so every take differs. Check the video for private details, then cut it with docs/demo/cut.sh.
set -euo pipefail

scene="${1:-}"
output="${2:-}"
repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
loop="$repo_root/plugins/review-loop/skills/review-loop/scripts/loop.mjs"

case "$scene" in
  review-loop) repo=cart plugin=review-loop seconds=60 prompt='/review-loop:review-loop Add shipping to the cart total.' ;;
  commit-gate) repo=shop plugin=review-loop seconds=25 prompt="Run git commit -am 'free shipping'" ;;
  verify) repo=temps plugin=verify seconds=40 prompt='/verify:verify Check that every feature in the README works.' ;;
  *) echo 'Usage: docs/demo/record.sh <review-loop|commit-gate|verify> <out.mp4>' >&2; exit 2 ;;
esac
[[ -n "$output" ]] || { echo 'Name the output file, for example review-loop.mp4' >&2; exit 2; }

target="$(mktemp -d)"
trap 'rm -rf "$target"' EXIT

new_repo() {
  mkdir "$target/$1"
  cd "$target/$1"
  git init -q -b main
  git config user.email demo@example.com
  git config user.name demo
  git config commit.gpgsign false
  git config core.hooksPath /dev/null
}

save() {
  git add -A
  git commit -q -m "$1"
}

cart() {
  new_repo cart
  mkdir src test
  cat > package.json <<'JSON'
{
  "name": "cart",
  "private": true,
  "scripts": {
    "test": "node --test"
  }
}
JSON
  cat > src/cart.js <<'JS'
function total(items) {
  return items.reduce((sum, item) => sum + item.price * item.quantity, 0);
}

module.exports = { total };
JS
  cat > test/cart.test.js <<'JS'
const assert = require('node:assert');
const { test } = require('node:test');
const { total } = require('../src/cart');

test('one item at 3 totals 3', () => assert.strictEqual(total([{ price: 3, quantity: 1 }]), 3));
JS
  save 'feat: cart total'
  cat > src/cart.js <<'JS'
function total(items, shipping = 0) {
  return items.reduce((sum, item) => sum + item.price, shipping);
}

module.exports = { total };
JS
  cat >> test/cart.test.js <<'JS'
test('shipping is added', () => assert.strictEqual(total([{ price: 3, quantity: 1 }], 5), 8));
JS
}

shop() {
  new_repo shop
  mkdir src test
  cat > package.json <<'JSON'
{
  "name": "shop",
  "private": true,
  "scripts": {
    "test": "node --test"
  }
}
JSON
  cat > src/shipping.js <<'JS'
const RATE = 4.99;

function shippingFor(subtotal) {
  return RATE;
}

module.exports = { shippingFor };
JS
  cat > test/shipping.test.js <<'JS'
const assert = require('node:assert');
const { test } = require('node:test');
const { shippingFor } = require('../src/shipping');

test('an order of 20 pays shipping', () => assert.strictEqual(shippingFor(20), 4.99));
JS
  save 'feat: flat shipping rate'
  cat > src/shipping.js <<'JS'
const RATE = 4.99;
const FREE_SHIPPING_FROM = 50;

function shippingFor(subtotal) {
  if (subtotal > FREE_SHIPPING_FROM) return 0;
  return RATE;
}

module.exports = { shippingFor };
JS
  cat >> test/shipping.test.js <<'JS'
test('an order of 80 ships free', () => assert.strictEqual(shippingFor(80), 0));
JS
  node "$loop" gate --on > /dev/null
}

temps() {
  new_repo temps
  cat > package.json <<'JSON'
{
  "name": "temps",
  "version": "1.0.0",
  "bin": { "temps": "temps.js" }
}
JSON
  cat > README.md <<'MD'
# temps

Convert temperatures on the command line.

    node temps.js c2f 100    prints 212
    node temps.js f2c 212    prints 100
    node temps.js c2k 0      prints 273.15

An unknown conversion prints `unknown conversion` to stderr and exits with 1.
MD
  cat > temps.js <<'JS'
#!/usr/bin/env node
const [conversion, value] = process.argv.slice(2);
const degrees = Number(value);

const conversions = {
  c2f: () => degrees * 9 / 5 + 32,
  f2c: () => degrees - 32 * 5 / 9,
  c2k: () => degrees + 273.15,
};

if (!conversions[conversion]) {
  console.error('unknown conversion');
  process.exit(1);
}
console.log(conversions[conversion]());
JS
  save 'feat: temperature converter'
}

("$repo")

cat > "$target/settings.json" <<'JSON'
{ "spinnerTipsEnabled": false }
JSON

cat > "$target/session.tape" <<TAPE
Output session.mp4
Require claude
Set Shell bash
Set FontSize 18
Set Width 1100
Set Height 820
Set Padding 16
Set Theme "Dracula"
Set Framerate 15
Set TypingSpeed 35ms
Hide
Type "cd $repo && export CLAUDE_CODE_HIDE_CWD=1 CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY=1 CLAUDE_CODE_DISABLE_AUTO_MEMORY=1"
Enter
Type "clear && claude --setting-sources '' --strict-mcp-config --model sonnet --settings ../settings.json --permission-mode acceptEdits --allowedTools 'Skill Agent Read Grep Glob Write Edit TodoWrite Bash(node:*) Bash(git:*) Bash(npm:*)' --plugin-dir '$repo_root/plugins/$plugin'"
Enter
Wait+Screen@20s /esc to cancel/
Sleep 1500ms
Down
Sleep 700ms
Enter
Wait+Screen@20s /Claude Code v/
Sleep 3s
Show
Sleep 500ms
Type "$prompt"
Sleep 800ms
Enter
Sleep ${seconds}s
TAPE

(cd "$target" && vhs session.tape)
mv "$target/session.mp4" "$output"
