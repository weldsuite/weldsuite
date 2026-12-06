#!/bin/bash
# Writes the small project the end-to-end scan runs on: a vulnerable npm
# lockfile, key-shaped strings in src/ and test/ (built here from pieces, so
# this repository never holds one), a Dockerfile that runs as root, an eval of
# user input, a range-pinned requirements.txt and a composer.lock with a
# licence.
#
#   make-fixture.sh <dir>
set -euo pipefail
dir=${1:?usage: make-fixture.sh <dir>}
rm -rf "$dir"
mkdir -p "$dir/src" "$dir/test" "$dir/docs"

# Fake credentials, in the shape of an AWS access key id and its secret.
akia="AKIA""Z4QKDWYTFPNLH6VB"
aws_secret="x7Kq2LmPz9RtYb4V""wNc8HdJfGs3AeUo1iXyT5nBv"
akia_test="AKIA""J7XK3QZ5R2W4TBNC"
aws_secret_test="q9Wd3FzLm2Rt8YbK""x7NcVhJs4GaUe1oPiTy6nBvZ"

cat > "$dir/package.json" <<JSON
{
  "name": "scan-fixture",
  "version": "1.0.0",
  "license": "MIT",
  "dependencies": { "lodash": "4.17.15" },
  "devDependencies": { "minimist": "1.2.0" }
}
JSON

cat > "$dir/package-lock.json" <<JSON
{
  "name": "scan-fixture",
  "version": "1.0.0",
  "lockfileVersion": 3,
  "requires": true,
  "packages": {
    "": {
      "name": "scan-fixture",
      "version": "1.0.0",
      "license": "MIT",
      "dependencies": { "lodash": "4.17.15" },
      "devDependencies": { "minimist": "1.2.0" }
    },
    "node_modules/lodash": {
      "version": "4.17.15",
      "resolved": "https://registry.npmjs.org/lodash/-/lodash-4.17.15.tgz",
      "license": "MIT"
    },
    "node_modules/minimist": {
      "version": "1.2.0",
      "resolved": "https://registry.npmjs.org/minimist/-/minimist-1.2.0.tgz",
      "dev": true,
      "license": "MIT"
    }
  }
}
JSON

cat > "$dir/src/config.js" <<JS
// Deployment settings.
module.exports = {
  region: 'eu-west-1',
  accessKeyId: '$akia',
  secretAccessKey: '$aws_secret',
};
JS

cat > "$dir/test/fixture.js" <<JS
// A fixture for the upload tests.
module.exports = {
  accessKeyId: '$akia_test',
  secretAccessKey: '$aws_secret_test',
};
JS

cat > "$dir/src/app.js" <<'JS'
const http = require('http');
const url = require('url');

http
  .createServer((req, res) => {
    const code = url.parse(req.url, true).query.code;
    // Runs whatever the caller sends.
    const result = eval(code);
    res.end(String(result));
  })
  .listen(3000);
JS

cat > "$dir/Dockerfile" <<'DOCKER'
FROM node:20
WORKDIR /app
COPY . .
RUN npm install
EXPOSE 3000
CMD ["node", "src/app.js"]
DOCKER

printf 'Pillow>=10.0.0\nrequests==2.31.0\n' > "$dir/requirements.txt"

cat > "$dir/composer.json" <<'JSON'
{ "name": "acme/fixture", "require": { "monolog/monolog": "^2.0" }, "require-dev": { "phpunit/phpunit": "^9.0" } }
JSON
cat > "$dir/composer.lock" <<'JSON'
{
  "_readme": ["fixture"],
  "content-hash": "0000000000000000000000000000000000",
  "packages": [
    { "name": "monolog/monolog", "version": "2.9.1", "license": ["MIT"], "type": "library" }
  ],
  "packages-dev": [
    { "name": "phpunit/phpunit", "version": "9.6.0", "license": ["BSD-3-Clause"], "type": "library" }
  ]
}
JSON

echo "# Fixture" > "$dir/docs/README.md"
