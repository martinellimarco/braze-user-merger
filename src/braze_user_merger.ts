#!/usr/bin/env node

import * as fs from "fs";
import * as path from "path";
import * as readline from "readline";
import * as dotenv from "dotenv";

dotenv.config({ quiet: true });

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const VERSION = "1.0.0";
const BATCH_SIZE = 50;
const ERROR_WAIT_MS = 5000;
const LIVE_COUNTDOWN_SEC = 5;

const BRAZE_ENDPOINTS: Record<string, string> = {
  "US-01": "https://rest.iad-01.braze.com",
  "US-02": "https://rest.iad-02.braze.com",
  "US-03": "https://rest.iad-03.braze.com",
  "US-04": "https://rest.iad-04.braze.com",
  "US-05": "https://rest.iad-05.braze.com",
  "US-06": "https://rest.iad-06.braze.com",
  "US-07": "https://rest.iad-07.braze.com",
  "US-08": "https://rest.iad-08.braze.com",
  "EU-01": "https://rest.fra-01.braze.eu",
  "EU-02": "https://rest.fra-02.braze.eu",
};

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface MergeRow {
  identifier_to_keep: string;
  identifier_to_merge: string;
}

interface MergeUpdate {
  identifier_to_keep: { external_id: string };
  identifier_to_merge: { external_id: string };
}

interface ParsedArgs {
  csvPath: string;
  limit: number | null;
  skip: number;
  live: boolean;
  apiKey: string | null;
  endpoint: string | null;
}

interface Config {
  csvPath: string;
  limit: number | null;
  skip: number;
  dryRun: boolean;
  apiKey: string;
  endpointUrl: string;
  endpointLabel: string;
}

// ---------------------------------------------------------------------------
// Usage
// ---------------------------------------------------------------------------

function printUsage(): void {
  console.log(`
Braze User Merger v${VERSION} — Bulk-merge duplicate Braze user profiles

Usage: braze-user-merger <file.csv> [options]

Options:
  -n, --number <N>      Process only N rows
  -s, --skip <M>        Skip first M rows
  -k, --api-key <key>   Braze REST API key (overrides .env)
  -e, --endpoint <id>   Braze endpoint: cluster ID (EU-01) or full URL
  --live                Disable dry-run and make real API calls
  --dry-run             Simulate without calling Braze (default)
  -v, --version         Print version and exit
  -h, --help            Print this help and exit

Environment variables (.env):
  BRAZE_API_KEY         API key (if not passed via -k)
  BRAZE_ENDPOINT        Endpoint cluster ID or full URL (if not passed via -e)

Dry-run is ON by default. Use --live to actually call the Braze API.
`);
}

// ---------------------------------------------------------------------------
// Argument parsing
// ---------------------------------------------------------------------------

function parseArgs(): ParsedArgs {
  const args = process.argv.slice(2);
  let csvPath = "";
  let limit: number | null = null;
  let skip = 0;
  let live = false;
  let apiKey: string | null = null;
  let endpoint: string | null = null;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];

    if (arg === "-v" || arg === "--version") {
      console.log(VERSION);
      process.exit(0);
    } else if (arg === "-h" || arg === "--help") {
      printUsage();
      process.exit(0);
    } else if ((arg === "-n" || arg === "--number") && args[i + 1]) {
      limit = parseInt(args[++i], 10);
      if (isNaN(limit) || limit <= 0) {
        console.error("Error: -n/--number requires a positive integer");
        process.exit(1);
      }
    } else if ((arg === "-s" || arg === "--skip") && args[i + 1]) {
      skip = parseInt(args[++i], 10);
      if (isNaN(skip) || skip < 0) {
        console.error("Error: -s/--skip requires a non-negative integer");
        process.exit(1);
      }
    } else if ((arg === "-k" || arg === "--api-key") && args[i + 1]) {
      apiKey = args[++i];
    } else if ((arg === "-e" || arg === "--endpoint") && args[i + 1]) {
      endpoint = args[++i];
    } else if (arg === "--live") {
      live = true;
    } else if (arg === "--dry-run") {
      // Accepted but no-op — dry-run is the default
    } else if (!arg.startsWith("-") && !csvPath) {
      csvPath = arg;
    } else {
      console.error(`Unknown option: ${arg}`);
      printUsage();
      process.exit(1);
    }
  }

  if (!csvPath) {
    printUsage();
    process.exit(0);
  }

  return { csvPath, limit, skip, live, apiKey, endpoint };
}

// ---------------------------------------------------------------------------
// Endpoint resolution
// ---------------------------------------------------------------------------

