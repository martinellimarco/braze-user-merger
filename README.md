# Braze User Merger

[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](https://www.gnu.org/licenses/gpl-3.0)
[![Node.js](https://img.shields.io/badge/node-%3E%3D20.0.0-brightgreen.svg)](https://nodejs.org/)

> Bulk-merge duplicate Braze user profiles from a CSV.

A command-line tool that reads a CSV of user identifier pairs and calls the [Braze `/users/merge` API](https://www.braze.com/docs/api/endpoints/user_data/post_users_merge/) to consolidate duplicate profiles. Processes thousands of rows in batches of 50, respects rate limits, and logs failures to a separate file for easy retry.

> **⚠️ Dry-run is ON by default.** No API calls are made unless you explicitly pass `--live`.

---

## Features

- **Dry-run by default** - no API calls unless you explicitly pass `--live`
- **Multi-region** - supports all Braze clusters (US-01 → US-08, EU-01, EU-02) plus custom URLs
- **Batch processing** - sends up to 50 merges per request (Braze API limit)
- **Error resilience** - logs failed rows to a CSV, waits 5 seconds after errors, then continues
- **Flexible input** - auto-detects CSV separators (tab, semicolon, comma)
- **Test mode** - process only N rows (`-n`) or skip the first M rows (`-s`)
- **Interactive endpoint picker** - if no endpoint is configured, prompts you to choose one

---

## Quick Start

```bash
# 1. Clone and install
git clone https://github.com/martinellimarco/braze-user-merger.git
cd braze-user-merger
npm install

# 2. Configure your API key
cp .env.example .env
# Edit .env with your Braze REST API key and endpoint

# 3. Run a dry-run to validate your CSV
npx tsx src/braze_user_merger.ts your-file.csv

# 4. When ready, go live
npx tsx src/braze_user_merger.ts your-file.csv --live
```

---

## CSV Format

The input CSV must have exactly two columns with these headers:

```
identifier_to_keep;identifier_to_merge
user-to-keep-123;user-to-merge-456
user-to-keep-789;user-to-merge-012
```

| Column                | Description                                                                           |
|-----------------------|---------------------------------------------------------------------------------------|
| `identifier_to_keep`  | The `external_id` of the user profile that will be **retained**                       |
| `identifier_to_merge` | The `external_id` of the duplicate profile that will be **merged** into the kept user |

- Supports **tab**, **semicolon**, or **comma** as separators (auto-detected from the header row)
- Rows with missing values are skipped with a warning

---

## CLI Options

```
Usage: braze-user-merger <file.csv> [options]
```

| Flag                  | Description                                   | Default                    |
|-----------------------|-----------------------------------------------|----------------------------|
| `<file.csv>`          | Path to the input CSV file                    | *required*                 |
| `-k, --api-key <key>` | Braze REST API key                            | from `.env`                |
| `-e, --endpoint <id>` | Braze endpoint (cluster ID or full URL)       | from `.env` or interactive |
| `-n, --number <N>`    | Process only the first N rows (test mode)     | all rows                   |
| `-s, --skip <M>`      | Skip the first M data rows                    | 0                          |
| `--live`              | Disable dry-run - actually call the Braze API | off                        |
| `--dry-run`           | Simulate without API calls                    | **on** (default)           |
| `-v, --version`       | Print version and exit                        |                            |
| `-h, --help`          | Print help and exit                           |                            |

If no arguments are provided, the usage help is printed.

### Examples

```bash
# Dry-run (default) - validate CSV without calling Braze
npx tsx src/braze_user_merger.ts data.csv -e EU-01

# Process only the first 10 rows (test mode)
npx tsx src/braze_user_merger.ts data.csv -n 10 -e EU-01

# Skip the first 500 rows and process the next 100
npx tsx src/braze_user_merger.ts data.csv -s 500 -n 100 -e EU-01

# Go live with a custom API key
npx tsx src/braze_user_merger.ts data.csv --live -k your-api-key -e EU-01
```

---

## Environment Variables

Create a `.env` file in the project root (see `.env.example`):

| Variable         | Description                                                |
|------------------|------------------------------------------------------------|
| `BRAZE_API_KEY`  | Your Braze REST API key. Overridden by `-k`.               |
| `BRAZE_ENDPOINT` | Cluster ID (e.g. `EU-01`) or full URL. Overridden by `-e`. |

**Priority:** CLI flags → `.env` values → interactive prompt (endpoint only).

---

## Endpoint Configuration

You can specify the Braze endpoint in three ways:

1. **Cluster ID shorthand** - e.g. `EU-01`, `US-03`. Mapped to the known Braze REST URLs.
2. **Full URL** - e.g. `https://rest.fra-01.braze.eu`. Use this for new or custom datacenters that aren't in the built-in list yet.
3. **Interactive selection** - if neither `-e` nor `BRAZE_ENDPOINT` is set, you'll be prompted to pick from the list or enter a custom URL.

```bash
# Using cluster ID
npx tsx src/braze_user_merger.ts data.csv -e EU-01

# Using full URL (for new/custom endpoints)
npx tsx src/braze_user_merger.ts data.csv -e https://rest.fra-03.braze.eu
```

### Known Endpoints

| Cluster | URL                             |
|---------|---------------------------------|
| US-01   | `https://rest.iad-01.braze.com` |
| US-02   | `https://rest.iad-02.braze.com` |
| US-03   | `https://rest.iad-03.braze.com` |
| US-04   | `https://rest.iad-04.braze.com` |
| US-05   | `https://rest.iad-05.braze.com` |
| US-06   | `https://rest.iad-06.braze.com` |
| US-07   | `https://rest.iad-07.braze.com` |
| US-08   | `https://rest.iad-08.braze.com` |
| EU-01   | `https://rest.fra-01.braze.eu`  |
| EU-02   | `https://rest.fra-02.braze.eu`  |

> **Tip:** If Braze adds new datacenters in the future, just pass the full URL via `-e` or `BRAZE_ENDPOINT` - no code update needed.

---

## Building

```bash
# Compile TypeScript to JavaScript
npm run build

# Run the compiled version
node dist/braze_user_merger.js data.csv -e EU-01

# Or use tsx for development (no build step)
npx tsx src/braze_user_merger.ts data.csv -e EU-01
```

---

## How It Works

1. Reads and validates the CSV file (checks headers, detects separator)
2. Applies `--skip` and `--number` filters
3. Splits rows into batches of 50 (the Braze API maximum per request)
4. For each batch, sends a `POST /users/merge` request with `external_id` identifiers
5. On success: logs progress inline
6. On error: logs the error, writes failed rows to `<input-name>-failed.csv`, waits 5s, then continues
7. Prints a final summary with success/failure counts
8. Exits with code `1` if any rows failed (useful for CI/scripts)

### Error Handling

- **API errors** (4xx/5xx) - the entire batch is written to the failed file with the error message
- **Network errors** - same behavior: logged and written to the failed file
- After each error, the script waits **5 seconds** before continuing to the next batch
- The failed CSV uses **tab-separated** format: `identifier_to_keep`, `identifier_to_merge`, `error`

---

## Sample Output

```
File:     data.csv
Endpoint: EU-01 (https://rest.fra-01.braze.eu)
Mode:     DRY RUN - no API calls will be made

Separator detected: ";"
Total rows in file: 1234
Rows to process: 1234

[1/25] Sending 50 merges (1-50 of 1234)... OK (dry-run)
[2/25] Sending 50 merges (51-100 of 1234)... OK (dry-run)
...

========== SUMMARY ==========
Total processed: 1234
Succeeded:       1234
Failed:          0
```

---

## License

This project is licensed under the **GNU General Public License v3.0** - see the [LICENSE](LICENSE) file for details.

This means you are free to use, modify, and distribute this software, but any derivative work must also be released under the GPL-3.0 license.