function resolveEndpoint(value: string): { url: string; label: string } {
  if (value.startsWith("http://") || value.startsWith("https://")) {
    return { url: value.replace(/\/+$/, ""), label: value };
  }

  const key = value.toUpperCase();
  const url = BRAZE_ENDPOINTS[key];
  if (!url) {
    console.error(`Error: unknown endpoint "${value}"`);
    console.error("Known clusters: " + Object.keys(BRAZE_ENDPOINTS).join(", "));
    console.error("You can also pass a full URL (e.g. https://rest.iad-01.braze.com)");
    process.exit(1);
  }
  return { url, label: key };
}

async function promptEndpoint(): Promise<{ url: string; label: string }> {
  if (!process.stdin.isTTY) {
    console.error("Error: no endpoint specified and stdin is not interactive.");
    console.error("Set BRAZE_ENDPOINT in .env or pass -e/--endpoint.");
    process.exit(1);
  }

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const keys = Object.keys(BRAZE_ENDPOINTS);

  console.log("\nAvailable Braze endpoints:");
  keys.forEach((k, i) =>
    console.log(`  ${String(i + 1).padStart(2)}) ${k}  ${BRAZE_ENDPOINTS[k]}`)
  );
  console.log(`\nOr enter a full URL for a custom endpoint.`);

  return new Promise((resolve) => {
    rl.question("\nSelect endpoint (number, ID, or URL): ", (answer) => {
      rl.close();
      const trimmed = answer.trim();

      if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
        resolve({ url: trimmed.replace(/\/+$/, ""), label: trimmed });
        return;
      }

      const num = parseInt(trimmed, 10);
      if (num >= 1 && num <= keys.length) {
        const key = keys[num - 1];
        resolve({ url: BRAZE_ENDPOINTS[key], label: key });
        return;
      }

      const upper = trimmed.toUpperCase();
      if (BRAZE_ENDPOINTS[upper]) {
        resolve({ url: BRAZE_ENDPOINTS[upper], label: upper });
        return;
      }

      console.error(`Invalid selection: "${trimmed}"`);
      process.exit(1);
    });
  });
}

// ---------------------------------------------------------------------------
// Config resolution
// ---------------------------------------------------------------------------

async function resolveConfig(parsed: ParsedArgs): Promise<Config> {
  const apiKey = parsed.apiKey ?? process.env.BRAZE_API_KEY ?? null;
  if (!apiKey) {
    console.error("Error: no API key provided.");
    console.error("Set BRAZE_API_KEY in .env or pass -k/--api-key.");
    process.exit(1);
  }

  let endpointUrl: string;
  let endpointLabel: string;

  const rawEndpoint = parsed.endpoint ?? process.env.BRAZE_ENDPOINT ?? null;
  if (rawEndpoint) {
    const resolved = resolveEndpoint(rawEndpoint);
    endpointUrl = resolved.url;
    endpointLabel = resolved.label;
  } else {
    const prompted = await promptEndpoint();
    endpointUrl = prompted.url;
    endpointLabel = prompted.label;
  }

  return {
    csvPath: parsed.csvPath,
    limit: parsed.limit,
    skip: parsed.skip,
    dryRun: !parsed.live,
    apiKey,
    endpointUrl,
    endpointLabel,
  };
}

// ---------------------------------------------------------------------------
// CSV parsing
// ---------------------------------------------------------------------------

function readAndValidateCsv(csvPath: string): MergeRow[] {
  if (!fs.existsSync(csvPath)) {
    console.error(`Error: file not found: ${csvPath}`);
    process.exit(1);
  }

  const content = fs.readFileSync(csvPath, "utf-8");
  const lines = content.split(/\r?\n/).filter((l) => l.trim() !== "");

  if (lines.length < 2) {
    console.error("Error: CSV must contain at least a header and one data row");
    process.exit(1);
  }

  const sep = lines[0].includes("\t") ? "\t" : lines[0].includes(";") ? ";" : ",";

  const header = lines[0].split(sep);
  if (
    header.length !== 2 ||
    header[0].trim() !== "identifier_to_keep" ||
    header[1].trim() !== "identifier_to_merge"
  ) {
    console.error(
      "Error: CSV must have exactly two columns: identifier_to_keep and identifier_to_merge"
    );
    console.error(`Header found: "${lines[0]}"`);
    process.exit(1);
  }

  console.log(`Separator detected: "${sep === "\t" ? "TAB" : sep}"`);

  const rows: MergeRow[] = [];
  let skippedLines = 0;
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(sep);
    if (cols.length !== 2 || !cols[0].trim() || !cols[1].trim()) {
      console.warn(`  Warning: row ${i + 1} skipped (incomplete): "${lines[i]}"`);
      skippedLines++;
      continue;
    }
    rows.push({
      identifier_to_keep: cols[0].trim(),
      identifier_to_merge: cols[1].trim(),
    });
  }

  if (skippedLines > 0) {
    console.warn(`  ${skippedLines} incomplete row(s) skipped`);
  }

  return rows;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function recordFailedBatch(
  failedPath: string,
  rows: MergeRow[],
  error: string
): void {
  for (const row of rows) {
    fs.appendFileSync(
      failedPath,
      `${row.identifier_to_keep}\t${row.identifier_to_merge}\t${error}\n`
    );
  }
}

function getErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

// ---------------------------------------------------------------------------
// Braze API
// ---------------------------------------------------------------------------

async function sendBatch(
  batch: MergeUpdate[],
  apiKey: string,
  endpointUrl: string
): Promise<{ ok: boolean; status: number; body: any }> {
  const url = `${endpointUrl}/users/merge`;
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({ merge_updates: batch }),
  });

  const body = await response.json();
  return { ok: response.ok, status: response.status, body };
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const parsed = parseArgs();
  const config = await resolveConfig(parsed);

  console.log(`\nFile:     ${config.csvPath}`);
  console.log(`Endpoint: ${config.endpointLabel} (${config.endpointUrl})`);

  if (config.dryRun) {
    console.log(`Mode:     DRY RUN — no API calls will be made\n`);
  } else {
    console.log(`\n========================================`);
    console.log(`  LIVE MODE — API calls WILL be sent to Braze!`);
    console.log(`  Endpoint: ${config.endpointLabel} (${config.endpointUrl})`);
    console.log(`========================================`);
    for (let i = LIVE_COUNTDOWN_SEC; i > 0; i--) {
      process.stdout.write(`  Press Ctrl+C to abort... ${i}s\r`);
      await sleep(1000);
    }
    console.log(`  Starting live merge...              \n`);
  }

  let rows = readAndValidateCsv(config.csvPath);
  console.log(`Total rows in file: ${rows.length}`);

  if (config.skip > 0) {
    console.log(`Skipping first ${config.skip} rows`);
    rows = rows.slice(config.skip);
  }

  if (config.limit !== null) {
    console.log(`Test mode: processing only ${config.limit} rows`);
    rows = rows.slice(0, config.limit);
  }

  console.log(`Rows to process: ${rows.length}\n`);

  if (rows.length === 0) {
    console.log("No rows to process.");
    return;
  }

  // Prepare failed output file
  const parsedPath = path.parse(config.csvPath);
  const failedPath = path.join(parsedPath.dir, `${parsedPath.name}-failed${parsedPath.ext}`);
  fs.writeFileSync(failedPath, "identifier_to_keep\tidentifier_to_merge\terror\n");

  let totalProcessed = 0;
  let totalSuccess = 0;
  let totalFailed = 0;
  const totalBatches = Math.ceil(rows.length / BATCH_SIZE);

  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const batchRows = rows.slice(i, i + BATCH_SIZE);
    const batchNum = Math.floor(i / BATCH_SIZE) + 1;

    const mergeUpdates: MergeUpdate[] = batchRows.map((row) => ({
      identifier_to_keep: { external_id: row.identifier_to_keep },
      identifier_to_merge: { external_id: row.identifier_to_merge },
    }));

    process.stdout.write(
      `[${batchNum}/${totalBatches}] Sending ${batchRows.length} merges (${i + 1}-${i + batchRows.length} of ${rows.length})... `
    );

    if (config.dryRun) {
      console.log(`OK (dry-run)`);
      totalSuccess += batchRows.length;
    } else {
      try {
        const result = await sendBatch(mergeUpdates, config.apiKey, config.endpointUrl);

        if (result.ok) {
          console.log(`OK (${result.status})`);
          totalSuccess += batchRows.length;
        } else {
          const errorStr = JSON.stringify(result.body);
          console.log(`ERROR ${result.status}: ${errorStr}`);
          recordFailedBatch(failedPath, batchRows, errorStr);
          totalFailed += batchRows.length;
          console.log(`  Waiting ${ERROR_WAIT_MS / 1000}s before continuing...`);
          await sleep(ERROR_WAIT_MS);
        }
      } catch (err: unknown) {
        const errorMsg = getErrorMessage(err);
        console.log(`NETWORK ERROR: ${errorMsg}`);
        recordFailedBatch(failedPath, batchRows, errorMsg);
        totalFailed += batchRows.length;
        console.log(`  Waiting ${ERROR_WAIT_MS / 1000}s before continuing...`);
        await sleep(ERROR_WAIT_MS);
      }
    }

    totalProcessed += batchRows.length;
  }

  // Summary
  console.log("\n========== SUMMARY ==========");
  console.log(`Total processed: ${totalProcessed}`);
  console.log(`Succeeded:       ${totalSuccess}`);
  console.log(`Failed:          ${totalFailed}`);
  if (totalFailed > 0) {
    console.log(`Failed file:     ${failedPath}`);
  }

  if (totalFailed > 0) {
    process.exit(1);
  }
}

main();
